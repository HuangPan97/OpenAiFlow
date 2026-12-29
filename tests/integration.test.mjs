import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {db, initContext} from '../dist-electron/context.js';
import {buildAiChatContext, MAX_HISTORY_TURNS, parseRecordingFromMessage} from '../dist-electron/services/aiContext.js';
import {decrypt} from '../dist-electron/security/crypto.js';
import {maskSecret} from '../dist-electron/security/mask.js';
import {
    createModel,
    createProvider,
    deleteModel,
    deleteProvider,
    fetchProviderModels,
    getDecryptedProvider,
    listProviders,
    setActiveModel,
    updateProvider,
} from '../dist-electron/services/providerService.js';
import {
    applyExtractedVariables,
    applyLastRunSecrets,
    collectNodePlaceholders,
    deleteVariable,
    getExecutionBindings,
    listVariables,
    resolveVariablePlaceholders,
    saveExecutionBindings,
    upsertVariable,
} from '../dist-electron/services/variableService.js';
import {
    appendChatMessage,
    createWorkflow,
    dedupeConsecutiveClickNodes,
    deleteWorkflow,
    duplicateWorkflow,
    getWorkflowDetail,
    importWorkflow,
    layoutFlowVertically,
    listWorkflows,
    saveFlow,
} from '../dist-electron/services/workflowService.js';

const TEST_MASTER_KEY = 'b'.repeat(64);
process.env.AIFLOW_MASTER_KEY = TEST_MASTER_KEY;

const tmp = mkdtempSync(join(tmpdir(), 'aiflow-it-'));

test.before(async () => {
  await initContext(tmp);
});

test.after(async () => {
  await db().destroy();
  rmSync(tmp, { recursive: true, force: true });
});

test('预设渠道商与模型：密钥加密/脱敏、同渠道多模型与激活', async () => {
  const { providers } = await listProviders();
  assert.ok(providers.length >= 6);
  const deepseek = providers.find((p) => p.presetKey === 'deepseek');
  assert.ok(deepseek);
  assert.equal(deepseek.name, 'DeepSeek');
  assert.equal(deepseek.hasApiKey, false);

  await updateProvider(deepseek.id, { apiKey: 'sk-1234567890abcd' });
  const first = await createModel({ providerId: deepseek.id, modelName: 'deepseek-chat', displayName: 'DS Chat' });
  const second = await createModel({ providerId: deepseek.id, modelName: 'deepseek-reasoner' });
  assert.equal(first.providerName, 'DeepSeek');
  assert.equal(second.providerName, 'DeepSeek');
  assert.equal(first.name, 'DS Chat');
  assert.equal(first.apiKeyMasked, 'sk-****abcd');

  const after = await listProviders();
  assert.equal(after.providers.find((p) => p.id === deepseek.id).name, 'DeepSeek');
  assert.equal(after.models.filter((m) => m.providerId === deepseek.id).length, 2);

  const row = await db().getRepository('ModelProvider').findOneBy({ id: deepseek.id });
  assert.ok(row.apiKeyEncrypted && row.apiKeyEncrypted.startsWith('v1.'));
  assert.notEqual(row.apiKeyEncrypted, 'sk-1234567890abcd');
  assert.equal(decrypt(row.apiKeyEncrypted, TEST_MASTER_KEY), 'sk-1234567890abcd');

  await setActiveModel(second.id);
  const decrypted = await getDecryptedProvider();
  assert.equal(decrypted.modelName, 'deepseek-reasoner');
  assert.equal(decrypted.apiKey, 'sk-1234567890abcd');
  assert.equal(decrypted.baseUrl, 'https://api.deepseek.com/v1');
});

test('自定义渠道商与多款模型增删', async () => {
  const created = await createProvider({
    name: '本地 Ollama',
    baseUrl: 'http://localhost:11434/v1/',
    apiKey: 'ollama-local-key',
  });
  assert.equal(created.baseUrl, 'http://localhost:11434/v1');
  assert.equal(created.apiKeyMasked, '****-key');
  const m1 = await createModel({ providerId: created.id, modelName: 'qwen2.5:7b' });
  const m2 = await createModel({ providerId: created.id, modelName: 'llama3:8b' });
  const { providers, models } = await listProviders();
  assert.equal(providers.find((p) => p.id === created.id).name, '本地 Ollama');
  assert.equal(models.filter((m) => m.providerId === created.id).length, 2);
  assert.equal(m1.providerName, '本地 Ollama');
  assert.equal(m2.providerName, '本地 Ollama');
  // 相同地址与密钥的自定义连接复用，不重复生成渠道商
  const reused = await createProvider({
    name: '另一个名字',
    baseUrl: 'http://localhost:11434/v1/',
    apiKey: 'ollama-local-key',
  });
  assert.equal(reused.id, created.id);
  await deleteModel(m1.id);
  assert.equal((await listProviders()).models.some((m) => m.id === m1.id), false);
  await deleteModel(m2.id);
  // 最后一个自定义模型删除后，内部渠道商自动清理
  const after = await listProviders();
  assert.equal(after.providers.some((p) => p.id === created.id), false);
  assert.equal(after.models.some((m) => m.providerId === created.id), false);
});

test('Password 变量加密存储、脱敏展示、执行层解密注入', async () => {
  const textVar = await upsertVariable({ key: 'SITE_URL', type: 'text', value: 'https://example.com' });
  const pwdVar = await upsertVariable({ key: 'LOGIN_PWD', type: 'password', value: 'SuperSecret@2026' });
  assert.equal(textVar.displayValue, 'https://example.com');
  assert.equal(pwdVar.displayValue, '****2026');
  assert.notEqual(maskSecret('SuperSecret@2026'), 'SuperSecret@2026');

  const raw = await db().getRepository('EnvironmentVariable').findOneBy({ key: 'LOGIN_PWD' });
  assert.ok(raw.value.startsWith('v1.'));
  assert.notEqual(raw.value, 'SuperSecret@2026');

  const resolved = await resolveVariablePlaceholders('打开 {{SITE_URL}} 并输入 {{LOGIN_PWD}}');
  assert.equal(resolved, '打开 https://example.com 并输入 SuperSecret@2026');
  // 执行时手动输入的仅本次生效值
  assert.equal(
    await resolveVariablePlaceholders('pwd={{PASSWORD}}', undefined, { values: { PASSWORD: 'TypedOnce' } }),
    'pwd=TypedOnce',
  );
  // 执行时引用已加密环境变量的别名映射
  assert.equal(
    await resolveVariablePlaceholders('pwd={{PASSWORD}}', undefined, { aliases: { PASSWORD: pwdVar.id } }),
    'pwd=SuperSecret@2026',
  );

  await upsertVariable({ id: pwdVar.id, key: 'LOGIN_PWD', type: 'password' }); // 不改值
  const after = await listVariables();
  assert.equal(after.global.find((v) => v.key === 'LOGIN_PWD').displayValue, '****2026');
  await deleteVariable(pwdVar.id);
  await deleteVariable(textVar.id);
});

test('环境变量作用域：同名禁止、跨作用域覆盖、流程变量优先', async () => {
  const flow = await createWorkflow('作用域测试流程');
  const globalVar = await upsertVariable({ key: 'API_TOKEN', type: 'text', value: 'global-token' });

  // 同一作用域重名必须报错
  await assert.rejects(
    () => upsertVariable({ key: 'API_TOKEN', type: 'text', value: 'dup-global' }),
    /不允许重名/,
  );

  // 流程专属允许与全局同名，且同作用域内也不允许重名
  const flowVar = await upsertVariable({
    workflowId: flow.id,
    key: 'API_TOKEN',
    type: 'text',
    value: 'flow-token',
  });
  await assert.rejects(
    () => upsertVariable({ workflowId: flow.id, key: 'API_TOKEN', type: 'text', value: 'dup-flow' }),
    /不允许重名/,
  );

  const listed = await listVariables(flow.id);
  assert.equal(listed.global.filter((v) => v.key === 'API_TOKEN').length, 1);
  assert.equal(listed.workflow.filter((v) => v.key === 'API_TOKEN').length, 1);

  // 执行层解析：流程变量覆盖全局变量
  const resolved = await resolveVariablePlaceholders('token={{API_TOKEN}}', flow.id);
  assert.equal(resolved, 'token=flow-token');
  assert.equal(await resolveVariablePlaceholders('token={{API_TOKEN}}'), 'token=global-token');
  // 按变量 ID 引用时，即使全局/流程同名也能精确选中指定那一个
  assert.equal(
    await resolveVariablePlaceholders('token={{API_TOKEN}}', flow.id, { aliases: { API_TOKEN: globalVar.id } }),
    'token=global-token',
  );
  assert.equal(
    await resolveVariablePlaceholders('token={{API_TOKEN}}', flow.id, { aliases: { API_TOKEN: flowVar.id } }),
    'token=flow-token',
  );

  await deleteVariable(globalVar.id);
  await deleteVariable(flowVar.id);
  await deleteWorkflow(flow.id);
});

test('流程复制与导入会重新生成节点 ID 并重映射连线', async () => {
  const flow = await createWorkflow('源流程');
  await saveFlow(
    flow.id,
    [
      { id: 'n1', type: 'start', position: { x: 140, y: 80 }, data: { label: '开始' } },
      { id: 'n2', type: 'browserAction', position: { x: 140, y: 240 }, data: { label: '点击', action: 'click', selector: '#go' } },
    ],
    [{ id: 'e1', source: 'n1', target: 'n2' }],
  );

  const copied = await duplicateWorkflow(flow.id, '源流程（副本）');
  assert.equal(copied.name, '源流程（副本）');
  assert.equal(copied.nodes.length, 2);
  assert.equal(copied.edges.length, 1);
  assert.notEqual(copied.nodes[0].id, 'n1');
  assert.equal(copied.edges[0].source, copied.nodes[0].id);
  assert.equal(copied.edges[0].target, copied.nodes[1].id);

  const imported = await importWorkflow('导入流程', {
    version: 1,
    name: '导出的名字',
    description: '',
    nodes: copied.nodes,
    edges: copied.edges,
  });
  assert.equal(imported.name, '导入流程');
  assert.equal(imported.edges[0].source, imported.nodes[0].id);
  assert.equal(imported.edges[0].target, imported.nodes[1].id);

  await deleteWorkflow(flow.id);
  await deleteWorkflow(copied.id);
  await deleteWorkflow(imported.id);
});

test('流程节点/连线/聊天记录持久化', async () => {
  const flow = await createWorkflow('登录流程');
  await saveFlow(
    flow.id,
    [
      { id: 'n1', type: 'start', position: { x: 80, y: 120 }, data: { label: '开始' } },
      {
        id: 'n2',
        type: 'browserAction',
        position: { x: 340, y: 120 },
        data: { label: '输入密码', action: 'fill', selector: '#pwd', value: '{{LOGIN_PWD}}' },
      },
    ],
    [{ id: 'e1', source: 'n1', target: 'n2' }],
  );
  await appendChatMessage(flow.id, 'user', '生成流程', '{"steps":[]}');
  await appendChatMessage(flow.id, 'assistant', '已生成 2 个节点');

  const detail = await getWorkflowDetail(flow.id);
  assert.equal(detail.nodes.length, 2);
  assert.equal(detail.nodes[1].data.value, '{{LOGIN_PWD}}');
  assert.equal(detail.edges[0].target, 'n2');
  assert.equal(detail.messages.length, 2);
  assert.ok((await listWorkflows()).some((w) => w.id === flow.id));

  await deleteWorkflow(flow.id);
});

test('不同流程使用相同节点/连线 ID 保存时互不覆盖', async () => {
  const flowA = await createWorkflow('流程 A');
  const flowB = await createWorkflow('流程 B');
  const nodes = [
    { id: 'n1', type: 'start', position: { x: 0, y: 0 }, data: { label: '开始' } },
    { id: 'n2', type: 'wait', position: { x: 0, y: 160 }, data: { label: '等待' } },
    { id: 'n3', type: 'end', position: { x: 0, y: 320 }, data: { label: '结束' } },
  ];
  const edges = [
    { id: 'e1-2', source: 'n1', target: 'n2' },
    { id: 'e2-3', source: 'n2', target: 'n3' },
  ];
  await saveFlow(flowA.id, nodes, edges);
  await saveFlow(flowB.id, nodes, edges);
  const a = await getWorkflowDetail(flowA.id);
  const b = await getWorkflowDetail(flowB.id);
  assert.deepEqual(a.nodes.map((n) => n.id).sort(), ['n1', 'n2', 'n3']);
  assert.deepEqual(b.nodes.map((n) => n.id).sort(), ['n1', 'n2', 'n3']);
  assert.deepEqual(b.edges.map((e) => `${e.source}->${e.target}`).sort(), ['n1->n2', 'n2->n3']);

  // 再次保存 A 的精简版，B 的节点与连线不应被覆盖或抢走
  await saveFlow(flowA.id, nodes.slice(0, 2), edges.slice(0, 1));
  const b2 = await getWorkflowDetail(flowB.id);
  assert.equal(b2.nodes.length, 3);
  assert.equal(b2.edges.length, 2);
  await deleteWorkflow(flowA.id);
  await deleteWorkflow(flowB.id);
});

test('自动抽取输入/选择变量：仅用语义变量名、当前流程内去重、录制值兜底且不生成环境变量', async () => {
  const flow = await createWorkflow('变量抽取流程');
  // 全局变量与自动变量名同名时不应触发改名（去重只在当前流程内进行）
  const globalVar = await upsertVariable({ key: 'USERNAME', type: 'text', value: 'global-name' });

  const steps = [
    { index: 1, type: 'fill', selector: 'input[name="username"]', name: 'username', label: '用户名', value: 'alice' },
    { index: 2, type: 'fill', selector: 'input[name="password"]', name: 'password', isPassword: true, value: '{{PASSWORD}}' },
    { index: 3, type: 'select', selector: 'select[name="role"]', name: 'role', value: 'admin' },
    { index: 4, type: 'fill', selector: 'input[name="username2"]', name: 'username2', value: 'bob' },
  ];
  const nodes = [
    { id: 'n1', type: 'start', position: { x: 0, y: 0 }, data: { label: '开始' } },
    { id: 'n2', type: 'browserAction', position: { x: 0, y: 100 }, data: { label: '填用户名', action: 'fill', selector: 'input[name="username"]', name: 'username', variableKey: 'USERNAME', value: 'alice' } },
    { id: 'n3', type: 'browserAction', position: { x: 0, y: 200 }, data: { label: '填密码', action: 'fill', selector: 'input[name="password"]', name: 'password', variableKey: 'PASSWORD', isPassword: true, value: '{{PASSWORD}}' } },
    { id: 'n4', type: 'browserAction', position: { x: 0, y: 300 }, data: { label: '选角色', action: 'select', selector: 'select[name="role"]', name: 'role', variableKey: 'ROLE', value: 'admin' } },
    { id: 'n5', type: 'browserAction', position: { x: 0, y: 400 }, data: { label: '再填用户名', action: 'fill', selector: 'input[name="username2"]', name: 'username2', variableKey: 'USERNAME', value: 'bob' } },
  ];

  const out = await applyExtractedVariables(flow.id, nodes, steps);
  const keys = out.slice(1).map((n) => String(n.data.value).replace(/^\{\{|\}\}$/g, ''));
  assert.deepEqual(keys, ['USERNAME', 'PASSWORD', 'ROLE', 'USERNAME_2']);
  assert.deepEqual(collectNodePlaceholders(out), keys);
  // AI 生成不创建任何流程环境变量，环境变量仅由用户手动配置
  assert.equal((await listVariables(flow.id)).workflow.length, 0);
  // 录制值作为首次执行默认值写入执行映射；密码类不保存录制值
  const bindings = await getExecutionBindings(flow.id);
  assert.equal(bindings.USERNAME.value, 'alice');
  assert.equal(bindings.PASSWORD, undefined);
  assert.equal(bindings.ROLE.value, 'admin');
  assert.equal(bindings.USERNAME_2.value, 'bob');
  assert.equal(out[2].data.isPassword, true);
  // 未注入执行值时按普通环境变量解析；执行时注入录制值后覆盖
  assert.equal(await resolveVariablePlaceholders('{{USERNAME}}', flow.id), 'global-name');
  assert.equal(
    await resolveVariablePlaceholders('{{USERNAME}}', flow.id, { values: { USERNAME: bindings.USERNAME.value } }),
    'alice',
  );

  // 上次执行数据优先：保存新执行值后，多轮 AI 增量编辑不覆盖，并保留已绑定变量名
  await saveExecutionBindings(flow.id, { USERNAME: { mode: 'value', value: 'charlie' } });
  const edited = out.map((n) => (n.id === 'n2' ? { ...n, data: { ...n.data, label: '填写账号' } } : n));
  const again = await applyExtractedVariables(flow.id, edited, steps, out);
  assert.equal(again[1].data.value, '{{USERNAME}}');
  assert.equal((await getExecutionBindings(flow.id)).USERNAME.value, 'charlie');

  // 复制/导入流程不改写变量占位符
  await saveFlow(flow.id, out, []);
  const copied = await duplicateWorkflow(flow.id, '变量抽取流程（副本）');
  assert.deepEqual(collectNodePlaceholders(copied.nodes), keys);
  const imported = await importWorkflow('导入的变量抽取流程', {
    version: 1,
    name: flow.name,
    description: '',
    nodes: out,
    edges: [],
  });
  assert.deepEqual(collectNodePlaceholders(imported.nodes), keys);

  await deleteVariable(globalVar.id);
  await deleteWorkflow(flow.id);
  await deleteWorkflow(copied.id);
  await deleteWorkflow(imported.id);
});

test('执行变量映射：加密落盘、密码脱敏回传、主进程注入上次密码明文', async () => {
  const flow = await createWorkflow('执行映射流程');
  const userKey = 'USERNAME';
  const pwdKey = 'PASSWORD';
  await upsertVariable({ workflowId: flow.id, key: userKey, type: 'text', value: 'alice' });
  await upsertVariable({ workflowId: flow.id, key: pwdKey, type: 'password', value: '' });

  await saveExecutionBindings(
    flow.id,
    {
      [userKey]: { mode: 'value', value: 'bob' },
      [pwdKey]: { mode: 'value', value: 'SuperSecret@2026' },
    },
    [pwdKey],
  );
  const view = await getExecutionBindings(flow.id);
  assert.equal(view[userKey].mode, 'value');
  assert.equal(view[userKey].value, 'bob');
  assert.equal(view[pwdKey].mode, 'lastSecret');
  assert.equal(view[pwdKey].displayValue, '****2026');
  assert.equal(view[pwdKey].value, undefined);
  assert.ok(!JSON.stringify(view).includes('SuperSecret@2026'));

  const raw = await db().getRepository('Setting').findOneBy({ key: `executionBindings:${flow.id}` });
  assert.ok(raw.value.startsWith('v1.'));
  assert.ok(!raw.value.includes('SuperSecret@2026'));

  const runtime = await applyLastRunSecrets(flow.id, {
    values: {},
    lastRunSecrets: [pwdKey],
  });
  assert.equal(runtime.values[pwdKey], 'SuperSecret@2026');
  assert.equal(
    await resolveVariablePlaceholders(`{{${userKey}}}={{${pwdKey}}}`, flow.id, runtime),
    'alice=SuperSecret@2026',
  );

  // 切换为引用环境变量后映射按 ID 记录
  const saved = await upsertVariable({ key: 'SHARED_PWD', type: 'password', value: 'SharedPwd123' });
  await saveExecutionBindings(flow.id, { [pwdKey]: { mode: 'alias', aliasId: saved.id } });
  assert.equal((await getExecutionBindings(flow.id))[pwdKey].aliasId, saved.id);

  await deleteVariable(saved.id);
  await deleteWorkflow(flow.id);
});

test('删除流程时同步清理节点、连线、聊天记录、流程变量与执行映射', async () => {
  const flow = await createWorkflow('待删除流程');
  await saveFlow(
    flow.id,
    [
      { id: 'n1', type: 'start', position: { x: 0, y: 0 }, data: { label: '开始' } },
      { id: 'n2', type: 'browserAction', position: { x: 0, y: 160 }, data: { label: '点击', action: 'click', selector: '#btn' } },
    ],
    [{ id: 'e1', source: 'n1', target: 'n2' }],
  );
  await appendChatMessage(flow.id, 'user', '生成流程');
  await upsertVariable({ workflowId: flow.id, key: 'FLOW_ONLY', type: 'text', value: 'v' });
  await saveExecutionBindings(flow.id, { FLOW_ONLY: { mode: 'value', value: 'v' } });

  await deleteWorkflow(flow.id);

  assert.equal(await db().getRepository('WorkflowNode').countBy({ workflowId: flow.id }), 0);
  assert.equal(await db().getRepository('WorkflowConnection').countBy({ workflowId: flow.id }), 0);
  assert.equal(await db().getRepository('ChatMessage').countBy({ workflowId: flow.id }), 0);
  assert.equal(await db().getRepository('EnvironmentVariable').countBy({ workflowId: flow.id }), 0);
  assert.equal(await db().getRepository('Setting').countBy({ key: `executionBindings:${flow.id}` }), 0);
  assert.equal(await db().getRepository('Workflow').countBy({ id: flow.id }), 0);
});

test('AI 落库布局与格式化一致：登录分支左右泳道、汇合回中列', async () => {
  const nodes = [
    { id: 'n1', type: 'start', position: { x: 0, y: 0 }, data: { label: '开始' } },
    { id: 'n2', type: 'condition', position: { x: 0, y: 0 }, data: { label: '是否已登录' } },
    { id: 'n3', type: 'browserAction', position: { x: 0, y: 0 }, data: { label: '填密码', action: 'fill' } },
    { id: 'n4', type: 'browserAction', position: { x: 0, y: 0 }, data: { label: '业务页', action: 'navigate' } },
    { id: 'n5', type: 'end', position: { x: 0, y: 0 }, data: { label: '结束' } },
  ];
  const edges = [
    { id: 'e1', source: 'n1', target: 'n2' },
    { id: 'e2', source: 'n2', target: 'n3', sourceHandle: 'false' },
    { id: 'e3', source: 'n2', target: 'n4', sourceHandle: 'true' },
    { id: 'e4', source: 'n3', target: 'n4' },
    { id: 'e5', source: 'n4', target: 'n5' },
  ];
  const laid = layoutFlowVertically(nodes, edges);
  const pos = Object.fromEntries(laid.map((n) => [n.id, n.position]));
  assert.equal(pos.n1.x, 140);
  assert.equal(pos.n2.x, 140);
  assert.equal(pos.n3.x, 140 + 300); // false 分支在右泳道
  assert.equal(pos.n4.x, 140);       // 汇合回到中列
  assert.equal(pos.n5.x, 140);
  assert.equal(pos.n2.y - pos.n1.y, 160);
  assert.equal(pos.n4.y - pos.n3.y, 160);
  assert.equal(pos.n5.y - pos.n4.y, 160);

  const flow = await createWorkflow('分支布局持久化流程');
  await saveFlow(flow.id, laid, edges);
  const reopened = await getWorkflowDetail(flow.id);
  assert.deepEqual(
    reopened.nodes.map((n) => n.position).sort((a, b) => a.y - b.y),
    laid.map((n) => n.position).sort((a, b) => a.y - b.y),
  );
  await deleteWorkflow(flow.id);
});

test('AI 节点层兜底：合并相邻同定位重复 click 节点并重连边', async () => {
  const nodes = [
    { id: 'n1', type: 'browserAction', position: { x: 0, y: 0 }, data: { label: '点击1', action: 'click', selector: '#tap', selectorType: 'css' } },
    { id: 'n2', type: 'browserAction', position: { x: 0, y: 160 }, data: { label: '点击2', action: 'click', selector: '#tap', selectorType: 'css' } },
    { id: 'n3', type: 'browserAction', position: { x: 0, y: 320 }, data: { label: '点击3', action: 'click', selector: '#tap', selectorType: 'css' } },
    { id: 'n4', type: 'browserAction', position: { x: 0, y: 480 }, data: { label: '点击别的', action: 'click', selector: '#other', selectorType: 'css' } },
  ];
  const edges = [
    { id: 'e1', source: 'n1', target: 'n2' },
    { id: 'e2', source: 'n2', target: 'n3' },
    { id: 'e3', source: 'n3', target: 'n4' },
  ];
  const result = dedupeConsecutiveClickNodes(nodes, edges);
  assert.deepEqual(result.nodes.map((n) => n.id), ['n1', 'n4']);
  assert.deepEqual(result.edges.map((e) => `${e.source}->${e.target}`), ['n1->n4']);
});

test('获取模型列表：请求 /models、去重、完整 URL 推导与错误脱敏', async () => {
  const seen = [];
  const server = createServer((req, res) => {
    const key = (req.headers.authorization ?? '').replace(/^Bearer /, '');
    seen.push({ url: req.url, auth: req.headers.authorization });
    if (key !== 'sk-fetch-secret-1234') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: `Invalid key ${key}` } }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }, { id: 'deepseek-chat' }] }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
  try {
    const models = await fetchProviderModels({ baseUrl, apiKey: 'sk-fetch-secret-1234' });
    assert.deepEqual(models, ['deepseek-chat', 'deepseek-reasoner']);
    assert.equal(seen[0].url, '/v1/models');
    assert.equal(seen[0].auth, 'Bearer sk-fetch-secret-1234');

    await fetchProviderModels({
      baseUrl: `${baseUrl}/chat/completions`,
      apiKey: 'sk-fetch-secret-1234',
      fullUrl: true,
    });
    assert.equal(seen[1].url, '/v1/models');

    await assert.rejects(
      fetchProviderModels({ baseUrl, apiKey: 'bad-key' }),
      (err) => err.message.includes('API Key 无效') && !err.message.includes('bad-key'),
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('AI 上下文：聊天历史按轮次截断且 currentFlow 剥离 position', async () => {
  const messages = Array.from({ length: 20 }, (_, i) => ({
    id: `m${i}`,
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `消息 ${i}`,
    recordingJson: null,
    createdAt: new Date().toISOString(),
  }));
  const nodes = [
    { id: 'n1', type: 'start', position: { x: 120, y: 340 }, data: { label: '开始' } },
    { id: 'n2', type: 'wait', position: { x: 260, y: 160 }, data: { label: '等待', timeoutMs: 300 } },
  ];
  const edges = [{ id: 'e1', source: 'n1', target: 'n2' }];
  const ctx = buildAiChatContext({ messages, nodes, edges });
  assert.equal(ctx.messages.length, MAX_HISTORY_TURNS * 2);
  assert.equal(ctx.messages[0].content, '消息 8');
  assert.equal(ctx.messages.at(-1).content, '消息 19');
  assert.equal(ctx.currentFlow.nodes.length, 2);
  assert.equal('position' in ctx.currentFlow.nodes[0], false);
  assert.deepEqual(ctx.currentFlow.nodes[0].data, { label: '开始' });
  assert.deepEqual(ctx.currentFlow.edges, edges);
});

test('录制日志唯一真源：从用户消息 JSON 代码块解析，改动随消息生效、损坏则报错', async () => {
  const edited = { version: 2, startedAt: '2026-12-29', finishedAt: '2026-12-29', url: 'https://example.com', steps: [{ index: 1, type: 'click', selector: '#edited' }] };
  const message = '系统提示词：...\n```json\n' + JSON.stringify(edited, null, 2) + '\n```\n请生成流程';
  assert.deepEqual(parseRecordingFromMessage(message), edited);
  assert.equal(parseRecordingFromMessage('把导出按钮改成立即导出'), null);
  assert.throws(() => parseRecordingFromMessage('```json\n{broken\n```'), /JSON 格式有误/);
  assert.throws(() => parseRecordingFromMessage('```json\n{"hello": "world"}\n```'), /缺少 steps 字段/);
});
