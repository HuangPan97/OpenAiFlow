import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import Database from 'better-sqlite3';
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
  // 必须在 synchronize 之前迁移：旧表 modelName 列会被 TypeORM 删除
  migrateProviderModels(userDataDir);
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

interface LegacyProviderRow {
  id: string;
  presetKey: string | null;
  name: string;
  baseUrl: string;
  modelName: string;
  apiKeyEncrypted: string | null;
  isPreset: number;
  apiFormat: string | null;
  fullUrl: number | null;
}

/** 旧版一行同时存渠道商和单个模型，拆分为渠道商（ModelProviders）+ 模型（ModelConfigs） */
function migrateProviderModels(userDataDir: string): void {
  const dbPath = join(userDataDir, 'aiflow.db');
  if (!existsSync(dbPath)) return;
  const conn = new Database(dbPath);
  try {
    const cols = conn.prepare('PRAGMA table_info("ModelProviders")').all() as Array<{ name: string }>;
    if (cols.length === 0 || !cols.some((c) => c.name === 'modelName')) return;

    const rows = conn.prepare('SELECT * FROM "ModelProviders"').all() as LegacyProviderRow[];
    const activeRow = conn
      .prepare('SELECT "value" FROM "Settings" WHERE "key" = ?')
      .get('activeProviderId') as { value: string | null } | undefined;
    const activeId = activeRow?.value ?? null;
    const migrated = { activeModelId: null as string | null };

    conn.exec(`
      CREATE TABLE IF NOT EXISTS "ModelConfigs" (
        "id" text PRIMARY KEY NOT NULL,
        "providerId" text NOT NULL,
        "modelName" text NOT NULL,
        "displayName" text,
        "createdAt" datetime NOT NULL DEFAULT (datetime('now')),
        "updatedAt" datetime NOT NULL DEFAULT (datetime('now'))
      )
    `);
    const insertModel = conn.prepare(
      'INSERT INTO "ModelConfigs" ("id", "providerId", "modelName", "displayName") VALUES (?, ?, ?, ?)',
    );
    const updateName = conn.prepare('UPDATE "ModelProviders" SET "name" = ? WHERE "id" = ?');
    const customChannels = new Map<string, string>();

    const tx = conn.transaction(() => {
      for (const row of rows) {
        let channelName = row.name;
        let providerId = row.id;
        if (row.isPreset === 1) {
          const preset = PRESET_PROVIDERS.find((p) => p.presetKey === row.presetKey);
          // 旧版保存模型时会把渠道商名覆盖成模型名，恢复渠道商固定名称
          channelName = preset?.name ?? row.name;
          updateName.run(channelName, row.id);
        } else {
          // 旧版自定义模型按 baseUrl 合并为同一自定义渠道商
          let existing = customChannels.get(row.baseUrl);
          if (!existing) {
            existing = randomUUID();
            customChannels.set(row.baseUrl, existing);
            let host = row.baseUrl;
            try { host = new URL(row.baseUrl).host; } catch { /* 保留原地址 */ }
            conn.prepare(
              `INSERT INTO "ModelProviders"
                ("id", "presetKey", "name", "baseUrl", "modelName", "apiKeyEncrypted", "isPreset", "apiFormat", "fullUrl")
               VALUES (?, NULL, ?, ?, '', ?, 0, ?, ?)`,
            ).run(
              existing, `自定义渠道 (${host})`, row.baseUrl, row.apiKeyEncrypted,
              row.apiFormat || 'openai-chat', row.fullUrl ?? 0,
            );
          }
          providerId = existing;
        }

        const modelName = (row.modelName || (row.name !== channelName ? row.name : '')).trim();
        if (!modelName) continue;
        const displayName = row.name !== channelName ? row.name : null;
        const modelId = randomUUID();
        insertModel.run(modelId, providerId, modelName, displayName);
        if (activeId === row.id) migrated.activeModelId = modelId;
      }

      for (const row of rows) {
        if (row.isPreset === 0) conn.prepare('DELETE FROM "ModelProviders" WHERE "id" = ?').run(row.id);
      }
      conn.prepare('DELETE FROM "Settings" WHERE "key" = ?').run('activeProviderId');
      if (migrated.activeModelId) {
        conn.prepare('INSERT OR REPLACE INTO "Settings" ("key", "value") VALUES (?, ?)')
          .run('activeModelId', migrated.activeModelId);
      }
      conn.exec('ALTER TABLE "ModelProviders" DROP COLUMN "modelName"');
    });
    tx();
  } finally {
    conn.close();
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
