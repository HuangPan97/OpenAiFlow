import {useCallback, useEffect, useRef, useState} from 'react';
import {
    addEdge,
    applyEdgeChanges,
    applyNodeChanges,
    type Connection,
    type Edge,
    type EdgeChange,
    type Node,
    type NodeChange,
    ReactFlowProvider,
} from '@xyflow/react';
import {
    ArrowLeft,
    Circle,
    CircleStop,
    KeyRound,
    LayoutGrid,
    Lock,
    Play,
    RefreshCw,
    Save,
    Settings,
    Settings2,
    Trash2,
    Workflow as WorkflowIcon,
    X,
} from 'lucide-react';
import {api, sendChat} from './api/client';
import {AppSettings} from './components/AppSettings';
import {ChatPanel} from './components/ChatPanel';
import {EnvironmentVariables} from './components/EnvironmentVariables';
import {FlowCanvas} from './components/FlowCanvas';
import {ModelProviderSettings} from './components/ModelProviderSettings';
import {NodeEditor} from './components/NodeEditor';
import {NodePalette} from './components/NodePalette';
import {RecordingEcho} from './components/RecordingEcho';
import {RunVariablesDialog, type PlaceholderInfo} from './components/RunVariablesDialog';
import {WorkflowManager} from './components/WorkflowManager';
import type {
    ChatMessageView,
    ExecutionBindingInput,
    ExecutionBindingView,
    ExecutionLog,
    ExecutionRuntime,
    ExportedFlow,
    ModelView,
    RecordingLog,
    RecordingStep,
    VariableView,
    WorkflowDetail,
    WorkflowSummary,
} from './types/api';
import {fromReactFlow, type NodePreset, toReactFlowEdges, toReactFlowNodes} from './utils/flow';
import {layoutNodesVertically} from './utils/layout';
import {mergeRecordingLog} from './utils/recording';

export default function App() {
  const [view, setView] = useState<'manager' | 'editor'>('manager');
  const [managerTab, setManagerTab] = useState<'workflows' | 'variables' | 'settings'>('workflows');
  const [workflows, setWorkflows] = useState<WorkflowSummary[]>([]);
  const [models, setModels] = useState<ModelView[]>([]);
  const [activeModelId, setActiveModelId] = useState<string | null>(null);
  const [workflow, setWorkflow] = useState<WorkflowDetail | null>(null);
  const [canvasNodes, setCanvasNodes] = useState<Node[]>([]);
  const [canvasEdges, setCanvasEdges] = useState<Edge[]>([]);
  const [canvasRevision, setCanvasRevision] = useState(0);
  const [fitViewToken, setFitViewToken] = useState(0);
  const [messages, setMessages] = useState<ChatMessageView[]>([]);
  const [recordUrl, setRecordUrl] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSteps, setRecordingSteps] = useState<RecordingStep[]>([]);
  const [pendingRecording, setPendingRecording] = useState<RecordingLog | null>(null);
  const [chatBusy, setChatBusy] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [executionLogs, setExecutionLogs] = useState<ExecutionLog[]>([]);
  const [showExecutionLogs, setShowExecutionLogs] = useState(true);
  const [showVariables, setShowVariables] = useState(false);
  const [showProviders, setShowProviders] = useState(false);
  const [editingNode, setEditingNode] = useState<Node | null>(null);
  const [runPlaceholders, setRunPlaceholders] = useState<PlaceholderInfo[] | null>(null);
  const [runBindings, setRunBindings] = useState<Record<string, ExecutionBindingView>>({});
  const [flowVariables, setFlowVariables] = useState<VariableView[]>([]);
  const [autoSave, setAutoSave] = useState(true);
  const [sessionReuse, setSessionReuse] = useState(true);
  const [sessions, setSessions] = useState<Array<{origin: string; updatedAt: string}>>([]);
  const [isDirty, setIsDirty] = useState(false);
  const [clearCanvasConfirm, setClearCanvasConfirm] = useState(false);
  const [unsavedBackDialog, setUnsavedBackDialog] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  const workflowRef = useRef<WorkflowDetail | null>(null);
  const latestCanvas = useRef<{ nodes: Node[]; edges: Edge[] } | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skipNextSave = useRef(true);
  const autoSaveRef = useRef(true);
  const editSeq = useRef(0);

  const notify = (text: string) => {
    setToast(text);
    setTimeout(() => setToast(''), 4000);
  };

  const fail = (e: unknown) => {
    const message = e instanceof Error ? e.message : String(e);
    setError(message);
    setTimeout(() => setError(''), 6000);
  };

  const flushSave = useCallback(async () => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const seq = editSeq.current;
    const current = workflowRef.current;
    const canvas = latestCanvas.current;
    if (current && canvas) {
      const payload = fromReactFlow(canvas.nodes, canvas.edges);
      await api().workflowSaveFlow(current.id, payload.nodes, payload.edges);
    }
    if (editSeq.current === seq) setIsDirty(false);
  }, []);

  // 画布状态由 App 统一持有，避免外部新增节点时覆盖拖拽或连线结果
  useEffect(() => {
    latestCanvas.current = { nodes: canvasNodes, edges: canvasEdges };
    if (skipNextSave.current) {
      skipNextSave.current = false;
      return;
    }
    editSeq.current += 1;
    setIsDirty(true);
    if (!autoSaveRef.current) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      void flushSave().catch(fail);
    }, 500);
  }, [canvasNodes, canvasEdges, flushSave]);

  const refreshWorkflows = useCallback(async () => {
    setWorkflows(await api().workflowList());
  }, []);

  const refreshModels = useCallback(async () => {
    const result = await api().providerList();
    setModels(result.models);
    setActiveModelId(result.activeModelId);
  }, []);

  const refreshFlowVariables = useCallback(async (workflowId?: string) => {
    const list = await api().variableList(workflowId);
    // 流程变量覆盖同名全局变量
    const merged = [...list.global, ...list.workflow];
    setFlowVariables(merged);
    return merged;
  }, []);

  const selectWorkflow = useCallback(async (id: string) => {
    await flushSave();
    const [detail] = await Promise.all([api().workflowGet(id), refreshFlowVariables(id)]);
    workflowRef.current = detail;
    setWorkflow(detail);
    setMessages(detail.messages);
    const nodes = toReactFlowNodes(detail.nodes);
    const edges = toReactFlowEdges(detail.edges);
    skipNextSave.current = true;
    setIsDirty(false);
    setCanvasNodes(nodes);
    setCanvasEdges(edges);
    latestCanvas.current = { nodes, edges };
    setCanvasRevision((r) => r + 1);
    setRecordUrl('');
    setPendingRecording(null);
    setExecutionLogs([]);
    setView('editor');
  }, [flushSave, refreshFlowVariables]);

  const backToManager = async () => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    if (autoSaveRef.current) {
      try {
        await flushSave();
      } catch (e) {
        fail(e);
        return;
      }
    } else if (isDirty) {
      setUnsavedBackDialog(true);
      return;
    }
    await refreshWorkflows().catch(fail);
    setView('manager');
  };

  const leaveWithoutSaving = async () => {
    setUnsavedBackDialog(false);
    setIsDirty(false);
    await refreshWorkflows().catch(fail);
    setView('manager');
  };

  const saveAndLeave = async () => {
    try {
      await flushSave();
      setUnsavedBackDialog(false);
      await refreshWorkflows().catch(fail);
      setView('manager');
    } catch (e) {
      fail(e);
    }
  };

  const refreshSessions = useCallback(async () => {
    setSessions(await api().sessionList());
  }, []);

  const toggleSessionReuse = async (enabled: boolean) => {
    setSessionReuse(enabled);
    try {
      await api().settingSet('sessionReuse', enabled ? '1' : '0');
    } catch (e) {
      fail(e);
    }
  };

  const clearSessions = async () => {
    try {
      await api().sessionClear();
      await refreshSessions();
      notify('已清除所有已保存的登录状态');
    } catch (e) {
      fail(e);
    }
  };

  const toggleAutoSave = async (enabled: boolean) => {
    autoSaveRef.current = enabled;
    setAutoSave(enabled);
    try {
      await api().settingSet('autoSave', enabled ? '1' : '0');
      if (enabled && isDirty) {
        await flushSave();
        notify('已保存当前变更');
      }
    } catch (e) {
      fail(e);
    }
  };

  useEffect(() => {
    void refreshWorkflows().catch(fail);
    void refreshModels().catch(fail);
    void api()
      .settingGet('autoSave')
      .then((value) => {
        const enabled = value !== '0';
        autoSaveRef.current = enabled;
        setAutoSave(enabled);
      })
      .catch(fail);
    void api()
      .settingGet('sessionReuse')
      .then((value) => setSessionReuse(value !== '0'))
      .catch(fail);
    void refreshSessions().catch(fail);
    const offRecording = window.aiflow.onRecordingEvent((event) => {
      if (event.type === 'step') setRecordingSteps((prev) => [...prev, event.step]);
      if (event.type === 'state') setIsRecording(event.recording);
      if (event.type === 'error') fail(event.message);
    });
    const offExecution = window.aiflow.onExecutionEvent((event) => {
      if (event.type === 'log') setExecutionLogs((logs) => [...logs, event.entry]);
      if (event.type === 'done') notify(`流程执行完成，共 ${event.entries.length} 步`);
      if (event.type === 'error') fail(event.message);
    });
    return () => {
      offRecording();
      offExecution();
    };
  }, [refreshWorkflows, refreshModels]);

  const handleNodesChange = useCallback((changes: NodeChange[]) => {
    setCanvasNodes((prev) => applyNodeChanges(changes, prev));
  }, []);

  const handleEdgesChange = useCallback((changes: EdgeChange[]) => {
    setCanvasEdges((prev) => applyEdgeChanges(changes, prev));
  }, []);

  const handleCanvasConnect = useCallback((connection: Connection) => {
    setCanvasEdges((prev) =>
      addEdge({ ...connection, type: 'smoothstep', id: `e-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` }, prev),
    );
  }, []);

  const addNode = useCallback((preset: NodePreset, position?: { x: number; y: number }) => {
    setCanvasNodes((prev) => {
      const id = `n${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
      const node: Node = {
        id,
        type: 'aiflow',
        position: position ?? { x: 140, y: 80 + prev.length * 160 },
        data: { nodeType: preset.type, ...preset.defaultData },
      };
      return [...prev, node];
    });
  }, []);

  const toggleRecording = async () => {
    try {
      if (isRecording) {
        const log = mergeRecordingLog(await api().recordingStop());
        setIsRecording(false);
        setPendingRecording(log);
        notify(`录制完成，共捕获 ${log.steps.length} 步，日志已填充到 AI 对话`);
      } else {
        setRecordingSteps([]);
        setPendingRecording(null);
        await api().recordingStart(recordUrl.trim() || 'about:blank');
        setIsRecording(true);
        notify('已打开 Playwright 浏览器，开始录制网页操作');
      }
    } catch (e) {
      setIsRecording(false);
      fail(e);
    }
  };

  const startExecution = async (runtime?: ExecutionRuntime) => {
    if (!workflow) return;
    setExecuting(true);
    setExecutionLogs([]);
    setShowExecutionLogs(true);
    try {
      await api().executionRun(workflow.id, runtime);
    } catch (e) {
      fail(e);
    } finally {
      setExecuting(false);
      void refreshSessions().catch(() => {});
    }
  };

  const runWorkflow = async () => {
    if (!workflow) return;
    try {
      await flushSave();
      const found = new Map<string, { isSecret: boolean }>();
      for (const node of canvasNodes) {
        const data = (node.data ?? {}) as Record<string, unknown>;
        const contextText = [data.ariaName, data.label, data.name, data.selector].filter(Boolean).join(' ');
        const nodeSecret =
          Boolean(data.isPassword) || /pass|pwd|密码|secret|token|api[_-]?key/i.test(contextText);
        for (const value of Object.values(data)) {
          if (typeof value !== 'string') continue;
          for (const match of value.matchAll(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g)) {
            const prev = found.get(match[1]);
            found.set(match[1], { isSecret: Boolean(prev?.isSecret) || nodeSecret });
          }
        }
      }
      if (found.size > 0) {
        const vars = await refreshFlowVariables(workflow.id);
        const bindings = await api().executionBindingsGet(workflow.id);
        const varMap = new Map(vars.map((v) => [v.key, v]));
        const placeholders: PlaceholderInfo[] = [...found].map(([key, meta]) => {
          const variable = varMap.get(key);
          const isSecret = meta.isSecret || variable?.type === 'password';
          const lastValue = (bindings[key]?.mode === 'value' ? bindings[key].value : '') ?? '';
          return {
            key,
            isSecret,
            // 首次执行使用录制时传入的值，之后默认沿用上一次执行的输入；密码类不回传明文
            defaultValue: isSecret ? '' : lastValue,
          };
        });
        setRunBindings(bindings);
        setRunPlaceholders(placeholders);
        return;
      }
      await startExecution();
    } catch (e) {
      fail(e);
    }
  };

  const confirmRunVariables = async (result: {
    runtime: ExecutionRuntime;
    saveVariables: Array<{ key: string; type: 'text' | 'password'; value: string; placeholder: string }>;
    bindings: Record<string, ExecutionBindingInput>;
    secretKeys: string[];
  }) => {
    if (!workflow) return;
    const runtime: ExecutionRuntime = {
      ...result.runtime,
      aliases: { ...result.runtime.aliases },
      lastRunSecrets: [...(result.runtime.lastRunSecrets ?? [])],
    };
    for (const v of result.saveVariables) {
      const saved = await api().variableUpsert({
        workflowId: workflow.id,
        key: v.key,
        type: v.type,
        value: v.value,
      });
      runtime.aliases![v.placeholder] = saved.id;
      result.bindings[v.placeholder] = { mode: 'alias', aliasId: saved.id };
    }
    await api().executionBindingsSave(workflow.id, result.bindings, result.secretKeys);
    setRunPlaceholders(null);
    await startExecution(runtime);
  };

  const handleSend = async (message: string, recording: RecordingLog | null) => {
    if (!workflow) return;
    // 先乐观回显用户消息，避免等 AI 回复完才出现
    const optimistic: ChatMessageView = {
      id: `local-${Date.now()}`,
      role: 'user',
      content: message,
      recordingJson: recording ? JSON.stringify(recording) : null,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimistic]);
    setChatBusy(true);
    try {
      const result = await sendChat({
        workflowId: workflow.id,
        modelId: activeModelId ?? undefined,
        message,
        recording: recording ? mergeRecordingLog(recording) : null,
      });
      setMessages(result.messages);
      setPendingRecording(null);
      if (result.flow) {
        // 无论模型返回什么坐标，统一归一化为竖向分层 + 分支泳道布局
        const edges = toReactFlowEdges(result.flow.edges);
        const nodes = layoutNodesVertically(toReactFlowNodes(result.flow.nodes), edges);
        skipNextSave.current = true;
        setCanvasNodes(nodes);
        setCanvasEdges(edges);
        latestCanvas.current = { nodes, edges };
        setCanvasRevision((r) => r + 1);
        setFitViewToken((t) => t + 1);
        const list = await api().workflowList();
        setWorkflows(list);
        await refreshFlowVariables(workflow.id).catch(() => {});
      }
    } catch (e) {
      fail(e);
    } finally {
      setChatBusy(false);
    }
  };

  const handleSelectModel = async (id: string) => {
    try {
      await api().modelSetActive(id);
      setActiveModelId(id);
      notify(`已切换模型：${models.find((m) => m.id === id)?.name ?? ''}`);
    } catch (e) {
      fail(e);
    }
  };

  const createFlow = async (name: string, description: string) => {
    const created = await api().workflowCreate(name, description);
    await refreshWorkflows();
    await selectWorkflow(created.id);
  };

  const duplicateFlow = async (id: string, name: string) => {
    await api().workflowDuplicate(id, name);
    await refreshWorkflows();
    notify('已复制流程');
  };

  const importFlow = async (name: string, flow: ExportedFlow) => {
    await api().workflowImport(name, flow);
    await refreshWorkflows();
    notify('已导入流程');
  };

  const exportFlow = async (id: string) => {
    const filePath = await api().workflowExport(id);
    if (filePath) notify('已导出流程 JSON');
  };

  const removeFlow = async (id: string) => {
    await api().workflowDelete(id);
    workflowRef.current = null;
    if (workflow?.id === id) {
      setWorkflow(null);
      skipNextSave.current = true;
      setCanvasNodes([]);
      setCanvasEdges([]);
      latestCanvas.current = null;
    }
    await refreshWorkflows();
    notify('已删除流程');
  };

  return (
    <div className="flex h-full flex-col bg-[#f4f5f7] text-slate-800">
      {view === 'manager' ? (
        <div className="flex h-full min-h-0">
          {/* 主页左侧 tab 栏 */}
          <aside className="flex w-52 shrink-0 flex-col border-r border-slate-200 bg-white">
            <div className="flex h-14 shrink-0 items-center gap-2.5 border-b border-slate-200 px-4">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-xs font-bold text-white">
                AF
              </div>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-800">AiFlow</div>
                <div className="text-[10px] text-slate-400">本地优先</div>
              </div>
            </div>
            <nav className="flex-1 space-y-1 p-3">
              <button
                onClick={() => setManagerTab('workflows')}
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-xs font-medium transition ${
                  managerTab === 'workflows'
                    ? 'bg-blue-50 text-blue-600'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <WorkflowIcon className="h-4 w-4 shrink-0" /> 流程管理
              </button>
              <button
                onClick={() => setManagerTab('variables')}
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-xs font-medium transition ${
                  managerTab === 'variables'
                    ? 'bg-blue-50 text-blue-600'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Lock className="h-4 w-4 shrink-0" /> 环境变量
              </button>
            </nav>
            <div className="border-t border-slate-200 p-3">
              <button
                onClick={() => setManagerTab('settings')}
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-xs font-medium transition ${
                  managerTab === 'settings'
                    ? 'bg-blue-50 text-blue-600'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Settings className="h-4 w-4 shrink-0" /> 设置
              </button>
            </div>
          </aside>

          <div className="min-w-0 flex-1 overflow-hidden">
            {managerTab === 'workflows' ? (
              <WorkflowManager
                workflows={workflows}
                onOpen={(id) => void selectWorkflow(id).catch(fail)}
                onCreate={createFlow}
                onDuplicate={duplicateFlow}
                onImport={importFlow}
                onExport={exportFlow}
                onReorder={(ids) => api().workflowReorder(ids).then(refreshWorkflows)}
                onRename={(id, name) => api().workflowRename(id, name).then(refreshWorkflows)}
                onDelete={removeFlow}
              />
            ) : managerTab === 'variables' ? (
              <EnvironmentVariables mode="page" workflows={workflows} />
            ) : (
              <AppSettings
                autoSave={autoSave}
                onToggleAutoSave={(enabled) => void toggleAutoSave(enabled)}
                sessionReuse={sessionReuse}
                onToggleSessionReuse={(enabled) => void toggleSessionReuse(enabled)}
                sessions={sessions}
                onClearSessions={() => void clearSessions()}
                onOpenProviders={() => setShowProviders(true)}
              />
            )}
          </div>
        </div>
      ) : (
        <>
          {/* 编辑器顶部工具栏 */}
          <header className="flex h-14 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-4">
            <button
              onClick={() => void backToManager()}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> 流程管理
            </button>
            <div className="mx-1 h-6 w-px bg-slate-200" />
            <div className="flex min-w-0 items-center gap-2">
              <WorkflowIcon className="h-4 w-4 shrink-0 text-blue-600" />
              <span className="max-w-[200px] truncate text-sm font-semibold text-slate-800">
                {workflow?.name ?? '流程编辑'}
              </span>
            </div>

            <div className="mx-1 h-6 w-px bg-slate-200" />

            <input
              value={recordUrl}
              onChange={(e) => setRecordUrl(e.target.value)}
              disabled={isRecording}
              placeholder="录制起始 URL（可选，默认 about:blank）"
              className="w-52 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] text-slate-700 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none disabled:opacity-50"
            />
            <button
              onClick={() => void toggleRecording()}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-white ${
                isRecording ? 'bg-rose-600 hover:bg-rose-500' : 'bg-emerald-600 hover:bg-emerald-500'
              }`}
            >
              {isRecording ? <CircleStop className="h-3.5 w-3.5" /> : <Circle className="h-3.5 w-3.5" />}
              {isRecording ? `停止录制 (${recordingSteps.length})` : '开始录制'}
            </button>
            <button
              title="按竖向层级自动整理节点"
              onClick={() => {
                setCanvasNodes((prev) => layoutNodesVertically(prev, canvasEdges));
                setFitViewToken((t) => t + 1);
              }}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-blue-400"
            >
              <LayoutGrid className="h-3.5 w-3.5" /> 格式化
            </button>
            <button
              title="清空当前画布的全部节点与连线"
              onClick={() => setClearCanvasConfirm(true)}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-rose-400 hover:text-rose-600"
            >
              <Trash2 className="h-3.5 w-3.5" /> 清空画布
            </button>
            <button
              title={autoSave ? '自动保存已开启，也可点击立即保存' : '自动保存已关闭，点击保存变更'}
              onClick={() => {
                void flushSave()
                  .then(() => notify('流程已保存'))
                  .catch(fail);
              }}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-blue-400"
            >
              <Save className="h-3.5 w-3.5" /> 保存{isDirty ? ' *' : ''}
            </button>
            <button
              disabled={executing || !workflow}
              onClick={() => void runWorkflow()}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-blue-400 disabled:opacity-40"
            >
              <Play className="h-3.5 w-3.5" /> {executing ? '执行中...' : '执行流程'}
            </button>

            <div className="ml-auto flex items-center gap-2">
              <button
                onClick={() => setShowVariables(true)}
                className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-600 hover:border-amber-400"
              >
                <Lock className="h-3.5 w-3.5 text-amber-500" /> 环境变量
              </button>
              <button
                onClick={() => setShowProviders(true)}
                className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-600 hover:border-blue-400"
              >
                <KeyRound className="h-3.5 w-3.5 text-blue-600" /> 模型配置
              </button>
              <button
                onClick={() => void refreshWorkflows().catch(fail)}
                title="刷新"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
            </div>
          </header>

          {/* 三栏主体 */}
          <div className="flex min-h-0 flex-1">
            <aside className="w-56 shrink-0 border-r border-slate-200">
              <NodePalette onAddNode={(preset) => addNode(preset)} />
            </aside>
            <main className="relative min-w-0 flex-1 bg-[#f4f5f7]">
              <ReactFlowProvider>
                <FlowCanvas
                  key={canvasRevision}
                  nodes={canvasNodes}
                  edges={canvasEdges}
                  onNodesChange={handleNodesChange}
                  onEdgesChange={handleEdgesChange}
                  onConnect={handleCanvasConnect}
                  onAddNode={addNode}
                  onNodeClick={(node) => setEditingNode(node)}
                  fitViewToken={fitViewToken}
                />
              </ReactFlowProvider>
              {isRecording && (
                <div className="pointer-events-none absolute left-4 top-4 rounded-full border border-rose-200 bg-rose-50/95 px-4 py-1.5 text-xs text-rose-700 shadow-sm">
                  录制中 · 已捕获 {recordingSteps.length} 步操作
                </div>
              )}
              {isRecording && <RecordingEcho steps={recordingSteps} />}
              {executionLogs.length > 0 && (showExecutionLogs ? (
                <div className="absolute bottom-4 left-14 flex max-h-44 w-80 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white/95 shadow-lg">
                  <div className="flex items-center justify-between border-b border-slate-100 px-2.5 py-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                      <Settings2 className="h-3.5 w-3.5" /> 执行日志 ({executionLogs.length})
                    </div>
                    <button
                      title="关闭执行日志"
                      onClick={() => setShowExecutionLogs(false)}
                      className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="overflow-y-auto p-2.5 text-[11px]">
                    {executionLogs.map((log) => (
                      <div key={log.nodeId} className="truncate py-0.5 text-slate-500" title={`${log.label}${log.detail ? ` · ${log.detail}` : ''}`}>
                        <span className={log.status === 'ok' ? 'text-emerald-600' : 'text-rose-600'}>
                          {log.status === 'ok' ? '✓' : '✗'}
                        </span>{' '}
                        {log.label} {log.detail ? `· ${log.detail}` : ''}
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <button
                  title="查看执行日志"
                  onClick={() => setShowExecutionLogs(true)}
                  className="absolute bottom-4 left-14 rounded-lg border border-slate-200 bg-white/80 p-1.5 text-slate-500 opacity-70 shadow-sm hover:opacity-100"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                </button>
              ))}
            </main>
            <aside className="w-96 shrink-0">
              <ChatPanel
                messages={messages}
                pendingRecording={pendingRecording}
                onDiscardRecording={() => setPendingRecording(null)}
                onSend={handleSend}
                onClear={() => {
                  if (workflow) void api().workflowClearChat(workflow.id).then(() => setMessages([]));
                }}
                busy={chatBusy}
                models={models}
                activeModelId={activeModelId}
                onSelectModel={(id) => void handleSelectModel(id)}
                onOpenSettings={() => setShowProviders(true)}
              />
            </aside>
          </div>
        </>
      )}

      {toast && (
        <div className="fixed bottom-5 left-1/2 z-40 -translate-x-1/2 rounded-lg border border-blue-200 bg-white px-4 py-2 text-xs text-slate-700 shadow-lg">
          {toast}
        </div>
      )}
      {error && (
        <div className="fixed bottom-5 right-5 z-40 max-w-md rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700 shadow-lg">
          {error}
        </div>
      )}
      {showProviders && (
        <ModelProviderSettings
          onClose={() => {
            setShowProviders(false);
            void refreshModels().catch(fail);
          }}
        />
      )}
      {showVariables && (
        <EnvironmentVariables
          mode="modal"
          workflowId={workflow?.id ?? null}
          workflowName={workflow?.name}
          onClose={() => {
            setShowVariables(false);
            void refreshFlowVariables(workflow?.id).catch(() => {});
          }}
        />
      )}
      {editingNode && (
        <NodeEditor
          node={editingNode}
          variables={flowVariables}
          onClose={() => setEditingNode(null)}
          onSave={(data) => {
            const id = editingNode.id;
            setCanvasNodes((prev) => prev.map((n) => (n.id === id ? { ...n, data } : n)));
            setEditingNode(null);
          }}
          onDelete={() => {
            const id = editingNode.id;
            setCanvasNodes((prev) => prev.filter((n) => n.id !== id));
            setCanvasEdges((prev) => prev.filter((e) => e.source !== id && e.target !== id));
            setEditingNode(null);
          }}
        />
      )}
      {runPlaceholders && (
        <RunVariablesDialog
          placeholders={runPlaceholders}
          variables={flowVariables}
          bindings={runBindings}
          workflowName={workflow?.name}
          onClose={() => setRunPlaceholders(null)}
          onConfirm={confirmRunVariables}
        />
      )}
      {clearCanvasConfirm && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/40 p-6">
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">清空画布</h3>
            <p className="mt-2 text-xs leading-relaxed text-slate-500">
              确定要清空当前画布上的全部节点与连线吗？{autoSave ? '自动保存已开启，清空后会立即保存。' : '自动保存已关闭，清空后请记得点击「保存」。'}
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                onClick={() => setClearCanvasConfirm(false)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs text-slate-600 hover:bg-slate-50"
              >
                取消
              </button>
              <button
                onClick={() => {
                  setCanvasNodes([]);
                  setCanvasEdges([]);
                  setEditingNode(null);
                  setClearCanvasConfirm(false);
                }}
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-medium text-white hover:bg-rose-500"
              >
                确认清空
              </button>
            </div>
          </div>
        </div>
      )}
      {unsavedBackDialog && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/40 p-6">
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">有未保存的变更</h3>
            <p className="mt-2 text-xs leading-relaxed text-slate-500">
              当前流程的画布有尚未保存的修改，是否先保存再返回流程管理？
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                onClick={() => setUnsavedBackDialog(false)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600 hover:bg-slate-50"
              >
                取消
              </button>
              <button
                onClick={() => void leaveWithoutSaving()}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-rose-600 hover:bg-rose-50"
              >
                不保存返回
              </button>
              <button
                onClick={() => void saveAndLeave()}
                className="rounded-lg bg-slate-800 px-3 py-2 text-xs font-medium text-white hover:bg-slate-700"
              >
                保存并返回
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
