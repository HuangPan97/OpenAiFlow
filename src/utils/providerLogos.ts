/// <reference types="vite/client" />

// 内置矢量 logo 来自 @lobehub/icons-static-svg（MIT，随包本地打包，运行时不访问 CDN）
import anthropic from '@lobehub/icons-static-svg/icons/anthropic.svg';
import deepseek from '@lobehub/icons-static-svg/icons/deepseek-color.svg';
import kimiColor from '@lobehub/icons-static-svg/icons/kimi-color.svg';
import minimax from '@lobehub/icons-static-svg/icons/minimax-color.svg';
import moonshot from '@lobehub/icons-static-svg/icons/moonshot.svg';
import openai from '@lobehub/icons-static-svg/icons/openai.svg';
import openrouter from '@lobehub/icons-static-svg/icons/openrouter-color.svg';
import qwen from '@lobehub/icons-static-svg/icons/qwen-color.svg';
import siliconcloud from '@lobehub/icons-static-svg/icons/siliconcloud-color.svg';
import tencentcloud from '@lobehub/icons-static-svg/icons/tencentcloud-color.svg';
import volcengine from '@lobehub/icons-static-svg/icons/volcengine-color.svg';
import zai from '@lobehub/icons-static-svg/icons/zai.svg';
import zhipu from '@lobehub/icons-static-svg/icons/zhipu-color.svg';

/** 用户自定义 logo 覆盖：放入 src/assets/provider-logos/<presetKey>.png|svg|webp|jpg|jpeg|ico 即可 */
const customModules = import.meta.glob('../assets/provider-logos/*.{png,svg,webp,jpg,jpeg,ico}', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

const customLogos: Record<string, string> = {};
for (const [path, url] of Object.entries(customModules)) {
  const filename = path.split('/').pop() ?? '';
  const key = filename.replace(/\.[^.]+$/, '');
  if (key) customLogos[key] = url;
}

const BUILTIN_LOGOS: Record<string, string> = {
  deepseek,
  volcengine,
  'minimax-cn': minimax,
  'minimax-global': minimax,
  zhipu,
  qwen,
  siliconflow: siliconcloud,
  zai,
  openrouter,
  moonshot,
  'kimi-global': kimiColor,
  tencent: tencentcloud,
  openai,
  anthropic,
};

export function providerLogo(presetKey: string | null): string | null {
  if (!presetKey) return null;
  return customLogos[presetKey] ?? BUILTIN_LOGOS[presetKey] ?? null;
}
