import {useCallback, useEffect, useState} from 'react';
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
    Settings2,
    Trash2,
    X,
} from 'lucide-react';
import {api} from '../api/client';
import type {ProviderView} from '../types/api';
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

function Footer({
  onReset,
  onSubmit,
  submitLabel,
  busy,
}: {
  onReset: () => void;
  onSubmit: () => void;
  submitLabel: string;
  busy: boolean;
}) {
  return (
    <div className="flex items-center justify-between border-t border-slate-200 bg-white px-6 py-4">
      <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
        <Info className="h-3.5 w-3.5 shrink-0" />
        连通性测试会发起一次真实请求，会消耗少量模型 Token
      </div>
      <div className="flex items-center gap-2">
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
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [presetForm, setPresetForm] = useState({
    presetKey: 'deepseek',
    apiKey: '',
    modelName: 'deepseek-chat',
    displayName: '',
    advanced: false,
  });
  const [customForm, setCustomForm] = useState({
    apiFormat: 'openai-chat',
    baseUrl: '',
    fullUrl: false,
    apiKey: '',
    modelName: '',
    displayName: '',
    advanced: true,
  });

  const load = useCallback(async () => {
    const res = await api().providerList();
    setProviders(res.providers);
    setActiveId(res.activeProviderId);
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

  const openChoose = () => {
    resetMessages();
    setEditingId(null);
    setView('choose');
  };

  const openPresetForm = (presetKey: string, provider?: ProviderView) => {
    resetMessages();
    const meta = presetMeta(presetKey);
    const isEditing = Boolean(provider?.hasApiKey);
    setEditingId(isEditing ? (provider?.id ?? null) : null);
    setPresetForm({
      presetKey,
      apiKey: '',
      modelName: provider?.modelName ?? meta.models[0] ?? '',
      displayName: isEditing ? (provider?.name ?? '') : '',
      advanced: false,
    });
    setView('preset');
  };

  const openCustomForm = (provider?: ProviderView) => {
    resetMessages();
    setEditingId(provider?.id ?? null);
    setCustomForm({
      apiFormat: provider?.apiFormat ?? 'openai-chat',
      baseUrl: provider?.baseUrl ?? '',
      fullUrl: provider?.fullUrl ?? false,
      apiKey: '',
      modelName: provider?.modelName ?? '',
      displayName: provider?.isPreset ? '' : (provider?.name ?? ''),
      advanced: true,
    });
    setView('custom');
  };

  const switchPreset = (presetKey: string) => {
    const meta = presetMeta(presetKey);
    const existing = providers.find((p) => p.isPreset && p.presetKey === presetKey);
    setPresetForm({
      presetKey,
      apiKey: '',
      modelName: existing?.modelName ?? meta.models[0] ?? '',
      displayName: '',
      advanced: false,
    });
  };

  const submitPreset = async () => {
    const { presetKey, apiKey, modelName, displayName } = presetForm;
    if (!modelName.trim()) {
      setError('请选择模型');
      return;
    }
    const target = providers.find((p) => p.isPreset && p.presetKey === presetKey);
    if (!target) {
      setError('未找到该服务商配置');
      return;
    }
    if (!editingId && !apiKey.trim()) {
      setError('请输入 API 密钥');
      return;
    }
    const ok = await run(async () => {
      await api().providerUpdate(target.id, {
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        modelName: modelName.trim(),
        name: displayName.trim() || modelName.trim(),
      });
      await api().providerSetActive(target.id);
    }, `已保存并启用 ${target.name}`);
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
    if (!editingId && !apiKey.trim()) {
      setError('请输入 API 密钥');
      return;
    }
    const name = displayName.trim() || modelName.trim();
    const ok = await run(async () => {
      let id = editingId;
      if (editingId) {
        await api().providerUpdate(editingId, {
          name,
          baseUrl: baseUrl.trim(),
          modelName: modelName.trim(),
          apiFormat,
          fullUrl,
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        });
      } else {
        const created = await api().providerCreate({
          name,
          baseUrl: baseUrl.trim(),
          modelName: modelName.trim(),
          apiKey: apiKey.trim(),
          apiFormat,
          fullUrl,
        });
        id = created.id;
      }
      if (id) await api().providerSetActive(id);
    }, '已保存并启用自定义模型');
    if (ok) {
      setView('list');
      setCustomForm((f) => ({ ...f, apiKey: '' }));
    }
  };

  const configured = providers.filter((p) => p.hasApiKey);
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
                  <p className="mt-1 text-[11px] text-slate-400">选择服务商或添加自定义模型，填入 API Key 即可开始对话</p>
                  <button
                    onClick={openChoose}
                    className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
                  >
                    添加模型
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {configured.map((p) => {
                    const meta = presetMeta(p.presetKey);
                    const isActive = activeId === p.id;
                    return (
                      <div
                        key={p.id}
                        className={`flex items-center gap-3 rounded-lg border p-3.5 ${
                          isActive ? 'border-blue-300 bg-blue-50/40' : 'border-slate-200 bg-white'
                        }`}
                      >
                        <div
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-bold"
                          style={{ backgroundColor: meta.badgeBg, color: meta.badgeColor }}
                        >
                          {p.isPreset ? meta.badge : '自'}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-xs font-semibold text-slate-800">{p.name}</span>
                            {isActive && (
                              <span className="flex items-center gap-0.5 rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-medium text-blue-700">
                                <Check className="h-3 w-3" /> 当前使用
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-slate-400">
                            {p.modelName} · {p.baseUrl} · {p.apiKeyMasked}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {!isActive && (
                            <button
                              onClick={() => void run(() => api().providerSetActive(p.id), `已启用 ${p.name}`)}
                              className="rounded-md border border-slate-200 px-2.5 py-1.5 text-[11px] text-slate-600 hover:bg-slate-50"
                            >
                              设为当前
                            </button>
                          )}
                          <button
                            onClick={() => (p.isPreset ? openPresetForm(p.presetKey ?? '', p) : openCustomForm(p))}
                            className="rounded-md border border-slate-200 px-2.5 py-1.5 text-[11px] text-slate-600 hover:bg-slate-50"
                          >
                            编辑
                          </button>
                          {!p.isPreset && (
                            <button
                              onClick={() => void run(() => api().providerDelete(p.id), '已删除模型')}
                              className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {presetProviders.length > 0 && (
                <div className="mt-6">
                  <p className="mb-2 text-[11px] font-medium text-slate-400">支持的服务商</p>
                  <div className="flex flex-wrap gap-2">
                    {presetProviders.map((p) => {
                      const meta = presetMeta(p.presetKey);
                      return (
                        <button
                          key={p.id}
                          onClick={() => openPresetForm(p.presetKey ?? '', p)}
                          className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] text-slate-600 hover:border-blue-300 hover:text-blue-600"
                        >
                          <span
                            className="flex h-4 w-4 items-center justify-center rounded text-[9px] font-bold"
                            style={{ backgroundColor: meta.badgeBg, color: meta.badgeColor }}
                          >
                            {meta.badge}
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

        {/* 视图 2：添加模型选择页（参考图 1） */}
        {view === 'choose' && (
          <div className="flex-1 overflow-y-auto px-6 py-5">
            <button
              onClick={() => openCustomForm()}
              className="mb-4 flex w-full items-center gap-3 rounded-lg bg-[#f4f5f7] px-4 py-3.5 text-left transition hover:bg-slate-200/70"
            >
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white text-slate-700 shadow-sm">
                <Box className="h-4 w-4" />
              </div>
              <span className="text-sm font-medium text-slate-800">自定义模型</span>
              <ChevronRight className="ml-auto h-4 w-4 text-slate-400" />
            </button>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {presetProviders.map((p) => {
                const meta = presetMeta(p.presetKey);
                return (
                  <button
                    key={p.id}
                    onClick={() => openPresetForm(p.presetKey ?? '', p)}
                    className="flex items-center gap-3 rounded-lg bg-[#f4f5f7] px-4 py-3 text-left transition hover:bg-slate-200/70"
                  >
                    <div
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white text-xs font-bold shadow-sm"
                      style={{ color: meta.badgeColor }}
                    >
                      {meta.badge}
                    </div>
                    <span className="text-xs font-medium text-slate-800">{p.name}</span>
                    <ChevronRight className="ml-auto h-4 w-4 text-slate-400" />
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 视图 3：通过服务商添加（参考图 2） */}
        {view === 'preset' && (
          <>
            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
              <div>
                <Label required>服务商</Label>
                <div className="relative">
                  <select
                    value={presetForm.presetKey}
                    onChange={(e) => switchPreset(e.target.value)}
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
                  placeholder={editingId ? '留空表示不修改已保存的密钥' : '请输入 API Key'}
                />
              </div>

              <div>
                <Label required>模型</Label>
                <div className="relative">
                  <select
                    value={presetForm.modelName}
                    onChange={(e) => setPresetForm({ ...presetForm, modelName: e.target.value })}
                    className={selectClass}
                  >
                    <option value="">选择模型</option>
                    {presetMetaNow.models.map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                    {presetForm.modelName && !presetMetaNow.models.includes(presetForm.modelName) && (
                      <option value={presetForm.modelName}>{presetForm.modelName}</option>
                    )}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                </div>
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

              <div className="border-t border-slate-100 pt-4">
                <button
                  onClick={() => setPresetForm({ ...presetForm, advanced: !presetForm.advanced })}
                  className="flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  <Settings2 className="h-3.5 w-3.5" /> 高级配置
                  <ChevronRight className={`h-3.5 w-3.5 transition ${presetForm.advanced ? 'rotate-90' : ''}`} />
                </button>
                {presetForm.advanced && (
                  <div className="mt-3 rounded-lg bg-slate-50 p-3 text-[11px] text-slate-500">
                    请求地址：{providers.find((p) => p.isPreset && p.presetKey === presetForm.presetKey)?.baseUrl}
                    <p className="mt-1 text-slate-400">如需修改请求地址或 API 格式，请使用「自定义模型」。</p>
                  </div>
                )}
              </div>
            </div>
            <Footer
              onReset={() =>
                setPresetForm({ presetKey: 'deepseek', apiKey: '', modelName: 'deepseek-chat', displayName: '', advanced: false })
              }
              onSubmit={() => void submitPreset()}
              submitLabel={editingId ? '保存模型' : '添加模型'}
              busy={busy}
            />
          </>
        )}

        {/* 视图 4：自定义模型（参考图 3 / 图 4） */}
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

              {customForm.advanced && (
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
              )}

              <div>
                <Label required>API 密钥</Label>
                <PasswordField
                  value={customForm.apiKey}
                  onChange={(v) => setCustomForm({ ...customForm, apiKey: v })}
                  placeholder={editingId ? '留空表示不修改已保存的密钥' : '请输入 API Key'}
                />
              </div>

              <div>
                <Label required>模型 ID</Label>
                <input
                  value={customForm.modelName}
                  onChange={(e) => setCustomForm({ ...customForm, modelName: e.target.value })}
                  placeholder="输入模型 ID"
                  className={inputClass}
                />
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

              <div className="border-t border-slate-100 pt-4">
                <button
                  onClick={() => setCustomForm({ ...customForm, advanced: !customForm.advanced })}
                  className="flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  <Settings2 className="h-3.5 w-3.5" /> 高级配置
                  <ChevronRight className={`h-3.5 w-3.5 transition ${customForm.advanced ? 'rotate-90' : ''}`} />
                </button>
              </div>
            </div>
            <Footer
              onReset={() =>
                setCustomForm({
                  apiFormat: 'openai-chat',
                  baseUrl: '',
                  fullUrl: false,
                  apiKey: '',
                  modelName: '',
                  displayName: '',
                  advanced: true,
                })
              }
              onSubmit={() => void submitCustom()}
              submitLabel={editingId ? '保存模型' : '添加模型'}
              busy={busy}
            />
          </>
        )}
      </div>
    </div>
  );
}
