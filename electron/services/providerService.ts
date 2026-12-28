import {randomUUID} from 'node:crypto';
import {db, masterKeyHex} from '../context.js';
import {ModelConfig, ModelProvider, Setting} from '../db/entities.js';
import {decrypt, encrypt} from '../security/crypto.js';
import {maskSecret} from '../security/mask.js';

export interface ProviderView {
  id: string;
  presetKey: string | null;
  name: string;
  baseUrl: string;
  isPreset: boolean;
  apiFormat: string;
  fullUrl: boolean;
  hasApiKey: boolean;
  apiKeyMasked: string;
}

export interface ModelView {
  id: string;
  providerId: string;
  providerName: string;
  presetKey: string | null;
  modelName: string;
  displayName: string;
  name: string;
  baseUrl: string;
  apiFormat: string;
  fullUrl: boolean;
  hasApiKey: boolean;
  apiKeyMasked: string;
}

function plainKey(row: ModelProvider): string {
  return row.apiKeyEncrypted ? decrypt(row.apiKeyEncrypted, masterKeyHex()) : '';
}

function toProviderView(row: ModelProvider): ProviderView {
  const secret = plainKey(row);
  return {
    id: row.id,
    presetKey: row.presetKey,
    name: row.name,
    baseUrl: row.baseUrl,
    isPreset: Boolean(row.isPreset),
    apiFormat: row.apiFormat || 'openai-chat',
    fullUrl: Boolean(row.fullUrl),
    hasApiKey: Boolean(secret),
    apiKeyMasked: maskSecret(secret),
  };
}

function toModelView(model: ModelConfig, provider: ModelProvider): ModelView {
  const secret = plainKey(provider);
  const displayName = model.displayName?.trim() ?? '';
  return {
    id: model.id,
    providerId: provider.id,
    providerName: provider.name,
    presetKey: provider.presetKey,
    modelName: model.modelName,
    displayName,
    name: displayName || model.modelName,
    baseUrl: provider.baseUrl,
    apiFormat: provider.apiFormat || 'openai-chat',
    fullUrl: Boolean(provider.fullUrl),
    hasApiKey: Boolean(secret),
    apiKeyMasked: maskSecret(secret),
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

function validateApiFormat(apiFormat: string): string {
  if (!['openai-chat', 'openai-responses', 'anthropic'].includes(apiFormat)) {
    throw new Error('不支持的 API 格式');
  }
  return apiFormat;
}

export async function listProviders(): Promise<{
  providers: ProviderView[];
  models: ModelView[];
  activeModelId: string | null;
}> {
  const providerRepo = db().getRepository(ModelProvider);
  const modelRepo = db().getRepository(ModelConfig);
  const [providerRows, modelRows, active] = await Promise.all([
    providerRepo.find({ order: { isPreset: 'DESC', name: 'ASC' } }),
    modelRepo.find({ order: { createdAt: 'ASC' } }),
    db().getRepository(Setting).findOneBy({ key: 'activeModelId' }),
  ]);
  const byId = new Map(providerRows.map((p) => [p.id, p]));
  const models = modelRows
    .map((m) => {
      const provider = byId.get(m.providerId);
      return provider ? toModelView(m, provider) : null;
    })
    .filter((m): m is ModelView => m !== null)
    .sort((a, b) => a.providerName.localeCompare(b.providerName, 'zh-CN') || a.name.localeCompare(b.name, 'zh-CN'));
  return {
    providers: providerRows.map(toProviderView),
    models,
    activeModelId: active?.value ?? null,
  };
}

export async function setActiveModel(id: string): Promise<void> {
  const model = await db().getRepository(ModelConfig).findOneBy({ id });
  if (!model) throw new Error('模型不存在');
  const provider = await db().getRepository(ModelProvider).findOneBy({ id: model.providerId });
  if (!provider?.apiKeyEncrypted) throw new Error('请先为该渠道商填写 API Key');
  await db().getRepository(Setting).save({ key: 'activeModelId', value: id });
}

export async function updateProvider(
  id: string,
  patch: {
    name?: string;
    baseUrl?: string;
    apiKey?: string;
    apiFormat?: string;
    fullUrl?: boolean;
  },
): Promise<ProviderView> {
  const repo = db().getRepository(ModelProvider);
  const row = await repo.findOneBy({ id });
  if (!row) throw new Error('渠道商不存在');
  if (patch.name !== undefined) {
    const name = patch.name.trim();
    if (!name) throw new Error('渠道商名称不能为空');
    row.name = name;
  }
  if (patch.baseUrl !== undefined) row.baseUrl = validateBaseUrl(patch.baseUrl);
  if (patch.apiFormat !== undefined) row.apiFormat = validateApiFormat(patch.apiFormat);
  if (patch.fullUrl !== undefined) row.fullUrl = patch.fullUrl ? 1 : 0;
  if (patch.apiKey !== undefined && patch.apiKey !== '') {
    row.apiKeyEncrypted = encrypt(patch.apiKey.trim(), masterKeyHex());
  } else if (patch.apiKey === '') {
    row.apiKeyEncrypted = null;
    const models = await db().getRepository(ModelConfig).findBy({ providerId: id });
    if (models.length > 0) {
      const active = await db().getRepository(Setting).findOneBy({ key: 'activeModelId' });
      if (active && models.some((m) => m.id === active.value)) {
        await db().getRepository(Setting).delete({ key: 'activeModelId' });
      }
    }
  }
  await repo.save(row);
  return toProviderView(row);
}

/** 自定义渠道仅作为自定义模型的内部连接配置，按地址+密钥复用，不对外暴露为可选渠道商 */
export async function createProvider(input: {
  name?: string;
  baseUrl: string;
  apiKey: string;
  apiFormat?: string;
  fullUrl?: boolean;
}): Promise<ProviderView> {
  const baseUrl = validateBaseUrl(input.baseUrl);
  const apiFormat = validateApiFormat(input.apiFormat ?? 'openai-chat');
  const fullUrl = input.fullUrl ? 1 : 0;
  const apiKeyEncrypted = input.apiKey.trim() ? encrypt(input.apiKey.trim(), masterKeyHex()) : null;
  const repo = db().getRepository(ModelProvider);
  // 加密使用随机 IV，需解密后按明文密钥比较以复用同一连接
  const candidates = await repo.findBy({ isPreset: 0, baseUrl, apiFormat, fullUrl });
  const existing = candidates.find((row) => plainKey(row) === input.apiKey.trim());
  if (existing) return toProviderView(existing);
  let host = baseUrl;
  try { host = new URL(baseUrl).host; } catch { /* 保留原地址 */ }
  const row = repo.create({
    id: randomUUID(),
    presetKey: null,
    name: input.name?.trim() || `自定义渠道 (${host})`,
    baseUrl,
    apiKeyEncrypted,
    isPreset: 0,
    apiFormat,
    fullUrl,
  });
  await repo.save(row);
  return toProviderView(row);
}

export async function deleteProvider(id: string): Promise<void> {
  const repo = db().getRepository(ModelProvider);
  const row = await repo.findOneBy({ id });
  if (!row) throw new Error('渠道商不存在');
  if (row.isPreset) throw new Error('预设渠道商不可删除，可清空其 API Key');
  const models = await db().getRepository(ModelConfig).findBy({ providerId: id });
  await db().getRepository(ModelConfig).delete({ providerId: id });
  await repo.delete({ id });
  const active = await db().getRepository(Setting).findOneBy({ key: 'activeModelId' });
  if (active && models.some((m) => m.id === active.value)) {
    await db().getRepository(Setting).delete({ key: 'activeModelId' });
  }
}

export async function createModel(input: {
  providerId: string;
  modelName: string;
  displayName?: string;
}): Promise<ModelView> {
  const modelName = input.modelName.trim();
  if (!modelName) throw new Error('请输入模型 ID');
  const provider = await db().getRepository(ModelProvider).findOneBy({ id: input.providerId });
  if (!provider) throw new Error('渠道商不存在');
  if (!provider.apiKeyEncrypted) throw new Error('请先为该渠道商填写 API Key');
  const modelRepo = db().getRepository(ModelConfig);
  const duplicate = await modelRepo.findOneBy({ providerId: provider.id, modelName });
  if (duplicate) throw new Error('该渠道商下已存在相同模型 ID');
  const row = modelRepo.create({
    id: randomUUID(),
    providerId: provider.id,
    modelName,
    displayName: input.displayName?.trim() || null,
  });
  await modelRepo.save(row);
  return toModelView(row, provider);
}

export async function updateModel(
  id: string,
  patch: { modelName?: string; displayName?: string },
): Promise<ModelView> {
  const repo = db().getRepository(ModelConfig);
  const row = await repo.findOneBy({ id });
  if (!row) throw new Error('模型不存在');
  if (patch.modelName !== undefined) {
    const modelName = patch.modelName.trim();
    if (!modelName) throw new Error('模型 ID 不能为空');
    const duplicate = await repo.findOneBy({ providerId: row.providerId, modelName });
    if (duplicate && duplicate.id !== id) throw new Error('该渠道商下已存在相同模型 ID');
    row.modelName = modelName;
  }
  if (patch.displayName !== undefined) row.displayName = patch.displayName.trim() || null;
  await repo.save(row);
  const provider = await db().getRepository(ModelProvider).findOneBy({ id: row.providerId });
  if (!provider) throw new Error('渠道商不存在');
  return toModelView(row, provider);
}

export async function deleteModel(id: string): Promise<void> {
  const repo = db().getRepository(ModelConfig);
  const row = await repo.findOneBy({ id });
  if (!row) throw new Error('模型不存在');
  await repo.delete({ id });
  const active = await db().getRepository(Setting).findOneBy({ key: 'activeModelId' });
  if (active?.value === id) await db().getRepository(Setting).delete({ key: 'activeModelId' });
  const provider = await db().getRepository(ModelProvider).findOneBy({ id: row.providerId });
  if (provider && !provider.isPreset && (await repo.countBy({ providerId: provider.id })) === 0) {
    await db().getRepository(ModelProvider).delete({ id: provider.id });
  }
}

export interface ProviderTestInput {
  baseUrl: string;
  apiKey?: string;
  modelName: string;
  fullUrl?: boolean;
  providerId?: string;
}

function sanitizeError(text: string, secret: string): string {
  const cleaned = secret ? text.replaceAll(secret, '***') : text;
  return cleaned.trim().slice(0, 300);
}

async function resolveApiKey(apiKey: string | undefined, providerId: string | undefined): Promise<string> {
  const inputKey = apiKey?.trim() ?? '';
  if (inputKey) return inputKey;
  if (providerId) {
    const row = await db().getRepository(ModelProvider).findOneBy({ id: providerId });
    if (row?.apiKeyEncrypted) return decrypt(row.apiKeyEncrypted, masterKeyHex());
  }
  return '';
}

/** 发起一次最小真实请求验证连通性，密钥仅在主进程使用，绝不返回给渲染进程 */
export async function testProviderConnection(input: ProviderTestInput): Promise<{ latencyMs: number }> {
  const modelName = input.modelName?.trim();
  if (!modelName) throw new Error('请输入模型 ID');
  const base = validateBaseUrl(input.baseUrl);
  const endpoint = input.fullUrl ? base : `${base}/chat/completions`;

  const apiKey = await resolveApiKey(input.apiKey, input.providerId);
  if (!apiKey) throw new Error('请输入 API 密钥');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  const startedAt = Date.now();
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: modelName,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1,
      }),
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('连接超时（15 秒），请检查请求地址与网络');
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`无法连接到模型接口：${sanitizeError(message, apiKey) || '网络错误'}`);
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    let detail = '';
    try {
      const body = (await response.json()) as { error?: { message?: string }; message?: string; detail?: string };
      detail = sanitizeError(body.error?.message ?? body.message ?? body.detail ?? '', apiKey);
    } catch {
      detail = sanitizeError(response.statusText, apiKey);
    }
    const hint: Record<number, string> = {
      401: 'API Key 无效或已过期',
      403: 'API Key 无权限访问该模型',
      404: '请求地址或模型 ID 不正确',
      429: '请求过于频繁或额度不足',
    };
    const prefix = hint[response.status] ?? `模型接口返回错误 (${response.status})`;
    throw new Error(detail && detail !== prefix ? `${prefix}：${detail}` : prefix);
  }
  return { latencyMs: Date.now() - startedAt };
}

export interface ProviderModelsInput {
  baseUrl: string;
  apiKey?: string;
  fullUrl?: boolean;
  providerId?: string;
}

/** 从 OpenAI 兼容 /models 接口拉取模型 ID 列表，密钥仅在主进程使用，绝不返回给渲染进程 */
export async function fetchProviderModels(input: ProviderModelsInput): Promise<string[]> {
  const base = validateBaseUrl(input.baseUrl);
  const endpoint = input.fullUrl
    ? `${base.replace(/\/chat\/completions$/i, '')}/models`
    : `${base}/models`;

  const apiKey = await resolveApiKey(input.apiKey, input.providerId);
  if (!apiKey) throw new Error('请输入 API 密钥');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  let response: Response;
  try {
    response = await fetch(endpoint, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('获取模型列表超时（15 秒），请检查请求地址与网络');
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`无法连接到模型接口：${sanitizeError(message, apiKey) || '网络错误'}`);
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    let detail = '';
    try {
      const body = (await response.json()) as { error?: { message?: string }; message?: string; detail?: string };
      detail = sanitizeError(body.error?.message ?? body.message ?? body.detail ?? '', apiKey);
    } catch {
      detail = sanitizeError(response.statusText, apiKey);
    }
    const hint: Record<number, string> = {
      401: 'API Key 无效或已过期',
      403: 'API Key 无权限获取模型列表',
      404: '请求地址不正确，请检查 Base URL',
      429: '请求过于频繁或额度不足',
    };
    const prefix = hint[response.status] ?? `模型接口返回错误 (${response.status})`;
    throw new Error(detail && detail !== prefix ? `${prefix}：${detail}` : prefix);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error('模型接口返回的不是有效 JSON');
  }
  const rawList = Array.isArray(payload)
    ? payload
    : Array.isArray((payload as { data?: unknown })?.data)
      ? (payload as { data: unknown[] }).data
      : Array.isArray((payload as { models?: unknown })?.models)
        ? (payload as { models: unknown[] }).models
        : [];
  const models = [...new Set(
    rawList
      .map((item) => (typeof item === 'string' ? item : (item as { id?: unknown } | null)?.id))
      .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      .map((id) => id.trim()),
  )].slice(0, 500);
  if (models.length === 0) throw new Error('服务商未返回可用模型，请手动填写模型 ID');
  return models;
}

/** 仅主进程内部调用：拿到激活模型解密后的渠道配置，绝不返回给渲染进程 */
export async function getDecryptedProvider(modelId?: string): Promise<{
  id: string;
  providerId: string;
  baseUrl: string;
  modelName: string;
  apiKey: string;
  apiFormat: string;
  fullUrl: boolean;
}> {
  const active = await db().getRepository(Setting).findOneBy({ key: 'activeModelId' });
  const id = modelId ?? active?.value;
  if (!id) throw new Error('尚未选择可用的模型，请先在「模型配置」中添加模型并填写 API Key');
  const model = await db().getRepository(ModelConfig).findOneBy({ id });
  if (!model) throw new Error('所选模型不存在');
  const provider = await db().getRepository(ModelProvider).findOneBy({ id: model.providerId });
  if (!provider) throw new Error('所选渠道商不存在');
  if (!provider.apiKeyEncrypted) throw new Error('该渠道商尚未配置 API Key');
  return {
    id: model.id,
    providerId: provider.id,
    baseUrl: provider.baseUrl,
    modelName: model.modelName,
    apiKey: decrypt(provider.apiKeyEncrypted, masterKeyHex()),
    apiFormat: provider.apiFormat || 'openai-chat',
    fullUrl: Boolean(provider.fullUrl),
  };
}
