import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Entry} from '@napi-rs/keyring';

import {deleteMasterKey, loadOrCreateMasterKey, masterKeyAccountFor} from '../dist-electron/security/keyring.js';

delete process.env.AIFLOW_MASTER_KEY;

const dirs = [];
const makeDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'aiflow-keyring-'));
  dirs.push(dir);
  return dir;
};

test.after(async () => {
  for (const dir of dirs) {
    await deleteMasterKey(dir).catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
});

test('主密钥托管到操作系统钥匙串，不落明文文件', async () => {
  const dir = makeDir();
  const key = await loadOrCreateMasterKey(dir);
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.equal(existsSync(join(dir, '.aiflow.key')), false);

  const entry = new Entry('AiFlow', masterKeyAccountFor(dir));
  assert.equal(entry.getPassword(), key);
  assert.equal(await loadOrCreateMasterKey(dir), key);
});

test('旧版 .aiflow.key 自动迁移至钥匙串并删除明文文件', async () => {
  const dir = makeDir();
  const legacyKey = 'd'.repeat(64);
  writeFileSync(join(dir, '.aiflow.key'), legacyKey, 'utf8');

  const key = await loadOrCreateMasterKey(dir);
  assert.equal(key, legacyKey);
  assert.equal(existsSync(join(dir, '.aiflow.key')), false);
  const entry = new Entry('AiFlow', masterKeyAccountFor(dir));
  assert.equal(entry.getPassword(), legacyKey);
});

test('AIFLOW_MASTER_KEY 环境变量优先且不创建钥匙串条目', async () => {
  const dir = makeDir();
  process.env.AIFLOW_MASTER_KEY = 'e'.repeat(64);
  try {
    assert.equal(await loadOrCreateMasterKey(dir), 'e'.repeat(64));
    assert.equal(new Entry('AiFlow', masterKeyAccountFor(dir)).getPassword(), null);
  } finally {
    delete process.env.AIFLOW_MASTER_KEY;
  }
});
