import type {ChatMessageView, FlowEdge, FlowNode} from './workflowService.js';

/** 聊天历史窗口：保留最近 6 轮（每轮 user + assistant 各一条） */
export const MAX_HISTORY_TURNS = 6;

/**
 * 组装发给模型的上下文：
 * - 历史按轮次截断（录制日志由独立的 recording 字段传递，不依赖首条消息）；
 * - currentFlow 剥离 position（落库前由 layoutFlowVertically 统一重算坐标）。
 */
export function buildAiChatContext(input: {
  messages: ChatMessageView[];
  nodes: FlowNode[];
  edges: FlowEdge[];
}): {
  messages: Array<{ role: ChatMessageView['role']; content: string }>;
  currentFlow: { nodes: Array<Omit<FlowNode, 'position'>>; edges: FlowEdge[] };
} {
  return {
    messages: input.messages.slice(-MAX_HISTORY_TURNS * 2).map((m) => ({ role: m.role, content: m.content })),
    currentFlow: {
      nodes: input.nodes.map(({ position: _position, ...rest }) => rest),
      edges: input.edges,
    },
  };
}
