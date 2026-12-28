import type {ChatMessageView, ChatResult, RecordingLog} from '../types/api';

/**
 * 渲染进程只通过 preload 暴露的受限 IPC 与后端通信。
 * 模型提供商的 Base URL / API Key 由主进程从 SQLite 读取并 AES-256 解密，
 * 绝不会把明文密钥传入渲染进程（满足安全规范）。
 */
export const api = () => window.aiflow.api;

/** 前端捕获聊天记录与录制上下文，用于展示状态并随消息提交给主进程 */
export function buildChatContext(history: ChatMessageView[], recording: RecordingLog | null) {
  const raw =
    recording ??
    [...history]
      .reverse()
      .find((m) => m.recordingJson)
      ?.recordingJson;
  const parsed: RecordingLog | null =
    typeof raw === 'string' ? (JSON.parse(raw) as RecordingLog) : (raw ?? null);
  return {
    turnCount: history.filter((m) => m.role === 'user').length,
    hasRecording: Boolean(parsed),
    stepCount: parsed?.steps.length ?? 0,
  };
}

/** 发送一条对话消息：聊天历史由主进程持久化并组装上下文传给 Python/FastAPI */
export async function sendChat(input: {
  workflowId: string;
  message: string;
  recording?: RecordingLog | null;
  providerId?: string;
}): Promise<ChatResult> {
  return api().aiChat({
    workflowId: input.workflowId,
    providerId: input.providerId,
    message: input.message,
    recording: input.recording,
  });
}
