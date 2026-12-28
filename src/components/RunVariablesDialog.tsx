import {useState} from 'react';
import {ArrowLeftRight, Eye, EyeOff, Link2, Play, X} from 'lucide-react';
import type {
  ExecutionBindingInput,
  ExecutionBindingView,
  ExecutionRuntime,
  VariableType,
  VariableView,
} from '../types/api';

export interface PlaceholderInfo {
  key: string;
  isSecret: boolean;
  defaultValue: string;
}

interface Props {
  placeholders: PlaceholderInfo[];
  variables: VariableView[];
  bindings: Record<string, ExecutionBindingView>;
  workflowName?: string;
  onClose: () => void;
  onConfirm: (result: {
    runtime: ExecutionRuntime;
    saveVariables: Array<{ key: string; type: VariableType; value: string; placeholder: string }>;
    bindings: Record<string, ExecutionBindingInput>;
    secretKeys: string[];
  }) => Promise<void>;
}

type Mode = 'value' | 'alias';

interface Entry {
  mode: Mode;
  input: string;
  aliasId: string;
  useLastSecret: boolean;
  saveAsVariable: boolean;
  saveKey: string;
}

const inputClass =
  'w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none';

export function RunVariablesDialog({
  placeholders,
  variables,
  bindings,
  workflowName,
  onClose,
  onConfirm,
}: Props) {
  const variableMap = new Map(variables.map((v) => [v.key, v]));
  const available = variables.filter((v) => v.hasValue);
  const globalVars = available.filter((v) => v.scope === 'global');
  const workflowVars = available.filter((v) => v.scope === 'workflow');

  const [entries, setEntries] = useState<Record<string, Entry>>(() => {
    const init: Record<string, Entry> = {};
    for (const info of placeholders) {
      const key = info.key;
      const binding = bindings[key];
      const sameKeyWorkflow = workflowVars.find((v) => v.key === key);
      const validAlias = binding?.mode === 'alias' && available.some((v) => v.id === binding.aliasId);
      init[key] = {
        mode: validAlias ? 'alias' : 'value',
        input: binding?.mode === 'value' ? (binding.value ?? '') : info.defaultValue,
        aliasId: validAlias ? binding!.aliasId! : (sameKeyWorkflow?.id ?? ''),
        useLastSecret: binding?.mode === 'lastSecret',
        saveAsVariable: false,
        saveKey: key,
      };
    }
    return init;
  });
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const update = (key: string, patch: Partial<Entry>) =>
    setEntries((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }));

  const submit = async () => {
    const runtime: ExecutionRuntime = { values: {}, aliases: {}, lastRunSecrets: [] };
    const record: Record<string, ExecutionBindingInput> = {};
    const secretKeys: string[] = [];
    const saveVariables: Array<{ key: string; type: VariableType; value: string; placeholder: string }> = [];

    for (const info of placeholders) {
      const key = info.key;
      const entry = entries[key];
      if (entry.mode === 'alias') {
        if (!entry.aliasId) {
          setError(`请为 {{${key}}} 选择要引用的环境变量`);
          return;
        }
        runtime.aliases![key] = entry.aliasId;
        record[key] = { mode: 'alias', aliasId: entry.aliasId };
        continue;
      }
      if (entry.useLastSecret) {
        runtime.lastRunSecrets!.push(key);
        secretKeys.push(key);
        continue;
      }
      if (!entry.input.trim()) {
        setError(`请填写 {{${key}}} 的默认值，或切换为引用环境变量`);
        return;
      }
      runtime.values![key] = entry.input;
      record[key] = { mode: 'value', value: entry.input };
      if (info.isSecret || variableMap.get(key)?.type === 'password') secretKeys.push(key);
      if (entry.saveAsVariable) {
        const saveKey = entry.saveKey.trim();
        if (!/^[A-Za-z0-9_]+$/.test(saveKey)) {
          setError(`保存的环境变量名「${saveKey}」不合法（仅支持字母、数字、下划线）`);
          return;
        }
        saveVariables.push({ key: saveKey, type: 'password', value: entry.input, placeholder: key });
      }
    }
    setBusy(true);
    setError('');
    try {
      await onConfirm({ runtime, saveVariables, bindings: record, secretKeys });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/40 p-6">
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-start justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-start gap-2.5">
            <Play className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">执行变量确认</h3>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                流程「{workflowName ?? '当前流程'}」的所有输入/选择变量如下。默认沿用上一次执行的输入（首次执行为录制时传入的值），
                本次输入会自动记住供下次使用；环境变量需自行手动配置，也可点击小按钮切换为引用已有环境变量。
              </p>
            </div>
          </div>
          <button onClick={onClose} className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)] items-center gap-3 border-b border-slate-200 pb-2 text-[11px] font-medium text-slate-500">
            <span>流程变量</span>
            <span>默认值 / 引用环境变量</span>
          </div>

          {error && (
            <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          <div className="divide-y divide-slate-100">
            {placeholders.map((info) => {
              const key = info.key;
              const entry = entries[key];
              const binding = bindings[key];
              const existing = variableMap.get(key);
              const isSecret = info.isSecret || existing?.type === 'password';
              return (
                <div
                  key={key}
                  className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)] items-start gap-3 py-3.5"
                >
                  <div className="min-w-0 pt-1.5">
                    <code className="block truncate rounded bg-blue-50 px-1.5 py-0.5 font-mono text-xs font-medium text-blue-700">
                      {'{{' + key + '}}'}
                    </code>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                        {isSecret ? '密码' : existing?.type === 'text' ? '文本' : '变量'}
                      </span>
                      {binding && (
                        <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] text-emerald-700">
                          上次已映射
                        </span>
                      )}
                    </div>
                    {existing?.hasValue && (
                      <p className="mt-1 truncate text-[10px] text-slate-400">
                        已配置环境变量：{existing.displayValue}
                      </p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5">
                      {entry.mode === 'value' ? (
                        <div className="relative min-w-0 flex-1">
                          {entry.useLastSecret ? (
                            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] text-emerald-700">
                              <span className="truncate font-mono">
                                已记住上次输入：{binding?.displayValue ?? '****'}
                              </span>
                              <button
                                type="button"
                                onClick={() => update(key, { useLastSecret: false, input: '' })}
                                className="ml-auto shrink-0 text-emerald-600 underline hover:text-emerald-800"
                              >
                                重新输入
                              </button>
                            </div>
                          ) : (
                            <>
                              <input
                                type={isSecret && !revealed[key] ? 'password' : 'text'}
                                value={entry.input}
                                onChange={(e) => update(key, { input: e.target.value })}
                                placeholder={info.defaultValue || '默认值 / 本次输入值'}
                                className={`${inputClass} pr-8`}
                              />
                              {isSecret && (
                                <button
                                  type="button"
                                  onClick={() => setRevealed((prev) => ({ ...prev, [key]: !prev[key] }))}
                                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                                >
                                  {revealed[key] ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      ) : (
                        <select
                          value={entry.aliasId}
                          onChange={(e) => update(key, { aliasId: e.target.value })}
                          className={`${inputClass} min-w-0 flex-1`}
                        >
                          <option value="">请选择全局 / 流程环境变量</option>
                          {globalVars.length > 0 && (
                            <optgroup label="全局变量">
                              {globalVars.map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.key}（{v.displayValue}）
                                </option>
                              ))}
                            </optgroup>
                          )}
                          {workflowVars.length > 0 && (
                            <optgroup label="流程变量">
                              {workflowVars.map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.key}（{v.workflowName || '当前流程'} · {v.displayValue}）
                                </option>
                              ))}
                            </optgroup>
                          )}
                        </select>
                      )}
                      <button
                        type="button"
                        title={entry.mode === 'alias' ? '切回默认值输入' : '切换为引用环境变量'}
                        disabled={entry.mode === 'value' && available.length === 0}
                        onClick={() =>
                          update(key, {
                            mode: entry.mode === 'alias' ? 'value' : 'alias',
                            useLastSecret: false,
                          })
                        }
                        className="flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-2 text-[10px] text-slate-600 hover:border-blue-400 hover:text-blue-600 disabled:opacity-40"
                      >
                        <ArrowLeftRight className="h-3 w-3" />
                        {entry.mode === 'alias' ? '默认值' : '变量'}
                      </button>
                    </div>

                    {entry.mode === 'alias' && (
                      <p className="flex items-center gap-1 text-[10px] text-slate-400">
                        <Link2 className="h-3 w-3" /> 明文仅在主进程解密后注入 Playwright，不会传回界面。
                      </p>
                    )}

                    {entry.mode === 'value' && !entry.useLastSecret && (
                      <label className="flex items-center gap-2 text-[10px] text-slate-500">
                        <input
                          type="checkbox"
                          checked={entry.saveAsVariable}
                          onChange={(e) => update(key, { saveAsVariable: e.target.checked })}
                          className="rounded border-slate-300"
                        />
                        另存为加密环境变量以便其他流程复用
                        {entry.saveAsVariable && (
                          <input
                            value={entry.saveKey}
                            onChange={(e) => update(key, { saveKey: e.target.value })}
                            placeholder="变量名"
                            className="w-40 rounded border border-slate-200 px-2 py-1 font-mono text-[10px]"
                          />
                        )}
                      </label>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button
            disabled={busy}
            onClick={onClose}
            className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs text-slate-600 hover:bg-slate-50"
          >
            取消
          </button>
          <button
            disabled={busy}
            onClick={() => void submit()}
            className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-50"
          >
            {busy ? '准备中...' : '确认并执行'}
          </button>
        </div>
      </div>
    </div>
  );
}
