export type VariableType = 'text' | 'password';
export type ChatRole = 'user' | 'assistant' | 'system';

export interface FlowNode {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: Record<string, unknown>;
}

export interface FlowEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  label?: string;
}

export interface ChatMessageView {
  id: string;
  role: ChatRole;
  content: string;
  recordingJson: string | null;
  createdAt: string;
}

export interface WorkflowDetail {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
  messages: ChatMessageView[];
}

export interface ExportedFlow {
  version: number;
  name: string;
  description: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
}

export interface WorkflowSummary {
  id: string;
  name: string;
  description: string;
  nodeCount: number;
  updatedAt: string;
}

export interface ProviderView {
  id: string;
  presetKey: string | null;
  name: string;
  baseUrl: string;
  isPreset: boolean;
  apiFormat: string;
  fullUrl: boolean;
  hasApiKey: boolean;
  apiKeyMasked: string;
}

export interface ModelView {
  id: string;
  providerId: string;
  providerName: string;
  presetKey: string | null;
  modelName: string;
  displayName: string;
  name: string;
  baseUrl: string;
  apiFormat: string;
  fullUrl: boolean;
  hasApiKey: boolean;
  apiKeyMasked: string;
}

export interface VariableView {
  id: string;
  workflowId: string | null;
  workflowName?: string;
  scope: 'global' | 'workflow';
  key: string;
  type: VariableType;
  displayValue: string;
  hasValue: boolean;
}

export interface VariableScopeList {
  global: VariableView[];
  workflow: VariableView[];
}

export interface RecordingStep {
  index: number;
  type: string;
  ts: number;
  url?: string;
  selector?: string;
  selectorType?: string;
  value?: string;
  key?: string;
  isPassword?: boolean;
  tagName?: string;
  label?: string;
  role?: string;
  name?: string;
  textPattern?: string;
}

export interface RecordingLog {
  version: number;
  startedAt: string;
  finishedAt: string;
  url: string;
  steps: RecordingStep[];
}

export interface ExecutionLog {
  nodeId: string;
  label: string;
  action: string;
  status: 'ok' | 'error';
  detail?: string;
}

export interface ExecutionRuntime {
  /** 仅本次执行的明文值，不落库，优先级最高 */
  values?: Record<string, string>;
  /** 占位符名 -> 环境变量 ID（唯一标识），明文由主进程按 ID 解密 */
  aliases?: Record<string, string>;
  /** 使用上次执行记住的密码类明文；仅主进程解密注入 */
  lastRunSecrets?: string[];
}

export interface ExecutionBindingInput {
  mode: 'value' | 'alias';
  value?: string;
  aliasId?: string;
}

export interface ExecutionBindingView {
  mode: 'value' | 'alias' | 'lastSecret';
  value?: string;
  aliasId?: string;
  displayValue?: string;
}

export interface ChatResult {
  reply: string;
  flow: { nodes: FlowNode[]; edges: FlowEdge[] } | null;
  messages: ChatMessageView[];
}

export interface IpcApi {
  workflowList(): Promise<WorkflowSummary[]>;
  workflowCreate(name?: string, description?: string): Promise<WorkflowDetail>;
  workflowExport(id: string): Promise<string | null>;
  workflowDuplicate(id: string, name: string): Promise<WorkflowDetail>;
  workflowImport(name: string, flow: ExportedFlow): Promise<WorkflowDetail>;
  workflowGet(id: string): Promise<WorkflowDetail>;
  workflowSaveFlow(id: string, nodes: FlowNode[], edges: FlowEdge[]): Promise<void>;
  workflowRename(id: string, name: string): Promise<void>;
  workflowReorder(ids: string[]): Promise<void>;
  workflowDelete(id: string): Promise<void>;
  workflowClearChat(id: string): Promise<void>;

  providerList(): Promise<{
    providers: ProviderView[];
    models: ModelView[];
    activeModelId: string | null;
  }>;
  providerUpdate(
    id: string,
    patch: {
      name?: string;
      baseUrl?: string;
      apiKey?: string;
      apiFormat?: string;
      fullUrl?: boolean;
    },
  ): Promise<ProviderView>;
  providerCreate(input: {
    name?: string;
    baseUrl: string;
    apiKey: string;
    apiFormat?: string;
    fullUrl?: boolean;
  }): Promise<ProviderView>;
  providerDelete(id: string): Promise<void>;
  modelCreate(input: { providerId: string; modelName: string; displayName?: string }): Promise<ModelView>;
  modelUpdate(id: string, patch: { modelName?: string; displayName?: string }): Promise<ModelView>;
  modelDelete(id: string): Promise<void>;
  modelSetActive(id: string): Promise<void>;
  providerTest(input: {
    baseUrl: string;
    apiKey?: string;
    modelName: string;
    fullUrl?: boolean;
    providerId?: string;
  }): Promise<{ latencyMs: number }>;
  providerModels(input: {
    baseUrl: string;
    apiKey?: string;
    fullUrl?: boolean;
    providerId?: string;
  }): Promise<string[]>;

  variableList(workflowId?: string): Promise<VariableScopeList>;
  variableUpsert(input: {
    id?: string;
    workflowId?: string | null;
    key: string;
    type: VariableType;
    value?: string;
  }): Promise<VariableView>;
  variableDelete(id: string): Promise<void>;

  recordingStart(url?: string): Promise<void>;
  recordingStop(): Promise<RecordingLog>;
  recordingStatus(): Promise<boolean>;

  executionRun(workflowId: string, runtime?: ExecutionRuntime): Promise<ExecutionLog[]>;
  executionBindingsGet(workflowId: string): Promise<Record<string, ExecutionBindingView>>;
  executionBindingsSave(
    workflowId: string,
    bindings: Record<string, ExecutionBindingInput>,
    secretKeys?: string[],
  ): Promise<void>;

  aiChat(input: {
    workflowId: string;
    modelId?: string;
    message: string;
    recording?: RecordingLog | null;
  }): Promise<ChatResult>;

  sessionList(): Promise<Array<{origin: string; updatedAt: string}>>;
  sessionClear(): Promise<void>;

  settingGet(key: string): Promise<string | null>;
  settingSet(key: string, value: string): Promise<void>;
}

export type RecordingEvent =
  | { type: 'step'; step: RecordingStep }
  | { type: 'state'; recording: boolean }
  | { type: 'error'; message: string };

export type ExecutionEvent =
  | { type: 'log'; entry: ExecutionLog }
  | { type: 'done'; entries: ExecutionLog[] }
  | { type: 'error'; message: string };

export interface RendererBridge {
  api: IpcApi;
  onRecordingEvent(listener: (event: RecordingEvent) => void): () => void;
  onExecutionEvent(listener: (event: ExecutionEvent) => void): () => void;
  onDebugLog(listener: (payload: { tag: string; text: string }) => void): () => void;
}

declare global {
  interface Window {
    aiflow: RendererBridge;
  }
}
