import {existsSync} from 'node:fs';
import {mkdir} from 'node:fs/promises';
import {basename, extname, join} from 'node:path';
import type {Page} from 'playwright';

async function getDownloadsDir(): Promise<string> {
  try {
    // 动态导入，保证在 ELECTRON_RUN_AS_NODE 的测试环境下模块加载不报错
    const electron = (await import('electron')) as unknown as {
      app?: { isReady(): boolean; getPath(name: string): string };
    };
    if (electron.app?.isReady?.()) return electron.app.getPath('downloads');
  } catch {
    // 测试环境退化到系统默认下载目录
  }
  const home = process.env.USERPROFILE || process.env.HOME || '';
  return join(home, 'Downloads');
}

/**
 * Playwright 的下载默认落在临时目录，浏览器关闭后会清空。
 * 监听到 download 时主动另存到用户下载目录，避免导出文件丢失。
 */
export function saveDownloadsToFolder(page: Page): void {
  page.on('download', (download) => {
    void getDownloadsDir()
      .then((dir) => {
        const suggested = (download.suggestedFilename() || 'download').replace(/[\\/:*?"<>|]/g, '_');
        let target = join(dir, suggested);
        if (existsSync(target)) {
          const ext = extname(suggested);
          target = join(dir, `${basename(suggested, ext)}-${Date.now()}${ext}`);
        }
        return mkdir(dir, { recursive: true }).then(() => download.saveAs(target)).then(() => {
          console.log(`[aiflow] 已保存下载文件：${target}`);
        });
      })
      .catch((err) => console.error('[aiflow] 保存下载文件失败：', err));
  });
}
