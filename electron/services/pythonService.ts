import {type ChildProcess, spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {createServer} from 'node:net';
import {join} from 'node:path';
import {getPythonDir} from '../context.js';

async function pickFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address && typeof address === 'object') {
        const port = address.port;
        server.close(() => resolve(port));
      } else {
        reject(new Error('无法分配本地端口'));
      }
    });
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class PythonService {
  private child: ChildProcess | null = null;
  private port: number | null = null;
  private starting: Promise<string> | null = null;

  get baseUrl(): string | null {
    return this.port ? `http://127.0.0.1:${this.port}` : null;
  }

  async ensureStarted(): Promise<string> {
    if (this.port && this.child && this.child.exitCode === null) return this.baseUrl!;
    if (this.starting) return this.starting;
    this.starting = this.start();
    try {
      return await this.starting;
    } finally {
      this.starting = null;
    }
  }

  private async start(): Promise<string> {
    const port = await pickFreePort();
    const pythonDir = getPythonDir();
    // 打包版使用随安装包附带的可移植 Python 运行时（由 scripts/prepare-win-resources.mjs 生成）
    const packagedPython = join(pythonDir, 'runtime', process.platform === 'win32' ? 'python.exe' : 'python');
    const venvPython = join(
      pythonDir,
      '.venv',
      process.platform === 'win32' ? 'Scripts' : 'bin',
      process.platform === 'win32' ? 'python.exe' : 'python',
    );

    // 优先级：打包运行时 > uv 已同步的 .venv > `uv run --project <pythonDir>` 自动创建环境。
    const usePackaged = existsSync(packagedPython);
    const useVenv = !usePackaged && existsSync(venvPython);
    const command = usePackaged || useVenv ? (usePackaged ? packagedPython : venvPython) : 'uv';
    const args = usePackaged || useVenv
      ? ['-m', 'uvicorn', 'aiflow_ai.main:app', '--host', '127.0.0.1', '--port', String(port)]
      : ['run', '--project', pythonDir, 'uvicorn', 'aiflow_ai.main:app', '--host', '127.0.0.1', '--port', String(port)];

    const env: NodeJS.ProcessEnv = { ...process.env, PYTHONUNBUFFERED: '1' };
    if (usePackaged) {
      // 防止目标机器上的全局 Python 环境变量污染自带运行时
      delete env.PYTHONHOME;
      delete env.PYTHONPATH;
    }

    this.child = spawn(command, args, {
      cwd: pythonDir,
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.child.stdout?.on('data', (chunk: Buffer) => process.stdout.write(`[aiflow-ai] ${chunk}`));
    this.child.stderr?.on('data', (chunk: Buffer) => process.stderr.write(`[aiflow-ai] ${chunk}`));
    this.child.on('exit', (code) => {
      if (code !== null && code !== 0) console.error(`[aiflow-ai] 子进程退出，code=${code}`);
      this.child = null;
      this.port = null;
    });

    for (let i = 0; i < 100; i++) {
      if (this.child?.exitCode !== null && this.child?.exitCode !== undefined) {
        throw new Error('Python AI 服务启动失败，请确认已运行 `uv sync`（见 python/pyproject.toml）');
      }
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/health`);
        if (res.ok) {
          this.port = port;
          return `http://127.0.0.1:${port}`;
        }
      } catch {
        // 尚未就绪
      }
      await sleep(150);
    }
    throw new Error('Python AI 服务启动超时');
  }

  stop(): void {
    if (this.child) {
      this.child.kill('SIGTERM');
      this.child = null;
    }
    this.port = null;
  }
}

export const pythonService = new PythonService();
