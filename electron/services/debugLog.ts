import {app, BrowserWindow} from 'electron';

/**
 * 仅在开发调试时输出 AI 对话日志到终端与渲染进程控制台；
 * 打包后的生产版本默认关闭（可用环境变量 AIFLOW_DEBUG_AI=1 显式开启）。
 */
export function isDebugLogEnabled(): boolean {
  return !app.isPackaged || process.env.AIFLOW_DEBUG_AI === '1';
}

export function debugLog(tag: string, payload: unknown): void {
  if (!isDebugLogEnabled()) return;
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
  console.log(`[AiFlow][${tag}]\n${text}`);
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('debug:console', { tag, text });
  }
}
