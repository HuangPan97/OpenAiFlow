/**
 * 为 Windows NSIS 安装包准备额外资源：
 * 1. build/python：uv 管理的 CPython + .venv/site-packages 组装成可移植的独立 Python 运行时
 * 2. build/playwright-browsers：默认不打包 Chromium（优先复用系统 Chrome/Edge）；
 *    设置 AIFLOW_INCLUDE_BROWSERS=1 时附带本机 Chromium，作为无 Chrome/Edge 时的离线兜底
 *
 * 运行前需在 python/ 下执行过 `uv sync`（项目统一管理方式）。
 */
import {cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pythonSrc = join(root, 'python');
const venvDir = join(pythonSrc, '.venv');
const outRoot = join(root, 'build');
const outPython = join(outRoot, 'python');
const outRuntime = join(outPython, 'runtime');
const outBrowsers = join(outRoot, 'playwright-browsers');

function fail(message) {
  console.error(`[prepare-win-resources] ${message}`);
  process.exit(1);
}

function excludeJunk(name) {
  return name === '__pycache__' || name === '.pytest_cache' || name === '.ruff_cache' || name.endsWith('.pyc');
}

function copyDir(from, to, exclude = () => false) {
  mkdirSync(to, {recursive: true});
  for (const entry of readdirSync(from, {withFileTypes: true})) {
    if (excludeJunk(entry.name) || exclude(entry.name, entry.isDirectory())) continue;
    const src = join(from, entry.name);
    const dest = join(to, entry.name);
    if (entry.isDirectory()) {
      copyDir(src, dest, exclude);
    } else if (entry.isFile()) {
      cpSync(src, dest);
    }
  }
}

function preparePython() {
  const cfgPath = join(venvDir, 'pyvenv.cfg');
  if (!existsSync(cfgPath)) fail('未找到 python/.venv，请先执行 `uv sync --project python`');
  const cfg = readFileSync(cfgPath, 'utf8');
  const home = cfg.split(/\r?\n/).find((line) => line.startsWith('home'))?.split('=')[1]?.trim();
  if (!home) fail(`无法从 ${cfgPath} 解析 home 路径`);
  const homeDir = realpathSync(home);
  if (!existsSync(homeDir)) fail(`pyvenv.cfg 指向的 Python 安装不存在：${homeDir}`);

  rmSync(outPython, {recursive: true, force: true});
  mkdirSync(outRuntime, {recursive: true});

  // 只复制独立运行所需的最小 CPython 文件，排除 include/tcl/Scripts 等
  for (const entry of readdirSync(homeDir, {withFileTypes: true})) {
    const name = entry.name;
    if (entry.isFile() && (
      /^pythonw?\.exe$/i.test(name) ||
      /^python\d+\.dll$/i.test(name) ||
      /^vcruntime140.*\.dll$/i.test(name)
    )) {
      cpSync(join(homeDir, name), join(outRuntime, name));
    } else if (entry.isDirectory() && ['DLLs', 'Lib', 'libs'].includes(name)) {
      copyDir(join(homeDir, name), join(outRuntime, name),
        (child, isDir) => isDir && name === 'Lib' && child === 'site-packages');
    }
  }
  if (!existsSync(join(outRuntime, 'python.exe'))) fail(`基础 Python 目录缺少 python.exe：${homeDir}`);

  const sitePackages = join(venvDir, 'Lib', 'site-packages');
  if (!existsSync(sitePackages)) fail(`虚拟环境缺少 site-packages：${sitePackages}`);
  copyDir(sitePackages, join(outRuntime, 'Lib', 'site-packages'));

  // pythonService.ts 在 cwd=<resources>/python 下运行 `-m uvicorn aiflow_ai.main:app`
  copyDir(join(pythonSrc, 'aiflow_ai'), join(outPython, 'aiflow_ai'));
  console.log(`[prepare-win-resources] Python 运行时就绪：${outPython}（来源 ${homeDir}）`);
}

function prepareBrowsers() {
  rmSync(outBrowsers, {recursive: true, force: true});
  if (process.env.AIFLOW_INCLUDE_BROWSERS !== '1') {
    mkdirSync(outBrowsers, {recursive: true});
    console.log('[prepare-win-resources] 默认不内嵌 Chromium（运行时优先复用系统 Chrome/Edge）');
    return;
  }
  const browsersRoot = process.env.PLAYWRIGHT_BROWSERS_PATH || join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  if (!existsSync(browsersRoot)) {
    fail(`找不到 Playwright 浏览器目录 ${browsersRoot}，请先运行 \`npx playwright install chromium\`，或设置 AIFLOW_SKIP_BROWSERS=1 跳过`);
  }
  const chromiumDirs = readdirSync(browsersRoot, {withFileTypes: true})
    .filter((e) => e.isDirectory() && /^chromium-\d+$/.test(e.name))
    .map((e) => e.name);
  if (chromiumDirs.length === 0) {
    fail(`Playwright 浏览器目录中没有 chromium-*：${browsersRoot}，请先运行 \`npx playwright install chromium\``);
  }
  mkdirSync(outBrowsers, {recursive: true});
  for (const name of chromiumDirs) {
    copyDir(join(browsersRoot, name), join(outBrowsers, name));
  }
  console.log(`[prepare-win-resources] Chromium 就绪：${chromiumDirs.join(', ')}`);
}

function dirSize(dir) {
  let total = 0;
  for (const entry of readdirSync(dir, {withFileTypes: true})) {
    const p = join(dir, entry.name);
    total += entry.isDirectory() ? dirSize(p) : statSync(p).size;
  }
  return total;
}

preparePython();
prepareBrowsers();
console.log(`[prepare-win-resources] 完成，build/python ${(dirSize(outPython) / 1024 / 1024).toFixed(1)} MB` +
  (existsSync(outBrowsers) ? `，build/playwright-browsers ${(dirSize(outBrowsers) / 1024 / 1024).toFixed(1)} MB` : ''));
