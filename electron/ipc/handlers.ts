import {app, BrowserWindow, dialog, ipcMain, screen} from 'electron';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chatWithAI} from '../services/aiService.js';
import {executeWorkflow} from '../services/executionService.js';
import {
  createModel,
  createProvider,
  deleteModel,
  deleteProvider,
  fetchProviderModels,
  listProviders,
  setActiveModel,
  testProviderConnection,
  updateModel,
  updateProvider,
} from '../services/providerService.js';
import {db} from '../context.js';
import {Setting} from '../db/entities.js';
import {recordingService} from '../services/recordingService.js';
import {clearSessions, listSessions} from '../services/sessionService.js';
import {
  applyLastRunSecrets,
  deleteVariable,
  getExecutionBindings,
  listVariables,
  saveExecutionBindings,
  upsertVariable,
} from '../services/variableService.js';
import {
  clearChatMessages,
  createWorkflow,
  deleteWorkflow,
  duplicateWorkflow,
  getWorkflowDetail,
  importWorkflow,
  listWorkflows,
  renameWorkflow,
  reorderWorkflows,
  saveFlow,
} from '../services/workflowService.js';
import type {IpcResponse} from './contract.js';

type Handler = (...args: unknown[]) => Promise<unknown>;

function register(channel: string, handler: Handler): void {
  ipcMain.handle(channel, async (_event, ...args: unknown[]): Promise<IpcResponse<unknown>> => {
    try {
      return { ok: true, data: await handler(...args) };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[ipc] ${channel} 失败:`, message);
      return { ok: false, error: message };
    }
  });
}

let echoWindow: BrowserWindow | null = null;

function broadcastRecording(event: unknown): void {
  for (const target of BrowserWindow.getAllWindows()) {
    if (!target.isDestroyed()) target.webContents.send('recording:event', event);
  }
}

/** 录制时单独打开始终置顶的回显窗，避免被 Playwright 浏览器窗口遮挡 */
async function openEchoWindow(): Promise<void> {
  if (echoWindow && !echoWindow.isDestroyed()) {
    echoWindow.show();
    return;
  }
  const workArea = screen.getPrimaryDisplay().workArea;
  echoWindow = new BrowserWindow({
    width: 430,
    height: 560,
    x: workArea.x + workArea.width - 450,
    y: workArea.y + 60,
    alwaysOnTop: true,
    title: 'AiFlow · 录制操作回显',
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: join(fileURLToPath(new URL('../preload.js', import.meta.url))),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  echoWindow.on('closed', () => {
    echoWindow = null;
  });
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    await echoWindow.loadURL(`${devUrl}?echo=1`);
  } else {
    await echoWindow.loadFile(join(app.getAppPath(), 'dist', 'index.html'), { query: { echo: '1' } });
  }
}

function closeEchoWindow(): void {
  if (echoWindow && !echoWindow.isDestroyed()) echoWindow.close();
  echoWindow = null;
}

export function registerIpcHandlers(): void {
  // 工作流
  register('workflow:list', () => listWorkflows());
  register('workflow:create', (name, description) =>
    createWorkflow(
      typeof name === 'string' ? name : undefined,
      typeof description === 'string' ? description : undefined,
    ),
  );
  register('workflow:export', async (id) => {
    const detail = await getWorkflowDetail(String(id));
    const result = await dialog.showSaveDialog({
      defaultPath: `${detail.name.replace(/[\\/:*?"<>|]/g, '_')}.json`,
      filters: [{ name: 'JSON 流程文件', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) return null;
    const payload = {
      version: 1,
      name: detail.name,
      description: detail.description,
      nodes: detail.nodes,
      edges: detail.edges,
    };
    await writeFile(result.filePath, JSON.stringify(payload, null, 2), 'utf8');
    return result.filePath;
  });
  register('workflow:duplicate', (id, name) => duplicateWorkflow(String(id), String(name)));
  register('workflow:import', (name, flow) => importWorkflow(String(name), flow as never));
  register('workflow:get', (id) => getWorkflowDetail(String(id)));
  register('workflow:saveFlow', async (id, nodes, edges) =>
    saveFlow(String(id), nodes as never[], edges as never[]),
  );
  register('workflow:rename', (id, name) => renameWorkflow(String(id), String(name)));
  register('workflow:reorder', (ids) => reorderWorkflows(Array.isArray(ids) ? ids.map(String) : []));
  register('workflow:delete', (id) => deleteWorkflow(String(id)));
  register('workflow:clearChat', (id) => clearChatMessages(String(id)));

  // 渠道商与模型（密钥仅在主进程解密）
  register('provider:list', () => listProviders());
  register('provider:update', (id, patch) => updateProvider(String(id), patch as never));
  register('provider:create', (input) => createProvider(input as never));
  register('provider:delete', (id) => deleteProvider(String(id)));
  register('model:create', (input) => createModel(input as never));
  register('model:update', (id, patch) => updateModel(String(id), patch as never));
  register('model:delete', (id) => deleteModel(String(id)));
  register('model:setActive', (id) => setActiveModel(String(id)));
  register('provider:test', (input) => testProviderConnection(input as never));
  register('provider:models', (input) => fetchProviderModels(input as never));

  // 环境变量
  register('variable:list', (workflowId) =>
    listVariables(typeof workflowId === 'string' ? workflowId : undefined),
  );
  register('variable:upsert', (input) => upsertVariable(input as never));
  register('variable:delete', (id) => deleteVariable(String(id)));

  // Playwright 录制
  register('recording:start', async (url) => {
    recordingService.removeAllListeners('step');
    recordingService.on('step', (step) => broadcastRecording({ type: 'step', step }));
    await openEchoWindow();
    await recordingService.start(typeof url === 'string' ? url : undefined);
    broadcastRecording({ type: 'state', recording: true });
  });
  register('recording:stop', async () => {
    const log = await recordingService.stop();
    broadcastRecording({ type: 'state', recording: false });
    closeEchoWindow();
    return log;
  });
  register('recording:status', async () => recordingService.isRecording);

  // 流程执行
  register('execution:run', async (workflowId, runtime) =>
    executeWorkflow(
      String(workflowId),
      (entry) => {
        for (const target of BrowserWindow.getAllWindows()) {
          if (!target.isDestroyed()) target.webContents.send('execution:event', { type: 'log', entry });
        }
      },
      await applyLastRunSecrets(String(workflowId), runtime as never),
    ),
  );
  register('execution:bindingsGet', (workflowId) => getExecutionBindings(String(workflowId)));
  register('execution:bindingsSave', (workflowId, bindings, secretKeys) =>
    saveExecutionBindings(
      String(workflowId),
      (bindings ?? {}) as never,
      Array.isArray(secretKeys) ? secretKeys.map(String) : [],
    ),
  );

  // AI 对话
  register('ai:chat', (input) => chatWithAI(input as never));

  // 站点登录会话
  register('session:list', () => listSessions());
  register('session:clear', () => clearSessions());

  // 全局设置
  register('setting:get', async (key) => {
    const row = await db().getRepository(Setting).findOneBy({ key: String(key) });
    return row?.value ?? null;
  });
  register('setting:set', async (key, value) => {
    await db().getRepository(Setting).save({ key: String(key), value: String(value) });
  });
}
