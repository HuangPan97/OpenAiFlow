# AiFlow

本地优先的桌面端自动化流程编排工具：通过 Playwright 录制网页操作，再借助 AI 对话生成可编辑的 React Flow 可视化流程并执行。所有流程数据、API Key 与登录态均保存在本机，不依赖云端服务。

当前版本：**v0.1.0**（初版，2026-12-29）。

## 功能特性

- **网页录制**：内置浏览器录制点击、输入、选择、按键、导航等步骤，自动脱敏密码输入，自动合并手误重复点击与同控件的中间输入（日期/时间选择器仅保留最终生效值），录制日志自动填入 AI 对话。
- **AI 对话编排**：基于录制日志由大模型生成流程节点，支持多轮自然语言修改；系统提示词独立维护于 `python/aiflow_ai/system_prompt.md`，节点字段规范由 Pydantic Schema 自动派生；兼容 OpenAI 格式 tool calling，对必填字段缺失做确定性补全与中文错误回灌重试，并补全定位信息；录制日志以用户消息中的 JSON 为唯一真源（可直接编辑修正），发送给模型时仅保留最近 6 轮对话且剥离画布坐标以节省 Token。
- **可视化编辑**：React Flow 节点画布，支持拖拽编排、节点属性编辑（定位策略/值/等待时长）、竖向分层格式化、清空画布。
- **流程执行**：按连线遍历执行，支持 `getByRole` 优先的多级定位回退、动态文本正则匹配、登录态检测与会话复用（`storageState` 加密保存）、下载文件另存。
- **变量与凭据安全**：流程变量 `{{变量名}}` 占位符、文本/密码双类型、AES-256-GCM 加密存储、展示脱敏、仅主进程解密注入；主密钥由操作系统钥匙串托管（Windows 凭据管理器 / macOS Keychain / Linux Secret Service）。
- **模型配置**：预设 14 家渠道商并附带品牌矢量 Logo（来自 MIT 包 `@lobehub/icons-static-svg`，支持在 `src/assets/provider-logos/` 自定义覆盖）；渠道商与模型分离，同一渠道商下可配置多款模型，填入 API Key 后可一键获取实时模型列表、输入过滤或手填模型 ID、测试连接，也支持自定义 OpenAI 兼容模型。
- **浏览器复用**：录制与执行优先复用系统已安装的 Chrome / Edge，无需额外下载 Chromium。
- **本地数据管理**：SQLite 持久化，流程导入/导出/复制、拖拽排序、自动保存开关、环境变量与执行变量映射管理；节点与连线主键按流程隔离，多个流程使用相同节点编号时互不覆盖。

## 技术栈

| 层 | 技术 |
|---|---|
| 桌面外壳 | Electron 42（主进程 + preload `contextBridge` 受限 IPC） |
| 前端 | React 19 / TypeScript / React Flow 12 / TailwindCSS 4 / Vite 8 |
| 数据层 | TypeORM + better-sqlite3（本地 SQLite） |
| AI 服务 | Python FastAPI（子进程，`python/aiflow_ai`），由 `uv` 管理 |
| 浏览器自动化 | Playwright |

## 环境要求

- Node.js 20+ 与 npm
- [uv](https://docs.astral.sh/uv/)（Python 依赖管理，Python 3.12 ~ 3.13）
- Windows 10/11 上已安装 Google Chrome 或 Microsoft Edge（用于复用系统浏览器；也可另装 Playwright Chromium）

## 快速开始

```bash
npm install
uv sync --project python
npm run dev
```

首次启动后，打开「模型配置」→「添加模型」：选择渠道商并填入 API Key，点击「获取模型列表」选择模型（或直接输入模型 ID），保存并启用即可开始用 AI 生成流程；也可通过「自定义渠道」接入任意 OpenAI 兼容服务。

## 常用命令

| 命令 | 说明 |
|---|---|
| `npm run dev` | 启动渲染进程与 Electron 开发模式 |
| `npm run build` | 构建前端与 Electron 主进程 |
| `npm start` | 以已构建产物启动 Electron |
| `npm run typecheck` | TypeScript 类型检查 |
| `npm run test:js` | Node / Electron 侧测试（34 项，含旧版数据库迁移与 AI 上下文测试） |
| `uv run --directory python pytest` | Python 侧测试（27 项） |
| `npm run pack:win` | 生成 Windows NSIS 安装包（复用系统 Chrome/Edge） |
| `npm run pack:win:full` | 生成内嵌 Chromium 的离线兜底安装包 |
| `npm run pack:mac` | 在 macOS 上生成 arm64 / x64 的 DMG 与 ZIP（复用系统 Chrome） |
| `npm run pack:mac:full` | 生成内嵌 Chromium 的 macOS 安装包（离线兜底） |

## 打包安装包

产物统一位于 `release/`，打包前先执行 `npm install` 与 `uv sync --project python`。

### Windows

`npm run pack:win` 使用 electron-builder 生成 NSIS 安装包：

- 安装时写入当前用户卸载注册表项，支持自定义安装目录与桌面/开始菜单快捷方式；
- 生成 `Uninstall AiFlow.exe`，卸载时清理 `%APPDATA%\aiflow` 与系统凭据管理器中的主密钥；
- 随包附带独立 Python 运行时（由 `scripts/prepare-win-resources.mjs` 基于 `uv` 环境组装），目标机器无需安装 Python；
- 默认不内嵌 Chromium，运行时优先复用系统 Chrome → Edge → Playwright Chromium。可通过 `AIFLOW_BROWSER_CHANNEL=chrome|msedge|chromium` 强制指定；需要离线兜底时用 `npm run pack:win:full`。

### macOS

macOS 安装包**必须在 macOS 上构建**（DMG 依赖系统 `hdiutil` 且需为对应架构签名），在 Mac 上执行：

```bash
npm ci
uv sync --project python --python 3.13
npm run pack:mac        # 复用系统 Chrome，不内嵌 Chromium
npm run pack:mac:full   # 内嵌 Chromium，需先执行 npx playwright install chromium
```

- 生成 `AiFlow-0.1.0-arm64.dmg` / `AiFlow-0.1.0-x64.dmg` 及对应 `.zip`，内含独立 Python 运行时（由 `scripts/prepare-mac-resources.mjs` 组装）；`pack:mac:full` 另附带 Chromium；
- 主密钥由 macOS 钥匙串托管，API Key 与密码类变量均加密落库；
- 未配置 Apple Developer ID 证书时产出未签名包，首次打开需在「系统设置 → 隐私与安全性」里允许，或右键选择「打开」；正式分发需配置签名与公证。

### GitHub Actions 自动构建

仓库已配置 `.github/workflows/build.yml`：推送 `v*` 标签或在 Actions 页面手动触发 `Build installers`，即可并行产出 Windows 与 macOS 安装包，从对应构建记录的 Artifacts 下载。

## 目录结构

```text
electron/           Electron 主进程、IPC 契约、数据库、加密、服务层
  ipc/              IPC 契约与处理器（新增 IPC 需同步 contract.ts / preload.ts / src/types/api.ts / handlers.ts）
  db/               TypeORM 实体（渠道商 ModelProvider / 模型 ModelConfig）、数据源与预设渠道商
  security/         AES-256-GCM 加解密、系统钥匙串、脱敏
  services/         录制、执行、AI（含 aiContext.ts 上下文组装）、Python 子进程、会话、浏览器启动等
src/                React 前端（画布、聊天面板、变量与模型配置等）
  assets/provider-logos/  可选的自定义渠道商 Logo 覆盖（按 <presetKey>.png/.svg/... 命名）
python/aiflow_ai/   FastAPI 服务、Pydantic Schema、system_prompt.md 提示词与模型适配
scripts/            Windows 打包资源准备脚本
build/installer.nsh NSIS 卸载钩子
tests/              Node / Electron 集成测试
python/tests/       Python 侧测试
```

## 安全说明

- API Key 与密码类环境变量使用 AES-256-GCM 加密落库，主密钥由操作系统钥匙串托管，明文仅在主进程解密后注入执行上下文，绝不回传渲染进程。
- 站点登录态 `storageState` 按 origin 加密保存于 `userData/sessions`。
- 本项目不内置任何大模型，也不会将你的密钥或数据上传到项目作者控制的服务器；请求只发往你自行配置的模型提供商。
- 渠道商 Logo 从 `@lobehub/icons-static-svg`（MIT）按需打包为本地矢量资源，运行时不访问外部 CDN；各品牌商标归其所有者所有，仅作标识性使用。

## 许可证

[MIT](LICENSE)
