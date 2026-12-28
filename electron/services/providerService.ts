import {randomUUID} from 'node:crypto';
import {db, masterKeyHex} from '../context.js';
import {ModelProvider, Setting} from '../db/entities.js';
import {decrypt, encrypt} from '../security/crypto.js';
import {maskSecret} from '../security/mask.js';

export interface ProviderView {
  id: string;
  presetKey: string | null;
  name: string;
  baseUrl: string;
  modelName: string;
  isPreset: boolean;
  apiFormat: string;
  fullUrl: boolean;
  hasApiKey: boolean;
  apiKeyMasked: string;
}

function toView(row: ModelProvider): ProviderView {
  const plain = row.apiKeyEncrypted ? decrypt(row.apiKeyEncrypted, masterKeyHex()) : '';
  return {
    id: row.id,
    presetKey: row.presetKey,
    name: row.name,
    baseUrl: row.baseUrl,
    modelName: row.modelName,
    isPreset: Boolean(row.isPreset),
    apiFormat: row.apiFormat || 'openai-chat',
    fullUrl: Boolean(row.fullUrl),
    hasApiKey: Boolean(plain),
    apiKeyMasked: maskSecret(plain),
  };
}

function validateBaseUrl(raw: string): string {
  const url = raw.trim().replace(/\/+$/, '');
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Base URL 必须是 http:// 或 https:// 开头');
  }
  return url;
}

export async function listProviders(): Promise<{ providers: ProviderView[]; activeProviderId: string | null }> {
  const rows = await db().getRepository(ModelProvider).find({ order: { isPreset: 'DESC', name: 'ASC' } });
  const active = await db().getRepository(Setting).findOneBy({ key: 'activeProviderId' });
  return {
    providers: rows.map(toView),
    activeProviderId: active?.value ?? null,
  };
}

export async function setActiveProvider(id: string): Promise<void> {
  const repo = db().getRepository(ModelProvider);
  const row = await repo.findOneBy({ id });
  if (!row) throw new Error('模型提供商不存在');
  if (!row.apiKeyEncrypted) throw new Error('请先为该提供商填写 API Key');
  await db().getRepository(Setting).save({ key: 'activeProviderId', value: id });
}

export async function updateProvider(
  id: string,
  patch: {
    name?: string;
    baseUrl?: string;
    modelName?: string;
    apiKey?: string;
    apiFormat?: string;
    fullUrl?: boolean;
  },
): Promise<ProviderView> {
  const repo = db().getRepository(ModelProvider);
  const row = await repo.findOneBy({ id });
  if (!row) throw new Error('模型提供商不存在');
  if (patch.name !== undefined) {
    const name = patch.name.trim();
    if (!name) throw new Error('名称不能为空');
    row.name = name;
  }
  if (patch.baseUrl !== undefined) row.baseUrl = validateBaseUrl(patch.baseUrl);
  if (patch.modelName !== undefined) {
    if (!patch.modelName.trim()) throw new Error('模型名称不能为空');
    row.modelName = patch.modelName.trim();
  }
  if (patch.apiFormat !== undefined) {
    if (!['openai-chat', 'openai-responses', 'anthropic'].includes(patch.apiFormat)) {
      throw new Error('不支持的 API 格式');
    }
    row.apiFormat = patch.apiFormat;
  }
  if (patch.fullUrl !== undefined) row.fullUrl = patch.fullUrl ? 1 : 0;
  if (patch.apiKey !== undefined && patch.apiKey !== '') {
    row.apiKeyEncrypted = encrypt(patch.apiKey.trim(), masterKeyHex());
  } else if (patch.apiKey === '') {
    row.apiKeyEncrypted = null;
    const active = await db().getRepository(Setting).findOneBy({ key: 'activeProviderId' });
    if (active?.value === id) await db().getRepository(Setting).delete({ key: 'activeProviderId' });
  }
  await repo.save(row);
  return toView(row);
}

export async function createCustomProvider(input: {
  name: string;
  baseUrl: string;
  modelName: string;
  apiKey: string;
  apiFormat?: string;
  fullUrl?: boolean;
}): Promise<ProviderView> {
  const name = input.name.trim();
  if (!name) throw new Error('请输入模型展示名称');
  const apiFormat = input.apiFormat ?? 'openai-chat';
  if (!['openai-chat', 'openai-responses', 'anthropic'].includes(apiFormat)) {
    throw new Error('不支持的 API 格式');
  }
  const repo = db().getRepository(ModelProvider);
  const row = repo.create({
    id: randomUUID(),
    presetKey: null,
    name,
    baseUrl: validateBaseUrl(input.baseUrl),
    modelName: input.modelName.trim(),
    apiKeyEncrypted: input.apiKey.trim() ? encrypt(input.apiKey.trim(), masterKeyHex()) : null,
    isPreset: 0,
    apiFormat,
    fullUrl: input.fullUrl ? 1 : 0,
  });
  if (!row.modelName) throw new Error('请输入模型 ID');
  await repo.save(row);
  return toView(row);
}

export async function deleteCustomProvider(id: string): Promise<void> {
  const repo = db().getRepository(ModelProvider);
  const row = await repo.findOneBy({ id });
  if (!row) throw new Error('模型提供商不存在');
  if (row.isPreset) throw new Error('预设提供商不可删除，可清空其 API Key');
  await repo.delete({ id });
  const active = await db().getRepository(Setting).findOneBy({ key: 'activeProviderId' });
  if (active?.value === id) await db().getRepository(Setting).delete({ key: 'activeProviderId' });
}

/** 仅主进程内部调用：拿到解密后的 API Key，绝不返回给渲染进程 */
export async function getDecryptedProvider(providerId?: string): Promise<{
  id: string;
  baseUrl: string;
  modelName: string;
  apiKey: string;
  apiFormat: string;
  fullUrl: boolean;
}> {
  const active = await db().getRepository(Setting).findOneBy({ key: 'activeProviderId' });
  const id = providerId ?? active?.value;
  if (!id) throw new Error('尚未选择可用的模型提供商，请先在「模型配置」中填写 API Key 并启用');
  const row = await db().getRepository(ModelProvider).findOneBy({ id });
  if (!row) throw new Error('所选模型提供商不存在');
  if (!row.apiKeyEncrypted) throw new Error('该提供商尚未配置 API Key');
  return {
    id: row.id,
    baseUrl: row.baseUrl,
    modelName: row.modelName,
    apiKey: decrypt(row.apiKeyEncrypted, masterKeyHex()),
    apiFormat: row.apiFormat || 'openai-chat',
    fullUrl: Boolean(row.fullUrl),
  };
}
