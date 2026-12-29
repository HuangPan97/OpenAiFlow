"""OpenAI 兼容格式的统一模型调用层。

预设提供商与自定义提供商共用同一接口：baseUrl + apiKey + modelName。
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable

from openai import AsyncOpenAI
from pydantic import ValidationError

from .schemas import ChatResult, flow_tool_schema, normalize_result

PRESET_PROVIDERS = {
    "openai": {"name": "OpenAI", "baseUrl": "https://api.openai.com/v1", "modelName": "gpt-4o-mini"},
    "anthropic": {
        "name": "Anthropic (Claude)",
        "baseUrl": "https://api.anthropic.com/v1",
        "modelName": "claude-3-5-sonnet-latest",
    },
    "zhipu": {
        "name": "智谱 AI (GLM)",
        "baseUrl": "https://open.bigmodel.cn/api/paas/v4",
        "modelName": "glm-4-flash",
    },
    "moonshot": {
        "name": "月之暗面 (Kimi)",
        "baseUrl": "https://api.moonshot.cn/v1",
        "modelName": "moonshot-v1-8k",
    },
    "deepseek": {
        "name": "DeepSeek",
        "baseUrl": "https://api.deepseek.com/v1",
        "modelName": "deepseek-chat",
    },
    "qwen": {
        "name": "通义千问 (Qwen)",
        "baseUrl": "https://dashscope.aliyuncs.com/compatible-mode/v1",
        "modelName": "qwen-plus",
    },
}


def resolve_api_key(api_key: str, api_key_encrypted: str | None, master_key: str | None) -> str:
    """优先使用已解密的 apiKey；若仅提供密文则用 Python 侧 AES 工具解密。"""
    if api_key:
        return api_key
    if api_key_encrypted:
        if not master_key:
            raise ValueError("提供了加密 API Key，但缺少 masterKey")
        from .crypto import decrypt

        return decrypt(api_key_encrypted, master_key)
    raise ValueError("尚未配置 API Key，请先在「模型配置」中填写")


def create_client(base_url: str, api_key: str, timeout: float) -> AsyncOpenAI:
    """构造统一的 OpenAI 兼容客户端。"""
    return AsyncOpenAI(
        base_url=base_url.rstrip("/"),
        api_key=api_key,
        timeout=timeout,
        max_retries=1,
    )


def flow_tool() -> dict[str, object]:
    """结构化流程生成 tool 定义。"""
    return {
        "type": "function",
        "function": {
            "name": "generate_flow",
            "description": "输出中文回复与符合 AiFlow 节点规范的可视化流程",
            "parameters": flow_tool_schema(),
        },
    }


async def chat_completion(
    base_url: str,
    api_key: str,
    model_name: str,
    messages: list[dict[str, str]],
    timeout: float = 120.0,
) -> str:
    client = create_client(base_url, api_key, timeout)
    response = await client.chat.completions.create(
        model=model_name,
        messages=messages,  # type: ignore[arg-type]
        temperature=0.2,
    )
    if not response.choices:
        raise RuntimeError("模型未返回任何候选结果")
    return response.choices[0].message.content or ""


async def chat_completion_structured(
    base_url: str,
    api_key: str,
    model_name: str,
    messages: list[dict[str, str]],
    timeout: float = 120.0,
    on_arguments: Callable[[dict], dict] | None = None,
) -> ChatResult:
    """通过 OpenAI 兼容 tool calling 强制模型按 Pydantic Schema 输出，并做校验。

    若提供商不支持 tools，抛出原始异常，由调用方降级到纯文本解析。
    """
    client = create_client(base_url, api_key, timeout)
    response = await client.chat.completions.create(
        model=model_name,
        messages=messages,  # type: ignore[arg-type]
        temperature=0.2,
        tools=[flow_tool()],
        tool_choice={"type": "function", "function": {"name": "generate_flow"}},
    )
    if not response.choices:
        raise RuntimeError("模型未返回任何候选结果")
    tool_calls = response.choices[0].message.tool_calls
    if not tool_calls:
        raise RuntimeError("模型未返回结构化工具调用")
    arguments = tool_calls[0].function.arguments
    try:
        raw = json.loads(arguments)
        if on_arguments is not None:
            raw = on_arguments(raw)
        return normalize_result(raw)
    except (json.JSONDecodeError, ValidationError, ValueError) as exc:
        raise ValueError(f"模型输出未通过 Schema 校验：{exc}") from exc


def parse_model_json(text: str) -> dict:
    """容错解析模型输出：兼容纯 JSON、```json 代码块、前后带说明文字。"""
    cleaned = text.strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned, re.IGNORECASE)
    if fence:
        cleaned = fence.group(1).strip()
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        pass
    start, end = cleaned.find("{"), cleaned.rfind("}")
    if start == -1 or end <= start:
        raise ValueError("模型未返回合法的 JSON 对象")
    return json.loads(cleaned[start : end + 1])
