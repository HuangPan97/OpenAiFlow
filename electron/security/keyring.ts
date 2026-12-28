import {createHash, randomBytes} from 'node:crypto';
import {existsSync, readFileSync, unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {Entry} from '@napi-rs/keyring';

const SERVICE = 'AiFlow';
const LEGACY_KEY_FILE = '.aiflow.key';

function accountFor(userDataDir: string): string {
  // 同一台机器上不同 userData（开发版/安装版/测试）使用独立钥匙串条目，避免互相覆盖
  const hash = createHash('sha256').update(userDataDir).digest('hex').slice(0, 12);
  return `aiflow-master-key-${hash}`;
}

function validateKey(key: string): string {
  if (!/^[0-9a-fA-F]{64}$/.test(key)) {
    throw new Error('主密钥格式非法（应为 64 位十六进制字符串）');
  }
  return key.toLowerCase();
}

/**
 * 从操作系统钥匙串托管 AES-256 主密钥：
 * - Windows：凭据管理器（Credential Manager）
 * - macOS：钥匙串访问（Keychain）
 * - Linux：Secret Service / 内核 keyring
 *
 * AIFLOW_MASTER_KEY 环境变量可覆盖（用于自动化/无头环境）；
 * 若存在旧版明文文件 .aiflow.key，会自动迁移进钥匙串并删除该文件。
 */
export async function loadOrCreateMasterKey(userDataDir: string): Promise<string> {
  const fromEnv = process.env.AIFLOW_MASTER_KEY;
  if (fromEnv) return validateKey(fromEnv.trim());

  const entry = new Entry(SERVICE, accountFor(userDataDir));
  let stored: string | null;
  try {
    stored = entry.getPassword();
  } catch (error) {
    throw new Error(
      `无法读取操作系统钥匙串：${error instanceof Error ? error.message : String(error)}。` +
        '请确认系统钥匙串服务可用，或通过 AIFLOW_MASTER_KEY 环境变量提供 32 字节密钥。',
    );
  }
  if (stored) return validateKey(stored);

  // 一次性迁移：将旧版保存在本地文件中的主密钥安全转入钥匙串
  const legacyFile = join(userDataDir, LEGACY_KEY_FILE);
  let key: string;
  if (existsSync(legacyFile)) {
    key = validateKey(readFileSync(legacyFile, 'utf8').trim());
    console.info('[aiflow] 检测到旧版本地主密钥文件，正在迁移至操作系统钥匙串');
  } else {
    key = randomBytes(32).toString('hex');
  }

  try {
    entry.setPassword(key);
  } catch (error) {
    throw new Error(
      `无法将主密钥写入操作系统钥匙串：${error instanceof Error ? error.message : String(error)}。` +
        '请确认系统钥匙串未锁定，或通过 AIFLOW_MASTER_KEY 环境变量提供 32 字节密钥。',
    );
  }
  if (existsSync(legacyFile)) unlinkSync(legacyFile);
  return key;
}

/** 供测试/卸载逻辑清理指定 userData 对应的钥匙串条目 */
export async function deleteMasterKey(userDataDir: string): Promise<boolean> {
  return new Entry(SERVICE, accountFor(userDataDir)).deleteCredential();
}

export { accountFor as masterKeyAccountFor };
