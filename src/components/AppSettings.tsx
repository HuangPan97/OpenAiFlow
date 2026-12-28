import {KeyRound, Settings as SettingsIcon, Trash2} from 'lucide-react';

interface SessionInfo {
  origin: string;
  updatedAt: string;
}

interface Props {
  autoSave: boolean;
  onToggleAutoSave: (enabled: boolean) => void;
  sessionReuse: boolean;
  onToggleSessionReuse: (enabled: boolean) => void;
  sessions: SessionInfo[];
  onClearSessions: () => void;
  onOpenProviders: () => void;
}

/** 首页「设置」tab：放置项目全局设置 */
export function AppSettings({
  autoSave,
  onToggleAutoSave,
  sessionReuse,
  onToggleSessionReuse,
  sessions,
  onClearSessions,
  onOpenProviders,
}: Props) {
  return (
    <div className="flex h-full flex-col bg-[#f4f5f7]">
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl px-8 py-10">
          <div className="flex items-center gap-2.5">
            <SettingsIcon className="h-6 w-6 text-slate-700" />
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">设置</h1>
          </div>
          <p className="mt-1.5 text-sm text-slate-500">项目全局设置，仅保存在本机</p>

          <section className="mt-8 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-sm font-semibold text-slate-800">基础设置</h2>
            <div className="mt-4 flex items-start justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
              <div>
                <div className="text-xs font-semibold text-slate-800">自动保存</div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                  开启后画布变更会自动保存到本地；关闭后需手动点击「保存」，返回流程管理时会提示未保存变更。
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoSave}
                onClick={() => onToggleAutoSave(!autoSave)}
                className={`relative h-5 w-9 shrink-0 rounded-full transition ${autoSave ? 'bg-blue-600' : 'bg-slate-300'}`}
              >
                <span
                  className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${
                    autoSave ? 'left-[18px]' : 'left-0.5'
                  }`}
                />
              </button>
            </div>

            <div className="mt-4 flex items-start justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
              <div>
                <div className="text-xs font-semibold text-slate-800">执行时复用站点登录状态</div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                  开启后执行流程会复用已保存的 Cookie / localStorage 并自动跳过登录段，减少频繁登录触发风控；
                  录制始终使用全新会话，不携带任何登录状态。会话数据经 AES-256 加密仅保存在本机。
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={sessionReuse}
                onClick={() => onToggleSessionReuse(!sessionReuse)}
                className={`relative h-5 w-9 shrink-0 rounded-full transition ${sessionReuse ? 'bg-blue-600' : 'bg-slate-300'}`}
              >
                <span
                  className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${
                    sessionReuse ? 'left-[18px]' : 'left-0.5'
                  }`}
                />
              </button>
            </div>

            <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800">已保存的登录站点（{sessions.length}）</span>
                <button
                  disabled={sessions.length === 0}
                  onClick={onClearSessions}
                  className="flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5" /> 清除全部
                </button>
              </div>
              {sessions.length === 0 ? (
                <p className="mt-2 text-[11px] text-slate-400">暂无已保存的站点登录状态，执行流程后会自动保存。</p>
              ) : (
                <div className="mt-2 space-y-1.5">
                  {sessions.map((s) => (
                    <div key={s.origin} className="flex items-center justify-between rounded bg-white px-3 py-1.5 text-[11px]">
                      <span className="font-mono text-slate-700">{s.origin}</span>
                      <span className="text-slate-400">{new Date(s.updatedAt).toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-4 flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50/70 p-4">
              <div>
                <div className="text-xs font-semibold text-slate-800">模型配置</div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                  管理预设与自定义模型提供商、API Key 及对话默认模型。
                </p>
              </div>
              <button
                onClick={onOpenProviders}
                className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-blue-400"
              >
                <KeyRound className="h-3.5 w-3.5 text-blue-600" /> 打开模型配置
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
