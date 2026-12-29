"""AI 系统提示词：业务规则与行为约束（节点类型/字段规范由 schemas.py 自动生成）。

提示词正文放在同目录 system_prompt.md，模块加载时读取一次并缓存。
"""

from pathlib import Path

SYSTEM_PROMPT = Path(__file__).with_name("system_prompt.md").read_text(encoding="utf-8").strip()
