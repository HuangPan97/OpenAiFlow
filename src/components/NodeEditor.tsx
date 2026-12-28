import {useEffect, useState} from 'react';
import {X} from 'lucide-react';
import type {Node} from '@xyflow/react';
import {BROWSER_ACTIONS} from '../utils/flow';
import type {VariableView} from '../types/api';

interface Props {
  node: Node;
  variables?: VariableView[];
  onClose: () => void;
  onSave: (data: Record<string, unknown>) => void;
  onDelete: () => void;
}

const inputClass =
  'w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none';

export function NodeEditor({ node, variables = [], onClose, onSave, onDelete }: Props) {
  const initial = (node.data ?? {}) as Record<string, unknown>;
  const nodeType = String(initial.nodeType ?? 'browserAction');
  const [form, setForm] = useState({
    label: String(initial.label ?? ''),
    action: String(initial.action ?? 'click'),
    role: String(initial.role ?? ''),
    ariaName: String(initial.ariaName ?? ''),
    textPattern: String(initial.textPattern ?? ''),
    selector: String(initial.selector ?? ''),
    selectorType: String(initial.selectorType ?? 'css'),
    name: String(initial.name ?? ''),
    value: String(initial.value ?? ''),
    variableKey: String(initial.variableKey ?? ''),
    isPassword: Boolean(initial.isPassword),
    url: String(initial.url ?? ''),
    key: String(initial.key ?? ''),
    timeoutMs: String(initial.timeoutMs ?? (nodeType === 'wait' ? '300' : '')),
    waitMs: String(initial.waitMs ?? ''),
    conditionType: String(initial.conditionType ?? 'loggedIn'),
    probeUrl: String(initial.probeUrl ?? ''),
    expression: String(initial.expression ?? ''),
    statement: String(initial.statement ?? ''),
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const set = (patch: Partial<typeof form>) => setForm((prev) => ({ ...prev, ...patch }));
  const action = form.action;
  const hasLocator = action === 'click' || action === 'fill' || action === 'select';
  const boundKey = form.value.match(/^\{\{\s*([A-Za-z0-9_]+)\s*\}\}$/)?.[1] ?? '';
  const selectableKeys = [...new Set([...variables.map((v) => v.key), ...(boundKey ? [boundKey] : [])])];

  const save = () => {
    const data: Record<string, unknown> = { ...initial, label: form.label.trim() || nodeType || '节点' };
    // 只保留当前节点类型/动作允许的字段，丢弃旧字段
    for (const key of Object.keys(data)) {
      if (key !== 'nodeType' && key !== 'label') delete data[key];
    }
    if (nodeType === 'wait') {
      data.timeoutMs = Math.max(0, Number(form.timeoutMs) || 300);
    } else if (nodeType === 'condition') {
      data.conditionType = form.conditionType;
      if (form.probeUrl.trim()) data.probeUrl = form.probeUrl.trim();
      else delete data.probeUrl;
      if (form.expression.trim()) data.expression = form.expression.trim();
      else delete data.expression;
      if (form.statement.trim()) data.statement = form.statement.trim();
      else delete data.statement;
    } else if (nodeType === 'browserAction') {
      data.action = action;
      if (action === 'navigate') {
        data.url = form.url.trim();
      } else if (hasLocator) {
        if (form.role.trim()) data.role = form.role.trim();
        if (form.ariaName.trim()) data.ariaName = form.ariaName.trim();
        if (form.textPattern.trim()) data.textPattern = form.textPattern.trim();
        if (form.selector.trim()) {
          data.selector = form.selector.trim();
          data.selectorType = form.selectorType;
        }
        if (form.name.trim()) data.name = form.name.trim();
        if (action === 'fill' || action === 'select') {
          data.value = form.value;
          if (form.variableKey.trim()) data.variableKey = form.variableKey.trim();
          else delete data.variableKey;
        }
        if (action === 'fill') data.isPassword = form.isPassword;
        if (action === 'click' && form.waitMs) data.waitMs = Number(form.waitMs);
      } else if (action === 'press') {
        data.key = form.key.trim() || 'Enter';
      }
    }
    onSave(data);
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/40 p-6">
      <div className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">编辑节点</h3>
            <p className="mt-0.5 text-[11px] text-slate-400">类型：{nodeType}</p>
          </div>
          <button onClick={onClose} className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-3 overflow-y-auto p-5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">节点名称</label>
            <input value={form.label} onChange={(e) => set({ label: e.target.value })} className={inputClass} />
          </div>

          {nodeType === 'wait' && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700">等待时长（毫秒）</label>
              <input
                type="number"
                min={0}
                value={form.timeoutMs}
                onChange={(e) => set({ timeoutMs: e.target.value })}
                placeholder="300"
                className={inputClass}
              />
              <p className="mt-1 text-[11px] text-slate-400">默认 300ms，点击保存后生效。</p>
            </div>
          )}

          {nodeType === 'condition' && (
            <>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700">判断条件</label>
                <select value={form.conditionType} onChange={(e) => set({ conditionType: e.target.value })} className={inputClass}>
                  <option value="loggedIn">内置登录态判断（已登录 → true）</option>
                  <option value="expression">文本 / 变量表达式</option>
                </select>
              </div>
              {form.conditionType === 'loggedIn' ? (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700">登录后业务页 URL（可选）</label>
                  <input
                    value={form.probeUrl}
                    onChange={(e) => set({ probeUrl: e.target.value })}
                    placeholder="留空则取流程首个业务页面"
                    className={inputClass}
                  />
                  <p className="mt-1 text-[11px] text-slate-400">
                    内置语句：访问该页面未跳转登录页且无密码框，则判定已登录（true），走 true 出口；否则走 false 出口执行登录段。
                  </p>
                </div>
              ) : (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700">条件表达式</label>
                  <input
                    value={form.expression}
                    onChange={(e) => set({ expression: e.target.value })}
                    placeholder={"如 {{ROLE}} == 'admin' 或 contains({{TEXT}}, '成功')"}
                    className={inputClass}
                  />
                  <p className="mt-1 text-[11px] text-slate-400">支持 ==、!=、contains(文本, 子串)；成立走 true，否则走 false。</p>
                </div>
              )}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700">画布显示语句（可选）</label>
                <input
                  value={form.statement}
                  onChange={(e) => set({ statement: e.target.value })}
                  placeholder="如：已登录则跳过登录段"
                  className={inputClass}
                />
              </div>
            </>
          )}

          {nodeType === 'browserAction' && (
            <>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700">动作</label>
                <select value={action} onChange={(e) => set({ action: e.target.value })} className={inputClass}>
                  {BROWSER_ACTIONS.map((a) => (
                    <option key={a} value={a}>{a}</option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-slate-400">需要固定等待时，请在节点面板添加独立的「等待」节点。</p>
              </div>

              {action === 'navigate' && (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700">目标 URL</label>
                  <input value={form.url} onChange={(e) => set({ url: e.target.value })} placeholder="https://example.com" className={inputClass} />
                </div>
              )}

              {hasLocator && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-700">语义角色 role</label>
                      <input value={form.role} onChange={(e) => set({ role: e.target.value })} placeholder="如 textbox" className={inputClass} />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-700">可访问名称 ariaName</label>
                      <input value={form.ariaName} onChange={(e) => set({ ariaName: e.target.value })} placeholder="如 请输入密码" className={inputClass} />
                    </div>
                  </div>
                  <div className="grid grid-cols-[1fr_110px] gap-3">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-700">选择器 selector（兜底）</label>
                      <input value={form.selector} onChange={(e) => set({ selector: e.target.value })} placeholder={'如 input[name="username"]'} className={inputClass} />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-700">类型</label>
                      <select value={form.selectorType} onChange={(e) => set({ selectorType: e.target.value })} className={inputClass}>
                        <option value="css">CSS</option>
                        <option value="xpath">XPath</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-700">name 属性（稳定兜底）</label>
                    <input value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="如 username / password" className={inputClass} />
                  </div>
                </>
              )}

              {(action === 'fill' || action === 'select') && (
                <>
                  <div>
                    <div className="mb-1.5 flex items-center justify-between">
                      <label className="text-xs font-medium text-slate-700">变量形式（自动抽取）</label>
                      <code className="rounded bg-blue-50 px-1.5 py-0.5 font-mono text-[11px] text-blue-700">
                        {boundKey ? `{{${boundKey}}}` : (form.value || '{{未绑定变量}}')}
                      </code>
                    </div>
                    <select
                      value={selectableKeys.includes(boundKey) ? boundKey : ''}
                      onChange={(e) => {
                        const key = e.target.value;
                        set({ value: key ? `{{${key}}}` : '', variableKey: key });
                      }}
                      className={inputClass}
                    >
                      <option value="">自定义 / 不绑定已有变量</option>
                      {selectableKeys.map((key) => (
                        <option key={key} value={key}>
                          {`{{${key}}}`}（{variables.find((v) => v.key === key)?.scope === 'global' ? '全局' : '流程'}变量）
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-700">输入 / 选择值</label>
                    <input
                      value={form.value}
                      onChange={(e) => set({ value: e.target.value, variableKey: '' })}
                      placeholder="普通文本，或 {{变量名}} 引用环境变量"
                      className={`${inputClass} font-mono`}
                    />
                    <p className="mt-1 text-[11px] text-slate-400">
                      所有输入框与下拉框均自动抽取为变量；上方选择可直接改绑全局 / 流程环境变量，执行时会展示默认值或让你切换引用。
                    </p>
                    {action === 'fill' && (
                      <label className="mt-1.5 flex items-center gap-2 text-[11px] text-slate-600">
                        <input
                          type="checkbox"
                          checked={form.isPassword}
                          onChange={(e) => set({ isPassword: e.target.checked })}
                          className="rounded border-slate-300"
                        />
                        密码框（默认值不预填，执行时加密保存上次输入）
                      </label>
                    )}
                  </div>
                </>
              )}

              {action === 'click' && (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700">点击后额外等待毫秒（可选）</label>
                  <input value={form.waitMs} onChange={(e) => set({ waitMs: e.target.value })} placeholder="如登录跳转慢可填 1500" className={inputClass} />
                </div>
              )}

              {action === 'press' && (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700">按键</label>
                  <input value={form.key} onChange={(e) => set({ key: e.target.value })} placeholder="Enter" className={inputClass} />
                </div>
              )}
            </>
          )}
        </div>
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button onClick={onDelete} className="flex items-center gap-1 rounded-lg px-3 py-2 text-xs text-rose-600 hover:bg-rose-50">
            <X className="h-3.5 w-3.5" /> 删除节点
          </button>
          <div className="flex gap-2">
            <button onClick={onClose} className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs text-slate-600 hover:bg-slate-50">
              取消
            </button>
            <button onClick={save} className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-medium text-white hover:bg-slate-700">
              保存
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
