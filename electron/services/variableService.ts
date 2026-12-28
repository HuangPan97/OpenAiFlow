import {randomUUID} from 'node:crypto';
import {In, Not} from 'typeorm';
import {db, masterKeyHex} from '../context.js';
import {EnvironmentVariable, Setting, type VariableType, Workflow} from '../db/entities.js';
import {decrypt, encrypt} from '../security/crypto.js';
import {maskSecret} from '../security/mask.js';
import type {RecordingStep} from './recordingService.js';
import type {FlowNode} from './workflowService.js';

/** 占位符名支持字母、数字、下划线，兼容用户手动以数字开头命名 */
export const PLACEHOLDER_NAME = '[A-Za-z0-9_]+';
export const PLACEHOLDER_GLOBAL = new RegExp(`\\{\\{\\s*(${PLACEHOLDER_NAME})\\s*\\}\\}`, 'g');

export function extractPlaceholders(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER_GLOBAL)].map((m) => m[1]);
}

export function collectNodePlaceholders(nodes: FlowNode[]): string[] {
  const found = new Set<string>();
  for (const node of nodes) {
    for (const value of Object.values(node.data ?? {})) {
      if (typeof value === 'string') {
        for (const key of extractPlaceholders(value)) found.add(key);
      }
    }
  }
  return [...found];
}

export interface VariableView {
  id: string;
  workflowId: string | null;
  workflowName?: string;
  scope: 'global' | 'workflow';
  key: string;
  type: VariableType;
  displayValue: string;
  hasValue: boolean;
}

export interface VariableScopeList {
  global: VariableView[];
  workflow: VariableView[];
}

export function decryptVariable(row: EnvironmentVariable): string {
  if (row.type === 'text') return row.value;
  return row.value ? decrypt(row.value, masterKeyHex()) : '';
}

function toView(row: EnvironmentVariable, workflowName?: string): VariableView {
  const plain = decryptVariable(row);
  const isGlobal = !row.workflowId;
  return {
    id: row.id,
    workflowId: isGlobal ? null : row.workflowId,
    ...(isGlobal ? {} : { workflowName: workflowName ?? '' }),
    scope: isGlobal ? 'global' : 'workflow',
    key: row.key,
    type: row.type,
    displayValue: row.type === 'password' ? maskSecret(plain) : plain,
    hasValue: Boolean(plain),
  };
}

function validateKey(key: string): string {
  const trimmed = key.trim();
  // 允许数字开头，兼容用户手动命名的变量
  if (!new RegExp(`^${PLACEHOLDER_NAME}$`).test(trimmed)) {
    throw new Error('变量名仅支持字母、数字和下划线，且不能为空');
  }
  return trimmed;
}

export async function listVariables(workflowId?: string): Promise<VariableScopeList> {
  const repo = db().getRepository(EnvironmentVariable);
  const [globalRows, workflowRows, workflows] = await Promise.all([
    repo.find({ where: { workflowId: '' }, order: { key: 'ASC' } }),
    workflowId
      ? repo.find({ where: { workflowId }, order: { key: 'ASC' } })
      : repo.find({ where: { workflowId: Not('') }, order: { key: 'ASC' } }),
    db().getRepository(Workflow).find({ select: ['id', 'name'] }),
  ]);
  const names = new Map(workflows.map((w) => [w.id, w.name]));
  return {
    global: globalRows.map((row) => toView(row)),
    workflow: workflowRows.map((row) => toView(row, names.get(row.workflowId))),
  };
}

export async function upsertVariable(input: {
  id?: string;
  workflowId?: string | null;
  key: string;
  type: VariableType;
  value?: string;
}): Promise<VariableView> {
  if (input.type !== 'text' && input.type !== 'password') {
    throw new Error('变量类型必须是 text 或 password');
  }
  const repo = db().getRepository(EnvironmentVariable);
  const key = validateKey(input.key);
  const row = input.id ? await repo.findOneBy({ id: input.id }) : null;
  if (input.id && !row) throw new Error('环境变量不存在');

  const scopeWorkflowId = row ? row.workflowId : (input.workflowId ?? '');
  const duplicate = await repo.findOneBy({ workflowId: scopeWorkflowId, key });
  if (duplicate && duplicate.id !== row?.id) {
    throw new Error(
      scopeWorkflowId
        ? `当前流程已存在环境变量「${key}」，同一作用域内不允许重名`
        : `全局环境变量已存在「${key}」，同一作用域内不允许重名`,
    );
  }

  const entity = row ?? repo.create({ id: randomUUID(), workflowId: scopeWorkflowId, value: '' });
  entity.key = key;
  entity.type = input.type;
  if (input.value !== undefined) {
    const trimmed = input.value.trim();
    entity.value = !trimmed
      ? ''
      : input.type === 'password'
        ? encrypt(trimmed, masterKeyHex())
        : trimmed;
  }
  await repo.save(entity);
  const workflowName = entity.workflowId
    ? (await db().getRepository(Workflow).findOneBy({ id: entity.workflowId }))?.name
    : undefined;
  return toView(entity, workflowName);
}

export async function deleteVariable(id: string): Promise<void> {
  await db().getRepository(EnvironmentVariable).delete({ id });
}

/** 把所有 {{变量名}} 替换为解密后的明文，仅在后端执行层调用；流程变量优先于全局变量 */
export async function resolveVariablePlaceholders(
  text: string,
  workflowId?: string,
  runtime?: { values?: Record<string, string>; aliases?: Record<string, string> },
): Promise<string> {
  const map = await getResolvedVariableMap(workflowId);
  // 运行时别名指向具体变量的 id（唯一标识，避免全局/流程同名冲突），明文仅在主进程解密
  const aliasIds = Object.values(runtime?.aliases ?? {});
  if (aliasIds.length > 0) {
    const rows = await db().getRepository(EnvironmentVariable).find({ where: { id: In(aliasIds) } });
    const byId = new Map(rows.map((row) => [row.id, decryptVariable(row)]));
    for (const [placeholder, alias] of Object.entries(runtime?.aliases ?? {})) {
      // 优先按变量 ID 精确匹配；兼容旧版按变量名传递的别名
      const value = byId.get(alias) ?? map[alias];
      if (value !== undefined) map[placeholder] = value;
    }
  }
  // 用户执行时手动输入的仅本次生效值，优先级最高
  Object.assign(map, runtime?.values ?? {});
  return text.replace(PLACEHOLDER_GLOBAL, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(map, name) ? map[name] : match,
  );
}

export async function getResolvedVariableMap(workflowId?: string): Promise<Record<string, string>> {
  const repo = db().getRepository(EnvironmentVariable);
  const globalRows = await repo.find({ where: { workflowId: '' } });
  const workflowRows = workflowId ? await repo.find({ where: { workflowId } }) : [];
  const result: Record<string, string> = {};
  for (const row of globalRows) result[row.key] = decryptVariable(row);
  for (const row of workflowRows) result[row.key] = decryptVariable(row);
  return result;
}

function sanitizeVariableName(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Za-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

function looksLikePassword(text: string): boolean {
  return /pass|pwd|密码|secret|token|api[_-]?key/i.test(text);
}

function pickRecordingStep(
  steps: RecordingStep[],
  cursor: number,
  data: Record<string, unknown>,
): { step: RecordingStep | null; nextCursor: number } {
  const remaining = steps.slice(cursor);
  const byLocator = remaining.findIndex(
    (s) =>
      s.type === data.action &&
      Boolean(
        (s.selector && s.selector === data.selector) ||
        (s.name && s.name === data.name) ||
        (s.label && s.label === data.ariaName),
      ),
  );
  const idx = byLocator >= 0 ? byLocator : remaining.findIndex((s) => s.type === data.action);
  if (idx < 0) return { step: null, nextCursor: cursor };
  const step = remaining[idx];
  return { step, nextCursor: cursor + idx + 1 };
}

/**
 * 把 AI 生成的 fill/select 节点统一抽取为流程变量占位符：
 * - 变量名直接使用 AI 语义变量名（如 USERNAME / PASSWORD），仅保证当前流程内不重名，
 *   不拼接流程 ID 前缀，复制、导入导出流程后变量名保持一致；
 * - 不自动创建环境变量，环境变量仅由用户手动配置；
 * - 录制时的输入/选择值作为首次执行默认值写入执行映射（密码类不保存录制值），
 *   已有执行映射不再被录制值覆盖，执行后由用户本次输入的值更新；
 * - 已有节点保留原变量名与变量值，避免多轮修改破坏用户配置与上次执行映射。
 */
export async function applyExtractedVariables(
  workflowId: string,
  nodes: FlowNode[],
  steps: RecordingStep[] = [],
  previousNodes: FlowNode[] = [],
): Promise<FlowNode[]> {
  const existing = await listVariables(workflowId);
  const used = new Set([
    ...existing.workflow.map((v) => v.key),
    ...collectNodePlaceholders(previousNodes),
  ]);
  const previousById = new Map(previousNodes.map((n) => [n.id, n]));
  const storedBindings = await readStoredBindings(workflowId);
  const recordedDefaults: Record<string, ExecutionBindingInput> = {};
  const secretKeys: string[] = [];
  const inputSteps = steps.filter((s) => s.type === 'fill' || s.type === 'select');
  let cursor = 0;
  const result: FlowNode[] = [];

  for (const node of nodes) {
    const data = { ...(node.data ?? {}) } as Record<string, unknown>;
    const action = String(data.action ?? '');
    if (node.type !== 'browserAction' || (action !== 'fill' && action !== 'select')) {
      result.push(node);
      continue;
    }

    const picked = pickRecordingStep(inputSteps, cursor, data);
    cursor = picked.nextCursor;
    const step = picked.step;

    const prevValue = String(previousById.get(node.id)?.data?.value ?? '');
    const prevMatch = prevValue.match(new RegExp(`^\\{\\{\\s*(${PLACEHOLDER_NAME})\\s*\\}\\}$`));
    // 已绑定变量的节点在多轮修改时保留原占位符（含用户手动绑定的全局变量）
    const preserved = Boolean(prevMatch);
    const valueKey = String(data.value ?? '').match(new RegExp(`^\\{\\{\\s*(${PLACEHOLDER_NAME})\\s*\\}\\}$`))?.[1];
    const semantic = sanitizeVariableName(data.variableKey ?? valueKey ?? '');
    const baseName = semantic || `${action === 'select' ? 'SELECT' : 'INPUT'}_${cursor}`;
    let key = preserved ? prevMatch![1] : baseName;
    if (!preserved && used.has(key)) {
      let suffix = 2;
      while (used.has(`${key}_${suffix}`)) suffix += 1;
      key = `${key}_${suffix}`;
    }
    used.add(key);

    const contextText = [
      data.ariaName, data.label, data.name, data.selector,
      step?.label, step?.name, step?.selector,
    ].filter(Boolean).join(' ');
    const isSecret = Boolean(step?.isPassword) || looksLikePassword(contextText);
    const recorded = String(step?.value ?? '');
    const defaultText = isSecret || !step || recorded.startsWith('{{') ? '' : recorded;

    if (isSecret) secretKeys.push(key);
    // 只有从未执行（也没有映射记录）的变量才使用录制值兜底，之后一律沿用上次执行数据
    if (defaultText && !storedBindings[key]) {
      recordedDefaults[key] = { mode: 'value', value: defaultText };
    }
    data.value = `{{${key}}}`;
    data.variableKey = preserved ? key : baseName;
    if (action === 'fill') data.isPassword = isSecret;
    else delete data.isPassword;
    result.push({ ...node, data });
  }
  if (Object.keys(recordedDefaults).length > 0) {
    await saveExecutionBindings(workflowId, recordedDefaults, secretKeys);
  }
  return result;
}

export interface ExecutionBindingInput {
  mode: 'value' | 'alias';
  value?: string;
  aliasId?: string;
}

export interface ExecutionBindingView {
  mode: 'value' | 'alias' | 'lastSecret';
  value?: string;
  aliasId?: string;
  displayValue?: string;
}

interface StoredBinding {
  mode: 'value' | 'alias';
  value?: string;
  secret?: boolean;
  aliasId?: string;
}

const BINDING_KEY_PREFIX = 'executionBindings:';

async function readStoredBindings(workflowId: string): Promise<Record<string, StoredBinding>> {
  const row = await db().getRepository(Setting).findOneBy({ key: BINDING_KEY_PREFIX + workflowId });
  if (!row?.value) return {};
  try {
    const parsed = JSON.parse(decrypt(row.value, masterKeyHex()));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** 读取上次执行时的变量映射；密码类仅返回脱敏展示，明文绝不回传渲染进程 */
export async function getExecutionBindings(workflowId: string): Promise<Record<string, ExecutionBindingView>> {
  const stored = await readStoredBindings(workflowId);
  const views: Record<string, ExecutionBindingView> = {};
  for (const [key, binding] of Object.entries(stored)) {
    if (binding.mode === 'alias' && binding.aliasId) {
      views[key] = { mode: 'alias', aliasId: binding.aliasId };
    } else if (binding.mode === 'value' && binding.secret && binding.value) {
      views[key] = { mode: 'lastSecret', displayValue: maskSecret(decrypt(binding.value, masterKeyHex())) };
    } else if (binding.mode === 'value' && binding.value !== undefined) {
      views[key] = { mode: 'value', value: binding.value };
    }
  }
  return views;
}

/** 点击执行时记录本次变量映射；密码类值加密落盘（不回传渲染进程） */
export async function saveExecutionBindings(
  workflowId: string,
  inputs: Record<string, ExecutionBindingInput>,
  secretKeys: string[] = [],
): Promise<void> {
  const stored = await readStoredBindings(workflowId);
  const secrets = new Set(secretKeys);
  const globalSecrets = new Set(
    (await db().getRepository(EnvironmentVariable).find({ where: { workflowId: '' } }))
      .filter((v) => v.type === 'password').map((v) => v.key),
  );
  const flowSecrets = new Set(
    (await db().getRepository(EnvironmentVariable).find({ where: { workflowId } }))
      .filter((v) => v.type === 'password').map((v) => v.key),
  );

  for (const [key, input] of Object.entries(inputs)) {
    if (input.mode === 'alias') {
      if (input.aliasId) stored[key] = { mode: 'alias', aliasId: input.aliasId };
      else delete stored[key];
      continue;
    }
    const value = String(input.value ?? '').trim();
    if (!value) {
      delete stored[key];
      continue;
    }
    const isSecret = secrets.has(key) || globalSecrets.has(key) || flowSecrets.has(key);
    stored[key] = isSecret
      ? { mode: 'value', secret: true, value: encrypt(value, masterKeyHex()) }
      : { mode: 'value', value };
  }
  await db().getRepository(Setting).save({
    key: BINDING_KEY_PREFIX + workflowId,
    value: encrypt(JSON.stringify(stored), masterKeyHex()),
  });
}

/** 执行前由主进程注入上次记住的密码类明文，避免明文传到渲染进程 */
export async function applyLastRunSecrets(
  workflowId: string,
  runtime?: { values?: Record<string, string>; aliases?: Record<string, string>; lastRunSecrets?: string[] },
): Promise<typeof runtime> {
  if (!runtime?.lastRunSecrets?.length) return runtime;
  const stored = await readStoredBindings(workflowId);
  const values = { ...(runtime.values ?? {}) };
  for (const key of runtime.lastRunSecrets) {
    const binding = stored[key];
    if (binding?.mode === 'value' && binding.secret && binding.value) {
      values[key] = decrypt(binding.value, masterKeyHex());
    }
  }
  return { ...runtime, values };
}
