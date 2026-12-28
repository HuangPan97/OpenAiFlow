import type {Edge, Node} from '@xyflow/react';
import type {FlowEdge, FlowNode, RecordingLog} from '../types/api';

export interface NodePreset {
  type: string;
  label: string;
  description: string;
  color: string;
  defaultData: Record<string, unknown>;
}

export const BROWSER_ACTIONS = [
  'navigate',
  'click',
  'fill',
  'select',
  'press',
  'screenshot',
] as const;

export const NODE_PRESETS: NodePreset[] = [
  {
    type: 'start',
    label: '开始',
    description: '流程起点',
    color: '#10b981',
    defaultData: { label: '开始' },
  },
  {
    type: 'browserAction',
    label: '浏览器动作',
    description: '导航 / 点击 / 输入 / 选择 / 按键 / 截图',
    color: '#3b82f6',
    defaultData: { label: '浏览器动作', action: 'click', role: '', ariaName: '', selector: '' },
  },
  {
    type: 'wait',
    label: '等待',
    description: '等待指定时长（毫秒）',
    color: '#eab308',
    defaultData: { label: '等待', timeoutMs: 300 },
  },
  {
    type: 'condition',
    label: '分支判断',
    description: '内置登录态判断 / 表达式条件',
    color: '#a855f7',
    defaultData: {
      label: '分支判断',
      conditionType: 'loggedIn',
      probeUrl: '',
      expression: '',
      statement: '已登录则走 true 分支（跳过登录段）',
    },
  },
  {
    type: 'end',
    label: '结束',
    description: '流程终点',
    color: '#64748b',
    defaultData: { label: '结束' },
  },
];

export const NODE_COLORS: Record<string, string> = Object.fromEntries(
  NODE_PRESETS.map((p) => [p.type, p.color]),
);

export function toReactFlowNodes(nodes: FlowNode[]): Node[] {
  return nodes.map((n) => ({
    id: n.id,
    type: 'aiflow',
    position: n.position,
    data: { ...n.data, nodeType: n.type },
  }));
}

export function toReactFlowEdges(edges: FlowEdge[]): Edge[] {
  return edges.map((e) => ({
    id: e.id,
    type: 'smoothstep',
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle ?? undefined,
    targetHandle: e.targetHandle ?? undefined,
    label: e.label,
  }));
}

export function fromReactFlow(nodes: Node[], edges: Edge[]): { nodes: FlowNode[]; edges: FlowEdge[] } {
  return {
    nodes: nodes.map((n) => {
      const { nodeType, ...data } = (n.data ?? {}) as Record<string, unknown>;
      return {
        id: n.id,
        type: String(nodeType ?? n.type ?? 'browserAction'),
        position: n.position,
        data,
      };
    }),
    edges: edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle ?? null,
      targetHandle: e.targetHandle ?? null,
      label: typeof e.label === 'string' ? e.label : undefined,
    })),
  };
}

/** 录制结束后：把结构化日志作为上下文自动填充到聊天框，附带系统提示词 */
export function buildRecordingPrompt(log: RecordingLog): string {
  const systemHint =
    '系统提示词：请根据以下 Playwright 录制日志，按顺序输出符合 React Flow 规范的流程节点 JSON；涉及密码时使用 {{变量名}} 引用环境变量，不要写出明文。';
  return `${systemHint}\n\n\`\`\`json\n${JSON.stringify(log, null, 2)}\n\`\`\`\n\n请生成可视化流程节点。`;
}
