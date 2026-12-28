import {contextBridge, ipcRenderer} from 'electron';
import type {ExecutionEvent, IpcApi, IpcResponse, RecordingEvent, RendererBridge} from './ipc/contract.js';

async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  const res = (await ipcRenderer.invoke(channel, ...args)) as IpcResponse<T>;
  if (!res.ok) throw new Error(res.error ?? '主进程调用失败');
  return res.data as T;
}

const api: IpcApi = {
  workflowList: () => invoke('workflow:list'),
  workflowCreate: (name) => invoke('workflow:create', name),
  workflowExport: (id) => invoke('workflow:export', id),
  workflowDuplicate: (id, name) => invoke('workflow:duplicate', id, name),
  workflowImport: (name, flow) => invoke('workflow:import', name, flow),
  workflowGet: (id) => invoke('workflow:get', id),
  workflowSaveFlow: (id, nodes, edges) => invoke('workflow:saveFlow', id, nodes, edges),
  workflowRename: (id, name) => invoke('workflow:rename', id, name),
  workflowReorder: (ids) => invoke('workflow:reorder', ids),
  workflowDelete: (id) => invoke('workflow:delete', id),
  workflowClearChat: (id) => invoke('workflow:clearChat', id),

  providerList: () => invoke('provider:list'),
  providerUpdate: (id, patch) => invoke('provider:update', id, patch),
  providerCreate: (input) => invoke('provider:create', input),
  providerDelete: (id) => invoke('provider:delete', id),
  modelCreate: (input) => invoke('model:create', input),
  modelUpdate: (id, patch) => invoke('model:update', id, patch),
  modelDelete: (id) => invoke('model:delete', id),
  modelSetActive: (id) => invoke('model:setActive', id),
  providerTest: (input) => invoke('provider:test', input),
  providerModels: (input) => invoke('provider:models', input),

  variableList: (workflowId) => invoke('variable:list', workflowId),
  variableUpsert: (input) => invoke('variable:upsert', input),
  variableDelete: (id) => invoke('variable:delete', id),

  recordingStart: (url) => invoke('recording:start', url),
  recordingStop: () => invoke('recording:stop'),
  recordingStatus: () => invoke('recording:status'),

  executionRun: (workflowId, runtime) => invoke('execution:run', workflowId, runtime),
  executionBindingsGet: (workflowId) => invoke('execution:bindingsGet', workflowId),
  executionBindingsSave: (workflowId, bindings, secretKeys) =>
    invoke('execution:bindingsSave', workflowId, bindings, secretKeys),

  aiChat: (input) => invoke('ai:chat', input),

  sessionList: () => invoke('session:list'),
  sessionClear: () => invoke('session:clear'),
  settingGet: (key) => invoke('setting:get', key),
  settingSet: (key, value) => invoke('setting:set', key, value),
};

const bridge: RendererBridge = {
  api,
  onRecordingEvent(listener) {
    const handler = (_event: Electron.IpcRendererEvent, payload: RecordingEvent) => listener(payload);
    ipcRenderer.on('recording:event', handler);
    return () => ipcRenderer.removeListener('recording:event', handler);
  },
  onExecutionEvent(listener) {
    const handler = (_event: Electron.IpcRendererEvent, payload: ExecutionEvent) => listener(payload);
    ipcRenderer.on('execution:event', handler);
    return () => ipcRenderer.removeListener('execution:event', handler);
  },
  onDebugLog(listener) {
    const handler = (_event: Electron.IpcRendererEvent, payload: { tag: string; text: string }) => listener(payload);
    ipcRenderer.on('debug:console', handler);
    return () => ipcRenderer.removeListener('debug:console', handler);
  },
};

contextBridge.exposeInMainWorld('aiflow', bridge);
