import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {type BrowserContext, type Locator, type Page} from 'playwright';
import {launchBrowser} from './browserLauncher.js';
import {saveDownloadsToFolder} from './downloadHelper.js';
import {db, getUserDataDir} from '../context.js';
import {Setting} from '../db/entities.js';
import {loadSessionState, originOf, saveSessionState} from './sessionService.js';
import {PLACEHOLDER_NAME, resolveVariablePlaceholders} from './variableService.js';
import {type FlowEdge, type FlowNode, getWorkflowDetail} from './workflowService.js';

export interface ExecutionLog {
  nodeId: string;
  label: string;
  action: string;
  status: 'ok' | 'error';
  detail?: string;
}

export interface ExecutionRuntime {
  /** 仅本次执行的明文值，不落库，优先级最高 */
  values?: Record<string, string>;
  /** 占位符名 -> 环境变量 ID（唯一标识），明文由主进程按 ID 解密 */
  aliases?: Record<string, string>;
  /** 使用上次记住的密码类明文；仅主进程从加密映射中解密注入 */
  lastRunSecrets?: string[];
}

const DATE_TIME_PATTERN = '\\d{4}[-/]\\d{1,2}[-/]\\d{1,2}(?:[ T]\\d{1,2}:\\d{2}(?::\\d{2})?)?';
const DATE_RANGE_RE = new RegExp(`${DATE_TIME_PATTERN}\\s*[~～至-]\\s*${DATE_TIME_PATTERN}`);

function regexFromPattern(raw: unknown): RegExp | null {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    return new RegExp(raw);
  } catch {
    return null;
  }
}

/** 把录制时的精确日期/时间文本泛化为正则，避免执行时时间变化导致定位超时 */
function dynamicTextRegex(text: string): RegExp | null {
  const datetime = /\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?/g;
  if (!datetime.test(text)) return null;
  datetime.lastIndex = 0;
  const token = '\u0000';
  const masked = text.replace(datetime, token);
  const escaped = masked.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return regexFromPattern(escaped.split(token).join(DATE_TIME_PATTERN));
}

function locatorForSelector(page: Page, data: Record<string, unknown>): Locator {
  const selector = String(data.selector ?? '');
  return data.selectorType === 'xpath' ? page.locator(`xpath=${selector}`) : page.locator(selector);
}

/** 依次尝试多种定位方式，避免页面语言变化或 React 动态 ID 导致卡死 */
async function runWithLocator(
  page: Page,
  data: Record<string, unknown>,
  run: (locator: Locator, timeout: number) => Promise<unknown>,
): Promise<void> {
  const role = typeof data.role === 'string' ? data.role.trim() : '';
  const ariaName = typeof data.ariaName === 'string' ? data.ariaName.trim() : '';
  const selector = String(data.selector ?? '');
  const attrName = typeof data.name === 'string' ? data.name.trim() : '';
  const isPassword =
    Boolean(data.isPassword) ||
    String(data.value ?? '').includes('{{PASSWORD}}') ||
    String(data.label ?? '').includes('密码');

  const labelText = String(data.label ?? '');
  const quoted = labelText.match(/[（(「『"']([^）)」』"']{2,40})[）)」』"']/)?.[1]?.trim();
  const ariaDynamic = dynamicTextRegex(ariaName);
  const quotedDynamic = dynamicTextRegex(quoted ?? '');
  const pattern =
    regexFromPattern(data.textPattern) ?? ariaDynamic ?? quotedDynamic ?? dynamicTextRegex(labelText);
  const isClick = data.action === 'click' || !data.action;

  const candidates: Locator[] = [];
  if (role && ariaName) {
    candidates.push(
      page.getByRole(role as Parameters<Page['getByRole']>[0], { name: ariaDynamic ?? ariaName }).first(),
    );
  }
  // 动态文本（时间范围等）按正则匹配，避免录制时的精确时间在执行时失效
  if (pattern && isClick) {
    candidates.push(page.getByText(pattern, { exact: false }).first());
  }
  if (selector) candidates.push(locatorForSelector(page, data).first());
  if (attrName) candidates.push(page.locator(`[name="${attrName.replace(/"/g, '\\"')}"]`).first());
  if (ariaName) {
    if (ariaDynamic && pattern) {
      candidates.push(page.getByPlaceholder(pattern, { exact: false }).first());
      candidates.push(page.getByLabel(pattern, { exact: false }).first());
    } else {
      candidates.push(page.getByPlaceholder(ariaName).first());
      candidates.push(page.getByLabel(ariaName).first());
    }
    if (isClick && !ariaDynamic) {
      candidates.push(page.getByText(ariaName, { exact: false }).first());
    }
  }
  if (isClick) {
    if (quoted && !quotedDynamic && quoted !== ariaName) {
      candidates.push(page.getByText(quoted, { exact: false }).first());
    }
    if (/时间|日期|范围|~|～/.test([ariaName, quoted, labelText].join(' '))) {
      candidates.push(page.getByText(DATE_RANGE_RE).first());
    }
  }
  if (isPassword) candidates.push(page.locator('input[type="password"]').first());

  if (candidates.length === 0) {
    throw new Error('节点缺少可用的 role/ariaName、selector 或 name 定位信息');
  }
  let lastError: unknown = null;
  for (const locator of candidates) {
    try {
      await run(locator, 2500);
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

async function resolveTextFields(
  data: Record<string, unknown>,
  workflowId: string,
  runtime?: ExecutionRuntime,
): Promise<Record<string, unknown>> {
  const resolved: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (typeof value !== 'string') {
      resolved[key] = value;
      continue;
    }
    const text = await resolveVariablePlaceholders(value, workflowId, runtime);
    const unresolved = text.match(new RegExp(`\\{\\{\\s*(${PLACEHOLDER_NAME})\\s*\\}\\}`));
    if (unresolved) {
      throw new Error(`变量 {{${unresolved[1]}}} 未解析，请在执行前填写值或引用环境变量`);
    }
    resolved[key] = text;
  }
  return resolved;
}

function normalizeUrl(url: string): string {
  try {
    const u = new URL(url, 'http://localhost');
    return `${u.origin}${u.pathname}${u.search}${u.hash}`.replace(/\/+$/, '');
  } catch {
    return url.replace(/\/+$/, '');
  }
}

function isLoginUrl(url: string): boolean {
  return /login|sign-?in|auth/i.test(url);
}

function evaluateExpression(expr: string): boolean {
  const contains = expr.match(/^contains\(\s*(.+?)\s*,\s*['"](.+?)['"]\s*\)$/i);
  if (contains) return contains[1].includes(contains[2]);
  const eq = expr.match(/^(.+?)\s*(==|!=)\s*['"]?(.+?)['"]?$/);
  if (eq) return eq[2] === '==' ? eq[1].trim() === eq[3].trim() : eq[1].trim() !== eq[3].trim();
  return expr.length > 0 && !/^(false|0|)$/i.test(expr.trim());
}

/** 条件节点求值：内置登录态判断（loggedIn）与文本/变量表达式（expression） */
async function evaluateCondition(
  node: FlowNode,
  env: {
    page: Page;
    workflowId: string;
    runtime?: ExecutionRuntime;
    origin: string;
    defaultProbeUrl: string;
  },
): Promise<{ branch: 'true' | 'false'; detail: string }> {
  const d = (node.data ?? {}) as Record<string, unknown>;
  const conditionType = String(d.conditionType ?? 'loggedIn');
  if (conditionType === 'expression') {
    const raw = String(d.expression ?? '');
    const expr = await resolveVariablePlaceholders(raw, env.workflowId, env.runtime);
    const branch = evaluateExpression(expr) ? 'true' : 'false';
    return { branch, detail: `${expr} → ${branch}` };
  }
  // 内置登录态判断：直接访问目标业务页，必须确实停留在该页且无密码框才算已登录
  const probeUrl = (await resolveVariablePlaceholders(
    String(d.probeUrl ?? '').trim() || env.defaultProbeUrl,
    env.workflowId,
    env.runtime,
  )).trim();
  const page = env.page;
  let loggedIn = false;
  let actualUrl = '';
  try {
    await page.goto(probeUrl, { waitUntil: 'domcontentloaded', timeout: 10000 });
    await page.waitForLoadState('networkidle', { timeout: 1500 }).catch(() => {});
    actualUrl = page.url();
    const hasPasswordField = (await page.locator('input[type="password"]').count()) > 0;
    const arrived = normalizeUrl(actualUrl) === normalizeUrl(probeUrl);
    loggedIn = arrived && !isLoginUrl(actualUrl) && !hasPasswordField;
  } catch {
    loggedIn = false;
  }
  const reason = !loggedIn && actualUrl && normalizeUrl(actualUrl) !== normalizeUrl(probeUrl)
    ? `被重定向到 ${actualUrl}，判定未登录`
    : (loggedIn ? '已登录' : '未登录');
  return {
    branch: loggedIn ? 'true' : 'false',
    detail: `访问 ${probeUrl} → ${reason}（${loggedIn ? 'true' : 'false'}）`,
  };
}

/** 流程执行引擎：按连线图遍历，在后端解密 {{变量}} 后注入 Playwright 上下文 */
export async function executeWorkflow(
  workflowId: string,
  onLog?: (entry: ExecutionLog) => void,
  runtime?: ExecutionRuntime,
): Promise<ExecutionLog[]> {
  const detail = await getWorkflowDetail(workflowId);
  const byId = new Map(detail.nodes.map((n) => [n.id, n]));
  const ordered: FlowNode[] = [...detail.nodes].sort(
    (a, b) => a.position.x - b.position.x || a.position.y - b.position.y,
  );
  const linearNext = new Map<string, FlowNode>();
  ordered.forEach((n, i) => {
    if (i + 1 < ordered.length) linearNext.set(n.id, ordered[i + 1]);
  });
  const hasEdges = detail.edges.length > 0;
  const outgoing = new Map<string, FlowEdge[]>();
  for (const e of detail.edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) continue;
    if (!outgoing.has(e.source)) outgoing.set(e.source, []);
    outgoing.get(e.source)!.push(e);
  }
  for (const edges of outgoing.values()) {
    edges.sort((a, b) => {
      const na = byId.get(a.target)!;
      const nb = byId.get(b.target)!;
      return na.position.y - nb.position.y || na.position.x - nb.position.x;
    });
  }

  const logs: ExecutionLog[] = [];
  const emit = (entry: ExecutionLog) => {
    logs.push(entry);
    onLog?.(entry);
  };

  const screenshotDir = join(getUserDataDir(), 'screenshots');
  mkdirSync(screenshotDir, { recursive: true });

  const reuseSetting = await db().getRepository(Setting).findOneBy({ key: 'sessionReuse' });
  const reuseSession = reuseSetting?.value !== '0';
  const origin = ordered
    .map((n) => originOf(String((n.data ?? {}).url ?? '')))
    .find(Boolean) ?? '';
  const savedState = reuseSession && origin ? await loadSessionState(origin) : null;

  const browser = await launchBrowser({
    headless: process.env.AIFLOW_PLAYWRIGHT_HEADLESS === '1',
  });
  const context = await browser.newContext({
    viewport: { width: 1366, height: 900 },
    locale: 'zh-CN',
    acceptDownloads: true,
    ...(savedState ? { storageState: savedState } : {}),
  });
  const page = await context.newPage();
  saveDownloadsToFolder(page);

  const settle = async () => {
    await page.waitForLoadState('networkidle', { timeout: 1500 }).catch(() => {});
    await page.waitForTimeout(200);
  };

  try {
    const defaultProbeUrl = ordered
      .map((n) => String((n.data ?? {}).url ?? ''))
      .find((url) => originOf(url) === origin && !isLoginUrl(url)) || `${origin}/`;

    let current: FlowNode | undefined = ordered.find((n) => n.type === 'start') ?? ordered[0];
    const visitCount = new Map<string, number>();
    let steps = 0;
    while (current && steps < 200) {
      steps += 1;
      const node: FlowNode = current;
      const visits = (visitCount.get(node.id) ?? 0) + 1;
      if (visits > 3) {
        emit({ nodeId: node.id, label: String(node.data?.label ?? node.id), action: node.type, status: 'error', detail: '检测到循环，停止执行' });
        throw new Error('流程存在循环，已停止执行');
      }
      visitCount.set(node.id, visits);

      const raw = (node.data ?? {}) as Record<string, unknown>;
      const action = String(raw.action ?? node.type ?? '');
      const label = String(raw.label ?? node.id);
      if (['start', 'end'].includes(node.type)) {
        emit({ nodeId: node.id, label, action: node.type, status: 'ok', detail: '跳过（非浏览器动作）' });
      } else if (node.type === 'condition') {
        try {
          const { branch, detail } = await evaluateCondition(node, {
            page,
            workflowId,
            runtime,
            origin,
            defaultProbeUrl,
          });
          emit({ nodeId: node.id, label, action: 'condition', status: 'ok', detail });
          const edges: FlowEdge[] = outgoing.get(node.id) ?? [];
          const nextEdge: FlowEdge | undefined = edges.find((e) => e.sourceHandle === branch)
            ?? edges.find((e) => (e.sourceHandle ?? 'true') === branch);
          current = nextEdge ? byId.get(nextEdge.target) : (hasEdges ? undefined : linearNext.get(node.id));
          continue;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          emit({ nodeId: node.id, label, action: 'condition', status: 'error', detail: message });
          throw new Error(`节点「${label}」执行失败：${message}`);
        }
      } else {
        const data = await resolveTextFields(raw, workflowId, runtime);
        try {
          let detailText: string | undefined;
          switch (action) {
            case 'navigate': {
              const target = String(data.url ?? 'about:blank').trim();
              if (target !== 'about:blank' && normalizeUrl(target) === normalizeUrl(page.url())) {
                detailText = `已在目标页面，跳过重复导航：${target}`;
                break;
              }
              await page.goto(target, { waitUntil: 'domcontentloaded' });
              await settle();
              detailText = page.url();
              break;
            }
            case 'click':
              await runWithLocator(page, data, (l, timeout) => l.click({ timeout }));
              await settle();
              if (Number(data.waitMs) > 0) await page.waitForTimeout(Number(data.waitMs));
              break;
            case 'fill':
              await runWithLocator(page, data, (l, timeout) => l.fill(String(data.value ?? ''), { timeout }));
              break;
            case 'select':
              await runWithLocator(page, data, (l, timeout) => l.selectOption(String(data.value ?? ''), { timeout }));
              break;
            case 'press':
              await page.keyboard.press(String(data.key ?? 'Enter'));
              break;
            case 'wait':
              await page.waitForTimeout(Number(data.timeoutMs ?? 300));
              break;
            case 'screenshot': {
              const file = join(screenshotDir, `${node.id}-${Date.now()}.png`);
              await page.screenshot({ path: file, fullPage: true });
              detailText = file;
              break;
            }
            default:
              throw new Error(`未支持的动作：${action}`);
          }
          emit({ nodeId: node.id, label, action, status: 'ok', detail: detailText });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const hint = `当前页面：${page.url()}`;
          emit({ nodeId: node.id, label, action, status: 'error', detail: `${message}（${hint}）` });
          throw new Error(`节点「${label}」执行失败：${message}（${hint}）`);
        }
      }
      const nextEdge = outgoing.get(node.id)?.[0];
      current = nextEdge ? byId.get(nextEdge.target) : (hasEdges ? undefined : linearNext.get(node.id));
    }

    if (reuseSession && origin) {
      await saveSessionState(origin, await context.storageState()).catch((err) =>
        console.error('[aiflow] 保存站点登录状态失败：', err),
      );
    }
    return logs;
  } finally {
    await browser.close();
  }
}
