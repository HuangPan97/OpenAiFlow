import {maskSecret} from '../security/mask.js';
import {buildAiChatContext, parseRecordingFromMessage} from './aiContext.js';
import {debugLog} from './debugLog.js';
import {getDecryptedProvider} from './providerService.js';
import {applyExtractedVariables} from './variableService.js';
import {pythonService} from './pythonService.js';
import {
    appendChatMessage,
    type ChatMessageView,
    dedupeConsecutiveClickNodes,
    type FlowEdge,
    type FlowNode,
    getWorkflowDetail,
    layoutFlowVertically,
    saveFlow,
} from './workflowService.js';
export interface ChatResult {
  reply: string;
  flow: { nodes: FlowNode[]; edges: FlowEdge[] } | null;
  messages: ChatMessageView[];
}

/**
 * 多轮 AI 对话：
 * 1. 录制日志由用户消息中的 JSON 代码块解析（用户可编辑），并持久化到 ChatMessages；
 * 2. 由主进程解密 API Key 后调用本地 Python/FastAPI 服务（密钥绝不经渲染进程）；
 * 3. 解析流程 JSON，落库并返回给前端重绘画布。
 */
export async function chatWithAI(input: {
  workflowId: string;
  modelId?: string;
  message: string;
}): Promise<ChatResult> {
  const provider = await getDecryptedProvider(input.modelId);
  // OpenAI SDK 会自动追加 /chat/completions；完整 URL 模式下去掉该后缀避免重复拼接
  const requestBaseUrl = provider.fullUrl
    ? provider.baseUrl.replace(/\/chat\/completions\/?$/i, '')
    : provider.baseUrl;
  const baseUrl = await pythonService.ensureStarted();

  const recordingFromMessage = parseRecordingFromMessage(input.message);
  const recordingJson = recordingFromMessage ? JSON.stringify(recordingFromMessage) : null;
  await appendChatMessage(input.workflowId, 'user', input.message, recordingJson);

  const latest = await getWorkflowDetail(input.workflowId);
  const recordingContext =
    recordingJson ??
    [...latest.messages].reverse().find((m) => m.recordingJson)?.recordingJson ??
    null;

  const context = buildAiChatContext({
    messages: latest.messages,
    nodes: latest.nodes,
    edges: latest.edges,
  });
  const requestBody = {
    provider: {
      baseUrl: requestBaseUrl,
      apiKey: maskSecret(provider.apiKey),
      modelName: provider.modelName,
    },
    messages: context.messages,
    recording: recordingContext ? JSON.parse(recordingContext) : null,
    currentFlow: context.currentFlow,
  };
  debugLog('AI 请求输入', requestBody);

  const response = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...requestBody,
      provider: { ...requestBody.provider, apiKey: provider.apiKey },
    }),
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { detail?: string };
    debugLog('AI 请求失败', { status: response.status, detail: body.detail ?? response.statusText });
    await appendChatMessage(input.workflowId, 'assistant', `调用失败：${body.detail ?? response.statusText}`);
    throw new Error(body.detail ?? `AI 服务请求失败 (${response.status})`);
  }

  const data = (await response.json()) as {
    reply: string;
    flow: { nodes: FlowNode[]; edges: FlowEdge[] } | null;
  };
  debugLog('AI 返回输出', data);
  const nodes = data.flow?.nodes ?? [];
  const edges = data.flow?.edges ?? [];
  if (nodes.length > 1 && edges.length < nodes.length - 1) {
    await appendChatMessage(input.workflowId, 'assistant', `生成失败：模型返回的流程不完整（${nodes.length} 个节点、${edges.length} 条连线），未保存，请重试。`);
    throw new Error('模型返回的流程不完整（节点与连线缺失），未保存，请重试或换用其他模型');
  }
  await appendChatMessage(input.workflowId, 'assistant', data.reply);
  let savedFlow: { nodes: FlowNode[]; edges: FlowEdge[] } | null = null;
  if (data.flow) {
    const recordingSteps = recordingContext
      ? ((JSON.parse(recordingContext) as { steps?: unknown[] }).steps ?? [])
      : [];
    const deduped = dedupeConsecutiveClickNodes(nodes, edges);
    const materialized = await applyExtractedVariables(
      input.workflowId,
      deduped.nodes,
      recordingSteps as Parameters<typeof applyExtractedVariables>[2],
      latest.nodes,
    );
    // 与前端「格式化」使用同一套竖向分层 + 分支泳道坐标，落库后重开流程也保持一致
    const laidOut = layoutFlowVertically(materialized, deduped.edges);
    await saveFlow(input.workflowId, laidOut, deduped.edges);
    savedFlow = { nodes: laidOut, edges: deduped.edges };
  }
  const final = await getWorkflowDetail(input.workflowId);
  return { reply: data.reply, flow: savedFlow, messages: final.messages };
}

export async function getPresetList(): Promise<unknown> {
  const baseUrl = await pythonService.ensureStarted();
  const res = await fetch(`${baseUrl}/api/presets`);
  return res.json();
}
