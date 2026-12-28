import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';

import {db, initContext} from '../dist-electron/context.js';
import {INJECTED_SCRIPT} from '../dist-electron/services/recordingService.js';
import {upsertVariable} from '../dist-electron/services/variableService.js';
import {createWorkflow, deleteWorkflow, saveFlow} from '../dist-electron/services/workflowService.js';
import {executeWorkflow} from '../dist-electron/services/executionService.js';

process.env.AIFLOW_PLAYWRIGHT_HEADLESS = '1';
process.env.AIFLOW_MASTER_KEY = 'c'.repeat(64);

const HTML = `<!doctype html><html><body>
  <form id="login" action="/done" method="get">
    <input id="user" name="user" placeholder="用户名" />
    <input id="pwd" name="pwd" type="password" placeholder="密码" />
    <select id="role" name="role"><option value="admin">admin</option><option value="guest">guest</option></select>
    <button id="submit" type="submit">登录</button>
  </form>
  <div id="result"></div>
  <button id="tap" type="button">点我</button>
  <ul id="side"><li><a href="/keys"><span>API 密钥</span></a></li></ul>
</body></html>`;

let server;
let baseUrl;
let tmp;
let pageHits = 0;
let extraServer = null;

test.before(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'aiflow-browser-'));
  await initContext(tmp);
  await db().getRepository('Setting').save({ key: 'sessionReuse', value: '0' });
  server = createServer((req, res) => {
    if (req.url === '/') pageHits += 1;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(HTML);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  if (extraServer) {
    extraServer.closeAllConnections();
    extraServer.close();
    extraServer = null;
  }
  await db().destroy();
  rmSync(tmp, { recursive: true, force: true });
});

test('录制脚本捕获点击/输入/选择，密码框只记占位符且跳转不丢步骤', async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const collected = [];
  // 与主进程 RecordingService 相同的 exposeBinding 上报机制
  await context.exposeBinding('__aiflowPushStep', (_source, step) => collected.push(step));
  await context.addInitScript(INJECTED_SCRIPT);
  const page = await context.newPage();
  await page.goto(baseUrl);
  await page.fill('#user', 'alice');
  await page.fill('#pwd', 'TopSecret123');
  await page.selectOption('#role', 'guest');
  await page.click('#submit');
  await page.waitForLoadState('domcontentloaded');

  const steps = collected;
  await browser.close();

  const types = steps.map((s) => s.type);
  assert.ok(types.includes('navigate'));
  assert.ok(types.includes('click'));
  assert.ok(types.includes('select'));
  const fillUser = steps.find((s) => s.name === 'user');
  const fillPwd = steps.find((s) => s.name === 'pwd');
  assert.equal(fillUser.value, 'alice');
  assert.equal(fillPwd.value, '{{PASSWORD}}');
  assert.equal(fillPwd.isPassword, true);
  assert.equal(fillUser.role, 'textbox');
  assert.equal(fillPwd.role || '', ''); // 密码框无 ARIA role，走 selector 兜底
  assert.ok(fillUser.label && fillPwd.label);
  assert.ok(!JSON.stringify(steps).includes('TopSecret123'));
});

test('同一输入框连续输入合并为一条填充步骤', async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const collected = [];
  await context.exposeBinding('__aiflowPushStep', (_source, step) => collected.push(step));
  await context.addInitScript(INJECTED_SCRIPT);
  const page = await context.newPage();
  await page.goto(baseUrl);
  await page.locator('#user').pressSequentially('13800138000', { delay: 20 });
  await page.waitForTimeout(700);
  await browser.close();

  const userFills = collected.filter((s) => s.type === 'fill' && s.name === 'user');
  assert.equal(userFills.length, 1);
  assert.equal(userFills[0].value, '13800138000');
});

test('执行引擎优先使用 role + ariaName 的 getByRole 定位', async () => {
  const flow = await createWorkflow('语义定位测试');
  await saveFlow(
    flow.id,
    [
      { id: 'n1', type: 'browserAction', position: { x: 140, y: 80 }, data: { label: '打开页面', action: 'navigate', url: baseUrl } },
      { id: 'n2', type: 'browserAction', position: { x: 140, y: 240 }, data: { label: '输入用户名', action: 'fill', role: 'textbox', ariaName: '用户名', value: 'alice' } },
    ],
    [],
  );
  const logs = await executeWorkflow(flow.id);
  assert.equal(logs.length, 2);
  assert.ok(logs.every((l) => l.status === 'ok'));
});

test('菜单 span 记录语义角色，且脆弱 XPath 可通过节点名文本兜底执行', async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const collected = [];
  await context.exposeBinding('__aiflowPushStep', (_source, step) => collected.push(step));
  await context.addInitScript(INJECTED_SCRIPT);
  const page = await context.newPage();
  await page.goto(baseUrl);
  await page.locator('#side a span').click();
  await browser.close();
  const click = collected.find((s) => s.type === 'click' && s.label === 'API 密钥');
  assert.equal(click?.role, 'link');

  const flow = await createWorkflow('菜单文本兜底测试');
  await saveFlow(
    flow.id,
    [
      { id: 'n1', type: 'browserAction', position: { x: 140, y: 80 }, data: { label: '打开页面', action: 'navigate', url: baseUrl } },
      { id: 'n2', type: 'browserAction', position: { x: 140, y: 240 }, data: { label: '点击侧边栏菜单项（API 密钥）', action: 'click', selectorType: 'xpath', selector: '/div/div/div/div[2]/ul/li[3]/a/span' } },
    ],
    [],
  );
  const logs = await executeWorkflow(flow.id);
  assert.ok(logs.every((l) => l.status === 'ok'));
});

test('点击已跳转到目标页时，后续同 URL 的 navigate 节点不再重复刷新', async () => {
  pageHits = 0;
  const flow = await createWorkflow('跳过重复导航测试');
  await saveFlow(
    flow.id,
    [
      { id: 'n1', type: 'browserAction', position: { x: 140, y: 80 }, data: { label: '打开页面', action: 'navigate', url: baseUrl } },
      { id: 'n2', type: 'browserAction', position: { x: 140, y: 240 }, data: { label: '点击跳转', action: 'click', selector: '#side a' } },
      { id: 'n3', type: 'wait', position: { x: 140, y: 400 }, data: { label: '等待', timeoutMs: 300 } },
      { id: 'n4', type: 'browserAction', position: { x: 140, y: 560 }, data: { label: '重复进入页面', action: 'navigate', url: `${baseUrl}/keys` } },
    ],
    [],
  );
  const logs = await executeWorkflow(flow.id);
  assert.ok(logs.every((l) => l.status === 'ok'));
  assert.ok(logs[3].detail.includes('跳过重复导航'));
  assert.equal(pageHits, 1, '同 URL 的重复 navigate 不应再次请求页面');
});

test('执行复用登录态：首次登录保存加密会话，再次执行跳过登录段', async () => {
  const {listSessions, clearSessions} = await import('../dist-electron/services/sessionService.js');
  const authServer = createServer((req, res) => {
    if (req.url === '/login') {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end('<form id="f"><input id="pwd" name="pwd" type="password"><button id="go">登录</button></form><script>document.getElementById("go").onclick=()=>{document.cookie="auth=1; path=/";location.href="/dashboard"}</script>');
    } else if (req.url === '/dashboard') {
      const authed = (req.headers.cookie || '').includes('auth=1');
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end(authed ? '<div id="ok">已登录</div>' : '<script>location.href="/login"</script>');
    } else {
      res.writeHead(302, {Location: '/login'});
      res.end();
    }
  });
  extraServer = authServer;
  await new Promise((r) => authServer.listen(0, '127.0.0.1', r));
  const authOrigin = `http://127.0.0.1:${authServer.address().port}`;
  await clearSessions();
  await db().getRepository('Setting').save({ key: 'sessionReuse', value: '1' });

  const flow = await createWorkflow('会话复用测试');
  await saveFlow(
    flow.id,
    [
      { id: 'c0', type: 'condition', position: { x: 140, y: 80 }, data: { label: '登录态判断', conditionType: 'loggedIn', probeUrl: `${authOrigin}/dashboard`, statement: '已登录则跳过登录段' } },
      { id: 'n1', type: 'browserAction', position: { x: 140, y: 240 }, data: { label: '打开登录页', action: 'navigate', url: `${authOrigin}/login` } },
      { id: 'n2', type: 'browserAction', position: { x: 140, y: 400 }, data: { label: '输入密码', action: 'fill', selector: '#pwd', value: '{{PASSWORD}}' } },
      { id: 'n3', type: 'browserAction', position: { x: 140, y: 560 }, data: { label: '点击登录', action: 'click', selector: '#go' } },
      { id: 'n4', type: 'wait', position: { x: 140, y: 720 }, data: { label: '等待', timeoutMs: 300 } },
      { id: 'n5', type: 'browserAction', position: { x: 140, y: 880 }, data: { label: '进入控制台', action: 'navigate', url: `${authOrigin}/dashboard` } },
    ],
    [
      { id: 'e0f', source: 'c0', target: 'n1', sourceHandle: 'false' },
      { id: 'e0t', source: 'c0', target: 'n5', sourceHandle: 'true' },
      { id: 'e12', source: 'n1', target: 'n2' },
      { id: 'e23', source: 'n2', target: 'n3' },
      { id: 'e34', source: 'n3', target: 'n4' },
      { id: 'e45', source: 'n4', target: 'n5' },
    ],
  );
  const first = await executeWorkflow(flow.id, undefined, { values: { PASSWORD: 'secret' } });
  assert.ok(first.every((l) => l.status === 'ok'));
  assert.ok(first.some((l) => l.nodeId === 'c0' && l.detail.includes('false')));
  assert.ok(first.some((l) => l.nodeId === 'n2'), '未登录时应执行填密码');
  const saved = await listSessions();
  assert.ok(saved.some((s) => s.origin === authOrigin), '首次执行后应保存加密会话');

  const second = await executeWorkflow(flow.id, undefined, { values: { PASSWORD: 'should-not-be-used' } });
  assert.ok(second.every((l) => l.status === 'ok'));
  assert.ok(second.some((l) => l.nodeId === 'c0' && l.detail.includes('true')));
  assert.ok(!second.some((l) => l.nodeId === 'n2'), '已登录时走 true 分支，不应再填写密码');
  assert.ok(second.some((l) => l.nodeId === 'n5'), '已登录时仍应执行后续业务节点');

  await clearSessions();
  await db().getRepository('Setting').save({ key: 'sessionReuse', value: '0' });
  await deleteWorkflow(flow.id);
  authServer.closeAllConnections();
  await new Promise((r) => authServer.close(r));
});

test('无登录后业务 navigate 的流程不会误判已登录而跳过登录段', async () => {
  const {listSessions, clearSessions} = await import('../dist-electron/services/sessionService.js');
  const authServer = createServer((req, res) => {
    if (req.url === '/login') {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end('<form id="f"><input id="pwd" name="pwd" type="password"><button id="go">登录</button></form><script>document.getElementById("go").onclick=()=>{document.cookie="auth=1; path=/";location.href="/dashboard"}</script>');
    } else if (req.url === '/dashboard') {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end('<div id="ok">已登录</div>');
    } else {
      // 首页不跳转登录页（和 new-api 一样），仅提供登录入口
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end('<a id="login" href="/login">登录</a>');
    }
  });
  extraServer = authServer;
  await new Promise((r) => authServer.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${authServer.address().port}`;
  await clearSessions();
  await db().getRepository('Setting').save({ key: 'sessionReuse', value: '1' });

  const flow = await createWorkflow('首页不跳转登录测试');
  await saveFlow(
    flow.id,
    [
      { id: 'n1', type: 'browserAction', position: { x: 140, y: 80 }, data: { label: '打开首页', action: 'navigate', url: `${origin}/` } },
      { id: 'n2', type: 'browserAction', position: { x: 140, y: 240 }, data: { label: '点击登录入口', action: 'click', selector: '#login' } },
      { id: 'n3', type: 'browserAction', position: { x: 140, y: 400 }, data: { label: '输入密码', action: 'fill', selector: '#pwd', value: '{{PASSWORD}}' } },
      { id: 'n4', type: 'browserAction', position: { x: 140, y: 560 }, data: { label: '提交登录', action: 'click', selector: '#go' } },
    ],
    [],
  );
  // 预先人为保存该站点会话，模拟重复执行
  const {saveSessionState} = await import('../dist-electron/services/sessionService.js');
  await saveSessionState(origin, { cookies: [{ name: 'auth', value: '1', domain: '127.0.0.1', path: '/' }], origins: [] });
  assert.ok((await listSessions()).some((s) => s.origin === origin));

  const logs = await executeWorkflow(flow.id, undefined, { values: { PASSWORD: 'secret' } });
  assert.ok(logs.every((l) => l.status === 'ok'), JSON.stringify(logs));
  assert.ok(!logs.some((l) => l.detail?.includes('跳过登录段')), '没有登录后业务页面时不应跳过登录段');
  assert.ok(logs.some((l) => l.nodeId === 'n3'), '应执行填写密码步骤');

  await clearSessions();
  await db().getRepository('Setting').save({ key: 'sessionReuse', value: '0' });
  await deleteWorkflow(flow.id);
  authServer.closeAllConnections();
  await new Promise((r) => authServer.close(r));
  extraServer = null;
});

test('登录态判断：probeUrl 被重定向到首页时判定未登录并走 false 分支', async () => {
  const {listSessions, clearSessions, saveSessionState} = await import('../dist-electron/services/sessionService.js');
  const authServer = createServer((req, res) => {
    if (req.url === '/dashboard') {
      // 会话失效时跳回首页，而非登录页
      res.writeHead(302, {Location: '/'});
      res.end();
    } else if (req.url === '/login') {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end('<button id="go">登录</button>');
    } else {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end('<a id="login" href="/login">登录</a>');
    }
  });
  extraServer = authServer;
  await new Promise((r) => authServer.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${authServer.address().port}`;
  await clearSessions();
  await saveSessionState(origin, { cookies: [], origins: [] });
  await db().getRepository('Setting').save({ key: 'sessionReuse', value: '1' });

  const flow = await createWorkflow('重定向首页判定测试');
  await saveFlow(
    flow.id,
    [
      { id: 'c1', type: 'condition', position: { x: 140, y: 80 }, data: { label: '登录态判断', conditionType: 'loggedIn', probeUrl: `${origin}/dashboard` } },
      { id: 'n1', type: 'browserAction', position: { x: 140, y: 240 }, data: { label: '打开登录页', action: 'navigate', url: `${origin}/login` } },
      { id: 'n2', type: 'browserAction', position: { x: 140, y: 400 }, data: { label: '业务步骤', action: 'click', selector: '#go' } },
    ],
    [
      { id: 'e0t', source: 'c1', target: 'n2', sourceHandle: 'true' },
      { id: 'e0f', source: 'c1', target: 'n1', sourceHandle: 'false' },
      { id: 'e12', source: 'n1', target: 'n2' },
    ],
  );
  const logs = await executeWorkflow(flow.id);
  assert.ok(logs.every((l) => l.status === 'ok'), JSON.stringify(logs));
  assert.ok(logs.some((l) => l.nodeId === 'c1' && l.detail.includes('重定向到')));
  assert.ok(logs.some((l) => l.nodeId === 'n1'), '被重定向到首页必须走 false 分支执行登录');
  assert.ok(logs.some((l) => l.nodeId === 'n2'));

  await clearSessions();
  await db().getRepository('Setting').save({ key: 'sessionReuse', value: '0' });
  await deleteWorkflow(flow.id);
  authServer.closeAllConnections();
  await new Promise((r) => authServer.close(r));
  extraServer = null;
});

test('分支判断节点按表达式结果走 true/false 出边', async () => {
  const flow = await createWorkflow('表达式分支测试');
  await saveFlow(
    flow.id,
    [
      { id: 'c1', type: 'condition', position: { x: 140, y: 80 }, data: { label: '判断', conditionType: 'expression', expression: "{{FLAG}} == 'yes'" } },
      { id: 'n1', type: 'wait', position: { x: 140, y: 240 }, data: { label: 'true 分支', timeoutMs: 10 } },
      { id: 'n2', type: 'wait', position: { x: 140, y: 400 }, data: { label: 'false 分支', timeoutMs: 10 } },
    ],
    [
      { id: 'e1', source: 'c1', target: 'n1', sourceHandle: 'true' },
      { id: 'e2', source: 'c1', target: 'n2', sourceHandle: 'false' },
    ],
  );
  const yes = await executeWorkflow(flow.id, undefined, { values: { FLAG: 'yes' } });
  assert.ok(yes.some((l) => l.nodeId === 'n1'));
  assert.ok(!yes.some((l) => l.nodeId === 'n2'));
  const no = await executeWorkflow(flow.id, undefined, { values: { FLAG: 'no' } });
  assert.ok(no.some((l) => l.nodeId === 'n2'));
  assert.ok(!no.some((l) => l.nodeId === 'n1'));
  await deleteWorkflow(flow.id);
});

test('流程执行引擎在后端解密 {{变量}} 并注入 Playwright', async () => {
  const password = 'DecryptedInBackend@2026';
  await upsertVariable({ key: 'LOGIN_PWD', type: 'password', value: password });
  const flow = await createWorkflow('端到端执行测试');
  await saveFlow(
    flow.id,
    [
      { id: 'n1', type: 'browserAction', position: { x: 80, y: 120 }, data: { label: '打开页面', action: 'navigate', url: baseUrl } },
      { id: 'n2', type: 'browserAction', position: { x: 340, y: 120 }, data: { label: '输入密码', action: 'fill', selector: '#pwd', value: '{{LOGIN_PWD}}' } },
      { id: 'n3', type: 'browserAction', position: { x: 600, y: 120 }, data: { label: '读取结果', action: 'wait', timeoutMs: 100 } },
    ],
    [],
  );
  const logs = await executeWorkflow(flow.id);
  assert.equal(logs.length, 3);
  assert.ok(logs.every((l) => l.status === 'ok'));
});

test('录制时对同一元素连续手误点击自动合并为一次', async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const collected = [];
  await context.exposeBinding('__aiflowPushStep', (_source, step) => collected.push(step));
  await context.addInitScript(INJECTED_SCRIPT);
  const page = await context.newPage();
  await page.goto(baseUrl);
  await page.click('#tap');
  await page.click('#tap');
  await page.click('#tap');
  await page.waitForTimeout(100);
  await browser.close();

  assert.equal(collected.filter((s) => s.type === 'click' && s.selector === '#tap').length, 1);
});

test('动态时间范围选择器按 textPattern 正则匹配执行', async () => {
  const timeServer = createServer((req, res) => {
    const end = new URL(req.url, 'http://x').searchParams.get('end') || '17:44:43';
    const label = `2026-12-25 00:00:00 ~ 2026-12-25 ${end}`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><body>
      <div id="range" role="button" aria-label="${label}" onclick="document.getElementById('state').textContent='opened'">${label}</div>
      <div id="state"></div>
    </body></html>`);
  });
  extraServer = timeServer;
  await new Promise((r) => timeServer.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${timeServer.address().port}`;

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const collected = [];
  await context.exposeBinding('__aiflowPushStep', (_source, step) => collected.push(step));
  await context.addInitScript(INJECTED_SCRIPT);
  const page = await context.newPage();
  await page.goto(`${origin}/?end=17:44:43`);
  await page.click('#range');
  await browser.close();
  const recorded = collected.find((s) => s.type === 'click' && s.role === 'button');
  assert.ok(recorded.textPattern, '录制时应采集动态时间文本模式');
  assert.ok(!JSON.stringify(recorded.textPattern).includes('17:44:43'));

  // 执行时页面时间已变化（17:52:36），仍应命中
  const flow = await createWorkflow('动态时间选择器测试');
  await saveFlow(flow.id, [
    { id: 'n1', type: 'browserAction', position: { x: 140, y: 80 }, data: { label: '打开页面', action: 'navigate', url: `${origin}/?end=17:52:36` } },
    { id: 'n2', type: 'browserAction', position: { x: 140, y: 240 }, data: { label: '打开时间范围选择器', action: 'click', ariaName: recorded.label, textPattern: recorded.textPattern } },
  ], []);
  const logs = await executeWorkflow(flow.id);
  assert.ok(logs.every((l) => l.status === 'ok'), JSON.stringify(logs));

  // 存量流程（没有 textPattern，仅保留录制时的精确时间文本）也能动态匹配
  const legacy = await createWorkflow('存量时间选择器测试');
  await saveFlow(legacy.id, [
    { id: 'n1', type: 'browserAction', position: { x: 140, y: 80 }, data: { label: '打开页面', action: 'navigate', url: `${origin}/?end=17:52:36` } },
    { id: 'n2', type: 'browserAction', position: { x: 140, y: 240 }, data: { label: '打开时间范围选择器', action: 'click', ariaName: recorded.label } },
  ], []);
  const legacyLogs = await executeWorkflow(legacy.id);
  assert.ok(legacyLogs.every((l) => l.status === 'ok'), JSON.stringify(legacyLogs));

  await deleteWorkflow(legacy.id);
  await deleteWorkflow(flow.id);
  timeServer.closeAllConnections();
  await new Promise((r) => timeServer.close(r));
  extraServer = null;
});
