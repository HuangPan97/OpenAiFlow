"""与 electron/security/crypto.ts 完全互通的 AES-256-GCM 工具。

密文格式：v1.<iv_b64>.<tag_b64>.<ciphertext_b64>
AAD 固定为 b"aiflow:v1"，IV 12 字节，GCM Tag 16 字节。
"""

from __future__ import annotations

import base64
import os
import re

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

_AAD = b"aiflow:v1"
_IV_LENGTH = 12
_TAG_LENGTH = 16


def _b64encode(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def _b64decode(text: str) -> bytes:
    return base64.b64decode(text.encode("ascii"), validate=True)


def encrypt(plaintext: str, key_hex: str) -> str:
    """使用 32 字节十六进制密钥加密字符串。"""
    key = bytes.fromhex(key_hex)
    if len(key) != 32:
        raise ValueError("AES-256 密钥必须为 32 字节")
    iv = os.urandom(_IV_LENGTH)
    combined = AESGCM(key).encrypt(iv, plaintext.encode("utf-8"), _AAD)
    cipher, tag = combined[:-_TAG_LENGTH], combined[-_TAG_LENGTH:]
    return f"v1.{_b64encode(iv)}.{_b64encode(tag)}.{_b64encode(cipher)}"


def decrypt(payload: str, key_hex: str) -> str:
    """解密 encrypt() 生成的密文；篡改检测失败会抛出 InvalidTag。"""
    key = bytes.fromhex(key_hex)
    if len(key) != 32:
        raise ValueError("AES-256 密钥必须为 32 字节")
    parts = payload.split(".")
    if len(parts) != 4 or parts[0] != "v1":
        raise ValueError("密文格式非法")
    iv, tag, cipher = _b64decode(parts[1]), _b64decode(parts[2]), _b64decode(parts[3])
    if len(iv) != _IV_LENGTH or len(tag) != _TAG_LENGTH:
        raise ValueError("密文长度非法")
    plain = AESGCM(key).decrypt(iv, cipher + tag, _AAD)
    return plain.decode("utf-8")


def mask_secret(value: str | None) -> str:
    """脱敏展示，例如 sk-1234567890abcd -> sk-****abcd。"""
    if not value:
        return ""
    text = value.strip()
    if len(text) <= 8:
        return "****"
    match = re.match(r"^(sk-(?:ant-|proj-)?|pk-|api-|key-|token-|ghp_|gho_|AKIA)", text)
    prefix = text[: min(len(match.group(0)), 8)] if match else ""
    return f"{prefix}****{text[-4:]}"
