"""AiFlow 节点与流程的结构化定义（Pydantic）。

这里是节点类型与字段的单一来源：
- 按节点 type 拆分为专属模型，browserAction 再按 action 拆分为判别联合；
- 用于生成 AI tool calling 的 JSON Schema 与输出校验；
- schema_prompt() 由类自动派生字段规范，避免手写提示词与代码不同步。
"""

from __future__ import annotations

from typing import Annotated, Literal, Union

from pydantic import BaseModel, ConfigDict, Field, model_validator

NodeType = Literal["start", "browserAction", "wait", "condition", "end"]
ActionType = Literal["navigate", "click", "fill", "select", "press", "screenshot"]
ConditionType = Literal["loggedIn", "expression"]


class BaseNodeData(BaseModel):
    model_config = ConfigDict(extra="forbid")
    label: str = ""


class StartData(BaseNodeData):
    pass


class EndData(BaseNodeData):
    pass


class WaitData(BaseNodeData):
    timeoutMs: int = Field(default=500, ge=0, description="固定等待时长（毫秒），不得低于 500；导出/下载相关等待不得低于 2000")


class LocatorData(BaseNodeData):
    """语义化定位优先，其余字段作为兜底。"""

    role: str | None = Field(default=None, description="ARIA 角色，如 textbox / button / link")
    ariaName: str | None = Field(default=None, description="可访问名称，配合 role 使用")
    selector: str | None = Field(default=None, description="CSS 或 XPath 选择器，兜底定位")
    selectorType: Literal["css", "xpath"] | None = None
    name: str | None = Field(default=None, description="元素 name 属性，稳定兜底")
    textPattern: str | None = Field(
        default=None,
        description="动态文本（如日期/时间范围）的正则匹配模式，执行时按模式匹配而非精确文本",
    )


class NavigateData(BaseNodeData):
    action: Literal["navigate"]
    url: str = Field(min_length=1, description="目标网址")


class ClickData(LocatorData):
    action: Literal["click"]
    waitMs: int | None = Field(default=None, ge=0, description="点击后额外等待毫秒")


class FillData(LocatorData):
    action: Literal["fill"]
    value: str = Field(description="填入值的变量占位符 {{变量名}}，必须写占位符，不要写明文")
    variableKey: str | None = Field(
        default=None,
        description="AI 生成的语义变量名（英文大写下划线，如 USERNAME / PASSWORD / SEARCH_KEYWORD），主进程直接使用并在当前流程内去重",
    )
    isPassword: bool | None = Field(default=None, description="录制时该输入框是否为密码框")


class SelectData(LocatorData):
    action: Literal["select"]
    value: str = Field(description="选择值的变量占位符 {{变量名}}，必须写占位符，不要写明文")
    variableKey: str | None = Field(
        default=None,
        description="AI 生成的语义变量名（英文大写下划线，如 ROLE / CITY / SORT_ORDER），主进程直接使用并在当前流程内去重",
    )


class PressData(BaseNodeData):
    action: Literal["press"]
    key: str = Field(default="Enter", description="按键名，如 Enter")


class ScreenshotData(BaseNodeData):
    action: Literal["screenshot"]


class ConditionData(BaseNodeData):
    """分支判断：内置登录态判断（loggedIn）与通用文本/变量表达式（expression）。"""

    conditionType: ConditionType = "loggedIn"
    # loggedIn：访问该业务页未跳转登录页且无密码框时为 true；留空则取流程首个业务 navigate
    probeUrl: str | None = None
    # expression：如 "{{ROLE}} == 'admin'" / "contains({{TEXT}}, '成功')"
    expression: str | None = None
    # 内置登录态判断的可读语句，便于画布回显
    statement: str | None = None


BrowserActionData = Annotated[
    Union[NavigateData, ClickData, FillData, SelectData, PressData, ScreenshotData],
    Field(discriminator="action"),
]


class NodeBase(BaseModel):
    """坐标无需模型输出，画布生成后统一竖向居中排布。"""

    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1)


class StartNode(NodeBase):
    type: Literal["start"]
    data: StartData = Field(default_factory=StartData)


class BrowserActionNode(NodeBase):
    type: Literal["browserAction"]
    data: BrowserActionData


class WaitNode(NodeBase):
    type: Literal["wait"]
    data: WaitData = Field(default_factory=WaitData)


class ConditionNode(NodeBase):
    type: Literal["condition"]
    data: ConditionData = Field(default_factory=ConditionData)


class EndNode(NodeBase):
    type: Literal["end"]
    data: EndData = Field(default_factory=EndData)


FlowNode = Annotated[
    Union[StartNode, BrowserActionNode, WaitNode, ConditionNode, EndNode],
    Field(discriminator="type"),
]


class FlowEdge(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1)
    source: str = Field(min_length=1)
    target: str = Field(min_length=1)
    sourceHandle: str | None = None
    targetHandle: str | None = None
    label: str | None = None


class FlowPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    nodes: list[FlowNode] = Field(default_factory=list)
    edges: list[FlowEdge] = Field(default_factory=list)

    @model_validator(mode="after")
    def drop_invalid_edges(self) -> FlowPayload:
        """过滤指向不存在节点的连线，防止模型偶发产生悬空边。"""
        ids = {node.id for node in self.nodes}
        self.edges = [e for e in self.edges if e.source in ids and e.target in ids]
        return self


class ChatResult(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reply: str
    flow: FlowPayload | None = None


ACTION_DATA_CLASSES: dict[str, type[BaseModel]] = {
    "navigate": NavigateData,
    "click": ClickData,
    "fill": FillData,
    "select": SelectData,
    "press": PressData,
    "screenshot": ScreenshotData,
}
NODE_DATA_CLASSES: dict[str, type[BaseModel]] = {
    "start": StartData,
    "end": EndData,
    "wait": WaitData,
    "browserAction": ClickData,  # 仅用于取公共属性，具体字段按 action 过滤
}


def flow_tool_schema() -> dict[str, object]:
    """供 OpenAI 兼容 tool calling 使用的扁平参数 Schema。

    许多兼容端点对判别联合（oneOf/$defs）支持不佳，会漏填联合分支里的可选字段，
    因此给模型的 Schema 保持扁平，仍由 normalize_result + 判别联合做严格校验。
    """
    data_props: dict[str, object] = {}
    for cls in (
        BaseNodeData, WaitData, ConditionData, NavigateData, ClickData,
        FillData, SelectData, PressData, ScreenshotData,
    ):
        props = cls.model_json_schema().get("properties", {})
        for name, prop in props.items():
            if name != "action":
                data_props[name] = prop
    data_props["action"] = {
        "type": "string",
        "enum": list(ActionType.__args__),
        "description": "browserAction 节点必填；决定 data 的其余字段",
    }
    if isinstance(data_props.get("url"), dict):
        data_props["url"].pop("minLength", None)
        data_props["url"]["type"] = ["string", "null"]
        data_props["url"]["description"] = "action='navigate' 时必填非空目标网址；其他 action 填 null"
    if isinstance(data_props.get("value"), dict):
        data_props["value"]["type"] = ["string", "null"]
        data_props["value"]["description"] = "action='fill'/'select' 时必填 {{变量名}} 占位符；其他 action 填 null"
    return {
        "type": "object",
        "additionalProperties": False,
        "required": ["reply", "flow"],
        "properties": {
            "reply": {"type": "string", "description": "1~3 句中文改动说明"},
            "flow": {
                "type": "object",
                "additionalProperties": False,
                "required": ["nodes", "edges"],
                "properties": {
                    "nodes": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "additionalProperties": False,
                            "required": ["id", "type", "data"],
                            "properties": {
                                "id": {"type": "string"},
                                "type": {"type": "string", "enum": list(NodeType.__args__)},
                                "data": {
                                    "type": "object",
                                    "additionalProperties": False,
                                    "required": ["label", "action", "url", "value"],
                                    "properties": data_props,
                                },
                            },
                        },
                    },
                    "edges": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "additionalProperties": False,
                            "required": ["id", "source", "target"],
                            "properties": {
                                "id": {"type": "string"},
                                "source": {"type": "string"},
                                "target": {"type": "string"},
                                "sourceHandle": {"type": ["string", "null"]},
                                "targetHandle": {"type": ["string", "null"]},
                                "label": {"type": ["string", "null"]},
                            },
                        },
                    },
                },
            },
        },
    }


def normalize_result(raw: object) -> ChatResult:
    """按节点类型/动作裁剪模型输出中的无关字段，再经判别联合严格校验。"""
    if isinstance(raw, str):
        import json
        raw = json.loads(raw)
    if not isinstance(raw, dict):
        raise ValueError("模型输出不是 JSON 对象")
    flow = raw.get("flow")
    if isinstance(flow, dict):
        for node in flow.get("nodes") or []:
            if not isinstance(node, dict):
                continue
            data = node.get("data")
            if not isinstance(data, dict):
                continue
            node_type = node.get("type")
            if node_type == "browserAction":
                # 兼容端点偶发漏填 action：依据已有字段确定性推断，避免 Field required 失败
                if not data.get("action"):
                    if data.get("url"):
                        data["action"] = "navigate"
                    elif "value" in data or "isPassword" in data:
                        data["action"] = "fill"
                    elif data.get("key"):
                        data["action"] = "press"
                cls = ACTION_DATA_CLASSES.get(data.get("action"))
            else:
                cls = {"start": StartData, "end": EndData, "wait": WaitData, "condition": ConditionData}.get(node_type)
            allowed = set(cls.model_fields.keys()) if cls else set()
            node["data"] = {k: v for k, v in data.items() if k in allowed and v is not None}
    return ChatResult.model_validate(raw)


def schema_prompt() -> str:
    """由 Pydantic 类派生字段规范文本，避免手写提示词与代码漂移。"""
    node_types = list(NodeType.__args__)
    actions = list(ActionType.__args__)
    action_fields = {
        "navigate": list(NavigateData.model_fields.keys()),
        "click": list(ClickData.model_fields.keys()),
        "fill": list(FillData.model_fields.keys()),
        "select": list(SelectData.model_fields.keys()),
        "press": list(PressData.model_fields.keys()),
        "screenshot": list(ScreenshotData.model_fields.keys()),
    }
    lines = [
        "节点类型（type）仅允许：" + "、".join(node_types) + "。",
        "browserAction 的 action 仅允许：" + "、".join(actions) + "。",
        "wait 节点 data 字段：" + "、".join(WaitData.model_fields.keys())
        + "（默认 timeoutMs=500，所有 wait 节点不得低于 500；导出/下载相关等待不得低于 2000）。",
        "condition 分支节点 data 字段：" + "、".join(ConditionData.model_fields.keys())
        + "；conditionType='loggedIn' 为内置登录态判断（访问 probeUrl 未跳转登录页且无密码框为 true），"
          "conditionType='expression' 为文本/变量表达式；两条出边 sourceHandle 分别为 'true' 和 'false'。",
        "各 action 的 data 字段（均含 label）：",
    ]
    for action, fields in action_fields.items():
        lines.append(f"- {action}：{'、'.join(fields)}")
    lines.append(
        "必填约束：所有节点 data 必须包含 label；browserAction 节点 data 必须包含 action；"
        "action='navigate' 必须包含非空 url；action='fill' 与 action='select' 必须包含非空 value（{{变量名}} 占位符）；"
        "缺失任一必填字段都会触发 Field required 校验失败。"
    )
    lines.append("严禁输出上述之外的节点类型、action 或 data 字段；完整结构由工具参数 Schema 约束。")
    return "\n".join(lines)
