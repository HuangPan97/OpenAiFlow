import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import Database from 'better-sqlite3';
import {db, initContext} from '../dist-electron/context.js';
import {encrypt} from '../dist-electron/security/crypto.js';
import {getDecryptedProvider, listProviders} from '../dist-electron/services/providerService.js';

const TEST_MASTER_KEY = 'b'.repeat(64);
process.env.AIFLOW_MASTER_KEY = TEST_MASTER_KEY;

const tmp = mkdtempSync(join(tmpdir(), 'aiflow-migration-'));

test('旧版渠道商+模型混存数据迁移为两表并恢复渠道商名称', async () => {
  // 构造旧版数据库：预设行 name 已被模型名覆盖，一行只存一个模型
  const legacy = new Database(join(tmp, 'aiflow.db'));
  legacy.exec(`
    CREATE TABLE "ModelProviders" (
      "id" text PRIMARY KEY NOT NULL,
      "presetKey" text UNIQUE,
      "name" text NOT NULL,
      "baseUrl" text NOT NULL,
      "modelName" text NOT NULL,
      "apiKeyEncrypted" text,
      "isPreset" integer NOT NULL DEFAULT 0,
      "apiFormat" text NOT NULL DEFAULT 'openai-chat',
      "fullUrl" integer NOT NULL DEFAULT 0,
      "createdAt" datetime NOT NULL DEFAULT (datetime('now')),
      "updatedAt" datetime NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE "Settings" ("key" text PRIMARY KEY NOT NULL, "value" text);
  `);
  const encrypted = encrypt('sk-legacy-key', TEST_MASTER_KEY);
  legacy.prepare(
    `INSERT INTO "ModelProviders" ("id", "presetKey", "name", "baseUrl", "modelName", "apiKeyEncrypted", "isPreset")
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run('legacy-deepseek', 'deepseek', 'deepseek-flash', 'https://api.deepseek.com/v1', 'deepseek-flash', encrypted, 1);
  legacy.prepare(
    `INSERT INTO "ModelProviders" ("id", "presetKey", "name", "baseUrl", "modelName", "apiKeyEncrypted", "isPreset")
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run('legacy-qwen', 'qwen', 'qwen4-max', 'https://dashscope.aliyuncs.com/compatible-mode/v1', 'qwen4-max', encrypted, 1);
  legacy.prepare(
    `INSERT INTO "ModelProviders" ("id", "presetKey", "name", "baseUrl", "modelName", "apiKeyEncrypted", "isPreset")
     VALUES (?, NULL, ?, ?, ?, ?, 0)`,
  ).run('legacy-custom', 'my-custom-model', 'https://proxy.example.com/v1', 'my-custom-model', encrypted);
  legacy.prepare('INSERT INTO "Settings" ("key", "value") VALUES (?, ?)')
    .run('activeProviderId', 'legacy-deepseek');
  legacy.close();

  await initContext(tmp);
  const { providers, models, activeModelId } = await listProviders();

  const deepseek = providers.find((p) => p.presetKey === 'deepseek');
  const qwen = providers.find((p) => p.presetKey === 'qwen');
  assert.equal(deepseek.name, 'DeepSeek');
  assert.equal(qwen.name, '阿里云 (通义千问)');

  const active = models.find((m) => m.id === activeModelId);
  assert.equal(active.modelName, 'deepseek-flash');
  assert.equal(active.providerName, 'DeepSeek');
  assert.equal(models.find((m) => m.modelName === 'qwen4-max').providerName, '阿里云 (通义千问)');
  assert.equal(models.find((m) => m.modelName === 'my-custom-model').providerName, '自定义渠道 (proxy.example.com)');

  const decrypted = await getDecryptedProvider();
  assert.equal(decrypted.apiKey, 'sk-legacy-key');
  assert.equal(decrypted.modelName, 'deepseek-flash');

  const cols = await db().createQueryRunner().query('PRAGMA table_info("ModelProviders")');
  assert.equal(cols.some((c) => c.name === 'modelName'), false);
  await db().destroy();
  rmSync(tmp, { recursive: true, force: true });
});
