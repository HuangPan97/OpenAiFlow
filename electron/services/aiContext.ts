import type {RecordingLog} from './recordingService.js';
import type {ChatMessageView, FlowEdge, FlowNode} from './workflowService.js';

/** 聊天历史窗口：保留最近 6 轮（每轮 user + assistant 各一条） */
export const MAX_HISTORY_TURNS = 6;

/**
 * 组装发给模型的上下文：
 * - 历史按轮次截断（录制日志由独立的 recording 字段传递，不依赖首条消息）；
 * - currentFlow 剥离 position（落库前由 layoutFlowVertically 统一重算坐标）。
 */
/**
 * 从用户消息中的 ```json 代码块解析录制日志。
 * 用户消息正文是录制日志的唯一真源（允许手动修改）；无代码块返回 null，
 * 有代码块但格式损坏时抛错，避免静默退回原始录制覆盖用户修改。
 */
export function parseRecordingFromMessage(message: string): RecordingLog | null {
  const match = message.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (!match) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(match[1].trim());
  } catch {
    throw new Error('消息中的录制日志 JSON 格式有误，请修正后再发送');
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as RecordingLog).steps)) {
    throw new Error('消息中的录制日志缺少 steps 字段，请修正后再发送');
  }
  return parsed as RecordingLog;
}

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
