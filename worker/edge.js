// Cloudflare Worker entry: PrivateLantern edge.
// One Worker serves the signed manifest + datasets, the content-addressed widget, the
// per-org loader and iframe pages, the verify and claim pages, and the Venice E2EE relay.
// The browser holds the session key; this worker only ever sees ciphertext.
//
//   ALLOWED_ORIGINS  comma-separated origins allowed to call /api/* (unset or * = any).
//                    Opaque sandboxed iframes (Origin: null) need a short-lived embed token
//                    minted when the /embed/<slug>/ page is served.
//   EMBED_TOKEN_SECRET  HMAC secret for embed tokens (falls back to VENICE_API_KEY).
//   RATE_LIMIT       /api/ask requests per IP per 10 minutes (default 60)
//   ATTEST_LIMIT     /api/attest requests per IP per 10 minutes (default 60)
//   CLAIM_LIMIT      /api/claim requests per IP per 10 minutes (default 10)
//   MAX_TOKENS       cap on the upstream completion, visible + reasoning tokens (default 1500)
//   DAILY_CAP        validated /api/ask requests per day that reach Venice (default 2000)
//   GITHUB_TOKEN     fine-grained token used to commit approvals/<slug>.json (secret)
//   GITHUB_REPO      owner/name for claim approvals (default ty-graham/privatelantern)

import { handleAgent, makeContext, markdownMirror, wantsMarkdown, injectAgentMeta } from '../agent/handler.mjs';
import { htmlToMarkdown } from '../agent/convert.mjs';
import { linkHeader } from '../agent/content.mjs';

const DEFAULT_MODEL = 'e2ee-glm-5-3-flash';
// Near-v4 failover order, default model first. Must cover every model pinned in
// config/pins.json (build.mjs asserts it): the widget only accepts attestations for its own
// pinned models, so this list steers between pinned near-v4 models and never outside them.
// Order is the near-v4 preference: the E2EE route of e2ee-glm-5-3-flash has been returning
// 429 "model overloaded" since 2026-12-24, so the healthy pinned model goes first and glm is
// the failover. Both are E2EE near-v4; MODEL_ORDER is the only place to change the order.
const MODEL_ORDER = ['e2ee-deepseek-v4-1-flash-1017', 'e2ee-glm-5-3-flash'];
function modelOrder(env) {
  if (env.MODEL && MODEL_ORDER.includes(env.MODEL)) return [env.MODEL, ...MODEL_ORDER.filter((x) => x !== env.MODEL)];
  return MODEL_ORDER;
}
// If the near-v4 route answers 429/5xx for a model, that model is marked down for a few
// minutes and clients try the next pinned near-v4 model before legacy v1. The flag is kept
// per model in the colo cache so every isolate in the colo sees it.
const V4_DOWN_MS = 10 * 60 * 1000;
const v4DownMem = new Map();
const protoKey = (m) => `https://rate-limit.privatelantern.internal/proto/${encodeURIComponent(m)}`;
async function v4Down(env, m) {
  if ((v4DownMem.get(m) || 0) > Date.now()) return true;
  try {
    if (typeof caches !== 'undefined' && caches.default) {
      const r = await caches.default.match(protoKey(m));
      if (r) {
        const until = Number(await r.text()) || 0;
        if (until > Date.now()) { v4DownMem.set(m, until); return true; }
      }
    }
  } catch {}
  return false;
}
async function markV4(env, m, down) {
  const until = down ? Date.now() + V4_DOWN_MS : 0;
  if (down) v4DownMem.set(m, until); else v4DownMem.delete(m);
  try {
    if (typeof caches !== 'undefined' && caches.default) {
      if (down) await caches.default.put(protoKey(m), new Response(String(until), { headers: { 'cache-control': 'max-age=600' } }));
      else await caches.default.delete(protoKey(m));
    }
  } catch {}
}
const WINDOW_MS = 10 * 60 * 1000;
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

const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function unb64u(s) {
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad), (c) => c.charCodeAt(0));
}
async function hmacKey(env, purpose) {
  const secret = env[purpose] || env.EMBED_TOKEN_SECRET || env.VENICE_API_KEY || 'privatelantern-dev';
  return crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
const EMBED_TOKEN_TTL = 15 * 60 * 1000;
async function mintEmbedToken(slug, env) {
  const payload = `${slug}.${Date.now() + EMBED_TOKEN_TTL}`;
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(env, 'EMBED_TOKEN_SECRET'), new TextEncoder().encode('embed|' + payload));
  return `${b64u(new TextEncoder().encode(payload))}.${b64u(sig)}`;
}
async function verifyEmbedToken(token, env) {
  try {
    const [p, s] = String(token || '').split('.');
    if (!p || !s) return null;
    const payload = new TextDecoder().decode(unb64u(p));
    const [slug, exp] = payload.split('.');
    if (!/^[a-z0-9][a-z0-9-]{1,31}$/.test(slug) || !Number(exp) || Number(exp) < Date.now() - 60000) return null;
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(env, 'EMBED_TOKEN_SECRET'), unb64u(s), new TextEncoder().encode('embed|' + payload));
    return ok ? { slug, exp: Number(exp) } : null;
  } catch { return null; }
}

// Exact allowlist match. Missing or opaque origins are only allowed when they carry
// a valid embed token (or when ALLOWED_ORIGINS is unset / '*').
function originAllowed(request, env, tokenOk = false) {
  const list = originList(env);
  if (!list.length || list.includes('*')) return true;
  if (tokenOk) return true;
  const origin = request.headers.get('origin');
  if (!origin) return request.headers.get('sec-fetch-site') === 'same-origin';
  if (origin === 'null') return false;
  return list.includes(origin);
}
// Mutating desk routes must come from a named, allowlisted origin.
function strictOriginAllowed(request, env) {
  const list = originList(env);
  if (!list.length || list.includes('*')) return true;
  const origin = request.headers.get('origin');
  return !!origin && origin !== 'null' && list.includes(origin);
}

function corsFor(request, env, tokenOk = false) {
  const list = originList(env);
  const origin = request.headers.get('origin');
  let allow = '*';
  if (list.length && !list.includes('*')) {
    allow = origin && (origin === 'null' ? (tokenOk ? 'null' : '') : list.includes(origin) ? origin : (tokenOk ? origin : ''));
  }
  const h = {
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type, x-pl-e2ee-version, x-pl-signing-algo, x-pl-client-pub-key, x-pl-model-pub-key',
    'access-control-max-age': '86400',
  };
  if (allow) h['access-control-allow-origin'] = allow;
  if (allow !== '*') h['vary'] = 'Origin';
  return h;
}

// Fixed-window limiter backed by the colo Cache API so the count is shared across
// isolates in that colo, falling back to an in-memory map. Non-atomic by design.
async function rateKey(ip, env, scope) {
  const window = Math.floor(Date.now() / WINDOW_MS);
  const salt = env.RATE_SALT || 'privatelantern-rate';
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${ip}|${window}|${salt}|${scope}`));
  return Array.from(new Uint8Array(buf)).slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function rateLimit(key, limit) {
  const now = Date.now();
  const windowLeft = WINDOW_MS - (now % WINDOW_MS);
  if (typeof caches !== 'undefined' && caches.default) {
    try {
      const ck = `https://rate-limit.privatelantern.internal/${encodeURIComponent(key)}/${Math.floor(now / WINDOW_MS)}`;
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

async function underDailyCap(env) {
  const cap = Number(env.DAILY_CAP || 2000);
  if (!(typeof caches !== 'undefined' && caches.default)) return true;
  try {
    const day = new Date().toISOString().slice(0, 10);
    const ck = `https://rate-limit.privatelantern.internal/day/${day}`;
    const prev = await caches.default.match(ck);
    const count = (prev ? Number(await prev.text()) || 0 : 0) + 1;
    await caches.default.put(ck, new Response(String(count), { headers: { 'content-type': 'text/plain', 'cache-control': 'max-age=93600' } }));
    return count <= cap;
  } catch {
    return true;
  }
}

const hex = (buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const isApi = url.pathname.startsWith('/api/');
    // GET /api/proto is public read-only health (which pinned near-v4 model is answering), so a
    // reviewer can check it with plain curl. It carries no session data and sets no cookies.
    const publicRead = request.method === 'GET' && url.pathname === '/api/proto';
    const token = await verifyEmbedToken(url.searchParams.get('t'), env);

    if (publicRead) {
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'access-control-allow-origin': '*' } });
      const r = await handle(request, env, token);
      const h = new Headers(r.headers);
      h.set('access-control-allow-origin', '*');
      return new Response(r.body, { status: r.status, headers: h });
    }
    if (request.method === 'OPTIONS' && request.headers.get('origin')) {
      if (isApi && !originAllowed(request, env, !!token)) return new Response(null, { status: 403, headers: corsFor(request, env, !!token) });
      return new Response(null, { status: 204, headers: corsFor(request, env, !!token) });
    }

    let res;
    if (isApi && !originAllowed(request, env, !!token)) {
      res = json({ error: 'origin not allowed' }, 403);
    } else {
      res = await handle(request, env, token);
    }

    if (!request.headers.get('origin')) return res;
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(corsFor(request, env, !!token))) headers.set(k, v);
    return new Response(res.body, { status: res.status, headers });
  },
};

async function sendClaimEmail(env, email, code, slug) {
  const apiKey = env.AGENTMAIL_API_KEY;
  if (!apiKey) return { ok: false, status: 0, error: 'claim email desk not configured' };
  const inbox = env.CLAIM_FROM || 'tyler-agent@agentmail.to';
  const r = await fetch(`https://api.agentmail.to/v0/inboxes/${encodeURIComponent(inbox)}/messages/send`, {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      to: [email],
      subject: 'Your PrivateLantern claim code',
      text: `Your PrivateLantern claim code is ${code}\n\nIt expires in 10 minutes. Slug: ${slug}. If you did not ask for this, ignore this email.\n`,
    }),
  });
  if (!r.ok) return { ok: false, status: r.status, error: 'claim email send failed' };
  return { ok: true };
}

const CLAIM_CODE_WINDOW = 10 * 60 * 1000;
const emailNorm = (s) => String(s || '').trim().toLowerCase();
const emailOk = (s) => s.length <= 200 && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(s);
async function claimCode(env, slug, email, slot) {
  const secret = env.CLAIM_SECRET || env.AGENTMAIL_API_KEY || env.EMBED_TOKEN_SECRET || env.VENICE_API_KEY || 'privatelantern-dev';
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`claim|${slug}|${emailNorm(email)}|${slot}`)));
  const n = ((sig[0] << 24) | (sig[1] << 16) | (sig[2] << 8) | sig[3]) >>> 0;
  return String(n % 1000000).padStart(6, '0');
}
async function claimCodeOk(env, slug, email, code) {
  const c = String(code || '').trim();
  if (!/^\d{6}$/.test(c)) return false;
  const slot = Math.floor(Date.now() / CLAIM_CODE_WINDOW);
  const rows = [await claimCode(env, slug, email, slot), await claimCode(env, slug, email, slot - 1)];
  let ok = false;
  for (const row of rows) if (row === c) ok = true;
  return ok;
}

async function handle(request, env, token = null) {
  const url = new URL(request.url);
  const model = env.MODEL || DEFAULT_MODEL;
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';

  const loadHomeMarkdown = async () => {
    try {
      const r = await env.ASSETS.fetch(new Request(url.origin + '/'));
      return r.ok ? htmlToMarkdown(await r.text()) : '';
    } catch {
      return '';
    }
  };
  const agentRes = await handleAgent(request, url, { kind: 'demo', env, loadHomeMarkdown });
  if (agentRes) return agentRes;

  if (url.pathname === '/api/proto') {
    const candidates = [];
    for (const m of modelOrder(env)) candidates.push({ model: m, nearV4: !(await v4Down(env, m)) });
    const nearV4 = candidates[0].nearV4;
    return json({ model, nearV4, prefer: nearV4 ? 'near-v4' : 'v1', nearV4Model: candidates[0].model, candidates });
  }

  if (url.pathname === '/api/attest') {
    const rl = await rateLimit(await rateKey(ip, env, 'attest'), Number(env.ATTEST_LIMIT || 60));
    if (!rl.ok) return json({ error: 'rate limited' }, 429, { 'retry-after': String(rl.retry_s) });
    const nonce = url.searchParams.get('nonce') || '';
    const proto = url.searchParams.get('proto') === 'near-v4' ? 'near-v4' : 'v1';
    const reqModel = url.searchParams.get('model') || model;
    if (!modelOrder(env).includes(reqModel)) return json({ error: 'unknown model' }, 400);
    if (!/^[0-9a-fA-F]{0,128}$/.test(nonce)) return json({ error: 'bad nonce' }, 400);
    // near-v4: versioned attestation path, ecdsa suite (the suite the pinned Venice signer uses).
    const target = proto === 'near-v4'
      ? `https://api.venice.ai/api/v1/tee/attestation/near/4?model=${encodeURIComponent(reqModel)}&nonce=${encodeURIComponent(nonce)}&signing_algo=ecdsa`
      : `https://api.venice.ai/api/v1/tee/attestation?model=${encodeURIComponent(reqModel)}&nonce=${encodeURIComponent(nonce)}`;
    const r = await fetch(target, { headers: { authorization: `Bearer ${env.VENICE_API_KEY}` } });
    return new Response(await r.text(), {
      status: r.status,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  }

  // near-v4 response receipt (byte-bound signature over the exact request and response bytes).
  if (url.pathname === '/api/receipt') {
    const rl = await rateLimit(await rateKey(ip, env, 'receipt'), Number(env.RECEIPT_LIMIT || 120));
    if (!rl.ok) return json({ error: 'rate limited' }, 429, { 'retry-after': String(rl.retry_s) });
    const requestId = url.searchParams.get('request_id') || '';
    const reqModel = url.searchParams.get('model') || model;
    if (!modelOrder(env).includes(reqModel)) return json({ error: 'unknown model' }, 400);
    if (!/^[A-Za-z0-9._:-]{6,160}$/.test(requestId)) return json({ error: 'bad request_id' }, 400);
    const r = await fetch(
      `https://api.venice.ai/api/v1/tee/signature?model=${encodeURIComponent(reqModel)}&request_id=${encodeURIComponent(requestId)}&signing_algo=ecdsa`,
      { headers: { 'x-venice-tee-e2ee-version': 'near-v4' } }
    );
    return new Response(await r.text(), {
      status: r.status,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  }

  if (url.pathname === '/api/oracle') {
    const rl = await rateLimit(await rateKey(ip, env, 'oracle'), Number(env.ORACLE_LIMIT || 120));
    if (!rl.ok) return json({ error: 'rate limited' }, 429, { 'retry-after': String(rl.retry_s) });
    const q = (url.searchParams.get('q') || '').trim().slice(0, 160);
    if (!q) return json({ error: 'q required' }, 400);
    if (!env.ORACLE) return json({ error: 'oracle not configured' }, 503);
    const k = Math.min(Math.max(1, Number(url.searchParams.get('k') || 5)), 8);
    const r = await env.ORACLE.fetch('https://oracle.internal/q?q=' + encodeURIComponent(q) + '&k=' + k);
    return new Response(await r.text(), { status: r.status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
  }

  if (url.pathname === '/api/oracle/status') {
    if (!env.ORACLE) return json({ error: 'oracle not configured' }, 503);
    const r = await env.ORACLE.fetch('https://oracle.internal/status');
    return new Response(await r.text(), { status: r.status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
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
    const rl = await rateLimit(await rateKey(ip, env, 'ask'), Number(env.RATE_LIMIT || 60));
    if (!rl.ok) return json({ error: 'rate limited' }, 429, { 'retry-after': String(rl.retry_s), 'x-ratelimit-remaining': '0' });

    let rawBody = '';
    try { rawBody = await request.text(); } catch { return json({ error: 'unreadable body' }, 400); }
    if (rawBody.length > 600000) return json({ error: 'payload too large' }, 413);
    let body;
    try { body = JSON.parse(rawBody); } catch { return json({ error: 'invalid json' }, 400); }

    // near-v4 sealed envelope: the whole inner request is inside encrypted_request; the relay
    // never sees the messages and forwards the exact bytes the client sealed.
    if (body && typeof body === 'object' && typeof body.encrypted_request === 'string') {
      const outerKeys = Object.keys(body);
      if (outerKeys.some((k) => !['model', 'encrypted_request', 'stream'].includes(k))) return json({ error: 'disallowed outer field' }, 400);
      const er = body.encrypted_request;
      const outerModel = body.model;
      if (typeof outerModel !== 'string' || !outerModel.trim() || outerModel.length > 200) return json({ error: 'bad model' }, 400);
      // The client names the pinned near-v4 model it attested and sealed to (query param, so
      // the forwarded envelope bytes stay exactly what the client sealed).
      const reqModel = url.searchParams.get('model') || model;
      if (!modelOrder(env).includes(reqModel)) return json({ error: 'unknown model' }, 400);
      if (body.stream !== true) return json({ error: 'stream must be true' }, 400);
      if (!/^[0-9a-fA-F]+$/.test(er) || er.length % 2 || er.length < 656 || er.length > 500000) return json({ error: 'bad encrypted_request' }, 400);
      const clientPub = request.headers.get('x-pl-client-pub-key') || '';
      const modelPub = request.headers.get('x-pl-model-pub-key') || '';
      if (!/^[0-9a-fA-F]{64,130}$/.test(clientPub) || !/^[0-9a-fA-F]{64,130}$/.test(modelPub)) return json({ error: 'bad keys' }, 400);
      // Only requests that passed validation and will reach Venice count toward the daily cap.
      if (!(await underDailyCap(env))) return json({ error: 'daily cap reached' }, 429, { 'retry-after': '3600' });
      questions++;
      const upstream = await fetch('https://api.venice.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${env.VENICE_API_KEY}`,
          'content-type': 'application/json',
          'x-venice-model-id': reqModel,
          'x-venice-tee-e2ee-version': 'near-v4',
          'x-venice-tee-signing-algo': 'ecdsa',
          'x-venice-tee-client-pub-key': clientPub,
          'x-venice-tee-model-pub-key': modelPub,
        },
        body: rawBody,
      });
      if (upstream.status === 429 || upstream.status >= 500) await markV4(env, reqModel, true);
      else if (upstream.status === 200) await markV4(env, reqModel, false);
      return new Response(upstream.body, {
        status: upstream.status,
        headers: {
          'content-type': upstream.headers.get('content-type') || 'text/event-stream',
          'cache-control': 'no-store',
        },
      });
    }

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

    if (!(await underDailyCap(env))) return json({ error: 'daily cap reached' }, 429, { 'retry-after': '3600' });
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
      body: JSON.stringify({ model, messages, stream: true, max_tokens: Number(env.MAX_TOKENS || 1500) }),
    });
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        'content-type': upstream.headers.get('content-type') || 'text/event-stream',
        'cache-control': 'no-store',
      },
    });
  }

  if (url.pathname === '/api/claim/start' && request.method === 'POST') {
    if (!strictOriginAllowed(request, env)) return json({ error: 'origin not allowed' }, 403);
    const rl = await rateLimit(await rateKey(ip, env, 'claimstart'), Number(env.CLAIM_START_LIMIT || 5));
    if (!rl.ok) return json({ error: 'rate limited' }, 429, { 'retry-after': String(rl.retry_s) });
    let body;
    try { body = await request.json(); } catch { return json({ error: 'invalid json' }, 400); }
    const slug = String((body && body.slug) || '');
    if (!/^[a-z0-9][a-z0-9-]{1,31}$/.test(slug)) return json({ error: 'bad slug' }, 400);
    const email = emailNorm(body && body.email);
    if (!emailOk(email)) return json({ error: 'valid email required' }, 400);
    const wantHash = String((body && body.profile_sha256) || '');
    if (wantHash && !/^[0-9a-f]{64}$/.test(wantHash)) return json({ error: 'bad profile hash' }, 400);
    const profRes = await env.ASSETS.fetch(new Request(new URL(`/profiles/${slug}.json`, url.origin)));
    if (!profRes.ok) return json({ error: 'unknown profile' }, 404);
    const profSha = hex(await crypto.subtle.digest('SHA-256', await profRes.arrayBuffer()));
    if (wantHash && wantHash !== profSha) return json({ error: 'profile changed since it loaded; reload and confirm again', profile_sha256: profSha }, 409);
    const code = await claimCode(env, slug, email, Math.floor(Date.now() / CLAIM_CODE_WINDOW));
    const sent = await sendClaimEmail(env, email, code, slug);
    if (!sent.ok) return json({ ok: false, sent: false, error: sent.error || 'could not send code' }, sent.status === 0 ? 503 : 502);
    return json({ ok: true, sent: true, note: 'check your inbox for a 6-digit code (valid 10 minutes)' });
  }

  if (url.pathname === '/api/claim' && request.method === 'POST') {
    if (!strictOriginAllowed(request, env)) return json({ error: 'origin not allowed' }, 403);
    const rl = await rateLimit(await rateKey(ip, env, 'claim'), Number(env.CLAIM_LIMIT || 10));
    if (!rl.ok) return json({ error: 'rate limited' }, 429, { 'retry-after': String(rl.retry_s) });
    let body;
    try { body = await request.json(); } catch { return json({ error: 'invalid json' }, 400); }
    const slug = String((body && body.slug) || '');
    if (!/^[a-z0-9][a-z0-9-]{1,31}$/.test(slug)) return json({ error: 'bad slug' }, 400);
    const email = emailNorm(body && body.email);
    if (!emailOk(email)) return json({ error: 'valid email required' }, 400);
    if (!(await claimCodeOk(env, slug, email, body && body.code))) return json({ error: 'email code invalid or expired' }, 401);
    const wantHash = String(body.profile_sha256 || '');
    if (wantHash && !/^[0-9a-f]{64}$/.test(wantHash)) return json({ error: 'bad profile hash' }, 400);

    const profRes = await env.ASSETS.fetch(new Request(new URL(`/profiles/${slug}.json`, url.origin)));
    if (!profRes.ok) return json({ error: 'unknown profile' }, 404);
    const profBytes = await profRes.arrayBuffer();
    const profSha = hex(await crypto.subtle.digest('SHA-256', profBytes));
    if (wantHash && wantHash !== profSha) return json({ error: 'profile changed since it loaded; reload and confirm again', profile_sha256: profSha }, 409);
    // Only the signed card in the current release can be approved.
    let signedSha = null;
    try {
      const mres = await env.ASSETS.fetch(new Request(new URL('/manifest.json', url.origin)));
      if (mres.ok) signedSha = ((await mres.json()).profiles || {})[slug] || null;
    } catch {}
    if (!signedSha || signedSha !== profSha) return json({ error: 'profile is not the signed release card; wait for the next release', profile_sha256: profSha, signed_sha256: signedSha }, 409);

    const release = await currentRelease(env, url.origin);
    const emailSha = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email)));
    const approval = {
      slug, email_sha256: emailSha, approved_at: new Date().toISOString(),
      profile_sha256: profSha, release, by: 'claim-page-email', verified: 'email-code',
    };
    if (!env.GITHUB_TOKEN) return json({ ok: true, recorded: false, approval, note: 'approval desk not configured' });
    try {
      const rec = await commitApproval(env, slug, approval);
      return json({ ok: true, recorded: true, approval, path: rec.path, commit: rec.commit });
    } catch (e) {
      return json({ ok: false, recorded: false, error: 'approval was not recorded; retry', note: String((e && e.message) || e) }, 502);
    }
  }

  /* ---------- static assets + routing ---------- */
  let assetPath = url.pathname;
  if (assetPath === '/') assetPath = '/index.html';
  const m = assetPath.match(/^\/(embed|claim)\/([a-z0-9][a-z0-9-]{1,31})\/?$/);
  const embedSlug = assetPath.match(/^\/embed\/([a-z0-9][a-z0-9-]{1,31})\//) ? assetPath.match(/^\/embed\/([a-z0-9][a-z0-9-]{1,31})\//)[1] : (m && m[1] === 'embed' ? m[2] : null);
  if (m) assetPath = `/${m[1]}/${m[2]}/index.html`;
  if (assetPath === '/verify' || assetPath === '/verify/') assetPath = '/verify/index.html';

  const assetUrl = new URL(assetPath, url.origin);
  const res = await env.ASSETS.fetch(new Request(assetUrl.toString(), request));
  const headers = new Headers(res.headers);
  const isEmbed = assetPath.startsWith('/embed/');
  const isHtml = (headers.get('content-type') || '').includes('text/html');

  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'no-referrer');
  headers.set('permissions-policy', 'geolocation=(), camera=(), microphone=()');
  headers.set('strict-transport-security', 'max-age=31536000');

  if (isHtml) {
    headers.set('cache-control', 'no-store');
    if (isEmbed) {
      // The embed runs in a sandboxed iframe with an opaque origin; WebKit does not match
      // 'self' against the document URL there, so list the edge origin explicitly.
      const ancestors = originList(env).filter((o) => o !== '*' && o !== 'null').join(' ') || '*';
      headers.set('content-security-policy',
        `default-src 'self' ${url.origin}; script-src 'self' ${url.origin}; style-src 'self' 'unsafe-inline' ${url.origin}; img-src 'self' data: ${url.origin}; font-src 'self' ${url.origin}; connect-src 'self' ${url.origin}; frame-ancestors ${ancestors}; object-src 'none'; base-uri 'none'; form-action 'self' ${url.origin}`);
    } else if (assetPath === '/index.html') {
      headers.set('content-security-policy',
        "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'self'; form-action 'self'");
      headers.set('x-frame-options', 'SAMEORIGIN');
    } else {
      headers.set('content-security-policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'self'; form-action 'self'");
      headers.set('x-frame-options', 'SAMEORIGIN');
    }
  } else {
    if (assetPath.startsWith('/w/') || assetPath.startsWith('/d/') || assetPath.startsWith('/manifests/')) {
      headers.set('cache-control', 'public, max-age=31536000, immutable');
    } else if (assetPath === '/manifest.json' || assetPath.startsWith('/profiles/')) {
      headers.set('cache-control', 'no-store');
    } else {
      headers.set('cache-control', 'public, max-age=300');
    }
    // Public content: datasets, manifest, profiles and bundles are fetched from opaque iframe origins.
    if (!headers.has('access-control-allow-origin')) headers.set('access-control-allow-origin', '*');
  }
  if (isEmbed && isHtml && res.status === 200 && request.method !== 'HEAD' && embedSlug) {
    let html = await res.text();
    const embedToken = await mintEmbedToken(embedSlug, env);
    html = html.replace('__CL_TOKEN__', embedToken);
    return new Response(html, { status: res.status, headers });
  }
  if (!isEmbed && !assetPath.startsWith('/code/') && isHtml && request.method !== 'HEAD' && res.status === 200) {
    const ctx = makeContext(url.origin, 'demo', env);
    headers.set('link', linkHeader(ctx));
    headers.set('vary', 'Accept');
    let html = injectAgentMeta(await res.text(), ctx);
    if (assetPath === '/verify/index.html') {
      html = html.replace(/\n?<script src="\/agent-tools\.js" defer><\/script>\n?/, '\n');
      html = html.replace('__CL_TOKEN__', await mintEmbedToken('verify', env));
    }
    if (wantsMarkdown(request)) {
      headers.set('content-type', 'text/markdown; charset=utf-8');
      return new Response(markdownMirror(html, ctx, url.pathname), { status: 200, headers });
    }
    return new Response(html, { status: res.status, headers });
  }
  return new Response(res.body, { status: res.status, headers });
}

async function currentRelease(env, origin) {
  try {
    const r = await env.ASSETS.fetch(new Request(new URL('/manifest.json', origin)));
    if (r.ok) return (await r.json()).release || null;
  } catch {}
  return null;
}

async function commitApproval(env, slug, approval) {
  const repo = env.GITHUB_REPO || 'ty-graham/privatelantern';
  const branch = env.GITHUB_BRANCH || 'main';
  const path = `approvals/${slug}.json`;
  const apiBase = `https://api.github.com/repos/${repo}/contents/${path}`;
  const gh = {
    authorization: `Bearer ${env.GITHUB_TOKEN}`,
    accept: 'application/vnd.github+json',
    'user-agent': 'privatelantern-edge',
    'content-type': 'application/json',
  };
  let doc = { slug, approvals: [] };
  let sha;
  const get = await fetch(`${apiBase}?ref=${encodeURIComponent(branch)}`, { headers: gh });
  if (get.ok) {
    const cur = await get.json();
    sha = cur.sha;
    const bin = atob(String(cur.content || '').replace(/\s+/g, ''));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const text = new TextDecoder().decode(bytes);
    let parsed;
    try { parsed = JSON.parse(text); } catch { throw new Error('existing approvals file is not valid JSON; refusing to overwrite'); }
    if (!parsed || !Array.isArray(parsed.approvals)) throw new Error('existing approvals file has no approvals array; refusing to overwrite');
    doc = parsed;
  } else if (get.status !== 404) {
    throw new Error(`github read ${get.status}`);
  }
  const prev = doc.approvals.find((a) => a && a.profile_sha256 === approval.profile_sha256 && (a.email_sha256 || '') === (approval.email_sha256 || '') && (a.email || null) === (approval.email || null));
  if (prev) {
    return { path, sha, commit: null, duplicate: true };
  }
  if (doc.approvals.length >= 50) throw new Error('approvals file is full (50)');
  doc.slug = slug;
  doc.approvals.push(approval);
  const content = btoa(unescape(encodeURIComponent(JSON.stringify(doc, null, 2) + '\n')));
  const put = await fetch(apiBase, {
    method: 'PUT',
    headers: gh,
    body: JSON.stringify({ message: `Claim: ${slug} verified (release ${approval.release || '?'})`, content, branch, ...(sha ? { sha } : {}) }),
  });
  if (!put.ok) throw new Error(`github write ${put.status}`);
  const out = await put.json();
  return { path, sha: out.content && out.content.sha, commit: out.commit && out.commit.sha };
}
