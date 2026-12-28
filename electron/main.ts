import './env.js';
import {app, BrowserWindow, shell} from 'electron';
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {initContext} from './context.js';
import {registerIpcHandlers} from './ipc/handlers.js';
import {deleteMasterKey} from './security/keyring.js';
import {pythonService} from './services/pythonService.js';
import {recordingService} from './services/recordingService.js';

let mainWindow: BrowserWindow | null = null;

function reportStartupError(err: unknown): void {
  const text = err instanceof Error ? (err.stack ?? err.message) : String(err);
  console.error('[aiflow] 启动失败:', text);
  try {
    const dir = app.getPath('userData');
    mkdirSync(dir, {recursive: true});
    writeFileSync(join(dir, 'startup-error.log'), text);
  } catch {
    // 忽略日志写入失败
  }
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 720,
    title: 'AiFlow · 本地自动化流程编排',
    backgroundColor: '#0f172a',
    webPreferences: {
      preload: join(fileURLToPath(new URL('.', import.meta.url)), 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(join(app.getAppPath(), 'dist', 'index.html'));
  }
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });
  return win;
}

// NSIS 卸载器在安装目录被删除前调用，仅清理该安装对应的系统钥匙串主密钥
if (process.argv.includes('--uninstall-cleanup')) {
  void app.whenReady().then(async () => {
    try {
      await deleteMasterKey(app.getPath('userData'));
    } catch {
      // 清理失败不应阻塞卸载
    }
    app.exit(0);
  });
} else {
  app.whenReady().then(async () => {
    if (app.isPackaged) {
      process.env.AIFLOW_PYTHON_DIR = join(process.resourcesPath, 'python');
    }
    await initContext(app.getPath('userData'));
    mainWindow = createWindow();
    registerIpcHandlers();
    // 后台预热 Python AI 服务；若 Python 运行时缺失也不阻塞窗口启动
    void pythonService.ensureStarted().catch((err) => console.error('[aiflow] Python 服务预热失败:', err));

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow();
    });
  }).catch(reportStartupError);
}

app.on('before-quit', () => {
  if (recordingService.isRecording) void recordingService.stop().catch(() => {});
  pythonService.stop();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
