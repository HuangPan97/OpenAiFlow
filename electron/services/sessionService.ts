import {createHash, randomUUID} from 'node:crypto';
import {mkdir, readFile, readdir, unlink, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import type {BrowserContext} from 'playwright';

export type StorageState = Awaited<ReturnType<BrowserContext['storageState']>>;
import {getUserDataDir, masterKeyHex} from '../context.js';
import {decrypt, encrypt} from '../security/crypto.js';

interface SessionRecord {
  origin: string;
  updatedAt: string;
  state: StorageState;
}

function sessionDir(): string {
  return join(getUserDataDir(), 'sessions');
}

function sessionFile(origin: string): string {
  const hash = createHash('sha256').update(origin).digest('hex').slice(0, 24);
  return join(sessionDir(), `${hash}.session`);
}

export function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

export async function loadSessionState(origin: string): Promise<StorageState | null> {
  if (!origin) return null;
  try {
    const raw = await readFile(sessionFile(origin), 'utf8');
    const record = JSON.parse(decrypt(raw, masterKeyHex())) as SessionRecord;
    return record.state ?? null;
  } catch {
    return null;
  }
}

export async function saveSessionState(origin: string, state: StorageState): Promise<void> {
  if (!origin) return;
  await mkdir(sessionDir(), { recursive: true });
  const record: SessionRecord = {
    origin,
    updatedAt: new Date().toISOString(),
    state,
  };
  const encrypted = encrypt(JSON.stringify(record), masterKeyHex());
  const target = sessionFile(origin);
  // 原子写入，避免中途退出损坏会话文件
  const tmp = `${target}.${randomUUID()}.tmp`;
  await writeFile(tmp, encrypted, 'utf8');
  const {rename} = await import('node:fs/promises');
  await rename(tmp, target);
}

export async function listSessions(): Promise<Array<{origin: string; updatedAt: string}>> {
  try {
    const files = await readdir(sessionDir());
    const result: Array<{origin: string; updatedAt: string}> = [];
    for (const file of files) {
      if (!file.endsWith('.session')) continue;
      try {
        const raw = await readFile(join(sessionDir(), file), 'utf8');
        const record = JSON.parse(decrypt(raw, masterKeyHex())) as SessionRecord;
        result.push({origin: record.origin, updatedAt: record.updatedAt});
      } catch {
        // 忽略损坏文件
      }
    }
    return result.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch {
    return [];
  }
}

export async function clearSessions(): Promise<void> {
  try {
    const files = await readdir(sessionDir());
    await Promise.all(
      files.filter((f) => f.endsWith('.session')).map((f) => unlink(join(sessionDir(), f)).catch(() => {})),
    );
  } catch {
    // 目录不存在时无需处理
  }
}
