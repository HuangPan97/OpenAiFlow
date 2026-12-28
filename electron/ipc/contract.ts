import type {ExportedFlow, FlowEdge, FlowNode, WorkflowDetail} from '../services/workflowService.js';
import type {ModelView, ProviderView} from '../services/providerService.js';
import type {VariableScopeList} from '../services/variableService.js';
import type {RecordingLog, RecordingStep} from '../services/recordingService.js';
import type {ExecutionLog, ExecutionRuntime} from '../services/executionService.js';
import type {ExecutionBindingInput, ExecutionBindingView} from '../services/variableService.js';
import type {ChatResult} from '../services/aiService.js';
import type {VariableType} from '../db/entities.js';

export interface IpcResponse<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

export interface IpcApi {
  workflowList(): Promise<Array<{ id: string; name: string; description: string; nodeCount: number; updatedAt: string }>>;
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
  }): Promise<unknown>;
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
