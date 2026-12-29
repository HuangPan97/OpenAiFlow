/**
 * 为 macOS DMG / ZIP 准备额外资源：
 * 1. build/python：uv 管理的独立 CPython + .venv/site-packages 组装为可移植运行时
 * 2. build/playwright-browsers：默认不打包 Chromium（优先复用系统 Chrome）；
 *    设置 AIFLOW_INCLUDE_BROWSERS=1 时附带本机 Chromium，作为无 Chrome 时的离线兜底
 *
 * 运行前需在 python/ 下执行过 `uv sync`；打包必须在 macOS 上执行。
 */
import {
  chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync,
  realpathSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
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
  console.error(`[prepare-mac-resources] ${message}`);
  process.exit(1);
}

function excludeJunk(name) {
  return name === '__pycache__' || name === '.pytest_cache' || name === '.ruff_cache' || name.endsWith('.pyc');
}

function copyDir(from, to, exclude = () => false, rel = '') {
  mkdirSync(to, {recursive: true});
  for (const entry of readdirSync(from, {withFileTypes: true})) {
    const entryRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (excludeJunk(entry.name) || exclude(entry.name, entry.isDirectory(), entryRel)) continue;
    const src = join(from, entry.name);
    const dest = join(to, entry.name);
    if (entry.isDirectory()) {
      copyDir(src, dest, exclude, entryRel);
    } else if (entry.isFile()) {
      cpSync(src, dest);
    }
  }
}

function resolveVenvMeta() {
  const cfgPath = join(venvDir, 'pyvenv.cfg');
  if (!existsSync(cfgPath)) fail('未找到 python/.venv，请先执行 `uv sync --project python`');
  const cfg = readFileSync(cfgPath, 'utf8');
  const readField = (key) => cfg.split(/\r?\n/).find((line) => line.startsWith(`${key} =`))?.split('=')[1]?.trim();
  const home = readField('home');
  const version = readField('version_info');
  if (!home || !version) fail(`无法从 ${cfgPath} 解析 home 或 version_info`);
  const homeDir = realpathSync(home);
  if (!existsSync(homeDir)) fail(`pyvenv.cfg 指向的 Python 安装不存在：${homeDir}`);
  return {homeDir, version};
}

function preparePython() {
  const {homeDir, version} = resolveVenvMeta();
  const siteRel = `lib/python${version}/site-packages`;
  rmSync(outPython, {recursive: true, force: true});
  mkdirSync(outRuntime, {recursive: true});

  // 复制 uv 管理的独立 CPython（可重定位），排除基础发行自带的 site-packages
  copyDir(homeDir, outRuntime, (_name, isDir, rel) => isDir && rel === siteRel);
  const venvSite = join(venvDir, siteRel);
  if (!existsSync(venvSite)) fail(`虚拟环境缺少 ${siteRel}`);
  copyDir(venvSite, join(outRuntime, siteRel));

  // pythonService.ts 在 cwd=<resources>/python 下执行 runtime/python -m uvicorn ...
  const wrapper = join(outRuntime, 'python');
  writeFileSync(wrapper, '#!/bin/sh\nDIR="$(cd "$(dirname "$0")" && pwd)"\nexec "$DIR/bin/python3" "$@"\n');
  chmodSync(wrapper, 0o755);
  copyDir(join(pythonSrc, 'aiflow_ai'), join(outPython, 'aiflow_ai'));
  console.log(`[prepare-mac-resources] Python 运行时就绪：${outPython}（来源 ${homeDir}）`);
}

function prepareBrowsers() {
  rmSync(outBrowsers, {recursive: true, force: true});
  mkdirSync(outBrowsers, {recursive: true});
  if (process.env.AIFLOW_INCLUDE_BROWSERS !== '1') {
    console.log('[prepare-mac-resources] 默认不内嵌 Chromium（运行时优先复用系统 Chrome）');
    return;
  }
  const browsersRoot = process.env.PLAYWRIGHT_BROWSERS_PATH
    || join(process.env.HOME || '', 'Library/Caches/ms-playwright');
  if (!existsSync(browsersRoot)) {
    fail(`找不到 Playwright 浏览器目录 ${browsersRoot}，请先运行 \`npx playwright install chromium\``);
  }
  const chromiumDirs = readdirSync(browsersRoot, {withFileTypes: true})
    .filter((entry) => entry.isDirectory() && /^chromium-\d+$/.test(entry.name))
    .map((entry) => entry.name);
  if (chromiumDirs.length === 0) {
    fail(`Playwright 浏览器目录中没有 chromium-*：${browsersRoot}，请先运行 \`npx playwright install chromium\``);
  }
  for (const name of chromiumDirs) copyDir(join(browsersRoot, name), join(outBrowsers, name));
  console.log(`[prepare-mac-resources] Chromium 就绪：${chromiumDirs.join(', ')}`);
}

function dirSize(dir) {
  return readdirSync(dir, {withFileTypes: true}).reduce(
    (total, entry) => {
      const path = join(dir, entry.name);
      return total + (entry.isDirectory() ? dirSize(path) : statSync(path).size);
    },
    0,
  );
}

preparePython();
prepareBrowsers();
console.log(`[prepare-mac-resources] 完成，build/python ${(dirSize(outPython) / 1024 / 1024).toFixed(1)} MB` +
  `，build/playwright-browsers ${(dirSize(outBrowsers) / 1024 / 1024).toFixed(1)} MB`);
