import {useCallback, useEffect, useState} from 'react';
import {Eye, EyeOff, Globe, Lock, Pencil, Trash2, Type, Workflow as WorkflowIcon, X} from 'lucide-react';
import {api} from '../api/client';
import type {VariableScopeList, VariableType, VariableView, WorkflowSummary} from '../types/api';

interface Props {
  workflowId?: string | null;
  workflowName?: string;
  workflows?: WorkflowSummary[];
  mode?: 'modal' | 'page';
  onClose?: () => void;
  onChanged?: () => void;
}

const emptyForm = { key: '', type: 'text' as VariableType, value: '', targetWorkflowId: '' };
const emptyEditForm = { key: '', type: 'text' as VariableType, value: '' };

export function EnvironmentVariables({
  workflowId = null,
  workflowName,
  workflows = [],
  mode = 'modal',
  onClose,
  onChanged,
}: Props) {
  const [scope, setScope] = useState<'global' | 'workflow'>('global');
  const [list, setList] = useState<VariableScopeList>({ global: [], workflow: [] });
  const [form, setForm] = useState(emptyForm);
  const [showValue, setShowValue] = useState(false);
  const [editTarget, setEditTarget] = useState<VariableView | null>(null);
  const [editForm, setEditForm] = useState(emptyEditForm);
  const [editShowValue, setEditShowValue] = useState(false);
  const [editError, setEditError] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<VariableView | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const defaultForm = () => ({
    ...emptyForm,
    targetWorkflowId: mode === 'modal' ? (workflowId ?? '') : (workflows[0]?.id ?? ''),
  });

  const load = useCallback(async () => {
    setList(await api().variableList(mode === 'modal' ? workflowId ?? undefined : undefined));
  }, [mode, workflowId]);

  useEffect(() => {
    void load().catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [load]);

  const switchScope = (next: 'global' | 'workflow') => {
    setScope(next);
    setForm(defaultForm());
    setError('');
    setNotice('');
    setShowValue(false);
  };

  const save = async () => {
    setError('');
    setNotice('');
    const targetWorkflowId = mode === 'modal' ? workflowId : form.targetWorkflowId;
    if (scope === 'workflow' && !targetWorkflowId) {
      setError('请先选择变量所属的流程');
      return;
    }
    try {
      const savedType = form.type;
      const savedKey = form.key.trim();
      await api().variableUpsert({
        workflowId: scope === 'workflow' ? targetWorkflowId : null,
        key: savedKey,
        type: form.type,
        ...(form.value ? { value: form.value } : {}),
      });
      setForm(defaultForm());
      setShowValue(false);
      await load();
      onChanged?.();
      setNotice(
        savedType === 'password'
          ? `已保存「${savedKey}」，密码类型已 AES-256 加密`
          : `已保存「${savedKey}」（纯文本）`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const startEdit = (v: VariableView) => {
    setEditTarget(v);
    setEditForm({ key: v.key, type: v.type, value: '' });
    setEditShowValue(false);
    setEditError('');
  };

  const saveEdit = async () => {
    if (!editTarget) return;
    setSavingEdit(true);
    setEditError('');
    try {
      const savedKey = editForm.key.trim();
      await api().variableUpsert({
        id: editTarget.id,
        key: savedKey,
        type: editForm.type,
        ...(editForm.value ? { value: editForm.value } : {}),
      });
      setEditTarget(null);
      setEditShowValue(false);
      await load();
      onChanged?.();
      setNotice(
        editForm.type === 'password'
          ? `已更新「${savedKey}」，密码类型已 AES-256 加密`
          : `已更新「${savedKey}」（纯文本）`,
      );
    } catch (e) {
      setEditError(e instanceof Error ? e.message : String(e));
    } finally {
      setSavingEdit(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError('');
    setNotice('');
    try {
      await api().variableDelete(deleteTarget.id);
      setDeleteTarget(null);
      await load();
      onChanged?.();
      setNotice(`已删除「${deleteTarget.key}」`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setDeleting(false);
    }
  };

  const current = scope === 'global' ? list.global : list.workflow;
  const overrideKeys = new Set(
    mode === 'modal' && workflowId
      ? list.workflow.filter((v) => v.workflowId === workflowId).map((v) => v.key)
      : list.workflow.map((v) => v.key),
  );
  const selectedWorkflowName =
    workflows.find((w) => w.id === form.targetWorkflowId)?.name ??
    (form.targetWorkflowId === workflowId ? workflowName : undefined);
  const workflowDisabled = scope === 'workflow' && !form.targetWorkflowId;

  const body = (
    <>
      <div className="flex gap-1 border-b border-slate-200 bg-slate-50/70 px-6 pt-2">
        <button
          onClick={() => switchScope('global')}
          className={`flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-medium transition ${
            scope === 'global'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-slate-500 hover:text-slate-700'
          }`}
        >
          <Globe className="h-3.5 w-3.5" /> 全局变量 ({list.global.length})
        </button>
        <button
          onClick={() => switchScope('workflow')}
          className={`flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-medium transition ${
            scope === 'workflow'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-slate-500 hover:text-slate-700'
          }`}
        >
          <WorkflowIcon className="h-3.5 w-3.5" /> 流程变量 ({list.workflow.length})
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-6">
        {scope === 'workflow' && mode === 'modal' && !workflowId && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
            当前未在流程编辑器中，请进入某个流程后再配置流程专属环境变量。
          </div>
        )}
        {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}
        {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{notice}</div>}

        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4">
          <div className="mb-2.5 text-xs font-semibold text-slate-700">
            添加变量 · {scope === 'global' ? '全局' : selectedWorkflowName || (mode === 'page' ? '选择流程' : workflowName || '当前流程')}
          </div>
          {scope === 'workflow' && mode === 'page' && (
            <div className="mb-2.5">
              <label className="mb-1 block text-[11px] text-slate-500">所属流程</label>
              <select
                value={form.targetWorkflowId}
                onChange={(e) => setForm({ ...form, targetWorkflowId: e.target.value })}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
              >
                <option value="">请选择流程</option>
                {workflows.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
            </div>
          )}
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-[1fr_130px_1.4fr_auto]">
            <input
              value={form.key}
              onChange={(e) => setForm({ ...form, key: e.target.value })}
              placeholder="变量名，如 LOGIN_PASSWORD"
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
            />
            <select
              value={form.type}
              onChange={(e) => setForm({ ...form, type: e.target.value as VariableType })}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
            >
              <option value="text">文本 (Text)</option>
              <option value="password">密码 (Password)</option>
            </select>
            <div className="relative">
              <input
                type={form.type === 'password' && !showValue ? 'password' : 'text'}
                value={form.value}
                onChange={(e) => setForm({ ...form, value: e.target.value })}
                placeholder="变量值"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 pr-8 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
              />
              {form.type === 'password' && (
                <button
                  type="button"
                  onClick={() => setShowValue((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  {showValue ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              )}
            </div>
            <button
              disabled={workflowDisabled || !form.key.trim()}
              onClick={() => void save()}
              className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-40"
            >
              添加
            </button>
          </div>
          <p className="mt-2 text-[11px] text-slate-400">
            同一作用域内变量名不允许重复；流程专属与全局可同名，执行时以流程专属为准。
          </p>
        </div>

        <div className="space-y-2">
          {current.length === 0 && (
            <p className="py-8 text-center text-xs text-slate-400">
              {scope === 'global' ? '暂无全局环境变量' : '暂无流程变量'}
            </p>
          )}
          {current.map((v) => (
            <div
              key={v.id}
              className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5"
            >
              {v.type === 'password' ? (
                <Lock className="h-4 w-4 shrink-0 text-amber-500" />
              ) : (
                <Type className="h-4 w-4 shrink-0 text-blue-500" />
              )}
              <span className="font-mono text-xs font-medium text-slate-800">{v.key}</span>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] ${
                  v.type === 'password' ? 'bg-amber-50 text-amber-700' : 'bg-blue-50 text-blue-700'
                }`}
              >
                {v.type === 'password' ? '已加密' : '纯文本'}
              </span>
              {scope === 'workflow' && (
                <span className="flex max-w-[180px] items-center gap-1 truncate rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600" title={v.workflowName || ''}>
                  <WorkflowIcon className="h-3 w-3 shrink-0" />
                  <span className="truncate">{v.workflowName || '未知流程'}</span>
                </span>
              )}
              {scope === 'global' && overrideKeys.has(v.key) && (
                <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] text-blue-600">
                  {mode === 'page' ? '已被流程变量覆盖' : '当前流程已覆盖'}
                </span>
              )}
              <span className="min-w-0 flex-1 truncate font-mono text-xs text-slate-500">
                {v.displayValue || '（空）'}
              </span>
              <button
                title="编辑变量"
                onClick={() => startEdit(v)}
                className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-blue-600"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
              <button
                title="删除变量"
                onClick={() => setDeleteTarget(v)}
                className="rounded p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      </div>
    </>
  );

  const editDialog = editTarget && (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/40 p-6">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-900">编辑环境变量</h3>
          <button
            onClick={() => setEditTarget(null)}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {editTarget.workflowName && (
          <p className="mt-1.5 flex items-center gap-1 text-[11px] text-slate-500">
            <WorkflowIcon className="h-3 w-3" /> 所属流程：{editTarget.workflowName}
          </p>
        )}
        <div className="mt-4 space-y-3">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">变量名</label>
            <input
              autoFocus
              value={editForm.key}
              onChange={(e) => setEditForm({ ...editForm, key: e.target.value })}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">类型</label>
            <select
              value={editForm.type}
              onChange={(e) => setEditForm({ ...editForm, type: e.target.value as VariableType })}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
            >
              <option value="text">文本 (Text)</option>
              <option value="password">密码 (Password)</option>
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">变量值</label>
            <div className="relative">
              <input
                type={editForm.type === 'password' && !editShowValue ? 'password' : 'text'}
                value={editForm.value}
                onChange={(e) => setEditForm({ ...editForm, value: e.target.value })}
                placeholder="留空表示不修改值"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 pr-8 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
              {editForm.type === 'password' && (
                <button
                  type="button"
                  onClick={() => setEditShowValue((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  {editShowValue ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              )}
            </div>
            <p className="mt-1 text-[11px] text-slate-400">当前值：{editTarget.displayValue || '（空）'}</p>
          </div>
          {editError && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{editError}</div>}
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button
            disabled={savingEdit}
            onClick={() => setEditTarget(null)}
            className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs text-slate-600 hover:bg-slate-50"
          >
            取消
          </button>
          <button
            disabled={savingEdit || !editForm.key.trim()}
            onClick={() => void saveEdit()}
            className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-40"
          >
            保存
          </button>
        </div>
      </div>
    </div>
  );

  const confirmDialog = deleteTarget && (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/40 p-6">
      <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
        <h3 className="text-base font-semibold text-slate-900">删除环境变量</h3>
        <p className="mt-2 text-xs leading-relaxed text-slate-500">
          确定要删除「<span className="font-mono font-medium text-slate-700">{deleteTarget.key}</span>」吗？删除后，
          <code className="mx-0.5 rounded bg-slate-100 px-1 py-0.5 text-blue-600">{'{{' + deleteTarget.key + '}}'}</code>
          将无法再解析，且无法恢复。
        </p>
        <div className="mt-6 flex justify-end gap-2">
          <button
            disabled={deleting}
            onClick={() => setDeleteTarget(null)}
            className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs text-slate-600 hover:bg-slate-50"
          >
            取消
          </button>
          <button
            disabled={deleting}
            onClick={() => void confirmDelete()}
            className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-50"
          >
            确认删除
          </button>
        </div>
      </div>
    </div>
  );

  const dialogs = (
    <>
      {confirmDialog}
      {editDialog}
    </>
  );

  if (mode === 'page') {
    return (
      <>
        <div className="flex h-full flex-col bg-white">
          <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">环境变量</h2>
              <p className="mt-1 text-xs text-slate-500">
                环境变量仅手动配置（AI 生成流程不会自动创建）；在节点中使用{' '}
                <code className="rounded bg-slate-100 px-1 py-0.5 text-blue-600">{'{{变量名}}'}</code>{' '}
                引用，同名时<span className="font-medium text-slate-700">流程专属优先于全局</span>，密码类型加密存储并脱敏显示
              </p>
            </div>
          </div>
          {body}
        </div>
        {dialogs}
      </>
    );
  }

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-6">
        <div className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
          <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">环境变量</h2>
              <p className="mt-1 text-xs text-slate-500">
                环境变量仅手动配置（AI 生成流程不会自动创建）；在节点中使用{' '}
                <code className="rounded bg-slate-100 px-1 py-0.5 text-blue-600">{'{{变量名}}'}</code>{' '}
                引用，同名时<span className="font-medium text-slate-700">流程专属优先于全局</span>，密码类型加密存储并脱敏显示
              </p>
            </div>
            <button onClick={onClose} className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
              <X className="h-4 w-4" />
            </button>
          </div>
          {body}
        </div>
      </div>
      {dialogs}
    </>
  );
}
