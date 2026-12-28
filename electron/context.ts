import {randomUUID} from 'node:crypto';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {type AppDataSource, createDataSource} from './db/data-source.js';
import {ModelProvider} from './db/entities.js';
import {PRESET_PROVIDERS} from './db/presets.js';
import {loadOrCreateMasterKey} from './security/keyring.js';

let dataSource: AppDataSource | null = null;
let masterKey = '';
let userData = '';
let appRoot = '';

export function getAppRoot(): string {
  if (appRoot) return appRoot;
  appRoot = dirname(dirname(fileURLToPath(import.meta.url)));
  return appRoot;
}

export function getPythonDir(): string {
  if (process.env.AIFLOW_PYTHON_DIR) return process.env.AIFLOW_PYTHON_DIR;
  return join(getAppRoot(), 'python');
}

export async function initContext(userDataDir: string): Promise<void> {
  userData = userDataDir;
  masterKey = await loadOrCreateMasterKey(userDataDir);
  dataSource = createDataSource(userDataDir);
  await dataSource.initialize();
  await migrateEnvironmentVariables();
  await seedPresets();
}

/** 旧版 EnvironmentVariables 的 key 单列唯一约束会阻止流程变量与全局同名，需重建表移除 */
async function migrateEnvironmentVariables(): Promise<void> {
  const runner = db().createQueryRunner();
  const rows = (await runner.query(
    `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'EnvironmentVariables'`,
  )) as Array<{ sql: string }>;
  const sql = rows[0]?.sql ?? '';
  if (!sql.includes('UNIQUE ("key")')) return;

  await runner.query('PRAGMA foreign_keys = OFF');
  await runner.startTransaction();
  try {
    await runner.query(`
      CREATE TABLE "EnvironmentVariables_new" (
        "id" text PRIMARY KEY NOT NULL,
        "workflowId" text NOT NULL DEFAULT (''),
        "key" text NOT NULL,
        "type" text NOT NULL DEFAULT ('text'),
        "value" text NOT NULL DEFAULT (''),
        "createdAt" datetime NOT NULL DEFAULT (datetime('now')),
        "updatedAt" datetime NOT NULL DEFAULT (datetime('now')),
        CONSTRAINT "UQ_env_scope_key" UNIQUE ("workflowId", "key")
      )
    `);
    await runner.query(`
      INSERT INTO "EnvironmentVariables_new"
      SELECT "id", "workflowId", "key", "type", "value", "createdAt", "updatedAt"
      FROM "EnvironmentVariables"
    `);
    await runner.query('DROP TABLE "EnvironmentVariables"');
    await runner.query('ALTER TABLE "EnvironmentVariables_new" RENAME TO "EnvironmentVariables"');
    await runner.commitTransaction();
  } catch (error) {
    await runner.rollbackTransaction();
    throw error;
  } finally {
    await runner.query('PRAGMA foreign_keys = ON');
    await runner.release();
  }
}

async function seedPresets(): Promise<void> {
  const repo = db().getRepository(ModelProvider);
  for (const preset of PRESET_PROVIDERS) {
    const existing = await repo.findOneBy({ presetKey: preset.presetKey });
    if (existing) continue;
    await repo.save(
      repo.create({
        id: randomUUID(),
        presetKey: preset.presetKey,
        name: preset.name,
        baseUrl: preset.baseUrl,
        modelName: preset.modelName,
        apiKeyEncrypted: null,
        isPreset: 1,
      }),
    );
  }
}

export function db(): AppDataSource {
  if (!dataSource) throw new Error('数据库尚未初始化');
  return dataSource;
}

export function masterKeyHex(): string {
  if (!masterKey) throw new Error('主密钥尚未初始化');
  return masterKey;
}

export function getUserDataDir(): string {
  return userData;
}
