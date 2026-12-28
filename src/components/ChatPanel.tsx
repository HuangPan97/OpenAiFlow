import {useEffect, useMemo, useRef, useState} from 'react';
import {Bot, Check, ChevronDown, Eraser, FileJson, Search, Send, Settings2, User, X} from 'lucide-react';
import {buildChatContext} from '../api/client';
import type {ChatMessageView, ModelView, RecordingLog} from '../types/api';
import {providerLogo} from '../utils/providerLogos';
import {presetMeta} from '../utils/providers';

interface Props {
  messages: ChatMessageView[];
  pendingRecording: RecordingLog | null;
  onDiscardRecording: () => void;
  onSend: (message: string, recording: RecordingLog | null) => Promise<void>;
  onClear: () => void;
  busy: boolean;
  models: ModelView[];
  activeModelId: string | null;
  onSelectModel: (id: string) => void;
  onOpenSettings: () => void;
}

export function ChatPanel({
  messages,
  pendingRecording,
  onDiscardRecording,
  onSend,
  onClear,
  busy,
  models,
  activeModelId,
  onSelectModel,
  onOpenSettings,
}: Props) {
  const [input, setInput] = useState('');
  const [showJson, setShowJson] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [keyword, setKeyword] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const context = buildChatContext(messages, pendingRecording);

  const activeModel = models.find((m) => m.id === activeModelId) ?? null;
  const activeMeta = presetMeta(activeModel?.presetKey ?? null);
  const activeLogo = providerLogo(activeModel?.presetKey ?? null);

  const filteredModels = useMemo(() => {
    const configured = models.filter((m) => m.hasApiKey);
    const q = keyword.trim().toLowerCase();
    if (!q) return configured;
    return configured.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.modelName.toLowerCase().includes(q) ||
        m.providerName.toLowerCase().includes(q),
    );
  }, [models, keyword]);

  useEffect(() => {
    if (!pickerOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) setPickerOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [pickerOpen]);

  // 录制结束后，将结构化日志作为上下文自动填充到聊天框（附带系统提示词）
  useEffect(() => {
    if (!pendingRecording) return;
    const lines = [
      '系统提示词：请根据以下 Playwright 录制日志，按顺序生成符合 React Flow 规范的流程节点 JSON；密码字段用 {{变量名}} 引用环境变量，不要写明文。',
      '',
      '```json',
      JSON.stringify(pendingRecording, null, 2),
      '```',
      '',
      '请生成可视化流程节点。',
    ];
    setInput(lines.join('\n'));
  }, [pendingRecording]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, busy]);

  const submit = async () => {
    const text = input.trim();
    if (!text || busy) return;
    setInput('');
    await onSend(text, pendingRecording);
  };

  return (
    <div className="flex h-full flex-col border-l border-slate-200 bg-white">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3.5">
        <div>
          <h2 className="text-sm font-semibold text-slate-800">AI 对话编排</h2>
          <p className="mt-0.5 text-[11px] text-slate-400">
            {context.turnCount} 轮对话 · {context.hasRecording ? `已附带 ${context.stepCount} 步录制上下文` : '等待录制或指令'}
          </p>
        </div>
        <button onClick={onClear} title="清空对话记录" className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
          <Eraser className="h-3.5 w-3.5" />
        </button>
      </div>

      {pendingRecording && (
        <div className="m-3 rounded-lg border border-blue-200 bg-blue-50/70 p-2.5">
          <div className="flex items-center justify-between">
            <button
              onClick={() => setShowJson((v) => !v)}
              className="flex items-center gap-1.5 text-[11px] font-medium text-blue-700"
            >
              <FileJson className="h-3.5 w-3.5" /> 录制日志已填充（{pendingRecording.steps.length} 步）
            </button>
            <button onClick={onDiscardRecording} className="text-slate-400 hover:text-rose-500">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {showJson && (
            <pre className="mt-2 max-h-40 overflow-auto rounded bg-white p-2 font-mono text-[10px] text-slate-600">
              {JSON.stringify(pendingRecording, null, 2)}
            </pre>
          )}
        </div>
      )}

      <div className="flex-1 space-y-3 overflow-y-auto px-3 py-3">
        {messages.length === 0 && (
          <div className="mt-10 rounded-lg border border-dashed border-slate-200 bg-slate-50/60 p-4 text-center text-[11px] leading-relaxed text-slate-400">
            点击顶部「开始录制」记录网页操作，
            <br />
            录制日志会自动填充到此处，由 AI 转换并多轮调整流程节点。
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`flex gap-2 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            {m.role !== 'user' && <Bot className="mt-1 h-4 w-4 shrink-0 text-blue-600" />}
            <div
              className={`max-w-[88%] whitespace-pre-wrap break-words rounded-lg px-3 py-2 text-[11px] leading-relaxed ${
                m.role === 'user'
                  ? 'bg-slate-800 text-white'
                  : 'border border-slate-200 bg-slate-50 text-slate-700'
              }`}
            >
              {m.recordingJson && (
                <div className="mb-1.5 flex items-center gap-1 rounded bg-black/10 px-1.5 py-0.5 text-[10px] opacity-90">
                  <FileJson className="h-3 w-3" /> 附录制上下文
                </div>
              )}
              {m.content}
            </div>
            {m.role === 'user' && <User className="mt-1 h-4 w-4 shrink-0 text-slate-400" />}
          </div>
        ))}
        {busy && (
          <div className="flex items-center gap-2 text-[11px] text-slate-400">
            <Bot className="h-4 w-4 text-blue-600" /> AI 正在生成流程...
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <div className="border-t border-slate-200 p-3">
        {/* 模型切换入口：搜索框 + 已配置模型列表 */}
        <div className="relative mb-2.5" ref={pickerRef}>
          <button
            type="button"
            onClick={() => setPickerOpen((v) => !v)}
            className="flex w-full items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-left transition hover:border-blue-300 hover:bg-slate-100"
          >
            <span
              className="flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded-full text-[9px] font-bold"
              style={{ backgroundColor: activeMeta.badgeBg, color: activeMeta.badgeColor }}
            >
              {activeLogo ? (
                <img src={activeLogo} alt={activeModel?.providerName ?? ''} className="h-full w-full object-contain" />
              ) : activeMeta.badge}
            </span>
            <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-slate-700">
              {activeModel ? activeModel.name : '选择模型'}
              {activeModel && (
                <span className="ml-1.5 text-[10px] font-normal text-slate-400">
                  {activeModel.providerName} · {activeModel.modelName}
                </span>
              )}
            </span>
            <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition ${pickerOpen ? 'rotate-180' : ''}`} />
          </button>

          {pickerOpen && (
            <div className="absolute bottom-full left-0 right-0 z-30 mb-2 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
              <div className="border-b border-slate-100 p-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    autoFocus
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                    placeholder="搜索模型"
                    className="w-full rounded-lg bg-[#f4f5f7] py-2 pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-400"
                  />
                </div>
              </div>
              <div className="max-h-72 overflow-y-auto p-1.5">
                {filteredModels.length === 0 ? (
                  <p className="py-6 text-center text-[11px] text-slate-400">
                    {models.some((m) => m.hasApiKey) ? '没有匹配的模型' : '暂无已配置的模型'}
                  </p>
                ) : (
                  filteredModels.map((m) => {
                    const meta = presetMeta(m.presetKey);
                    const logo = providerLogo(m.presetKey);
                    const isActive = m.id === activeModelId;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          onSelectModel(m.id);
                          setPickerOpen(false);
                          setKeyword('');
                        }}
                        className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition ${
                          isActive ? 'bg-slate-100' : 'hover:bg-slate-50'
                        }`}
                      >
                        <span
                          className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full text-[10px] font-bold"
                          style={{ backgroundColor: meta.badgeBg, color: meta.badgeColor }}
                        >
                          {logo ? (
                            <img src={logo} alt={m.providerName} className="h-full w-full object-contain" />
                          ) : meta.badge}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-xs font-medium text-slate-800">{m.name}</span>
                            <span className="rounded-full bg-teal-50 px-1.5 py-0.5 text-[9px] text-teal-700">
                              可用
                            </span>
                            <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[9px] text-slate-500">
                              {m.providerName}
                            </span>
                          </span>
                          <span className="mt-0.5 block truncate font-mono text-[10px] text-slate-400">
                            {m.modelName}
                          </span>
                        </span>
                        {isActive && <Check className="h-4 w-4 shrink-0 text-teal-600" />}
                      </button>
                    );
                  })
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setPickerOpen(false);
                  onOpenSettings();
                }}
                className="flex w-full items-center justify-center gap-1.5 border-t border-slate-100 py-2 text-[11px] text-blue-600 hover:bg-slate-50"
              >
                <Settings2 className="h-3.5 w-3.5" /> 管理模型配置
              </button>
            </div>
          )}
        </div>

        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
              e.preventDefault();
              void submit();
            }
          }}
          rows={5}
          placeholder="继续输入调整指令，例如：把第二步的输入框改成密码类型（Enter 发送，Shift + Enter 换行）"
          className="w-full resize-none rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
        />
        <div className="mt-2 flex items-center justify-between">
          <span className="text-[10px] text-slate-400">Enter 发送 · Shift + Enter 换行</span>
          <button
            disabled={busy || !input.trim()}
            onClick={() => void submit()}
            className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" /> 发送
          </button>
        </div>
      </div>
    </div>
  );
}
