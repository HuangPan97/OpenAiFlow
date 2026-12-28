export interface PresetProvider {
  presetKey: string;
  name: string;
  baseUrl: string;
  docsHint: string;
  badge: string;
  badgeBg: string;
  badgeColor: string;
}

/**
 * 预设模型提供商：统一采用 OpenAI 兼容格式（/chat/completions）。
 * 不预设写死的模型名，用户填写 API Key 后通过 /models 获取实时模型列表并选择。
 */
export const PRESET_PROVIDERS: PresetProvider[] = [
  {
    presetKey: 'deepseek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    docsHint: 'platform.deepseek.com/api_keys',
    badge: 'DS',
    badgeBg: '#e8f0ff',
    badgeColor: '#2563eb',
  },
  {
    presetKey: 'volcengine',
    name: '火山引擎',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    docsHint: 'console.volcengine.com/ark',
    badge: '火',
    badgeBg: '#e6f4ff',
    badgeColor: '#1677ff',
  },
  {
    presetKey: 'minimax-cn',
    name: 'MiniMax CN',
    baseUrl: 'https://api.minimaxi.com/v1',
    docsHint: 'platform.minimaxi.com',
    badge: 'MM',
    badgeBg: '#fff1f0',
    badgeColor: '#e11d48',
  },
  {
    presetKey: 'minimax-global',
    name: 'MiniMax Global',
    baseUrl: 'https://api.minimax.io/v1',
    docsHint: 'platform.minimax.io',
    badge: 'MM',
    badgeBg: '#fff1f0',
    badgeColor: '#e11d48',
  },
  {
    presetKey: 'zhipu',
    name: '智谱 AI (GLM)',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    docsHint: 'open.bigmodel.cn/usercenter/apikeys',
    badge: 'Z',
    badgeBg: '#f1f5f9',
    badgeColor: '#1e293b',
  },
  {
    presetKey: 'qwen',
    name: '阿里云 (通义千问)',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    docsHint: 'dashscope.console.aliyun.com/apiKey',
    badge: '阿',
    badgeBg: '#fff7e6',
    badgeColor: '#ea580c',
  },
  {
    presetKey: 'siliconflow',
    name: '硅基流动',
    baseUrl: 'https://api.siliconflow.cn/v1',
    docsHint: 'cloud.siliconflow.cn/account/ak',
    badge: '硅',
    badgeBg: '#f3e8ff',
    badgeColor: '#7c3aed',
  },
  {
    presetKey: 'zai',
    name: 'Z.ai',
    baseUrl: 'https://api.z.ai/api/paas/v4',
    docsHint: 'docs.z.ai',
    badge: 'Z',
    badgeBg: '#f1f5f9',
    badgeColor: '#1e293b',
  },
  {
    presetKey: 'openrouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    docsHint: 'openrouter.ai/keys',
    badge: 'OR',
    badgeBg: '#f5e8ff',
    badgeColor: '#9333ea',
  },
  {
    presetKey: 'moonshot',
    name: '月之暗面 (Kimi)',
    baseUrl: 'https://api.moonshot.cn/v1',
    docsHint: 'platform.moonshot.cn/console/api-keys',
    badge: 'K',
    badgeBg: '#f1f5f9',
    badgeColor: '#1e293b',
  },
  {
    presetKey: 'kimi-global',
    name: 'Kimi Global',
    baseUrl: 'https://api.moonshot.ai/v1',
    docsHint: 'platform.moonshot.ai',
    badge: 'K',
    badgeBg: '#f1f5f9',
    badgeColor: '#1e293b',
  },
  {
    presetKey: 'tencent',
    name: '腾讯云',
    baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1',
    docsHint: 'cloud.tencent.com/document/product/1729',
    badge: '腾',
    badgeBg: '#e8f4ff',
    badgeColor: '#0284c7',
  },
  {
    presetKey: 'openai',
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    docsHint: 'platform.openai.com/api-keys',
    badge: 'AI',
    badgeBg: '#ecfdf5',
    badgeColor: '#059669',
  },
  {
    presetKey: 'anthropic',
    name: 'Anthropic (Claude)',
    baseUrl: 'https://api.anthropic.com/v1',
    docsHint: 'console.anthropic.com（使用 OpenAI 兼容端点）',
    badge: 'A',
    badgeBg: '#fef3c7',
    badgeColor: '#b45309',
  },
];
