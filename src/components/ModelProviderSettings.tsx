import {useCallback, useEffect, useRef, useState} from 'react';
import {
    ArrowLeft,
    Box,
    Check,
    ChevronDown,
    ChevronRight,
    Eye,
    EyeOff,
    Info,
    Link2,
    Plus,
    RefreshCw,
    Trash2,
    X,
} from 'lucide-react';
import {api} from '../api/client';
import type {ModelView, ProviderView} from '../types/api';
import {providerLogo} from '../utils/providerLogos';
import {API_FORMATS, PRESET_ORDER, presetMeta} from '../utils/providers';

type View = 'list' | 'choose' | 'preset' | 'custom';

const inputClass =
  'w-full rounded-lg border border-transparent bg-[#f4f5f7] px-3 py-2.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none';
const selectClass =
  'w-full appearance-none rounded-lg border border-transparent bg-[#f4f5f7] px-3 py-2.5 pr-9 text-xs text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none';

function Label({ required, children }: { required?: boolean; children: React.ReactNode }) {
  return (
    <label className="mb-2 block text-xs font-medium text-slate-700">
      {required && <span className="mr-0.5 text-rose-500">*</span>}
      {children}
    </label>
  );
}

function PasswordField({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        type={show ? 'text' : 'password'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder ?? '请输入 API Key'}
        className={`${inputClass} pr-9`}
      />
      <button
        type="button"
        onClick={() => setShow((v) => !v)}
        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
      >
        {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}

function ModelCombobox({
  value,
  onChange,
  options,
  placeholder,
  open,
  onOpenChange,
}: {
  value: string;
  onChange: (v: string) => void;
  options: string[];
  placeholder?: string;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const keyword = value.trim().toLowerCase();
  const filtered = keyword ? options.filter((m) => m.toLowerCase().includes(keyword)) : options;

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) onOpenChange(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [open, onOpenChange]);

  return (
    <div ref={wrapRef}>
      <div className="relative">
        <input
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            onOpenChange(true);
          }}
          onFocus={() => onOpenChange(true)}
          placeholder={placeholder ?? '选择或输入模型 ID'}
          autoComplete="off"
          className={`${inputClass} pr-9`}
        />
        <button
          type="button"
          onClick={() => onOpenChange(!open)}
          title="展开候选模型"
          className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-600"
        >
          <ChevronDown className="h-4 w-4" />
        </button>
      </div>
      {open && filtered.length > 0 && (
        <div className="mt-1 max-h-44 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-sm">
          {filtered.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                onChange(m);
                onOpenChange(false);
              }}
              className={`block w-full px-3 py-2 text-left text-xs hover:bg-slate-50 ${
                m === value ? 'bg-blue-50 font-medium text-blue-700' : 'text-slate-700'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Footer({
  onReset,
  onTest,
  onSubmit,
  submitLabel,
  busy,
  testing,
}: {
  onReset: () => void;
  onTest: () => void;
  onSubmit: () => void;
  submitLabel: string;
  busy: boolean;
  testing: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-4 border-t border-slate-200 bg-white px-6 py-4">
      <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
        <Info className="h-3.5 w-3.5 shrink-0" />
        测试连接会发起一次最小请求，消耗极少量 Token；保存本身不会请求模型
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          disabled={busy || testing}
          onClick={onTest}
          className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          {testing ? '测试中...' : '测试连接'}
        </button>
        <button
          onClick={onReset}
          className="rounded-lg bg-[#f4f5f7] px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-200"
        >
          重置
        </button>
        <button
          disabled={busy}
          onClick={onSubmit}
          className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
        >
          {submitLabel}
        </button>
      </div>
    </div>
  );
}

export function ModelProviderSettings({ onClose }: { onClose: () => void }) {
  const [view, setView] = useState<View>('list');
  const [providers, setProviders] = useState<ProviderView[]>([]);
  const [models, setModels] = useState<ModelView[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [presetModels, setPresetModels] = useState<string[]>([]);
  const [customModels, setCustomModels] = useState<string[]>([]);
  const [presetModelOpen, setPresetModelOpen] = useState(false);
  const [customModelOpen, setCustomModelOpen] = useState(false);

  const [editingModelId, setEditingModelId] = useState<string | null>(null);
  const [editingProviderId, setEditingProviderId] = useState<string | null>(null);
  const [presetForm, setPresetForm] = useState({
    presetKey: 'deepseek',
    apiKey: '',
    modelName: '',
    displayName: '',
  });
  const [customForm, setCustomForm] = useState({
    apiFormat: 'openai-chat',
    baseUrl: '',
    fullUrl: false,
    apiKey: '',
    modelName: '',
    displayName: '',
  });

  const load = useCallback(async () => {
    const res = await api().providerList();
    setProviders(res.providers);
    setModels(res.models);
    setActiveId(res.activeModelId);
  }, []);

  useEffect(() => {
    void load().catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [load]);

  const resetMessages = () => {
    setError('');
    setNotice('');
  };

  const run = async (fn: () => Promise<unknown>, success: string) => {
    setBusy(true);
    resetMessages();
    try {
      await fn();
      await load();
      setNotice(success);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const runTest = async (input: {
    baseUrl: string;
    apiKey?: string;
    modelName: string;
    fullUrl?: boolean;
    providerId?: string;
  }) => {
    setTesting(true);
    resetMessages();
    try {
      const { latencyMs } = await api().providerTest(input);
      setNotice(`连接成功，耗时 ${latencyMs} ms`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setTesting(false);
    }
  };

  const runFetchModels = async (input: {
    baseUrl: string;
    apiKey?: string;
    fullUrl?: boolean;
    providerId?: string;
  }) => {
    setFetchingModels(true);
    resetMessages();
    try {
      const list = await api().providerModels(input);
      setNotice(`已获取 ${list.length} 个模型，可输入过滤后选择或直接输入模型 ID`);
      return list;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      setFetchingModels(false);
    }
  };

  const fetchPresetModels = async () => {
    const { presetKey, apiKey } = presetForm;
    const target = providers.find((p) => p.isPreset && p.presetKey === presetKey);
    if (!target) {
      setError('未找到该渠道商');
      return;
    }
    if (!editingModelId && !apiKey.trim() && !target.hasApiKey) {
      setError('请输入 API 密钥');
      return;
    }
    const list = await runFetchModels({
      baseUrl: target.baseUrl,
      fullUrl: target.fullUrl,
      apiKey: apiKey.trim() || undefined,
      providerId: target.id,
    });
    if (list) {
      setPresetModels(list);
      setPresetModelOpen(true);
    }
  };

  const fetchCustomModels = async () => {
    const { baseUrl, fullUrl, apiKey } = customForm;
    if (!baseUrl.trim()) {
      setError('请输入自定义请求地址');
      return;
    }
    if (!editingProviderId && !apiKey.trim()) {
      setError('请输入 API 密钥');
      return;
    }
    const list = await runFetchModels({
      baseUrl: baseUrl.trim(),
      fullUrl,
      apiKey: apiKey.trim() || undefined,
      providerId: editingProviderId ?? undefined,
    });
    if (list) {
      setCustomModels(list);
      setCustomModelOpen(true);
    }
  };

  const testPreset = async () => {
    const { presetKey, apiKey, modelName } = presetForm;
    if (!modelName.trim()) {
      setError('请选择模型');
      return;
    }
    const target = providers.find((p) => p.isPreset && p.presetKey === presetKey);
    if (!target) {
      setError('未找到该渠道商');
      return;
    }
    if (!editingModelId && !apiKey.trim() && !target.hasApiKey) {
      setError('请输入 API 密钥');
      return;
    }
    await runTest({
      baseUrl: target.baseUrl,
      fullUrl: target.fullUrl,
      apiKey: apiKey.trim() || undefined,
      modelName: modelName.trim(),
      providerId: target.id,
    });
  };

  const testCustom = async () => {
    const { baseUrl, fullUrl, apiKey, modelName } = customForm;
    if (!baseUrl.trim()) {
      setError('请输入自定义请求地址');
      return;
    }
    if (!modelName.trim()) {
      setError('请输入模型 ID');
      return;
    }
    if (!editingProviderId && !apiKey.trim()) {
      setError('请输入 API 密钥');
      return;
    }
    await runTest({
      baseUrl: baseUrl.trim(),
      fullUrl,
      apiKey: apiKey.trim() || undefined,
      modelName: modelName.trim(),
      providerId: editingProviderId ?? undefined,
    });
  };

  const openChoose = () => {
    resetMessages();
    setEditingModelId(null);
    setEditingProviderId(null);
    setView('choose');
  };

  /** model 传入时表示编辑已有模型；否则为该渠道商新增一款模型 */
  const openPresetForm = (presetKey: string, model?: ModelView) => {
    resetMessages();
    setEditingModelId(model?.id ?? null);
    setEditingProviderId(null);
    setPresetModels([]);
    setPresetModelOpen(false);
    setPresetForm({
      presetKey,
      apiKey: '',
      modelName: model?.modelName ?? '',
      displayName: model?.displayName ?? '',
    });
    setView('preset');
  };

  /** model 传入时编辑自定义模型，否则新建自定义模型 */
  const openCustomForm = (model?: ModelView) => {
    resetMessages();
    const owner = model ? providers.find((p) => p.id === model.providerId) : undefined;
    setEditingModelId(model?.id ?? null);
    setEditingProviderId(owner?.id ?? null);
    setCustomModels([]);
    setCustomModelOpen(false);
    setCustomForm({
      apiFormat: owner?.apiFormat ?? 'openai-chat',
      baseUrl: owner?.baseUrl ?? '',
      fullUrl: owner?.fullUrl ?? false,
      apiKey: '',
      modelName: model?.modelName ?? '',
      displayName: model?.displayName ?? '',
    });
    setView('custom');
  };

  const switchPreset = (presetKey: string) => {
    setPresetModels([]);
    setPresetModelOpen(false);
    setPresetForm({ presetKey, apiKey: '', modelName: '', displayName: '' });
  };

  const submitPreset = async () => {
    const { presetKey, apiKey, modelName, displayName } = presetForm;
    if (!modelName.trim()) {
      setError('请选择或输入模型 ID');
      return;
    }
    const target = providers.find((p) => p.isPreset && p.presetKey === presetKey);
    if (!target) {
      setError('未找到该渠道商');
      return;
    }
    if (!editingModelId && !apiKey.trim() && !target.hasApiKey) {
      setError('请输入 API 密钥');
      return;
    }
    const ok = await run(async () => {
      // 只更新渠道商密钥，渠道商名称始终保持不变
      if (apiKey.trim()) await api().providerUpdate(target.id, { apiKey: apiKey.trim() });
      let modelId = editingModelId;
      if (editingModelId) {
        await api().modelUpdate(editingModelId, {
          modelName: modelName.trim(),
          displayName: displayName.trim(),
        });
      } else {
        const created = await api().modelCreate({
          providerId: target.id,
          modelName: modelName.trim(),
          displayName: displayName.trim(),
        });
        modelId = created.id;
      }
      if (modelId) await api().modelSetActive(modelId);
    }, `已保存并启用 ${target.name} 的模型`);
    if (ok) {
      setView('list');
      setPresetForm((f) => ({ ...f, apiKey: '' }));
    }
  };

  const submitCustom = async () => {
    const { apiFormat, baseUrl, fullUrl, apiKey, modelName, displayName } = customForm;
    if (!baseUrl.trim()) {
      setError('请输入自定义请求地址');
      return;
    }
    if (!modelName.trim()) {
      setError('请输入模型 ID');
      return;
    }
    if (!editingProviderId && !apiKey.trim()) {
      setError('请输入 API 密钥');
      return;
    }
    const ok = await run(async () => {
      let providerId = editingProviderId;
      if (providerId) {
        await api().providerUpdate(providerId, {
          baseUrl: baseUrl.trim(),
          apiFormat,
          fullUrl,
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        });
      } else {
        const created = await api().providerCreate({
          baseUrl: baseUrl.trim(),
          apiKey: apiKey.trim(),
          apiFormat,
          fullUrl,
        });
        providerId = created.id;
      }
      let modelId = editingModelId;
      if (editingModelId) {
        await api().modelUpdate(editingModelId, {
          modelName: modelName.trim(),
          displayName: displayName.trim(),
        });
      } else if (providerId) {
        const createdModel = await api().modelCreate({
          providerId,
          modelName: modelName.trim(),
          displayName: displayName.trim(),
        });
        modelId = createdModel.id;
      }
      if (modelId) await api().modelSetActive(modelId);
    }, '已保存并启用模型');
    if (ok) {
      setView('list');
      setCustomForm((f) => ({ ...f, apiKey: '' }));
    }
  };

  const configured = models.filter((m) => m.hasApiKey);
  const presetProviders = providers
    .filter((p) => p.isPreset)
    .sort((a, b) => PRESET_ORDER.indexOf(a.presetKey ?? '') - PRESET_ORDER.indexOf(b.presetKey ?? ''));
  const presetMetaNow = presetMeta(presetForm.presetKey);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-6">
      <div className="flex max-h-[88vh] w-full max-w-[760px] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* 顶部标题栏 */}
        <div className="flex h-14 shrink-0 items-center gap-2 border-b border-slate-100 px-6">
          {(view === 'choose' || view === 'preset' || view === 'custom') && (
            <button
              onClick={() => {
                resetMessages();
                setView(view === 'choose' ? 'list' : 'choose');
              }}
              title="返回"
              className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          <h2 className="text-base font-semibold text-slate-900">
            {view === 'list' && '模型配置'}
            {view === 'choose' && '添加模型'}
            {view === 'preset' && '通过服务商添加'}
            {view === 'custom' && '自定义模型'}
          </h2>
          <button onClick={onClose} className="ml-auto rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X className="h-4 w-4" />
          </button>
        </div>

        {(error || notice) && (
          <div className="px-6 pt-3">
            {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}
            {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{notice}</div>}
          </div>
        )}

        {/* 视图 1：已配置模型列表 */}
        {view === 'list' && (
          <>
            <div className="flex-1 overflow-y-auto px-6 py-5">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <p className="text-xs text-slate-500">已配置 {configured.length} 个模型，API Key 使用 AES-256 加密保存在本地</p>
                </div>
                <button
                  onClick={openChoose}
                  className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800"
                >
                  <Plus className="h-3.5 w-3.5" /> 添加模型
                </button>
              </div>

              {configured.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 py-12 text-center">
                  <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg bg-white text-slate-400 shadow-sm">
                    <Box className="h-5 w-5" />
                  </div>
                  <p className="mt-3 text-xs font-medium text-slate-600">还没有可用的模型</p>
                  <p className="mt-1 text-[11px] text-slate-400">选择渠道商或添加自定义渠道，获取模型列表后即可添加模型</p>
                  <button
                    onClick={openChoose}
                    className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
                  >
                    添加模型
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {configured.map((m) => {
                    const meta = presetMeta(m.presetKey);
                    const logo = providerLogo(m.presetKey);
                    const isActive = activeId === m.id;
                    return (
                      <div
                        key={m.id}
                        className={`flex items-center gap-3 rounded-lg border p-3.5 ${
                          isActive ? 'border-blue-300 bg-blue-50/40' : 'border-slate-200 bg-white'
                        }`}
                      >
                        <div
                          className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg text-xs font-bold"
                          style={{ backgroundColor: meta.badgeBg, color: meta.badgeColor }}
                        >
                          {logo ? (
                            <img src={logo} alt={m.providerName} className="h-full w-full object-contain" />
                          ) : (m.presetKey ? meta.badge : '自')}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-xs font-semibold text-slate-800">{m.name}</span>
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">{m.providerName}</span>
                            {isActive && (
                              <span className="flex items-center gap-0.5 rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-medium text-blue-700">
                                <Check className="h-3 w-3" /> 当前使用
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-slate-400">
                            {m.modelName} · {m.baseUrl} · {m.apiKeyMasked}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {!isActive && (
                            <button
                              onClick={() => void run(() => api().modelSetActive(m.id), `已启用 ${m.name}`)}
                              className="rounded-md border border-slate-200 px-2.5 py-1.5 text-[11px] text-slate-600 hover:bg-slate-50"
                            >
                              设为当前
                            </button>
                          )}
                          <button
                            onClick={() => (m.presetKey ? openPresetForm(m.presetKey, m) : openCustomForm(m))}
                            className="rounded-md border border-slate-200 px-2.5 py-1.5 text-[11px] text-slate-600 hover:bg-slate-50"
                          >
                            编辑
                          </button>
                          <button
                            onClick={() => void run(() => api().modelDelete(m.id), '已删除模型')}
                            className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {providers.length > 0 && (
                <div className="mt-6">
                  <p className="mb-2 text-[11px] font-medium text-slate-400">渠道商（同一渠道商可添加多款模型）</p>
                  <div className="flex flex-wrap gap-2">
                    {presetProviders.map((p) => {
                      const meta = presetMeta(p.presetKey);
                      const logo = providerLogo(p.presetKey);
                      return (
                        <button
                          key={p.id}
                          onClick={() => openPresetForm(p.presetKey ?? '')}
                          className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] text-slate-600 hover:border-blue-300 hover:text-blue-600"
                        >
                          <span
                            className="flex h-4 w-4 items-center justify-center overflow-hidden rounded text-[9px] font-bold"
                            style={{ backgroundColor: meta.badgeBg, color: meta.badgeColor }}
                          >
                            {logo ? (
                              <img src={logo} alt={p.name} className="h-full w-full object-contain" />
                            ) : meta.badge}
                          </span>
                          {p.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
            <div className="border-t border-slate-100 bg-slate-50/60 px-6 py-3 text-[11px] text-slate-400">
              所有密钥仅在主进程解密并用于请求模型接口，不会向渲染进程暴露明文
            </div>
          </>
        )}

        {/* 视图 2：添加模型选择页 */}
        {view === 'choose' && (
          <div className="flex-1 overflow-y-auto px-6 py-5">
            <button
              onClick={() => openCustomForm()}
              className="mb-4 flex w-full items-center gap-3 rounded-lg bg-[#f4f5f7] px-4 py-3.5 text-left transition hover:bg-slate-200/70"
            >
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white text-slate-700 shadow-sm">
                <Box className="h-4 w-4" />
              </div>
              <span className="text-sm font-medium text-slate-800">自定义渠道</span>
              <ChevronRight className="ml-auto h-4 w-4 text-slate-400" />
            </button>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {presetProviders.map((p) => {
                const meta = presetMeta(p.presetKey);
                const logo = providerLogo(p.presetKey);
                return (
                  <button
                    key={p.id}
                    onClick={() => openPresetForm(p.presetKey ?? '')}
                    className="flex items-center gap-3 rounded-lg bg-[#f4f5f7] px-4 py-3 text-left transition hover:bg-slate-200/70"
                  >
                    <div
                      className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white text-xs font-bold shadow-sm"
                      style={{ color: meta.badgeColor }}
                    >
                      {logo ? (
                        <img src={logo} alt={p.name} className="h-full w-full object-contain" />
                      ) : meta.badge}
                    </div>
                    <span className="text-xs font-medium text-slate-800">{p.name}</span>
                    <ChevronRight className="ml-auto h-4 w-4 text-slate-400" />
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 视图 3：通过预设服务商添加/编辑模型 */}
        {view === 'preset' && (
          <>
            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
              <div>
                <Label required>服务商</Label>
                <div className="relative">
                  <select
                    value={presetForm.presetKey}
                    onChange={(e) => switchPreset(e.target.value)}
                    disabled={Boolean(editingModelId)}
                    className={selectClass}
                  >
                    {presetProviders.map((p) => (
                      <option key={p.id} value={p.presetKey ?? ''}>{p.name}</option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                </div>
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <Label required>API 密钥</Label>
                  <span className="text-[11px] font-medium text-slate-700 underline decoration-slate-400 underline-offset-2">
                    获取 API 密钥：{presetMetaNow.docsHint}
                  </span>
                </div>
                <PasswordField
                  value={presetForm.apiKey}
                  onChange={(v) => setPresetForm({ ...presetForm, apiKey: v })}
                  placeholder={editingModelId ? '留空表示不修改已保存的密钥' : '请输入 API Key'}
                />
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <Label required>模型</Label>
                  <button
                    type="button"
                    disabled={fetchingModels}
                    onClick={() => void fetchPresetModels()}
                    className="flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-700 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${fetchingModels ? 'animate-spin' : ''}`} />
                    {fetchingModels ? '获取中...' : '获取模型列表'}
                  </button>
                </div>
                <ModelCombobox
                  value={presetForm.modelName}
                  onChange={(v) => setPresetForm((f) => ({ ...f, modelName: v }))}
                  options={presetModels}
                  open={presetModelOpen}
                  onOpenChange={setPresetModelOpen}
                />
                <p className="mt-1.5 text-[11px] text-slate-400">
                  填入 API 密钥后可获取该服务商的实时模型列表，输入文字过滤后选择，也可直接手动输入模型 ID
                </p>
              </div>

              <div>
                <Label>模型展示名称</Label>
                <p className="mb-2 text-[11px] text-slate-400">在模型列表中展示的名称，未设置时默认显示 Model ID。</p>
                <div className="relative">
                  <input
                    value={presetForm.displayName}
                    onChange={(e) => setPresetForm({ ...presetForm, displayName: e.target.value.slice(0, 64) })}
                    placeholder="请输入模型展示名称"
                    maxLength={64}
                    className={`${inputClass} pr-12`}
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-slate-400">
                    {presetForm.displayName.length}/64
                  </span>
                </div>
              </div>

            </div>
            <Footer
              onReset={() => {
                setPresetModels([]);
                setPresetModelOpen(false);
                setPresetForm({ presetKey: 'deepseek', apiKey: '', modelName: '', displayName: '' });
              }}
              onTest={() => void testPreset()}
              onSubmit={() => void submitPreset()}
              submitLabel={editingModelId ? '保存模型' : '添加模型'}
              busy={busy || fetchingModels}
              testing={testing}
            />
          </>
        )}

        {/* 视图 4：自定义渠道与模型 */}
        {view === 'custom' && (
          <>
            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
              <div>
                <Label required>API 格式</Label>
                <div className="relative">
                  <select
                    value={customForm.apiFormat}
                    onChange={(e) => setCustomForm({ ...customForm, apiFormat: e.target.value })}
                    className={selectClass}
                  >
                    {API_FORMATS.map((f) => (
                      <option key={f.value} value={f.value} disabled={!f.enabled}>
                        {f.label}{f.enabled ? '' : '（暂未支持）'}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                </div>
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <Label required>自定义请求地址</Label>
                  <div className="flex items-center gap-1.5 text-xs text-slate-600">
                    <Link2 className="h-3.5 w-3.5" /> 完整 URL
                    <button
                      type="button"
                      onClick={() => setCustomForm({ ...customForm, fullUrl: !customForm.fullUrl })}
                      className={`relative h-4 w-8 rounded-full transition ${customForm.fullUrl ? 'bg-slate-900' : 'bg-slate-300'}`}
                    >
                      <span
                        className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition ${
                          customForm.fullUrl ? 'left-4' : 'left-0.5'
                        }`}
                      />
                    </button>
                  </div>
                </div>
                <p className="mb-2 text-[11px] leading-relaxed text-slate-400">
                  请填写兼容 OpenAI API 的服务端点地址，不要以斜杠结尾。{customForm.fullUrl ? '' : '/chat/completions 将会被补充到你填写的地址末尾。'}
                </p>
                <input
                  value={customForm.baseUrl}
                  onChange={(e) => setCustomForm({ ...customForm, baseUrl: e.target.value })}
                  placeholder="例如：https://api.openai.com/v1"
                  className={inputClass}
                />
              </div>

              <div>
                <Label required>API 密钥</Label>
                <PasswordField
                  value={customForm.apiKey}
                  onChange={(v) => setCustomForm({ ...customForm, apiKey: v })}
                  placeholder={editingProviderId ? '留空表示不修改已保存的密钥' : '请输入 API Key'}
                />
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <Label required>模型 ID</Label>
                  <button
                    type="button"
                    disabled={fetchingModels}
                    onClick={() => void fetchCustomModels()}
                    className="flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-700 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${fetchingModels ? 'animate-spin' : ''}`} />
                    {fetchingModels ? '获取中...' : '获取模型列表'}
                  </button>
                </div>
                <ModelCombobox
                  value={customForm.modelName}
                  onChange={(v) => setCustomForm((f) => ({ ...f, modelName: v }))}
                  options={customModels}
                  open={customModelOpen}
                  onOpenChange={setCustomModelOpen}
                />
                <p className="mt-1.5 text-[11px] text-slate-400">
                  填入请求地址与 API 密钥后可获取模型列表，输入文字过滤后选择，也可直接手动输入模型 ID
                </p>
              </div>

              <div>
                <Label>模型展示名称</Label>
                <p className="mb-2 text-[11px] text-slate-400">在模型列表中展示的名称，未设置时默认显示 Model ID。</p>
                <div className="relative">
                  <input
                    value={customForm.displayName}
                    onChange={(e) => setCustomForm({ ...customForm, displayName: e.target.value.slice(0, 64) })}
                    placeholder="请输入模型展示名称"
                    maxLength={64}
                    className={`${inputClass} pr-12`}
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-slate-400">
                    {customForm.displayName.length}/64
                  </span>
                </div>
              </div>

            </div>
            <Footer
              onReset={() => {
                setCustomModels([]);
                setCustomModelOpen(false);
                setCustomForm({
                  apiFormat: 'openai-chat',
                  baseUrl: '',
                  fullUrl: false,
                  apiKey: '',
                  modelName: '',
                  displayName: '',
                });
              }}
              onTest={() => void testCustom()}
              onSubmit={() => void submitCustom()}
              submitLabel={editingModelId ? '保存模型' : '添加模型'}
              busy={busy || fetchingModels}
              testing={testing}
            />
          </>
        )}
      </div>
    </div>
  );
}
