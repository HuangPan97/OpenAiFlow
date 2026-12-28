import {EventEmitter} from 'node:events';
import {type Browser, type BrowserContext} from 'playwright';
import {launchBrowser} from './browserLauncher.js';
import {saveDownloadsToFolder} from './downloadHelper.js';

export interface RecordingStep {
  index: number;
  type: 'navigate' | 'click' | 'fill' | 'select' | 'press' | 'wait';
  ts: number;
  url?: string;
  selector?: string;
  selectorType?: 'css' | 'xpath';
  value?: string;
  key?: string;
  isPassword?: boolean;
  tagName?: string;
  label?: string;
  role?: string;
  name?: string;
  /** 动态文本（如时间范围）的正则匹配模式，避免录制时的精确时间在执行时失效 */
  textPattern?: string;
}

export interface RecordingLog {
  version: number;
  startedAt: string;
  finishedAt: string;
  url: string;
  steps: RecordingStep[];
}

/** 注入到被录制页面的采集脚本：捕获点击、输入、选择、按键与导航 */
export const INJECTED_SCRIPT = `
(() => {
  if (window.__AIFLOW_RECORDING_INSTALLED__) return;
  window.__AIFLOW_RECORDING_INSTALLED__ = true;
  window.__AIFLOW_RECORDING__ = [];

  const cssEscape = (s) => (window.CSS && CSS.escape) ? CSS.escape(s) : String(s).replace(/["\\\\]/g, '\\\\$&');
  const getXPath = (el) => {
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && parts.length < 8) {
      let part = cur.tagName.toLowerCase();
      if (cur.id) { parts.unshift(part + '[@id="' + cur.id + '"]'); break; }
      const siblings = cur.parentElement ? Array.from(cur.parentElement.children).filter(n => n.tagName === cur.tagName) : [];
      if (siblings.length > 1) part += '[' + (siblings.indexOf(cur) + 1) + ']';
      parts.unshift(part);
      cur = cur.parentElement;
    }
    return '/' + parts.join('/');
  };
  // 与 Playwright 的可访问名称计算对齐：aria-labelledby > aria-label > label > title > placeholder
  const labelOf = (el) => {
    if (!el || !el.getAttribute) return '';
    const norm = (s) => String(s || '').replace(/\\s+/g, ' ').trim().slice(0, 60);
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const text = labelledBy.split(/\\s+/).map((id) => {
        const ref = document.getElementById(id);
        return ref ? norm(ref.innerText || ref.textContent) : '';
      }).filter(Boolean).join(' ');
      if (text) return norm(text);
    }
    const aria = el.getAttribute('aria-label');
    if (aria) return norm(aria);
    if (el.labels && el.labels.length) {
      const text = Array.from(el.labels).map((l) => norm(l.innerText || l.textContent)).filter(Boolean).join(' ');
      if (text) return norm(text);
    }
    const title = el.getAttribute('title');
    if (title) return norm(title);
    const placeholder = el.getAttribute('placeholder');
    if (placeholder) return norm(placeholder);
    if (el.tagName === 'BUTTON' || el.tagName === 'A' || el.tagName === 'SPAN' || el.tagName === 'LI') {
      return norm(el.innerText || el.textContent);
    }
    return '';
  };
  const roleOf = (el) => {
    if (!el || !el.getAttribute) return '';
    const explicit = el.getAttribute('role');
    if (explicit) return explicit.trim().split(/\\s+/)[0];
    // 菜单项通常是 <a>/<button> 内的 <span>，继承最近可交互祖先的角色
    const interactive = el.closest ? el.closest('a[href], button') : null;
    if (interactive) {
      const tag = interactive.tagName.toLowerCase();
      if (tag === 'a') return 'link';
      if (tag === 'button') return 'button';
    }
    const tag = (el.tagName || '').toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (tag === 'textarea') return 'textbox';
    if (tag === 'button') return 'button';
    if (tag === 'select') return 'combobox';
    if (tag === 'a') return el.getAttribute('href') ? 'link' : '';
    if (tag === 'input') {
      if (['submit', 'button', 'reset', 'image'].includes(type)) return 'button';
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      // 密码框在 ARIA 中没有 textbox 角色，getByRole('textbox') 无法匹配，需走 selector 兜底
      if (type === 'hidden' || type === 'password') return '';
      return 'textbox';
    }
    return '';
  };
  // 把日期时间文本转为可复用正则，供执行阶段匹配动态变化的时间范围
  const textPatternOf = (s) => {
    if (!s) return undefined;
    const re = /(\\d{4}[-/]\\d{1,2}[-/]\\d{1,2}(?:[ T]\\d{1,2}:\\d{2}(?::\\d{2})?)?)/g;
    if (!re.test(s)) return undefined;
    re.lastIndex = 0;
    const token = '\\u0000';
    const masked = String(s).replace(re, token);
    const escaped = Array.from(masked).map((ch) => ('.^$*+?()[]{}|\\\\'.indexOf(ch) >= 0 ? '\\\\' + ch : ch)).join('');
    return escaped.split(token).join('\\\\d{4}[-/]\\\\d{1,2}[-/]\\\\d{1,2}(?:[ T]\\\\d{1,2}:\\\\d{2}(?::\\\\d{2})?)?');
  };
  const describe = (el) => {
    const tag = (el.tagName || '').toLowerCase();
    const label = labelOf(el);
    const role = roleOf(el);
    const name = el.getAttribute ? el.getAttribute('name') : null;
    const textPattern = textPatternOf(label);
    const base = { selectorType: 'css', tagName: tag, label, role, name: name || undefined, ...(textPattern ? { textPattern } : {}) };
    if (el.getAttribute) {
      const testId = el.getAttribute('data-testid') || el.getAttribute('data-test-id');
      if (testId) return Object.assign({}, base, { selector: '[data-testid="' + testId + '"]' });
      // name 比 React 自动生成的 id（如 _r_1_-form-item）稳定得多，优先使用
      if (name) return Object.assign({}, base, { selector: tag + '[name="' + name + '"]' });
      const ariaLabel = el.getAttribute('aria-label');
      if (ariaLabel) return Object.assign({}, base, { selector: tag + '[aria-label="' + ariaLabel + '"]' });
      const placeholder = el.getAttribute('placeholder');
      if (placeholder) return Object.assign({}, base, { selector: tag + '[placeholder="' + placeholder + '"]' });
      // 跳过 React useId 这类每次渲染会变化的自动 id
      if (el.id && !/^_r_/.test(el.id)) return Object.assign({}, base, { selector: '#' + cssEscape(el.id) });
    }
    const segments = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && segments.length < 4) {
      const t = cur.tagName.toLowerCase();
      if (cur.id) { segments.unshift('#' + cssEscape(cur.id)); break; }
      const parent = cur.parentElement;
      const siblings = parent ? Array.from(parent.children).filter(n => n.tagName === cur.tagName) : [];
      segments.unshift(siblings.length > 1 ? t + ':nth-of-type(' + (siblings.indexOf(cur) + 1) + ')' : t);
      cur = parent;
    }
    return Object.assign({}, base, { selector: getXPath(el), selectorType: 'xpath' });
  };
  // 在被录制页面上高亮当前操作元素并浮出选择器提示，类似 Playwright Inspector 的回显
  let echoTimer = null;
  const echoOperation = (el, d, actionText) => {
    try {
      const prev = document.getElementById('__aiflow_echo_');
      if (prev) prev.remove();
      const rect = el.getBoundingClientRect();
      if (!rect.width && !rect.height) return;
      const esc = (s) => String(s).replace(/\\\\/g, '\\\\\\\\').replace(/'/g, "\\\\'");
      const hint = (d.label && d.role)
        ? "getByRole('" + d.role + "', { name: '" + esc(d.label) + "' })"
        : (d.selectorType === 'xpath' ? "locator('xpath=" + esc(d.selector) + "')" : "locator('" + esc(d.selector) + "')");
      const box = document.createElement('div');
      box.id = '__aiflow_echo_';
      box.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;left:0;top:0;';
      const outline = document.createElement('div');
      outline.style.cssText = 'position:fixed;left:' + rect.left + 'px;top:' + rect.top + 'px;width:' + rect.width + 'px;height:' + rect.height + 'px;border:2px solid #ef4444;background:rgba(239,68,68,0.09);border-radius:3px;box-sizing:border-box;';
      const tip = document.createElement('div');
      tip.style.cssText = 'position:fixed;left:' + Math.max(4, rect.left) + 'px;top:' + (rect.top > 40 ? rect.top - 28 : rect.bottom + 6) + 'px;max-width:520px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;background:rgba(15,23,42,0.92);color:#f8fafc;font:11px/20px ui-monospace,SFMono-Regular,Menlo,monospace;padding:2px 8px;border-radius:4px;box-shadow:0 2px 8px rgba(0,0,0,0.2);';
      tip.textContent = hint + (actionText ? '  ' + actionText : '');
      box.appendChild(outline);
      box.appendChild(tip);
      (document.body || document.documentElement).appendChild(box);
      if (echoTimer) clearTimeout(echoTimer);
      echoTimer = setTimeout(() => { box.remove(); }, 2000);
    } catch (_) { /* 回显失败不影响录制 */ }
  };
  const safeUrl = (raw) => {
    try {
      const u = new URL(raw, location.href);
      for (const name of Array.from(u.searchParams.keys())) {
        if (/pass|pwd|secret|token|api[_-]?key|auth/i.test(name)) u.searchParams.set(name, '****');
      }
      return u.href;
    } catch {
      return raw;
    }
  };
  let fillTimer = null;
  let fillData = null;
  let lastPushed = null;
  const push = (step) => {
    // 有其他操作时先落盘尚未结束的输入，保证步骤顺序正确
    if (step.type !== 'fill' && fillTimer) flushFill();
    const full = Object.assign({ ts: Date.now() }, step);
    full.url = safeUrl(full.url || location.href);
    // 连续点击同一元素（手误连点）合并为一次
    if (full.type === 'click' && lastPushed && lastPushed.type === 'click' &&
        lastPushed.selector === full.selector && lastPushed.selectorType === full.selectorType &&
        full.ts - lastPushed.ts < 2000) {
      lastPushed.ts = full.ts;
      return;
    }
    lastPushed = full;
    // 主进程注册了 exposeBinding 时直接上报，跨页面跳转不丢失步骤
    if (typeof window.__aiflowPushStep === 'function') {
      window.__aiflowPushStep(full);
    } else {
      window.__AIFLOW_RECORDING__.push(full);
    }
  };
  // 同一输入框连续敲键只产生一条 fill 步骤，避免逐字符生成节点
  const flushFill = () => {
    if (fillTimer) { clearTimeout(fillTimer); fillTimer = null; }
    if (!fillData) return;
    const data = fillData;
    fillData = null;
    echoOperation(data.el, data.d, '.fill(' + JSON.stringify(data.value.slice(0, 30)) + ')');
    push(Object.assign({ type: 'fill', value: data.value, isPassword: data.isPassword || undefined }, data.d));
  };

  push({ type: 'navigate', url: location.href });

  const origPush = history.pushState;
  history.pushState = function() {
    const r = origPush.apply(this, arguments);
    push({ type: 'navigate', url: location.href });
    return r;
  };
  const origReplace = history.replaceState;
  history.replaceState = function() {
    const r = origReplace.apply(this, arguments);
    push({ type: 'navigate', url: location.href });
    return r;
  };
  window.addEventListener('popstate', () => push({ type: 'navigate', url: location.href }));
  window.addEventListener('beforeunload', flushFill);

  document.addEventListener('click', (ev) => {
    const el = ev.target && ev.target.closest ? ev.target.closest('*') : ev.target;
    if (!el || el === document || el === document.documentElement) return;
    const d = describe(el);
    echoOperation(el, d, '.click()');
    push(Object.assign({ type: 'click', tagName: d.tagName }, d));
  }, true);

  document.addEventListener('input', (ev) => {
    const el = ev.target;
    if (!el || !['INPUT', 'TEXTAREA'].includes(el.tagName)) return;
    if (el.type === 'hidden') return;
    if (fillData && fillData.el !== el) flushFill();
    const d = describe(el);
    // 密码框仅记录占位符，绝不把明文写入日志或发送给 AI
    const isPassword = el.type === 'password';
    const value = isPassword ? '{{PASSWORD}}' : (el.value ?? '');
    echoOperation(el, d, '.fill(' + JSON.stringify(value.slice(0, 30)) + ')');
    fillData = { el, d, value, isPassword };
    if (fillTimer) clearTimeout(fillTimer);
    fillTimer = setTimeout(flushFill, 500);
  }, true);

  document.addEventListener('change', (ev) => {
    const el = ev.target;
    if (el && el.tagName === 'SELECT') {
      const d = describe(el);
      echoOperation(el, d, '.selectOption(' + JSON.stringify(el.value ?? '') + ')');
      push(Object.assign({ type: 'select', value: el.value ?? '' }, d));
    }
  }, true);

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.target && ['INPUT', 'TEXTAREA'].includes(ev.target.tagName)) {
      const el = ev.target;
      const d = describe(el);
      echoOperation(el, d, ".press('Enter')");
      push(Object.assign({ type: 'press', key: 'Enter', isPassword: el.type === 'password' }, d));
    }
  }, true);
})();
`;

export class RecordingService extends EventEmitter {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private startedAt = '';
  private initialUrl = '';
  private steps: RecordingStep[] = [];

  get isRecording(): boolean {
    return this.browser !== null;
  }

  async start(url = 'about:blank'): Promise<void> {
    if (this.browser) throw new Error('录制已经在进行中');
    this.steps = [];
    this.browser = await launchBrowser({
      headless: process.env.AIFLOW_PLAYWRIGHT_HEADLESS === '1',
    });
    this.context = await this.browser.newContext({
      viewport: { width: 1366, height: 900 },
      locale: 'zh-CN',
      acceptDownloads: true,
    });
    await this.context.exposeBinding('__aiflowPushStep', (_source, step: Record<string, unknown>) => {
      // 同一控件连续输入合并到上一条 fill，避免同一字段产生多个步骤/节点
      const last = this.steps[this.steps.length - 1];
      if (
        step.type === 'fill' &&
        last &&
        last.type === 'fill' &&
        last.selector === step.selector &&
        last.selectorType === step.selectorType
      ) {
        last.value = step.value as string | undefined;
        last.ts = Number(step.ts) || Date.now();
        last.isPassword = (step.isPassword as boolean | undefined) ?? last.isPassword;
        return;
      }
      // 页面内合并之外的补充：连续同定位点击（2 秒内）视为手误，合并为一次
      if (
        step.type === 'click' &&
        last &&
        last.type === 'click' &&
        last.selector === step.selector &&
        last.selectorType === step.selectorType &&
        (Number(step.ts) || Date.now()) - last.ts < 2000
      ) {
        last.ts = Number(step.ts) || Date.now();
        return;
      }
      const item = { ...step, index: this.steps.length + 1 } as RecordingStep;
      this.steps.push(item);
      this.emit('step', item);
    });
    await this.context.addInitScript(INJECTED_SCRIPT);
    const page = await this.context.newPage();
    saveDownloadsToFolder(page);
    this.startedAt = new Date().toISOString();
    this.initialUrl = url;
    if (url && url !== 'about:blank') await page.goto(url, { waitUntil: 'domcontentloaded' });
  }

  async stop(): Promise<RecordingLog> {
    if (!this.browser) throw new Error('当前没有进行中的录制');
    const browser = this.browser;
    const steps = [...this.steps].sort((a, b) => a.ts - b.ts).map((s, i) => ({ ...s, index: i + 1 }));
    this.browser = null;
    this.context = null;
    this.steps = [];
    await browser.close().catch(() => {});
    if (!steps.some((s) => s.type === 'navigate')) {
      const fallback: RecordingStep = {
        index: 1,
        type: 'navigate',
        ts: Date.now(),
        url: this.initialUrl,
      };
      steps.unshift(fallback);
      steps.forEach((s, i) => (s.index = i + 1));
    }
    return {
      version: 1,
      startedAt: this.startedAt,
      finishedAt: new Date().toISOString(),
      url: this.initialUrl,
      steps,
    };
  }
}

export const recordingService = new RecordingService();
