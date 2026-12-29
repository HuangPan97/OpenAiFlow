import json

import httpx
import pytest
from pydantic import ValidationError

from aiflow_ai import provider
from aiflow_ai.main import app
from aiflow_ai.schemas import (
    ChatResult,
    ClickData,
    FillData,
    FlowPayload,
    SelectData,
    StartNode,
    WaitNode,
    flow_tool_schema,
    normalize_result,
    schema_prompt,
)

BODY = {
    "provider": {"baseUrl": "https://api.deepseek.com/v1", "apiKey": "sk-test", "modelName": "deepseek-chat"},
    "messages": [{"role": "user", "content": "根据录制生成流程"}],
    "recording": {"steps": [{"type": "fill", "selector": "#keyword"}]},
    "currentFlow": None,
}


@pytest.mark.asyncio
async def test_chat_uses_structured_output(monkeypatch):
    captured = {}

    async def fake_structured(base_url, api_key, model_name, messages, on_arguments=None):
        captured["base_url"] = base_url
        captured["api_key"] = api_key
        captured["model"] = model_name
        captured["messages"] = messages
        return ChatResult.model_validate(
            {
                "reply": "已将录制步骤转换为 2 个节点",
                "flow": {
                    "nodes": [
                        {"id": "n1", "type": "start", "data": {"label": "开始"}},
                        {
                            "id": "n2",
                            "type": "browserAction",
                            "data": {"label": "输入关键词", "action": "fill", "selector": "#keyword", "value": "{{KEYWORD}}"},
                        },
                    ],
                    "edges": [{"id": "e1-2", "source": "n1", "target": "n2"}],
                },
            }
        )

    async def unexpected_plain(*args, **kwargs):
        raise AssertionError("结构化输出成功时不应走纯文本降级")

    monkeypatch.setattr("aiflow_ai.main.chat_completion_structured", fake_structured)
    monkeypatch.setattr("aiflow_ai.main.chat_completion", unexpected_plain)

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post("/api/chat", json=BODY)

    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["reply"] == "已将录制步骤转换为 2 个节点"
    assert len(data["flow"]["nodes"]) == 2
    assert data["flow"]["edges"][0]["target"] == "n2"
    assert captured["api_key"] == "sk-test"
    assert not any("最近一次网页录制的 JSON 步骤日志" in m["content"] for m in captured["messages"])
    assert any("节点类型" in m["content"] for m in captured["messages"])


@pytest.mark.asyncio
async def test_chat_falls_back_to_plain_when_tools_unsupported(monkeypatch):
    async def unsupported(*args, **kwargs):
        raise RuntimeError("provider does not support tools")

    async def fake_plain(base_url, api_key, model_name, messages, timeout=120.0):
        return json.dumps(
            {"reply": "降级成功", "flow": {"nodes": [], "edges": []}},
            ensure_ascii=False,
        )

    monkeypatch.setattr("aiflow_ai.main.chat_completion_structured", unsupported)
    monkeypatch.setattr("aiflow_ai.main.chat_completion", fake_plain)

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post("/api/chat", json=BODY)
    assert resp.status_code == 200, resp.text
    assert resp.json()["reply"] == "降级成功"


@pytest.mark.asyncio
async def test_chat_retries_schema_validation_error(monkeypatch):
    calls = []

    async def invalid_then_valid(base_url, api_key, model_name, messages, on_arguments=None):
        calls.append(messages)
        if len(calls) == 1:
            raise ValueError("模型输出未通过 Schema 校验：type 非法")
        return ChatResult(reply="重试成功", flow=None)

    monkeypatch.setattr("aiflow_ai.main.chat_completion_structured", invalid_then_valid)

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post("/api/chat", json=BODY)
    assert resp.status_code == 200, resp.text
    assert resp.json()["reply"] == "重试成功"
    assert len(calls) == 2
    assert "上次输出未通过 Schema 校验" in calls[1][-1]["content"]


@pytest.mark.asyncio
async def test_chat_restores_locators_from_recording(monkeypatch):
    """模型漏填定位字段时，应从录制步骤确定性补全 role/ariaName/selector/name。"""
    body = {
        **BODY,
        "recording": {
            "steps": [
                {"type": "navigate", "url": "http://localhost:3000/"},
                {"type": "fill", "role": "textbox", "label": "用户名或电子邮件", "selector": "input[name=\"username\"]", "selectorType": "css", "name": "username"},
                {"type": "fill", "selector": "input[name=\"code\"]", "selectorType": "css", "name": "code"},
            ]
        },
    }

    async def minimal_structured(base_url, api_key, model_name, messages, on_arguments=None):
        return normalize_result({
            "reply": "已生成 2 个节点",
            "flow": {
                "nodes": [
                    {"id": "n1", "type": "browserAction", "data": {"label": "填用户名", "action": "fill", "value": "alice", "role": None, "selector": None}},
                    {"id": "n2", "type": "browserAction", "data": {"label": "填验证码", "action": "fill", "value": "{{CODE}}"}},
                ],
                "edges": [{"id": "e1", "source": "n1", "target": "n2"}],
            },
        })

    monkeypatch.setattr("aiflow_ai.main.chat_completion_structured", minimal_structured)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post("/api/chat", json=body)
    assert resp.status_code == 200, resp.text
    nodes = resp.json()["flow"]["nodes"]
    assert nodes[0]["data"]["role"] == "textbox"
    assert nodes[0]["data"]["ariaName"] == "用户名或电子邮件"
    assert nodes[0]["data"]["selector"] == 'input[name="username"]'
    assert nodes[0]["data"]["name"] == "username"
    assert nodes[1]["data"]["selector"] == 'input[name="code"]'
    assert "role" not in nodes[0]["data"] or nodes[0]["data"]["role"]


def test_flat_tool_schema_and_normalize_result():
    schema = flow_tool_schema()
    assert "$defs" not in schema and "oneOf" not in schema
    props = schema["properties"]["flow"]["properties"]["nodes"]["items"]["properties"]["data"]["properties"]
    assert "role" in props and "ariaName" in props and "selector" in props
    parsed = normalize_result({
        "reply": "ok",
        "flow": {
            "nodes": [
                {"id": "n1", "type": "browserAction", "data": {"label": "点击", "action": "click", "value": "不该出现"}},
                {"id": "n2", "type": "wait", "data": {"label": "等待", "action": "click", "timeoutMs": 300}},
            ],
            "edges": [],
        },
    })
    assert "value" not in parsed.flow.nodes[0].data
    assert "action" not in parsed.flow.nodes[1].data


@pytest.mark.asyncio
async def test_chat_rejects_incomplete_flow(monkeypatch):
    calls = []
    incomplete = {
        "reply": "已生成 15 个节点",
        "flow": {
            "nodes": [
                {"id": "n1", "type": "start", "data": {"label": "开始"}},
                {"id": "n2", "type": "browserAction", "data": {"label": "打开", "action": "navigate", "url": "https://example.com"}},
            ],
            "edges": [],
        },
    }

    async def always_incomplete(base_url, api_key, model_name, messages, on_arguments=None):
        calls.append(messages)
        return ChatResult.model_validate(incomplete)

    async def fake_plain(*args, **kwargs):
        return json.dumps(incomplete, ensure_ascii=False)

    monkeypatch.setattr("aiflow_ai.main.chat_completion_structured", always_incomplete)
    monkeypatch.setattr("aiflow_ai.main.chat_completion", fake_plain)

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post("/api/chat", json=BODY)
    assert resp.status_code == 502, resp.text
    assert "不完整" in resp.json()["detail"]
    assert len(calls) >= 2
    assert "上次返回的流程不完整" in calls[-1][-1]["content"]


@pytest.mark.asyncio
async def test_chat_missing_api_key_returns_400():
    body = {
        "provider": {"baseUrl": "https://api.deepseek.com/v1", "apiKey": "", "modelName": "deepseek-chat"},
        "messages": [{"role": "user", "content": "你好"}],
    }
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post("/api/chat", json=body)
    assert resp.status_code == 400


def test_schema_rejects_unknown_node_type_and_action():
    with pytest.raises(ValidationError):
        FlowPayload.model_validate({"nodes": [{"id": "n1", "type": "evilNode", "data": {}}], "edges": []})
    with pytest.raises(ValidationError):
        ClickData.model_validate({"action": "drop_database"})
    # 按 action 拆分后，fill 专属字段不会出现在 click 数据中
    with pytest.raises(ValidationError):
        ClickData.model_validate({"action": "click", "value": "x"})
    assert FillData.model_validate({"action": "fill", "value": "{{PASSWORD}}"}).value == "{{PASSWORD}}"
    # 悬空边被自动过滤
    payload = FlowPayload.model_validate(
        {
            "nodes": [{"id": "n1", "type": "start", "data": {"label": "开始"}}],
            "edges": [{"id": "e1", "source": "n1", "target": "missing"}],
        }
    )
    assert payload.edges == []
    assert isinstance(payload.nodes[0], StartNode)
    assert isinstance(WaitNode.model_validate({"id": "n2", "type": "wait", "data": {}}).data.timeoutMs, int)
    schema = flow_tool_schema()
    assert "properties" in schema and "flow" in schema["properties"]
    assert "节点类型" in schema_prompt()


@pytest.mark.asyncio
async def test_chat_completion_structured_passes_schema_and_parses_tool_args(monkeypatch):
    from types import SimpleNamespace

    captured = {}

    class FakeCompletions:
        async def create(self, **kwargs):
            captured.update(kwargs)
            args = json.dumps({"reply": "工具输出", "flow": {"nodes": [], "edges": []}})
            call = SimpleNamespace(function=SimpleNamespace(arguments=args))
            return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(tool_calls=[call]))])

    class FakeClient:
        def __init__(self, **kwargs):
            self.chat = SimpleNamespace(completions=FakeCompletions())

    monkeypatch.setattr(provider, "AsyncOpenAI", FakeClient)
    result = await provider.chat_completion_structured(
        "https://api.example.com/v1", "sk-test", "m1", [{"role": "user", "content": "hi"}]
    )
    assert result.reply == "工具输出"
    assert captured["tool_choice"] == {"type": "function", "function": {"name": "generate_flow"}}
    assert "properties" in captured["tools"][0]["function"]["parameters"]


def test_parse_model_json_with_fence():
    result = provider.parse_model_json('```json\n{"reply": "ok", "flow": {"nodes": [], "edges": []}}\n```')
    assert result["reply"] == "ok"


@pytest.mark.asyncio
async def test_schema_endpoint_exports_json_schema():
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.get("/api/schema")
    assert resp.status_code == 200
    assert "flow" in resp.json()["properties"]


def test_fill_and_select_expose_variable_key_and_password_flag():
    props = flow_tool_schema()["properties"]["flow"]["properties"]["nodes"]["items"]["properties"]["data"]["properties"]
    assert "variableKey" in props and "value" in props
    assert "变量" in props["variableKey"]["description"]
    prompt = schema_prompt()
    assert "variableKey" in prompt
    assert "isPassword" in prompt

    fill = FillData.model_validate({"action": "fill", "value": "{{USERNAME}}", "variableKey": "USERNAME", "isPassword": False})
    assert fill.variableKey == "USERNAME"
    assert fill.isPassword is False
    with pytest.raises(ValidationError):
        SelectData.model_validate({"action": "select", "value": "x", "isPassword": True})


@pytest.mark.asyncio
async def test_chat_restores_password_flag_from_recording(monkeypatch):
    body = {
        **BODY,
        "recording": {
            "steps": [
                {"type": "fill", "selector": "#pwd", "isPassword": True, "value": "{{PASSWORD}}"},
            ]
        },
    }

    async def minimal_structured(base_url, api_key, model_name, messages, on_arguments=None):
        return normalize_result({
            "reply": "已生成",
            "flow": {
                "nodes": [
                    {"id": "n1", "type": "browserAction", "data": {"label": "填密码", "action": "fill", "value": "{{PASSWORD}}", "variableKey": "PASSWORD"}},
                ],
                "edges": [],
            },
        })

    monkeypatch.setattr("aiflow_ai.main.chat_completion_structured", minimal_structured)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post("/api/chat", json=body)
    assert resp.status_code == 200, resp.text
    data = resp.json()["flow"]["nodes"][0]["data"]
    assert data["isPassword"] is True
    assert data["variableKey"] == "PASSWORD"


@pytest.mark.asyncio
async def test_chat_auto_injects_login_branch_without_second_turn(monkeypatch):
    """模型漏出登录态分支时，后端确定性补齐 condition 节点及 true/false 汇合连线。"""
    body = {
        **BODY,
        "recording": {
            "steps": [
                {"type": "navigate", "url": "https://example.com/login"},
                {"type": "fill", "selector": "input[name='username']", "value": "alice"},
                {"type": "fill", "selector": "input[name='password']", "isPassword": True, "value": "{{PASSWORD}}"},
                {"type": "click", "selector": "#login-btn"},
                {"type": "navigate", "url": "https://example.com/dashboard"},
            ]
        },
    }

    async def linear_structured(base_url, api_key, model_name, messages, on_arguments=None):
        return normalize_result({
            "reply": "已生成登录流程",
            "flow": {
                "nodes": [
                    {"id": "n1", "type": "browserAction", "data": {"label": "打开登录页", "action": "navigate", "url": "https://example.com/login"}},
                    {"id": "n2", "type": "browserAction", "data": {"label": "填用户名", "action": "fill", "value": "{{USERNAME}}"}},
                    {"id": "n3", "type": "browserAction", "data": {"label": "填密码", "action": "fill", "value": "{{PASSWORD}}", "isPassword": True}},
                    {"id": "n4", "type": "browserAction", "data": {"label": "点击登录", "action": "click", "selector": "#login-btn"}},
                    {"id": "n5", "type": "wait", "data": {"label": "等待", "timeoutMs": 300}},
                    {"id": "n6", "type": "browserAction", "data": {"label": "进入工作台", "action": "navigate", "url": "https://example.com/dashboard"}},
                ],
                "edges": [
                    {"id": "e1", "source": "n1", "target": "n2"},
                    {"id": "e2", "source": "n2", "target": "n3"},
                    {"id": "e3", "source": "n3", "target": "n4"},
                    {"id": "e4", "source": "n4", "target": "n5"},
                    {"id": "e5", "source": "n5", "target": "n6"},
                ],
            },
        })

    monkeypatch.setattr("aiflow_ai.main.chat_completion_structured", linear_structured)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post("/api/chat", json=body)
    assert resp.status_code == 200, resp.text
    flow = resp.json()["flow"]
    nodes = {n["id"]: n for n in flow["nodes"]}
    conds = [n for n in flow["nodes"] if n["type"] == "condition"]
    assert len(conds) == 1
    cond = conds[0]
    assert cond["data"]["conditionType"] == "loggedIn"
    assert cond["data"]["probeUrl"] == "https://example.com/dashboard"
    edges = {(e["source"], e["target"]): e.get("sourceHandle") for e in flow["edges"]}
    # 已登录时直接跳过「打开登录页 + 登录段」，进入业务页；未登录走完整登录段后汇合
    assert edges.get((cond["id"], "n1")) == "false"
    assert edges.get((cond["id"], "n6")) == "true"
    assert ("n5", "n6") in edges
    assert nodes[cond["id"]]["data"]["statement"] == "已登录则跳过登录段"


@pytest.mark.asyncio
async def test_chat_repairs_missing_condition_handles(monkeypatch):
    async def partial_structured(base_url, api_key, model_name, messages, on_arguments=None):
        return normalize_result({
            "reply": "已生成",
            "flow": {
                "nodes": [
                    {"id": "n1", "type": "condition", "data": {"label": "登录态判断", "conditionType": "loggedIn"}},
                    {"id": "n2", "type": "browserAction", "data": {"label": "填密码", "action": "fill", "value": "{{PASSWORD}}", "isPassword": True}},
                    {"id": "n3", "type": "browserAction", "data": {"label": "业务页", "action": "navigate", "url": "https://example.com/home"}},
                ],
                "edges": [
                    {"id": "e1", "source": "n1", "target": "n2"},
                    {"id": "e2", "source": "n1", "target": "n3"},
                ],
            },
        })

    monkeypatch.setattr("aiflow_ai.main.chat_completion_structured", partial_structured)
    transport = httpx.ASGITransport(app=app)
    body = {
        **BODY,
        "recording": {
            "steps": [
                {"type": "navigate", "url": "https://example.com/home"},
                {"type": "fill", "selector": "#pwd", "isPassword": True, "value": "{{PASSWORD}}"},
            ]
        },
    }
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post("/api/chat", json=body)
    assert resp.status_code == 200, resp.text
    edges = {(e["source"], e["target"]): e.get("sourceHandle") for e in resp.json()["flow"]["edges"]}
    assert edges[("n1", "n2")] == "false"
    assert edges[("n1", "n3")] == "true"
    assert resp.json()["flow"]["nodes"][0]["data"]["probeUrl"] == "https://example.com/home"


def test_dedupe_repeated_clicks_and_text_pattern():
    from aiflow_ai.main import dedupe_repeated_clicks, restore_locators

    recording = {
        "steps": [
            {"type": "click", "selector": "#tap", "selectorType": "css", "ts": 1000},
            {"type": "click", "selector": "#tap", "selectorType": "css", "ts": 1200},
            {"type": "click", "selector": "#tap", "selectorType": "css", "ts": 1500},
            {"type": "click", "selector": "#other", "selectorType": "css", "ts": 1800},
            {"type": "click", "selector": "#tap", "selectorType": "css", "ts": 5000},
            {
                "type": "click", "selector": "#range", "selectorType": "css", "ts": 6000,
                "textPattern": r"\d{4}-\d{2}-\d{2} 00:00:00 ~ \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}",
            },
        ]
    }
    deduped = dedupe_repeated_clicks(recording)
    clicks = [(s["selector"], s["ts"]) for s in deduped["steps"] if s["type"] == "click"]
    assert clicks == [("#tap", 1500), ("#other", 1800), ("#tap", 5000), ("#range", 6000)]

    result = normalize_result({
        "reply": "ok",
        "flow": {
            "nodes": [
                {"id": "n1", "type": "browserAction", "data": {"label": "打开时间范围选择器", "action": "click", "selector": "#range"}},
            ],
            "edges": [],
        },
    })
    restored = restore_locators(result, {
        "steps": [
            {"type": "click", "selector": "#range", "selectorType": "css", "ts": 6000,
             "textPattern": recording["steps"][5]["textPattern"]},
        ]
    })
    assert restored.flow.nodes[0].data.textPattern == recording["steps"][5]["textPattern"]


def test_tool_schema_required_fields_and_action_inference():
    schema = flow_tool_schema()
    data_schema = schema["properties"]["flow"]["properties"]["nodes"]["items"]["properties"]["data"]
    assert {"label", "action", "url", "value"}.issubset(data_schema["required"])
    assert data_schema["properties"]["url"]["type"] == ["string", "null"]
    assert data_schema["properties"]["value"]["type"] == ["string", "null"]
    assert "browserAction 节点必填" in data_schema["properties"]["action"]["description"]
    assert "必填约束" in schema_prompt() and "Field required" in schema_prompt()

    # 兼容端点漏填 action 时，依据 url / value 确定性推断
    result = normalize_result({
        "reply": "ok",
        "flow": {
            "nodes": [
                {"id": "n1", "type": "browserAction", "data": {"label": "打开", "url": "https://example.com"}},
                {"id": "n2", "type": "browserAction", "data": {"label": "输入", "value": "{{KEYWORD}}"}},
            ],
            "edges": [],
        },
    })
    assert result.flow.nodes[0].data.action == "navigate"
    assert result.flow.nodes[0].data.url == "https://example.com"
    assert result.flow.nodes[1].data.action == "fill"
    assert result.flow.nodes[1].data.value == "{{KEYWORD}}"


def test_dedupe_transient_date_fills_and_friendly_error():
    from aiflow_ai.main import dedupe_repeated_clicks, friendly_schema_error

    recording = {
        "steps": [
            {"type": "fill", "selector": "#end", "selectorType": "css", "value": "2026-12-24 11:49:02", "ts": 1000},
            {"type": "fill", "selector": "#end", "selectorType": "css", "value": "2026-12-24 23:59:59", "ts": 1800},
            {"type": "fill", "selector": "#start", "selectorType": "css", "value": "2026-12-22 00:00:00", "ts": 2500},
        ]
    }
    deduped = dedupe_repeated_clicks(recording)
    assert len(deduped["steps"]) == 2
    assert deduped["steps"][0]["value"] == "2026-12-24 23:59:59"
    assert deduped["steps"][1]["value"] == "2026-12-22 00:00:00"

    err = (
        "1 validation error for BrowserActionNode\ndata.url\n"
        "  Field required [type=missing, input_value={}, input_type=dict]"
    )
    assert friendly_schema_error(err) == "缺少必填字段：data.url"


def test_repair_action_arguments_from_recording():
    """模拟 qwen3.8-max 漏填 navigate.url / fill.value，用录制步骤确定性补全。"""
    from aiflow_ai.main import repair_action_arguments

    recording = {
        "url": "https://example.com",
        "steps": [
            {"type": "navigate", "url": "https://example.com/login", "ts": 1000},
            {"type": "fill", "label": "请输入用户名", "selector": "#user", "value": "zhangsan", "ts": 2000},
            {"type": "fill", "label": "请输入密码", "selector": "#pwd", "value": "{{PASSWORD}}", "isPassword": True, "ts": 3000},
            {"type": "fill", "label": "填写起始时间", "selector": "#start", "value": "2026-12-22 00:00:00", "ts": 4000},
        ],
    }
    raw = {
        "reply": "已生成流程",
        "flow": {
            "nodes": [
                {"id": "n1", "type": "browserAction", "data": {"label": "打开登录页", "action": "navigate"}},
                {"id": "n2", "type": "browserAction", "data": {"label": "输入用户名", "action": "fill"}},
                {"id": "n3", "type": "browserAction", "data": {"label": "输入密码", "action": "fill"}},
                {"id": "n4", "type": "browserAction", "data": {"label": "填写起始时间", "action": "fill"}},
            ],
            "edges": [],
        },
    }
    result = normalize_result(repair_action_arguments(raw, recording))
    data = [n.data for n in result.flow.nodes]  # type: ignore[union-attr]
    assert data[0].url == "https://example.com/login"
    assert data[1].value == "{{USERNAME}}" and data[1].variableKey == "USERNAME"
    assert data[2].value == "{{PASSWORD}}" and data[2].isPassword is True
    assert data[3].value == "{{START_TIME}}" and data[3].variableKey == "START_TIME"
    # 绝不把录制明文写入模型输出
    assert "zhangsan" not in json.dumps(result.model_dump(), ensure_ascii=False)


@pytest.mark.asyncio
async def test_chat_repairs_missing_tool_fields_end_to_end(monkeypatch):
    """qwen 类模型按扁平 schema 漏填必填字段时，应经 on_arguments 补全并一次成功。"""
    calls = []

    async def fake_structured(base_url, api_key, model_name, messages, on_arguments=None):
        calls.append(messages)
        raw = {
            "reply": "已生成流程",
            "flow": {
                "nodes": [
                    {"id": "n1", "type": "browserAction", "data": {"label": "打开首页", "action": "navigate"}},
                    {"id": "n2", "type": "browserAction", "data": {"label": "输入用户名", "action": "fill"}},
                ],
                "edges": [{"id": "e1", "source": "n1", "target": "n2"}],
            },
        }
        return normalize_result(on_arguments(raw) if on_arguments else raw)

    monkeypatch.setattr("aiflow_ai.main.chat_completion_structured", fake_structured)
    body = {
        **BODY,
        "recording": {
            "url": "https://example.com",
            "steps": [
                {"type": "navigate", "url": "https://example.com", "ts": 1000},
                {"type": "fill", "label": "输入用户名", "selector": "#user", "value": "zhangsan", "ts": 2000},
            ],
        },
    }
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post("/api/chat", json=body)
    assert resp.status_code == 200, resp.text
    nodes = resp.json()["flow"]["nodes"]
    assert nodes[0]["data"]["url"] == "https://example.com"
    assert nodes[1]["data"]["value"] == "{{USERNAME}}"
    assert len(calls) == 1  # 无需回灌重试即通过


@pytest.mark.asyncio
async def test_recording_not_sent_as_system_context(monkeypatch):
    """录制 JSON 只来自用户消息正文；recording 仅用于后端确定性补全。"""
    captured = {}

    async def fake_structured(base_url, api_key, model_name, messages, on_arguments=None):
        captured["messages"] = messages
        return ChatResult.model_validate(
            {
                "reply": "已修改",
                "flow": {
                    "nodes": [
                        {
                            "id": "n1",
                            "type": "browserAction",
                            "data": {"label": "输入关键词", "action": "fill", "value": "{{KEYWORD}}"},
                        }
                    ],
                    "edges": [],
                },
            }
        )

    monkeypatch.setattr("aiflow_ai.main.chat_completion_structured", fake_structured)
    # 主进程从用户消息 JSON 解析出 recording 传给 Python，仅用于后端确定性补全
    edited_recording = {"steps": [{"type": "fill", "selector": "#keyword", "role": "textbox", "label": "关键词"}]}
    body = {
        **BODY,
        "recording": edited_recording,
        "messages": [{"role": "user", "content": "```json\n" + json.dumps(edited_recording) + "\n```\n请生成流程"}],
        "currentFlow": {"nodes": [], "edges": []},
    }
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post("/api/chat", json=body)
    assert resp.status_code == 200, resp.text
    system_contents = [m["content"] for m in captured["messages"] if m["role"] == "system"]
    assert not any("最近一次网页录制的 JSON 步骤日志" in c for c in system_contents)
    assert any("当前画布上的流程 JSON" in c for c in system_contents)
    # 后端仍基于 recording 确定性补全定位字段
    assert resp.json()["flow"]["nodes"][0]["data"]["selector"] == "#keyword"
    assert resp.json()["flow"]["nodes"][0]["data"]["ariaName"] == "关键词"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("exc_type", "status", "detail"),
    [
        ("AuthenticationError", 401, "API Key 无效"),
        ("APITimeoutError", 504, "模型请求超时"),
    ],
)
async def test_chat_auth_and_timeout_not_fall_back_to_plain(monkeypatch, exc_type, status, detail):
    from openai import APITimeoutError, AuthenticationError

    req = httpx.Request("POST", "https://api.example.com/v1/chat/completions")

    async def raise_error(*args, **kwargs):
        if exc_type == "AuthenticationError":
            raise AuthenticationError("test error", response=httpx.Response(401, request=req), body=None)
        raise APITimeoutError(request=req)

    async def unexpected_plain(*args, **kwargs):
        raise AssertionError("认证/超时错误不应降级到纯文本解析")

    monkeypatch.setattr("aiflow_ai.main.chat_completion_structured", raise_error)
    monkeypatch.setattr("aiflow_ai.main.chat_completion", unexpected_plain)

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post("/api/chat", json=BODY)
    assert resp.status_code == status, resp.text
    assert detail in resp.json()["detail"]
