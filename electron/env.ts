import {app} from 'electron';
import {existsSync} from 'node:fs';
import {join} from 'node:path';

// 必须在 main.ts 其他 import（尤其是 playwright-core）之前执行：
// playwright-core 在模块加载时就会读取 PLAYWRIGHT_BROWSERS_PATH。
if (app.isPackaged) {
  const browsersDir = join(process.resourcesPath, 'playwright-browsers');
  if (existsSync(browsersDir)) process.env.PLAYWRIGHT_BROWSERS_PATH = browsersDir;

  // Windows 下安装版 productName（AiFlow）与开发版 name（aiflow）会导致
  // app.getPath('userData') 大小写不同，进而使钥匙串账号哈希不一致；统一为小写目录名。
  if (process.platform === 'win32') {
    app.setPath('userData', join(process.env.APPDATA || app.getPath('appData'), 'aiflow'));
  }
}
