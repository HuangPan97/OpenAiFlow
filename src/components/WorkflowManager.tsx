import {useMemo, useState} from 'react';
import {
    Clock,
    Copy,
    Download,
    GitBranch,
    Pencil,
    Plus,
    Search,
    Trash2,
    Upload,
    Workflow as WorkflowIcon,
    X,
} from 'lucide-react';
import type {ExportedFlow, WorkflowSummary} from '../types/api';

interface Props {
  workflows: WorkflowSummary[];
  onOpen: (id: string) => void;
  onCreate: (name: string, description: string) => Promise<void>;
  onDuplicate: (id: string, name: string) => Promise<void>;
  onImport: (name: string, flow: ExportedFlow) => Promise<void>;
  onExport: (id: string) => Promise<void>;
  onReorder: (ids: string[]) => Promise<void>;
  onRename: (id: string, name: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function WorkflowManager({
  workflows,
  onOpen,
  onCreate,
  onDuplicate,
  onImport,
  onExport,
  onReorder,
  onRename,
  onDelete,
}: Props) {
  const [keyword, setKeyword] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [renameTarget, setRenameTarget] = useState<WorkflowSummary | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<WorkflowSummary | null>(null);
  const [duplicateTarget, setDuplicateTarget] = useState<WorkflowSummary | null>(null);
  const [duplicateName, setDuplicateName] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [importName, setImportName] = useState('');
  const [importFileName, setImportFileName] = useState('');
  const [importFlowData, setImportFlowData] = useState<ExportedFlow | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return workflows;
    return workflows.filter(
      (w) => w.name.toLowerCase().includes(q) || w.description.toLowerCase().includes(q),
    );
  }, [workflows, keyword]);

  const submitCreate = async () => {
    const name = newName.trim();
    if (!name) {
      setFormError('请输入流程名称');
      return;
    }
    setBusy(true);
    setFormError('');
    try {
      await onCreate(name, newDesc.trim());
      setCreateOpen(false);
      setNewName('');
      setNewDesc('');
    } catch (e) {
      setFormError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const submitRename = async () => {
    if (!renameTarget) return;
    const name = renameValue.trim();
    if (!name) {
      setFormError('请输入流程名称');
      return;
    }
    setBusy(true);
    setFormError('');
    try {
      await onRename(renameTarget.id, name);
      setRenameTarget(null);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const submitDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await onDelete(deleteTarget.id);
      setDeleteTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const submitDuplicate = async () => {
    if (!duplicateTarget) return;
    const name = duplicateName.trim();
    if (!name) {
      setFormError('请输入复制后的流程名称');
      return;
    }
    setBusy(true);
    setFormError('');
    try {
      await onDuplicate(duplicateTarget.id, name);
      setDuplicateTarget(null);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const pickImportFile = async (file: File | undefined) => {
    setFormError('');
    setImportFlowData(null);
    setImportFileName('');
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as ExportedFlow;
      if (!parsed || !Array.isArray(parsed.nodes)) throw new Error('文件不是有效的流程 JSON（缺少 nodes）');
      setImportFlowData(parsed);
      setImportFileName(file.name);
      if (!importName.trim()) setImportName(parsed.name || file.name.replace(/\.json$/i, ''));
    } catch (e) {
      setFormError(e instanceof Error ? `解析失败：${e.message}` : '解析文件失败');
    }
  };

  const submitImport = async () => {
    const name = importName.trim();
    if (!name) {
      setFormError('请先给导入的流程起名');
      return;
    }
    if (!importFlowData) {
      setFormError('请先选择要导入的流程文件');
      return;
    }
    setBusy(true);
    setFormError('');
    try {
      await onImport(name, importFlowData);
      setImportOpen(false);
      setImportName('');
      setImportFileName('');
      setImportFlowData(null);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleDrop = async (targetId: string) => {
    const from = dragId ? workflows.findIndex((w) => w.id === dragId) : -1;
    const to = workflows.findIndex((w) => w.id === targetId);
    setDragId(null);
    setDropTargetId(null);
    if (from < 0 || to < 0 || from === to) return;
    const next = [...workflows];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    try {
      await onReorder(next.map((w) => w.id));
    } catch (e) {
      setFormError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="flex h-full flex-col bg-[#f4f5f7]">
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl px-8 py-10">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-slate-900">流程管理</h1>
              <p className="mt-1.5 text-sm text-slate-500">创建、查看并管理本地自动化流程，所有数据仅保存在本机</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  setFormError('');
                  setImportName('');
                  setImportFileName('');
                  setImportFlowData(null);
                  setImportOpen(true);
                }}
                className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-700 shadow-sm hover:bg-slate-50"
              >
                <Upload className="h-4 w-4" /> 导入
              </button>
              <button
                onClick={() => {
                  setFormError('');
                  setCreateOpen(true);
                }}
                className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-4 py-2.5 text-xs font-medium text-white shadow-sm hover:bg-slate-700"
              >
                <Plus className="h-4 w-4" /> 创建流程
              </button>
            </div>
          </div>

          <div className="mt-7 flex items-center gap-3">
            <div className="relative w-80">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜索流程名称或描述"
                className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs text-slate-700 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
              />
            </div>
            <span className="text-xs text-slate-400">共 {workflows.length} 个流程 · 拖拽卡片可调整顺序</span>
          </div>

          {filtered.length === 0 ? (
            <div className="mt-8 flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white/70 px-6 py-16 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                <WorkflowIcon className="h-6 w-6" />
              </div>
              <h3 className="mt-4 text-sm font-semibold text-slate-700">
                {workflows.length === 0 ? '还没有流程' : '没有匹配的流程'}
              </h3>
              <p className="mt-1.5 text-xs text-slate-400">
                {workflows.length === 0
                  ? '创建第一个流程，通过录制网页操作或 AI 对话编排节点'
                  : '试试更换搜索关键词'}
              </p>
              {workflows.length === 0 && (
                <button
                  onClick={() => {
                    setFormError('');
                    setCreateOpen(true);
                  }}
                  className="mt-5 flex items-center gap-1.5 rounded-lg bg-slate-800 px-4 py-2 text-xs font-medium text-white hover:bg-slate-700"
                >
                  <Plus className="h-3.5 w-3.5" /> 创建流程
                </button>
              )}
            </div>
          ) : (
            <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {filtered.map((w) => (
                <div
                  key={w.id}
                  draggable
                  onDragStart={(e) => {
                    setDragId(w.id);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', w.id);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dropTargetId !== w.id) setDropTargetId(w.id);
                  }}
                  onDragLeave={() => setDropTargetId((cur) => (cur === w.id ? null : cur))}
                  onDrop={(e) => {
                    e.preventDefault();
                    void handleDrop(w.id);
                  }}
                  onDragEnd={() => {
                    setDragId(null);
                    setDropTargetId(null);
                  }}
                  onClick={() => onOpen(w.id)}
                  className={`group flex cursor-pointer flex-col rounded-xl border bg-white p-5 shadow-sm transition hover:border-blue-300 hover:shadow-md ${
                    dropTargetId === w.id ? 'border-blue-500 ring-2 ring-blue-500/20' : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                      <WorkflowIcon className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-sm font-semibold text-slate-800 group-hover:text-blue-600">{w.name}</h3>
                      <p className="mt-1 line-clamp-2 min-h-[2rem] text-[11px] leading-relaxed text-slate-400">
                        {w.description || '暂无描述'}
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 flex items-center gap-4 border-t border-slate-100 pt-3 text-[11px] text-slate-400">
                    <span className="flex items-center gap-1">
                      <GitBranch className="h-3.5 w-3.5" /> {w.nodeCount} 个节点
                    </span>
                    <span className="flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" /> {formatTime(w.updatedAt)}
                    </span>
                  </div>

                  <div className="mt-3 flex items-center justify-between">
                    <span className="text-xs font-medium text-blue-600 group-hover:underline">打开编辑 →</span>
                    <div className="flex items-center gap-1">
                      <button
                        title="复制流程"
                        onClick={(e) => {
                          e.stopPropagation();
                          setFormError('');
                          setDuplicateTarget(w);
                          setDuplicateName(`${w.name}（副本）`);
                        }}
                        className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-blue-600"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        title="导出流程"
                        onClick={(e) => {
                          e.stopPropagation();
                          void onExport(w.id).catch((err) => setFormError(err instanceof Error ? err.message : String(err)));
                        }}
                        className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-blue-600"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </button>
                      <button
                        title="重命名"
                        onClick={(e) => {
                          e.stopPropagation();
                          setFormError('');
                          setRenameTarget(w);
                          setRenameValue(w.name);
                        }}
                        className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        title="删除"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteTarget(w);
                        }}
                        className="rounded p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-6">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">创建流程</h2>
              <button onClick={() => setCreateOpen(false)} className="rounded p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-5 space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700">
                  <span className="text-rose-500">*</span> 流程名称
                </label>
                <input
                  autoFocus
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && !busy) void submitCreate();
                  }}
                  placeholder="例如：自动登录并抓取报表"
                  maxLength={60}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700">流程描述（可选）</label>
                <textarea
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  rows={3}
                  placeholder="简单描述这个流程的用途"
                  className="w-full resize-none rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
                />
              </div>
              {formError && <p className="text-xs text-rose-600">{formError}</p>}
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button
                onClick={() => setCreateOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs text-slate-600 hover:bg-slate-50"
              >
                取消
              </button>
              <button
                disabled={busy}
                onClick={() => void submitCreate()}
                className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-50"
              >
                创建
              </button>
            </div>
          </div>
        </div>
      )}

      {renameTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-6">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">重命名流程</h2>
              <button onClick={() => setRenameTarget(null)} className="rounded p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-5">
              <label className="mb-1.5 block text-xs font-medium text-slate-700">
                <span className="text-rose-500">*</span> 流程名称
              </label>
              <input
                autoFocus
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void submitRename();
                }}
                maxLength={60}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
              {formError && <p className="mt-2 text-xs text-rose-600">{formError}</p>}
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button
                onClick={() => setRenameTarget(null)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs text-slate-600 hover:bg-slate-50"
              >
                取消
              </button>
              <button
                disabled={busy}
                onClick={() => void submitRename()}
                className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-50"
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-6">
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <h2 className="text-base font-semibold text-slate-900">删除流程</h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-500">
              确定要删除「{deleteTarget.name}」吗？该流程的节点、连线和对话记录将一并删除，且无法恢复。
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                onClick={() => setDeleteTarget(null)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs text-slate-600 hover:bg-slate-50"
              >
                取消
              </button>
              <button
                disabled={busy}
                onClick={() => void submitDelete()}
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-50"
              >
                确认删除
              </button>
            </div>
          </div>
        </div>
      )}

      {duplicateTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-6">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">复制流程</h2>
              <button onClick={() => setDuplicateTarget(null)} className="rounded p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-2 text-xs text-slate-500">
              基于「{duplicateTarget.name}」的节点与连线创建一份独立副本，对话记录不会复制。
            </p>
            <div className="mt-4">
              <label className="mb-1.5 block text-xs font-medium text-slate-700">
                <span className="text-rose-500">*</span> 新流程名称
              </label>
              <input
                autoFocus
                value={duplicateName}
                onChange={(e) => setDuplicateName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void submitDuplicate();
                }}
                maxLength={60}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
              {formError && <p className="mt-2 text-xs text-rose-600">{formError}</p>}
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button
                onClick={() => setDuplicateTarget(null)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs text-slate-600 hover:bg-slate-50"
              >
                取消
              </button>
              <button
                disabled={busy}
                onClick={() => void submitDuplicate()}
                className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-50"
              >
                确认复制
              </button>
            </div>
          </div>
        </div>
      )}

      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-6">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">导入流程</h2>
              <button onClick={() => setImportOpen(false)} className="rounded p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700">
                  <span className="text-rose-500">*</span> 流程名称
                </label>
                <input
                  autoFocus
                  value={importName}
                  onChange={(e) => setImportName(e.target.value)}
                  placeholder="先给导入的流程起个名字"
                  maxLength={60}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700">
                  <span className="text-rose-500">*</span> 选择流程文件（.json）
                </label>
                <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-5 text-xs text-slate-500 hover:border-blue-400 hover:text-blue-600">
                  <Upload className="h-4 w-4" />
                  <span>{importFileName || '点击选择导出的流程 JSON 文件'}</span>
                  <input
                    type="file"
                    accept=".json,application/json"
                    className="hidden"
                    onChange={(e) => void pickImportFile(e.target.files?.[0])}
                  />
                </label>
                {importFlowData && (
                  <p className="mt-1.5 text-[11px] text-emerald-600">
                    已读取 {importFlowData.nodes.length} 个节点、{importFlowData.edges?.length ?? 0} 条连线
                  </p>
                )}
              </div>
              {formError && <p className="text-xs text-rose-600">{formError}</p>}
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button
                onClick={() => setImportOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs text-slate-600 hover:bg-slate-50"
              >
                取消
              </button>
              <button
                disabled={busy || !importName.trim() || !importFlowData}
                onClick={() => void submitImport()}
                className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-40"
              >
                确认导入
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
