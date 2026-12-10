/**
 * 账号与令牌
 * ------------------------------------------------------------------
 * 设计要点：账号体系由接口层自己管理（users 表 + 自签 JWT），
 * 而不是依赖 Supabase Auth。这样做的好处是：
 *   1) mock 模式与真实库模式代码路径完全一致，换库零返工；
 *   2) 老师/同学不需要额外配置 Supabase Auth 开关；
 *   3) 令牌是标准 HS256 JWT，将来换成任何身份服务都能平滑迁移。
 *
 * 密码哈希用 WebCrypto 的 PBKDF2-SHA256（Node 与 Workers 都原生支持）。
 */
import { bytesToB64url, b64urlToBytes, textToB64url, b64urlToText } from './base.js';

/**
 * PBKDF2 迭代次数
 * ⚠️ 上限 100000：Cloudflare Workers / Pages Functions 的 WebCrypto 实现
 *    明确规定「iteration counts above 100000 are not supported」，
 *    超过会直接抛错（接口返回 500）。
 *    Node 没有这个限制，但线上跑在 Workers 上，所以这里必须按 Workers 的上限来。
 */
const PBKDF2_ITERATIONS = 100000;
const PBKDF2_KEY_LENGTH = 256; // bit
const SALT_LENGTH = 16;

/* --------------------------------- 密码哈希 -------------------------------- */

/**
 * 生成密码哈希，格式：pbkdf2$迭代次数$salt(base64url)$hash(base64url)
 * @param {string} password 明文密码
 * @param {string} [saltB64] 已有 salt（校验时传入）
 */
export async function hashPassword(password, saltB64) {
  const salt = saltB64
    ? b64urlToBytes(saltB64)
    : crypto.getRandomValues(new Uint8Array(SALT_LENGTH));

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(password)),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    key,
    PBKDF2_KEY_LENGTH,
  );

  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToB64url(salt)}$${bytesToB64url(new Uint8Array(bits))}`;
}

/**
 * 校验密码
 * @returns {Promise<boolean>} 密码正确返回 true
 */
export async function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;

  const iterations = Number(parts[1]);
  const expected = b64urlToBytes(parts[3]);
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(password)),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: b64urlToBytes(parts[2]), iterations, hash: 'SHA-256' },
    key,
    expected.length * 8,
  );

  // 定长比较，避免时序侧信道
  const actual = new Uint8Array(bits);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i += 1) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

/* ----------------------------------- JWT ---------------------------------- */

async function hmacKey(secret, usages) {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    usages,
  );
}

/**
 * 签发 JWT（HS256）
 * @param {Record<string, unknown>} payload 载荷
 * @param {string} secret 签名密钥
 * @param {number} ttlSeconds 有效期（秒）
 */
export async function signToken(payload, secret, ttlSeconds) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const now = Math.floor(Date.now() / 1000);
  const body = { ...payload, iat: now, exp: now + ttlSeconds };

  const head = textToB64url(JSON.stringify(header));
  const body64 = textToB64url(JSON.stringify(body));
  const signingInput = `${head}.${body64}`;

  const key = await hmacKey(secret, ['sign']);
  const sig = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signingInput)),
  );
  return `${signingInput}.${bytesToB64url(sig)}`;
}

/**
 * 校验 JWT 签名与有效期
 * @returns {Promise<Record<string, any>|null>} 校验通过返回载荷，否则 null
 */
export async function verifyToken(token, secret) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const signingInput = `${parts[0]}.${parts[1]}`;
  const key = await hmacKey(secret, ['verify']);
  let ok = false;
  try {
    ok = await crypto.subtle.verify(
      'HMAC',
      key,
      b64urlToBytes(parts[2]),
      new TextEncoder().encode(signingInput),
    );
  } catch {
    return null;
  }
  if (!ok) return null;

  let payload;
  try {
    payload = JSON.parse(b64urlToText(parts[1]));
  } catch {
    return null;
  }
  if (typeof payload.exp === 'number' && payload.exp * 1000 < Date.now()) return null;
  return payload;
}

/* --------------------------------- 请求解析 -------------------------------- */

/** 从 Authorization 头里取出 Bearer token */
export function extractBearer(request) {
  const header = request.headers.get('authorization') || '';
  if (!header.toLowerCase().startsWith('bearer ')) return null;
  return header.slice(7).trim() || null;
}

/**
 * 解析当前登录用户
 * @param {Request} request
 * @param {import('./config.js').readConfig extends (...a:any)=>infer R ? R : any} config
 * @returns {Promise<Record<string, unknown>|null>} 校验通过返回 JWT 载荷，否则 null
 */
export async function authenticate(request, config) {
  const token = extractBearer(request);
  if (!token) return null;

  const payload = await verifyToken(token, config.jwtSecret);
  if (!payload?.sub) return null;
  if (typeof payload.exp === 'number' && payload.exp * 1000 < Date.now()) return null;

  return payload;
}

