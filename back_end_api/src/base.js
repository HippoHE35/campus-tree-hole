/**
 * 与运行环境无关的基础工具
 * ------------------------------------------------------------------
 * 只使用 Web 标准 API（TextEncoder / btoa / crypto.subtle / crypto.getRandomValues），
 * 保证同一份代码在 Node 24 与 Cloudflare Workers 上都能跑。
 */

/* ---------------------------------- 编码 ---------------------------------- */

/** Uint8Array → base64url（无 padding） */
export function bytesToB64url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** base64url → Uint8Array */
export function b64urlToBytes(text) {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

/** 字符串 → base64url */
export function textToB64url(text) {
  return bytesToB64url(new TextEncoder().encode(text));
}

/** base64url → 字符串 */
export function b64urlToText(text) {
  return new TextDecoder().decode(b64urlToBytes(text));
}

/* ---------------------------------- 随机 ---------------------------------- */

/** 生成 UUID v4 */
export function uuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** 从数组中随机取一项 */
export function pickOne(list) {
  return list[Math.floor(Math.random() * list.length)];
}

/** 生成随机整数 [min, max] */
export function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/* ------------------------------ 匿名展示别名 ------------------------------ */

/** 树洞匿名别名词库：让"匿名"也有温度 */
const ALIAS_WORDS = [
  '晚风', '雨巷', '星尘', '旧伞', '纸鹤', '木棉', '雾灯', '长街',
  '云朵', '橘猫', '汽水', '青柠', '月光', '风筝', '松果', '鹿鸣',
];

/**
 * 生成匿名展示别名，例如「晚风·4821」
 * 同一个用户在同一段会话里应保持同一个别名，因此传入 seed 便于复现。
 */
export function makeAlias(seed = '') {
  const word = pickOne(ALIAS_WORDS);
  const num = seed
    ? String(Math.abs(hashString(seed)) % 9000 + 1000)
    : String(randomInt(1000, 9999));
  return `${word}·${num}`;
}

/** 简单字符串哈希，用于稳定地派生别名 */
export function hashString(input) {
  let h = 5381;
  for (let i = 0; i < input.length; i += 1) h = (h * 33) ^ input.charCodeAt(i);
  return h;
}

/* ---------------------------------- 时间 ---------------------------------- */

/** 当前 ISO 时间戳 */
export function nowIso() {
  return new Date().toISOString();
}

/** 计算 N 天前的 ISO 时间戳 */
export function daysAgoIso(days) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString();
}
