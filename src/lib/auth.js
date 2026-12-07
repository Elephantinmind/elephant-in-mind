// Signed tokens, constant-time comparison and a small failure counter.
// The signing key is derived from the ADMIN_PASSWORD secret, so changing that
// password also signs everyone out.
const enc = new TextEncoder();
const dec = new TextDecoder();

const b64u = (buf) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

const key = (secret) =>
  crypto.subtle.importKey('raw', enc.encode('eim-v1:' + secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);

export async function hmacBytes(secret, text) {
  return new Uint8Array(await crypto.subtle.sign('HMAC', await key(secret), enc.encode(text)));
}

export async function safeEqual(a, b) {
  const [x, y] = await Promise.all([a, b].map((v) => crypto.subtle.digest('SHA-256', enc.encode(String(v)))));
  const p = new Uint8Array(x), q = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < p.length; i++) diff |= p[i] ^ q[i];
  return diff === 0;
}

/** payload: plain object. ttlSeconds: lifetime of the token. */
export async function signToken(secret, payload, ttlSeconds) {
  const body = b64u(enc.encode(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds })));
  return `${body}.${b64u(await hmacBytes(secret, body))}`;
}

/** Returns the payload, or null if the token is missing, forged, or expired. */
export async function readToken(secret, token, role) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  if (!(await safeEqual(sig, b64u(await hmacBytes(secret, body))))) return null;
  try {
    const payload = JSON.parse(dec.decode(unb64u(body)));
    if (payload.role !== role || payload.exp < Date.now() / 1000) return null;
    return payload;
  } catch {
    return null;
  }
}

export const bearer = (request) => (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');

// ---- failed-attempt counter kept in KV (approximate; enough to slow guessing) ----
const rlKey = (scope, ip) => `rl:${scope}:${ip}`;

export async function tooManyFailures(store, scope, ip, max) {
  return Number((await store.get(rlKey(scope, ip))) || 0) >= max;
}

export async function noteFailure(store, scope, ip, windowSeconds) {
  const k = rlKey(scope, ip);
  const n = Number((await store.get(k)) || 0) + 1;
  await store.put(k, String(n), { expirationTtl: Math.max(60, windowSeconds) });
}
