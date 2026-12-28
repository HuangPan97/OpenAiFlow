export interface PresetMeta {
  badge: string;
  badgeBg: string;
  badgeColor: string;
  models: string[];
  docsHint: string;
}

export const PRESET_META: Record<string, PresetMeta> = {
  deepseek: {
    badge: 'DS', badgeBg: '#e8f0ff', badgeColor: '#2563eb',
    models: ['deepseek-chat', 'deepseek-reasoner'], docsHint: 'platform.deepseek.com/api_keys',
  },
  volcengine: {
    badge: '火', badgeBg: '#e6f4ff', badgeColor: '#1677ff',
    models: ['doubao-seed-1-6-250615', 'doubao-1-5-pro-32k-250115'], docsHint: 'console.volcengine.com/ark',
  },
  'minimax-cn': {
    badge: 'MM', badgeBg: '#fff1f0', badgeColor: '#e11d48',
    models: ['MiniMax-Text-01', 'MiniMax-M1'], docsHint: 'platform.minimaxi.com',
  },
  'minimax-global': {
    badge: 'MM', badgeBg: '#fff1f0', badgeColor: '#e11d48',
    models: ['MiniMax-Text-01', 'MiniMax-M1'], docsHint: 'platform.minimax.io',
  },
  zhipu: {
    badge: 'Z', badgeBg: '#f1f5f9', badgeColor: '#1e293b',
    models: ['glm-4-flash', 'glm-4-plus', 'glm-4.6'], docsHint: 'open.bigmodel.cn/usercenter/apikeys',
  },
  qwen: {
    badge: '阿', badgeBg: '#fff7e6', badgeColor: '#ea580c',
    models: ['qwen-plus', 'qwen-turbo', 'qwen-max'], docsHint: 'dashscope.console.aliyun.com/apiKey',
  },
  siliconflow: {
    badge: '硅', badgeBg: '#f3e8ff', badgeColor: '#7c3aed',
    models: ['deepseek-ai/DeepSeek-V3', 'Qwen/Qwen2.5-72B-Instruct'], docsHint: 'cloud.siliconflow.cn/account/ak',
  },
  zai: {
    badge: 'Z', badgeBg: '#f1f5f9', badgeColor: '#1e293b',
    models: ['glm-4.6', 'glm-4.5'], docsHint: 'docs.z.ai',
  },
  openrouter: {
    badge: 'OR', badgeBg: '#f5e8ff', badgeColor: '#9333ea',
    models: ['openai/gpt-4o-mini', 'anthropic/claude-3.5-sonnet'], docsHint: 'openrouter.ai/keys',
  },
  moonshot: {
    badge: 'K', badgeBg: '#f1f5f9', badgeColor: '#1e293b',
    models: ['moonshot-v1-8k', 'moonshot-v1-32k'], docsHint: 'platform.moonshot.cn/console/api-keys',
  },
  'kimi-global': {
    badge: 'K', badgeBg: '#f1f5f9', badgeColor: '#1e293b',
    models: ['moonshot-v1-8k', 'moonshot-v1-32k'], docsHint: 'platform.moonshot.ai',
  },
  tencent: {
    badge: '腾', badgeBg: '#e8f4ff', badgeColor: '#0284c7',
    models: ['hunyuan-turbos-latest', 'hunyuan-pro'], docsHint: 'cloud.tencent.com/document/product/1729',
  },
  openai: {
    badge: 'AI', badgeBg: '#ecfdf5', badgeColor: '#059669',
    models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini'], docsHint: 'platform.openai.com/api-keys',
  },
  anthropic: {
    badge: 'A', badgeBg: '#fef3c7', badgeColor: '#b45309',
    models: ['claude-3-5-sonnet-latest', 'claude-3-5-haiku-latest'], docsHint: 'console.anthropic.com（使用 OpenAI 兼容端点）',
  },
};

export const PRESET_ORDER = Object.keys(PRESET_META);

export function presetMeta(presetKey: string | null): PresetMeta {
  return (presetKey && PRESET_META[presetKey]) || {
    badge: 'AI', badgeBg: '#f1f5f9', badgeColor: '#475569', models: [], docsHint: '',
  };
}

export const API_FORMATS = [
  { value: 'openai-chat', label: 'OpenAI Chat Completions 格式', enabled: true },
  { value: 'openai-responses', label: 'OpenAI Responses API 格式', enabled: false },
  { value: 'anthropic', label: 'Anthropic Messages 格式', enabled: false },
];
