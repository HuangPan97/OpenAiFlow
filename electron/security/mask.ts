/**
 * 密钥脱敏展示，例如：
 *   sk-1234567890abcd -> sk-****abcd
 *   mysecret          -> ****cret
 */
export function maskSecret(value: string | null | undefined): string {
  if (!value) return '';
  const trimmed = value.trim();
  if (trimmed.length <= 8) return '****';

  // 仅保留常见 API Key 前缀（sk-、sk-ant-、api- 等），其余一律用 **** 遮盖
  const prefixMatch = trimmed.match(/^(sk-(?:ant-|proj-)?|pk-|api-|key-|token-|ghp_|gho_|AKIA)/);
  const prefix = prefixMatch ? trimmed.slice(0, Math.min(prefixMatch[0].length, 8)) : '';
  const suffix = trimmed.slice(-4);
  return `${prefix}****${suffix}`;
}
