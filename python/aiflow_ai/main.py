"""AiFlow FastAPI 服务：只监听 127.0.0.1，由 Electron 主进程以子进程方式拉起。"""

from __future__ import annotations

import json
import logging
import re
from collections.abc import Callable
from dataclasses import dataclass
from urllib.parse import urlparse

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from openai import APITimeoutError, AuthenticationError
from pydantic import ValidationError

from .models import ChatRequest, ChatResponse
from .prompts import SYSTEM_PROMPT
from .provider import (
    PRESET_PROVIDERS,
    chat_completion,
    chat_completion_structured,
    parse_model_json,
    resolve_api_key,
)
from .schemas import (
    BrowserActionNode,
    ChatResult,
    ConditionData,
    ConditionNode,
    EndNode,
    FillData,
    FlowEdge,
    FlowPayload,
    NavigateData,
    WaitNode,
    normalize_result,
    schema_prompt,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s [aiflow-ai] %(levelname)s %(message)s")
logger = logging.getLogger("aiflow-ai")

app = FastAPI(title="AiFlow AI Service", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["POST", "GET"],
    allow_headers=["*"],
)


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/presets")
async def presets() -> dict[str, object]:
    return {"providers": PRESET_PROVIDERS}


@app.get("/api/schema")
async def flow_schema() -> dict[str, object]:
    """导出节点/流程 JSON Schema，供前端与后续统一契约使用。"""
    return ChatResult.model_json_schema()


def dedupe_repeated_clicks(recording: dict | None) -> dict | None:
    """合并手误重复点击，以及同一控件连续的中间 fill（仅保留最终生效值）。"""
    if not isinstance(recording, dict):
        return recording
    steps = recording.get("steps") or []
    out: list[dict] = []
    for step in steps:
        if not isinstance(step, dict):
            out.append(step)
            continue
        last = out[-1] if out else None
        if (
            step.get("type") == "click"
            and isinstance(last, dict)
            and last.get("type") == "click"
            and last.get("selector") == step.get("selector")
            and last.get("selectorType") == step.get("selectorType")
            and abs(int(step.get("ts") or 0) - int(last.get("ts") or 0)) < 2000
        ):
            last["ts"] = step.get("ts") or last.get("ts")
            continue
        # 日期/时间选择器等交互会对同一控件产生多条中间 fill，仅保留最后一条（最终值）
        if (
            step.get("type") == "fill"
            and isinstance(last, dict)
            and last.get("type") == "fill"
            and last.get("selector") == step.get("selector")
            and last.get("selectorType") == step.get("selectorType")
        ):
            last["value"] = step.get("value")
            last["ts"] = step.get("ts") or last.get("ts")
            if step.get("isPassword") is not None:
                last["isPassword"] = step.get("isPassword")
            continue
        out.append(step)
    return {**recording, "steps": out}


def friendly_schema_error(message: str) -> str:
    """把 Pydantic 的 Field required 报错转成便于模型纠错的中文提示。"""
    missing = re.findall(r"([A-Za-z0-9_.]+)\s*\n\s*Field required\s*\[type=missing", message)
    if missing:
        return "缺少必填字段：" + "、".join(dict.fromkeys(missing))
    return message[:300]


def restore_locators(result: ChatResult, recording: dict | None) -> ChatResult:
    """用录制步骤确定性补全定位字段，避免模型在 tool calling 中漏抄 role/selector。"""
    if not result.flow or not isinstance(recording, dict):
        return result
    steps = [s for s in recording.get("steps") or [] if isinstance(s, dict)]
    action_steps = [s for s in steps if s.get("type") in ("click", "fill", "select", "press", "navigate")]
    cursor = 0
    for node in result.flow.nodes:
        if not isinstance(node, BrowserActionNode):
            continue
        data = node.data
        if data.action not in ("click", "fill", "select"):
            continue
        match = next((s for s in action_steps[cursor:] if s.get("type") == data.action), None)
        if not match:
            continue
        cursor = action_steps.index(match, cursor) + 1
        if not data.role and match.get("role"):
            data.role = str(match["role"])
        if not data.ariaName and match.get("label"):
            data.ariaName = str(match["label"])
        if not data.selector and match.get("selector"):
            data.selector = str(match["selector"])
            if match.get("selectorType") in ("css", "xpath"):
                data.selectorType = match["selectorType"]
        if not data.name and match.get("name"):
            data.name = str(match["name"])
        if not data.textPattern and match.get("textPattern"):
            data.textPattern = str(match["textPattern"])
        if isinstance(data, FillData) and data.isPassword is None and match.get("isPassword"):
            data.isPassword = bool(match["isPassword"])
    return result


def _semantic_key(data: dict, step: dict, index: int) -> str:
    """从节点/步骤标签推导兜底语义变量名，主进程会再统一加流程 ID 前缀与去重。"""
    text = " ".join(str(data.get(k) or step.get(k) or "") for k in ("label", "ariaName", "name")).lower()
    if "password" in text or "密码" in text:
        return "PASSWORD"
    if "user" in text or "用户名" in text or "账号" in text:
        return "USERNAME"
    is_time = "time" in text or "时间" in text or "日期" in text
    if "start" in text or "开始" in text or "起始" in text:
        return "START_TIME" if is_time else "START"
    if "end" in text or "结束" in text or "截止" in text:
        return "END_TIME" if is_time else "END"
    if "search" in text or "搜索" in text or "关键字" in text:
        return "SEARCH_KEYWORD"
    return ("SELECT" if data.get("action") == "select" else "INPUT") + f"_{index}"


def repair_action_arguments(raw: object, recording: dict | None) -> object:
    """模型漏填 navigate.url / fill.value 时，用录制步骤确定性补全后再做 Schema 校验。

    主进程 applyExtractedVariables 会从录制步骤取默认值、按 variableKey 生成最终变量名，
    因此这里只需给出占位符，绝不把录制明文写入模型输出。
    """
    if not isinstance(raw, dict) or not isinstance(recording, dict):
        return raw
    flow = raw.get("flow")
    if not isinstance(flow, dict) or not isinstance(flow.get("nodes"), list):
        return raw
    steps = [s for s in recording.get("steps") or [] if isinstance(s, dict)]
    action_steps = [s for s in steps if s.get("type") in ("click", "fill", "select", "press", "navigate")]
    cursor = 0
    for node in flow["nodes"]:
        if not isinstance(node, dict) or node.get("type") != "browserAction":
            continue
        data = node.get("data")
        if not isinstance(data, dict):
            continue
        action = data.get("action")
        if action not in ("navigate", "fill", "select"):
            continue
        match = next((s for s in action_steps[cursor:] if s.get("type") == action), None)
        if match is None:
            continue
        cursor = action_steps.index(match, cursor) + 1
        if action == "navigate" and not data.get("url"):
            url = match.get("url") or recording.get("url")
            if url:
                data["url"] = str(url)
        elif action in ("fill", "select") and not data.get("value"):
            key = _semantic_key(data, match, cursor)
            data["value"] = "{{" + key + "}}"
            data.setdefault("variableKey", key)
            if action == "fill" and data.get("isPassword") is None and match.get("isPassword"):
                data["isPassword"] = bool(match["isPassword"])
    return raw


def flow_is_incomplete(result: ChatResult) -> bool:
    """线性流程中有多个节点却没有连线，基本可判定模型输出被截断。"""
    flow = result.flow
    if not flow or len(flow.nodes) <= 1:
        return False
    return len(flow.edges) < len(flow.nodes) - 1


LOGIN_HINT = re.compile(r"login|sign[-_ ]?in|auth|登录|密码|password|pwd", re.I)
LOGIN_URL = re.compile(r"login|sign-?in|auth", re.I)


def _step_has_login(step: dict) -> bool:
    text = " ".join(str(step.get(k) or "") for k in ("url", "label", "name", "selector", "value"))
    return bool(step.get("isPassword") or LOGIN_HINT.search(text))


def _node_has_login(node: object) -> bool:
    if isinstance(node, BrowserActionNode):
        data = node.data
        if isinstance(data, FillData) and data.isPassword:
            return True
        fields = [data.label, getattr(data, "ariaName", None), getattr(data, "name", None),
                  getattr(data, "selector", None), getattr(data, "url", None)]
        if isinstance(data, NavigateData) and LOGIN_URL.search(data.url):
            return True
        return bool(LOGIN_HINT.search(" ".join(str(v or "") for v in fields)))
    return False


def _recording_has_login(recording: dict | None) -> bool:
    if not isinstance(recording, dict):
        return False
    steps = [s for s in recording.get("steps") or [] if isinstance(s, dict)]
    return any(_step_has_login(s) for s in steps)


def _probe_url(recording: dict | None) -> str:
    steps = [s for s in (recording or {}).get("steps") or [] if isinstance(s, dict)]
    urls = [str(s["url"]) for s in steps if s.get("type") == "navigate" and s.get("url")]
    first_login = next((i for i, s in enumerate(steps) if _step_has_login(s)), None)
    if first_login is not None:
        for step in steps[first_login + 1:]:
            url = str(step.get("url") or "")
            if url and not LOGIN_URL.search(url):
                return url
    for url in reversed(urls):
        if not LOGIN_URL.search(url):
            return url
    for url in urls:
        if LOGIN_URL.search(url):
            parsed = urlparse(url)
            if parsed.scheme and parsed.netloc:
                return f"{parsed.scheme}://{parsed.netloc}/"
    return ""


def _next_node_id(nodes: list[object]) -> str:
    numbers = [
        int(n.id[1:]) for n in nodes
        if isinstance(n.id, str) and n.id.startswith("n") and n.id[1:].isdigit()
    ]
    return f"n{max(numbers, default=0) + 1}"


def normalize_existing_condition(nodes: list[object], edges: list[FlowEdge], probe: str) -> None:
    """模型已输出 condition 时，补齐 probeUrl 并规范缺失的 true/false 出口。"""
    by_id = {node.id: node for node in nodes}
    for cond in (node for node in nodes if isinstance(node, ConditionNode)):
        if not cond.data.probeUrl and probe:
            cond.data.probeUrl = probe
        outs = [edge for edge in edges if edge.source == cond.id]
        if any(edge.sourceHandle == "true" for edge in outs) and any(edge.sourceHandle == "false" for edge in outs):
            continue
        for edge in outs:
            if edge.sourceHandle not in ("true", "false"):
                target = by_id.get(edge.target)
                edge.sourceHandle = "false" if (target and _node_has_login(target)) else "true"


def has_login_context(recording: dict | None, nodes: list[object], current_flow: dict | None) -> bool:
    """录制日志、当前流程或生成结果任一出现登录特征即视为含登录段。"""
    if _recording_has_login(recording) or any(_node_has_login(node) for node in nodes):
        return True
    return isinstance(current_flow, dict) and any(
        _node_has_login(node) for node in (current_flow.get("nodes") or [])
    )


def find_login_segment(nodes: list[object]) -> tuple[int, int] | None:
    """定位登录段起止下标，向前并入用户名输入框、向后并入等待节点。"""
    login_indices = [i for i, node in enumerate(nodes) if _node_has_login(node)]
    if not login_indices:
        return None
    first = min(login_indices)
    while (
        first > 0
        and isinstance(nodes[first - 1], BrowserActionNode)
        and isinstance(nodes[first - 1].data, FillData)
    ):
        first -= 1
    last = max(login_indices)
    while last + 1 < len(nodes) and isinstance(nodes[last + 1], WaitNode):
        last += 1
    return first, last


def rewrite_edges_for_condition(
    edges: list[FlowEdge],
    nodes: list[object],
    first: int,
    last: int,
    merge_id: str,
    cond_id: str,
) -> list[FlowEdge]:
    """把登录段的入口改接 condition，并补齐 true/false 与汇合连线。"""
    segment_ids = {node.id for node in nodes[first:last + 1]}
    upstream_ids = {node.id for node in nodes[:first]}
    rewritten: list[FlowEdge] = []
    for edge in edges:
        if edge.source in upstream_ids and edge.target in segment_ids:
            rewritten.append(edge.model_copy(update={"target": cond_id}))
        elif edge.source in upstream_ids and edge.target == merge_id:
            continue  # 由 condition 的 true 出口替代该直连
        else:
            rewritten.append(edge)

    rewritten.append(FlowEdge(id=f"e_{cond_id}_false", source=cond_id, target=nodes[first].id, sourceHandle="false"))
    rewritten.append(FlowEdge(id=f"e_{cond_id}_true", source=cond_id, target=merge_id, sourceHandle="true"))
    if not any(edge.source == nodes[last].id and edge.target == merge_id for edge in rewritten):
        rewritten.append(FlowEdge(id=f"e_{nodes[last].id}_{merge_id}", source=nodes[last].id, target=merge_id))
    # 登录段之前若无入边（首节点即登录段），从上一个上游节点或起点连到 condition
    if not any(edge.target == cond_id for edge in rewritten) and upstream_ids:
        rewritten.append(FlowEdge(id=f"e_{nodes[first - 1].id}_{cond_id}", source=nodes[first - 1].id, target=cond_id))
    return rewritten


def build_condition_node(cond_id: str, probe: str) -> ConditionNode:
    """构造内置登录态判断节点。"""
    return ConditionNode(
        id=cond_id,
        type="condition",
        data=ConditionData(
            label="是否已登录",
            conditionType="loggedIn",
            probeUrl=probe or None,
            statement="已登录则跳过登录段",
        ),
    )


def ensure_login_branch(
    result: ChatResult,
    recording: dict | None,
    current_flow: dict | None = None,
) -> ChatResult:
    """确定性保证：含登录步骤的流程一次生成即带登录态 condition 分支与规范连线。"""
    flow = result.flow
    if not flow or len(flow.nodes) < 2:
        return result
    nodes = list(flow.nodes)
    edges = list(flow.edges)
    probe = _probe_url(recording)

    if any(isinstance(node, ConditionNode) for node in nodes):
        normalize_existing_condition(nodes, edges, probe)
        result.flow = FlowPayload(nodes=nodes, edges=edges)
        return result
    if not has_login_context(recording, nodes, current_flow):
        return result

    segment = find_login_segment(nodes)
    if segment is None:
        return result
    first, last = segment
    merge_idx = last + 1
    if merge_idx >= len(nodes):
        nodes.append(EndNode(id=_next_node_id(nodes), type="end", data={"label": "结束"}))
    merge_id = nodes[merge_idx].id
    cond_id = _next_node_id(nodes)
    cond = build_condition_node(cond_id, probe)
    rewritten = rewrite_edges_for_condition(edges, nodes, first, last, merge_id, cond_id)
    nodes.insert(first, cond)
    result.flow = FlowPayload(nodes=nodes, edges=rewritten)
    return result


@dataclass
class ModelContext:
    """一次 AI 对话所需的模型调用参数与确定性补全上下文。"""

    base_url: str
    api_key: str
    model_name: str
    messages: list[dict[str, str]]
    repair: Callable[[dict], dict]
    recording: dict | None


def build_chat_messages(req: ChatRequest) -> list[dict[str, str]]:
    """组装系统提示词、当前画布上下文与聊天历史（录制日志仅随用户消息发送）。"""
    messages: list[dict[str, str]] = [
        {"role": "system", "content": SYSTEM_PROMPT + "\n\n" + schema_prompt()}
    ]
    if req.currentFlow is not None:
        messages.append(
            {
                "role": "system",
                "content": (
                    "当前画布上的流程 JSON：\n"
                    + json.dumps(req.currentFlow, ensure_ascii=False, indent=2)
                    + "\n\n请基于以上上下文回答用户最后一条指令，并输出完整流程 JSON。"
                ),
            }
        )
    messages.extend(m.model_dump() for m in req.messages)
    return messages


async def fallback_plain(ctx: ModelContext) -> ChatResult:
    """提供商不支持 tools 时的纯文本降级路径。"""
    raw = await chat_completion(
        base_url=ctx.base_url, api_key=ctx.api_key, model_name=ctx.model_name, messages=ctx.messages,
    )
    try:
        return normalize_result(ctx.repair(parse_model_json(raw)))
    except (ValueError, json.JSONDecodeError, ValidationError) as exc:
        logger.warning("模型输出解析失败：%s", raw[:500])
        raise HTTPException(status_code=502, detail=f"模型未返回合法 JSON：{exc}") from exc


def schema_repair_prompt(exc: ValueError) -> str:
    """把校验错误转成便于模型补齐必填字段的修正指令。"""
    return (
        f"上次输出未通过 Schema 校验：{friendly_schema_error(str(exc))}。"
        "请补齐所有必填字段（browserAction 的 action、navigate 的非空 url、"
        "fill/select 的非空 {{变量名}} value），只输出 Schema 允许的字段，"
        "重新生成完整流程。"
    )


async def call_model(ctx: ModelContext) -> ChatResult:
    """结构化调用，校验失败回灌重试；认证/超时/业务错误上抛，其他异常降级纯文本。"""
    retry_messages = ctx.messages
    for attempt in range(2):
        try:
            return await chat_completion_structured(
                ctx.base_url, ctx.api_key, ctx.model_name, retry_messages, on_arguments=ctx.repair,
            )
        except (AuthenticationError, APITimeoutError, HTTPException):
            raise
        except ValueError as exc:
            logger.warning("结构化输出校验失败，回灌重试（第 %s 次）：%s", attempt + 1, exc)
            retry_messages = ctx.messages + [{"role": "system", "content": schema_repair_prompt(exc)}]
        except Exception as exc:
            logger.warning("结构化调用不可用，降级纯文本解析：%s", exc)
            return await fallback_plain(ctx)
    return await fallback_plain(ctx)


async def ensure_complete_flow(result: ChatResult, ctx: ModelContext) -> ChatResult:
    """模型输出被截断时重试一次，仍不完整则拒绝落库。"""
    if not flow_is_incomplete(result):
        return result
    node_count = len(result.flow.nodes) if result.flow else 0
    edge_count = len(result.flow.edges) if result.flow else 0
    logger.warning("模型返回流程不完整（%s 节点 / %s 连线），重试一次", node_count, edge_count)
    repair_messages = ctx.messages + [
        {
            "role": "system",
            "content": (
                f"上次返回的流程不完整：仅 {node_count} 个节点、{edge_count} 条连线。"
                "必须一次性输出录制日志对应的全部节点，并用 edges 依次连接相邻节点，不要省略。"
            ),
        }
    ]
    try:
        repaired = await chat_completion_structured(
            ctx.base_url, ctx.api_key, ctx.model_name, repair_messages, on_arguments=ctx.repair,
        )
    except Exception:
        repaired = await fallback_plain(ctx)
    if flow_is_incomplete(repaired):
        raise HTTPException(status_code=502, detail="模型返回的流程不完整（节点与连线缺失），请重试或换用其他模型")
    return restore_locators(repaired, ctx.recording)


@app.post("/api/chat", response_model=ChatResponse, response_model_exclude_none=True)
async def chat(req: ChatRequest) -> ChatResponse:
    try:
        api_key = resolve_api_key(
            req.provider.apiKey,
            req.provider.apiKeyEncrypted,
            req.provider.masterKey,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    effective_recording = dedupe_repeated_clicks(req.recording)
    ctx = ModelContext(
        base_url=req.provider.baseUrl.rstrip("/"),
        api_key=api_key,
        model_name=req.provider.modelName,
        messages=build_chat_messages(req),
        repair=lambda raw: repair_action_arguments(raw, effective_recording),
        recording=effective_recording,
    )

    try:
        result = await call_model(ctx)
    except AuthenticationError as exc:
        raise HTTPException(status_code=401, detail="API Key 无效或已过期，请检查模型配置") from exc
    except APITimeoutError as exc:
        raise HTTPException(status_code=504, detail="模型请求超时，请稍后重试或更换模型") from exc
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("调用模型失败")
        raise HTTPException(status_code=502, detail=f"调用模型失败：{exc}") from exc

    result = restore_locators(result, effective_recording)
    result = await ensure_complete_flow(result, ctx)
    result = ensure_login_branch(result, effective_recording, req.currentFlow)
    return ChatResponse(reply=result.reply, flow=result.flow, model=ctx.model_name)
