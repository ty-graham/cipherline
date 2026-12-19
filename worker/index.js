// Cloudflare Worker entry: static widget + Venice E2EE relay.
// The browser holds the session key; this worker only ever sees ciphertext.
//
// Abuse protection (demo key):
//   ALLOWED_ORIGINS  comma-separated origins allowed to call /api/* (unset = any, for self-hosters)
//   RATE_LIMIT       /api/ask requests per IP per 10 minutes (default 30)
//   ATTEST_LIMIT     /api/attest requests per IP per 10 minutes (default 60)
//   MAX_TOKENS       cap on the upstream completion (default 450)
//   DAILY_CAP        /api/ask requests per day across all IPs (default 5000)
// Rate counts use the colo Cache API (shared across isolates in that colo,
// not atomic) and fall back to memory. Add a Cloudflare Rate Limiting rule
// for a hard global edge limit.

const DEFAULT_MODEL = 'e2ee-glm-5-3-flash';
const WINDOW_MS = 10 * 60 * 1000;
// Set lazily: Date at module init reads as the epoch in Workers.
let started = null;
let sessions = 0;
let questions = 0;
const hits = new Map();

function json(obj, status = 200, extra = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra },
  });
}

function originList(env) {
  return (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
}

function originAllowed(request, env) {
  const list = originList(env);
  if (!list.length || list.includes('*')) return true;
  const origin = request.headers.get('origin');
  if (!origin) return true; // non-browser (curl, server-side)
  return list.includes(origin);
}

function corsFor(request, env) {
  const list = originList(env);
  const origin = request.headers.get('origin');
  let allow = '*';
  if (list.length && !list.includes('*')) {
    allow = origin && list.includes(origin) ? origin : '';
  }
  const h = {
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '86400',
  };
  if (allow) h['access-control-allow-origin'] = allow;
  if (allow !== '*') h['vary'] = 'Origin';
  return h;
}

// Fixed-window limiter. Uses the colo Cache API so the count is shared across
// isolates; falls back to an in-memory map if the Cache API is unavailable.
// Non-atomic by design: a few concurrent requests can slip past the edge.
// Rate-limit keys are a rotating hash of the client IP, so the colo cache never
// holds the address itself. The window index in the hash means yesterday's key
// cannot be linked to today's without the salt.
async function rateKey(ip, env, scope) {
  const window = Math.floor(Date.now() / WINDOW_MS);
  const salt = env.RATE_SALT || 'cipherline-rate';
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${ip}|${window}|${salt}|${scope}`));
  return Array.from(new Uint8Array(buf)).slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function rateLimit(key, limit) {
  const now = Date.now();
  const windowLeft = WINDOW_MS - (now % WINDOW_MS);
  if (typeof caches !== 'undefined' && caches.default) {
    try {
      const ck = `https://rate-limit.cipherline.internal/${encodeURIComponent(key)}/${Math.floor(now / WINDOW_MS)}`;
      const prev = await caches.default.match(ck);
      const count = (prev ? Number(await prev.text()) || 0 : 0) + 1;
      const ttl = Math.ceil(windowLeft / 1000) + 60;
      await caches.default.put(ck, new Response(String(count), { headers: { 'content-type': 'text/plain', 'cache-control': `max-age=${ttl}` } }));
      return { ok: count <= limit, retry_s: Math.max(1, Math.ceil(windowLeft / 1000)), remaining: Math.max(0, limit - count) };
    } catch {}
  }
  let e = hits.get(key);
  if (!e || e.reset < now) { e = { count: 0, reset: now + WINDOW_MS }; hits.set(key, e); }
  e.count++;
  if (hits.size > 5000) { for (const [k, v] of hits) if (v.reset < now) hits.delete(k); }
  return { ok: e.count <= limit, retry_s: Math.max(1, Math.ceil((e.reset - now) / 1000)), remaining: Math.max(0, limit - e.count) };
}

// Demo-wide daily ceiling so an IP-hopping run cannot drain the credits.
async function underDailyCap(env) {
  const cap = Number(env.DAILY_CAP || 5000);
  if (!(typeof caches !== 'undefined' && caches.default)) return true;
  try {
    const day = new Date().toISOString().slice(0, 10);
    const ck = `https://rate-limit.cipherline.internal/day/${day}`;
    const prev = await caches.default.match(ck);
    const count = (prev ? Number(await prev.text()) || 0 : 0) + 1;
    await caches.default.put(ck, new Response(String(count), { headers: { 'content-type': 'text/plain', 'cache-control': 'max-age=93600' } }));
    return count <= cap;
  } catch {
    return true;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const isApi = url.pathname.startsWith('/api/');

    if (request.method === 'OPTIONS' && request.headers.get('origin')) {
      if (isApi && !originAllowed(request, env)) return new Response(null, { status: 403, headers: corsFor(request, env) });
      return new Response(null, { status: 204, headers: corsFor(request, env) });
    }

    let res;
    if (isApi && !originAllowed(request, env)) {
      res = json({ error: 'origin not allowed' }, 403);
    } else {
      res = await handle(request, env);
    }

    if (!request.headers.get('origin')) return res;
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(corsFor(request, env))) headers.set(k, v);
    return new Response(res.body, { status: res.status, headers });
  },
};

async function handle(request, env) {
  const url = new URL(request.url);
  const model = env.MODEL || DEFAULT_MODEL;
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';

  if (url.pathname === '/api/attest') {
    const rl = await rateLimit(await rateKey(ip, env, 'attest'), Number(env.ATTEST_LIMIT || 60));
    if (!rl.ok) return json({ error: 'rate limited' }, 429, { 'retry-after': String(rl.retry_s) });
    const nonce = url.searchParams.get('nonce') || '';
    const r = await fetch(
      `https://api.venice.ai/api/v1/tee/attestation?model=${encodeURIComponent(model)}&nonce=${encodeURIComponent(nonce)}`,
      { headers: { authorization: `Bearer ${env.VENICE_API_KEY}` } }
    );
    return new Response(await r.text(), {
      status: r.status,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  }

  if (url.pathname === '/api/stats') {
    if (!started) started = new Date().toISOString();
    return json({ sessions, questions, started, model, uptime_s: (Date.now() - Date.parse(started)) / 1000 });
  }

  if (url.pathname === '/api/session' && request.method === 'POST') {
    sessions++;
    return json({ ok: true });
  }

  if (url.pathname === '/api/ask' && request.method === 'POST') {
    const rl = await rateLimit(await rateKey(ip, env, 'ask'), Number(env.RATE_LIMIT || 30));
    if (!rl.ok) return json({ error: 'rate limited' }, 429, { 'retry-after': String(rl.retry_s), 'x-ratelimit-remaining': '0' });
    if (!(await underDailyCap(env))) return json({ error: 'daily cap reached' }, 429, { 'retry-after': '3600' });

    let body;
    try { body = await request.json(); } catch { return json({ error: 'invalid json' }, 400); }
    const { messages, clientPub, modelPub } = body || {};
    if (!Array.isArray(messages) || messages.length < 1 || messages.length > 6) return json({ error: 'bad messages' }, 400);
    let total = 0;
    for (const m of messages) {
      if (!m || !['system', 'user', 'assistant'].includes(m.role) || typeof m.content !== 'string' || m.content.length < 1 || m.content.length > 60000) {
        return json({ error: 'bad message' }, 400);
      }
      total += m.content.length;
    }
    if (total > 120000) return json({ error: 'payload too large' }, 413);
    if (typeof clientPub !== 'string' || typeof modelPub !== 'string' || !/^[0-9a-fA-F]{64,266}$/.test(clientPub) || !/^[0-9a-fA-F]{64,266}$/.test(modelPub)) {
      return json({ error: 'bad keys' }, 400);
    }

    questions++;
    const upstream = await fetch('https://api.venice.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.VENICE_API_KEY}`,
        'content-type': 'application/json',
        'x-venice-tee-client-pub-key': clientPub,
        'x-venice-tee-model-pub-key': modelPub,
        'x-venice-tee-signing-algo': 'ecdsa',
      },
      body: JSON.stringify({ model, messages, stream: true, max_tokens: Number(env.MAX_TOKENS || 450) }),
    });
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        'content-type': upstream.headers.get('content-type') || 'text/event-stream',
        'cache-control': 'no-store',
      },
    });
  }

  const res = await env.ASSETS.fetch(request);
  const headers = new Headers(res.headers);
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'no-referrer');
  headers.set('permissions-policy', 'geolocation=(), camera=(), microphone=()');
  headers.set('strict-transport-security', 'max-age=31536000');
  if ((res.headers.get('content-type') || '').includes('text/html')) {
    headers.set('content-security-policy',
      "default-src 'self'; script-src 'self' 'sha256-E2A1cqVSa1pTfRMiXwNsa/pCrKyd1wcswlyUE0KTSRc='; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'");
  }
  return new Response(res.body, { status: res.status, headers });
}
