import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {chromium} from 'playwright';

type LaunchOptions = Parameters<typeof chromium.launch>[0];

const WIN_CHROME_PATHS = [
  join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
];
const WIN_EDGE_PATHS = [
  join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
];

function systemChannels(): Array<'chrome' | 'msedge'> {
  // 便于调试/强制回退：AIFLOW_BROWSER_CHANNEL=chrome|msedge|chromium
  const override = process.env.AIFLOW_BROWSER_CHANNEL;
  if (override === 'chromium') return [];
  if (override === 'chrome' || override === 'msedge') return [override];
  if (process.platform === 'win32') {
    const found: Array<'chrome' | 'msedge'> = [];
    if (WIN_CHROME_PATHS.some(existsSync)) found.push('chrome');
    if (WIN_EDGE_PATHS.some(existsSync)) found.push('msedge');
    return found;
  }
  return ['chrome', 'msedge'];
}

function shortError(err: unknown): string {
  return err instanceof Error ? err.message.split('\n')[0] : String(err);
}

/**
 * 优先复用系统已安装的 Chrome / Edge，均不可用时回退到 Playwright 管理的 Chromium。
 * 通过 channel 启动会使用 Playwright 的临时独立 userDataDir，不会污染用户日常浏览器配置。
 */
export async function launchBrowser(options: LaunchOptions = {}): Promise<Awaited<ReturnType<typeof chromium.launch>>> {
  const errors: string[] = [];
  for (const channel of systemChannels()) {
    try {
      return await chromium.launch({ ...options, channel });
    } catch (err) {
      errors.push(`${channel}: ${shortError(err)}`);
    }
  }
  try {
    return await chromium.launch(options);
  } catch (err) {
    const detail = [...errors, `chromium: ${shortError(err)}`].join('；');
    throw new Error(
      `无法启动浏览器（${detail}）。请安装 Google Chrome 或 Microsoft Edge，` +
        '或运行 `npx playwright install chromium` 安装 Playwright 浏览器。',
    );
  }
}
