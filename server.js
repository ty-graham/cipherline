// PrivateLantern demo relay. Serves the static demo and proxies Venice E2EE calls.
// The browser holds the private key; this server only ever sees ciphertext.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 3100);
// Near-v4 preference order (E2EE only): must cover every model pinned in config/pins.json.
// glm 5.3 Flash near-v4 has been 429 overloaded since 2026-12-24, so deepseek is preferred.
const MODEL_ORDER = ['e2ee-deepseek-v4-1-flash-1017', 'e2ee-glm-5-3-flash'];
const MODEL = process.env.MODEL && MODEL_ORDER.includes(process.env.MODEL) ? process.env.MODEL : 'e2ee-glm-5-3-flash';
const modelOrder = () => [MODEL, ...MODEL_ORDER.filter((x) => x !== MODEL)];
const ROOT = path.join(__dirname, 'dist');

const KEY = (() => {
  if (process.env.VENICE_API_KEY) return process.env.VENICE_API_KEY.trim();
  try {
    const envFile = fs.readFileSync(path.join(process.cwd(), '.env'), 'utf8');
    const line = envFile.split('\n').find((l) => l.trim().startsWith('VENICE_API_KEY='));
    return line ? line.slice(line.indexOf('=') + 1).trim() : '';
  } catch {
    return '';
  }
})();

if (!KEY) {
  console.error('Missing VENICE_API_KEY. Set it in the environment or in a .env file in the working directory.');
  process.exit(1);
}

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.md': 'text/markdown; charset=utf-8' };

const stats = { sessions: 0, questions: 0, started: new Date().toISOString(), model: MODEL };
const v4DownUntil = new Map(); // per-model near-v4 downtime, in memory

function json(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');

  if (url.pathname === '/api/proto') {
    const candidates = modelOrder().map((m) => ({ model: m, nearV4: !((v4DownUntil.get(m) || 0) > Date.now()) }));
    const nearV4 = candidates[0].nearV4;
    return json(res, 200, { model: MODEL, nearV4, prefer: nearV4 ? 'near-v4' : 'v1', nearV4Model: candidates[0].model, candidates });
  }

  if (url.pathname === '/api/attest') {
    const nonce = url.searchParams.get('nonce') || '';
    const proto = url.searchParams.get('proto') === 'near-v4' ? 'near-v4' : 'v1';
    const reqModel = url.searchParams.get('model') || MODEL;
    if (!modelOrder().includes(reqModel)) return json(res, 400, { error: 'unknown model' });
    const target = proto === 'near-v4'
      ? `https://api.venice.ai/api/v1/tee/attestation/near/4?model=${encodeURIComponent(reqModel)}&nonce=${encodeURIComponent(nonce)}&signing_algo=ecdsa`
      : `https://api.venice.ai/api/v1/tee/attestation?model=${encodeURIComponent(reqModel)}&nonce=${encodeURIComponent(nonce)}`;
    const r = await fetch(target, { headers: { authorization: `Bearer ${KEY}` } });
    const body = await r.text();
    res.writeHead(r.status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return res.end(body);
  }

  if (url.pathname === '/api/receipt') {
    const requestId = url.searchParams.get('request_id') || '';
    if (!/^[A-Za-z0-9._:-]{6,160}$/.test(requestId)) return json(res, 400, { error: 'bad request_id' });
    const reqModel = url.searchParams.get('model') || MODEL;
    if (!modelOrder().includes(reqModel)) return json(res, 400, { error: 'unknown model' });
    const r = await fetch(
      `https://api.venice.ai/api/v1/tee/signature?model=${encodeURIComponent(reqModel)}&request_id=${encodeURIComponent(requestId)}&signing_algo=ecdsa`,
      { headers: { 'x-venice-tee-e2ee-version': 'near-v4' } }
    );
    const body = await r.text();
    res.writeHead(r.status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return res.end(body);
  }

  if (url.pathname === '/api/stats') return json(res, 200, { ...stats, uptime_s: (Date.now() - Date.parse(stats.started)) / 1000 });

  if (url.pathname === '/api/session' && req.method === 'POST') {
    stats.sessions++;
    return json(res, 200, { ok: true });
  }

  if (url.pathname === '/api/claim' && req.method === 'POST') {
    let raw = '';
    for await (const c of req) raw += c;
    let body = {};
    try { body = JSON.parse(raw); } catch { return json(res, 400, { error: 'invalid json' }); }
    const slug = String(body.slug || '');
    if (!/^[a-z0-9][a-z0-9-]{1,31}$/.test(slug)) return json(res, 400, { error: 'bad slug' });
    let sha = null;
    try {
      const p = fs.readFileSync(path.join(ROOT, 'profiles', `${slug}.json`));
      sha = crypto.createHash('sha256').update(p).digest('hex');
    } catch { return json(res, 404, { error: 'unknown profile' }); }
    if (body.profile_sha256 && body.profile_sha256 !== sha) return json(res, 409, { error: 'profile changed since it loaded; reload and confirm again' });
    return json(res, 200, {
      ok: true, recorded: false,
      approval: { slug, email: body.email || null, approved_at: new Date().toISOString(), profile_sha256: sha, release: null, by: 'local-relay' },
      note: 'local relay does not commit approvals; use the hosted edge or approve in the repo',
    });
  }

  if (url.pathname === '/api/ask' && req.method === 'POST') {
    let raw = '';
    for await (const c of req) raw += c;
    let body;
    try { body = JSON.parse(raw); } catch { return json(res, 400, { error: 'invalid json' }); }
    stats.questions++;
    if (body && typeof body.encrypted_request === 'string') {
      // near-v4 sealed envelope: forward the exact bytes the client sealed.
      const clientPub = String(req.headers['x-pl-client-pub-key'] || '');
      const modelPub = String(req.headers['x-pl-model-pub-key'] || '');
      if (!/^[0-9a-fA-F]{64,130}$/.test(clientPub) || !/^[0-9a-fA-F]{64,130}$/.test(modelPub)) return json(res, 400, { error: 'bad keys' });
      const reqModel = url.searchParams.get('model') || MODEL;
      if (!modelOrder().includes(reqModel)) return json(res, 400, { error: 'unknown model' });
      const upstream = await fetch('https://api.venice.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${KEY}`,
          'content-type': 'application/json',
          'x-venice-model-id': reqModel,
          'x-venice-tee-e2ee-version': 'near-v4',
          'x-venice-tee-signing-algo': 'ecdsa',
          'x-venice-tee-client-pub-key': clientPub,
          'x-venice-tee-model-pub-key': modelPub,
        },
        body: raw,
      });
      if (upstream.status === 429 || upstream.status >= 500) v4DownUntil.set(reqModel, Date.now() + 10 * 60 * 1000);
      else if (upstream.status === 200) v4DownUntil.delete(reqModel);
      res.writeHead(upstream.status, {
        'content-type': upstream.headers.get('content-type') || 'text/event-stream',
        'cache-control': 'no-store',
      });
      if (!upstream.body) return res.end(await upstream.text());
      for await (const chunk of upstream.body) res.write(chunk);
      return res.end();
    }
    const { messages, clientPub, modelPub } = body || {};
    const upstream = await fetch('https://api.venice.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${KEY}`,
        'content-type': 'application/json',
        'x-venice-tee-client-pub-key': clientPub,
        'x-venice-tee-model-pub-key': modelPub,
        'x-venice-tee-signing-algo': 'ecdsa',
      },
      body: JSON.stringify({ model: MODEL, messages, stream: true, max_tokens: Number(process.env.MAX_TOKENS || 1500) }),
    });
    res.writeHead(upstream.status, {
      'content-type': upstream.headers.get('content-type') || 'text/event-stream',
      'cache-control': 'no-store',
    });
    if (!upstream.body) return res.end(await upstream.text());
    for await (const chunk of upstream.body) res.write(chunk);
    return res.end();
  }

  // static
  let p = decodeURIComponent(url.pathname);
  if (p === '/' || p === '') p = '/index.html';
  p = p.replace(/^\/verify\/?$/, '/verify/index.html');
  p = p.replace(/^\/(embed|claim)\/([a-z0-9][a-z0-9-]{1,31})\/?$/, '/$1/$2/index.html');
  const file = path.join(ROOT, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(buf);
  });
});

server.listen(PORT, () => console.log(`privatelantern demo on ${PORT} model=${MODEL}`));
