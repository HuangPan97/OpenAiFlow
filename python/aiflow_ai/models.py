from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

from .schemas import ChatResult


class ProviderConfig(BaseModel):
    baseUrl: str = Field(min_length=1)
    apiKey: str = Field(default="")
    modelName: str = Field(min_length=1)
    # 可选：由 Electron 主进程透传密文，Python 侧用 masterKey 解密（与主进程解密等价）
    apiKeyEncrypted: str | None = None
    masterKey: str | None = None


class ChatMessage(BaseModel):
    role: Literal["user", "assistant", "system"]
    content: str


class ChatRequest(BaseModel):
    provider: ProviderConfig
    messages: list[ChatMessage] = Field(min_length=1)
    recording: dict[str, Any] | None = None
    currentFlow: dict[str, Any] | None = None


class ChatResponse(ChatResult):
    model: str
