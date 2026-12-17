// Cloudflare Worker entry: static widget + Venice E2EE relay.
// The browser holds the session key; this worker only ever sees ciphertext.

const DEFAULT_MODEL = 'e2ee-glm-5-3-flash';
// Set lazily: Date at module init reads as the epoch in Workers.
let started = null;
let sessions = 0;
let questions = 0;

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
};

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS' && request.headers.get('origin')) {
      return new Response(null, { status: 204, headers: CORS });
    }
    let res = await handle(request, env);
    if (!request.headers.get('origin')) return res;
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
    return new Response(res.body, { status: res.status, headers });
  },
};

async function handle(request, env) {
    const url = new URL(request.url);
    const model = env.MODEL || DEFAULT_MODEL;

    if (url.pathname === '/api/attest') {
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
      const { messages, clientPub, modelPub } = await request.json();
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
        body: JSON.stringify({ model, messages, stream: true }),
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
    return new Response(res.body, { status: res.status, headers });
}
