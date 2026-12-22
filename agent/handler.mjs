// Agent-readiness surface for PrivateLantern (landing, demo, and org Workers).
// One module handles: robots, sitemap, llms.txt / llms-full.txt, Markdown negotiation,
// Search for Agents, MCP (Streamable HTTP), A2A, agent skills, MCP server card,
// API/AI catalogs, OAuth/Poppy metadata, auth.md registration endpoints, Web Bot Auth.

import { htmlToMarkdown } from './convert.mjs';
import * as C from './content.mjs';

const ORIGIN_FALLBACKS = {
  landing: 'https://privatelantern.com',
  demo: 'https://demo.privatelantern.com',
  org: 'https://aldergrove.privatelantern.com',
};

export function makeContext(origin, kind = 'landing', env = {}) {
  const u = new URL(origin);
  return {
    origin,
    host: u.host,
    kind,
    landing: env.LANDING_ORIGIN || (kind === 'landing' ? origin : ORIGIN_FALLBACKS.landing),
    demo: env.DEMO_ORIGIN || (kind === 'demo' ? origin : ORIGIN_FALLBACKS.demo),
    org: env.ORG_ORIGIN || (kind === 'org' ? origin : ORIGIN_FALLBACKS.org),
  };
}

const CORS = { 'access-control-allow-origin': '*' };

function txt(body, type = 'text/plain; charset=utf-8', extra = {}, status = 200) {
  return new Response(body, { status, headers: { 'content-type': type, ...CORS, ...extra } });
}

function jsonResp(obj, status = 200, extra = {}) {
  return new Response(JSON.stringify(obj, null, 2) + '\n', {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...CORS, ...extra },
  });
}

const yamlStr = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ') + '"';

export function pageTitle(html) {
  return (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]?.trim() || 'PrivateLantern';
}
export function pageDescription(html) {
  const m =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);
  return (m && m[1]) || '';
}

export function markdownMirror(html, ctx, path = '/') {
  const title = pageTitle(html);
  const desc = pageDescription(html);
  const body = htmlToMarkdown(html);
  const source = ctx.origin + path;
  const fm = [
    '---',
    `title: ${yamlStr(title)}`,
    desc ? `description: ${yamlStr(desc)}` : null,
    `source: ${source}`,
    'agent:',
    `  instructions: ${yamlStr(C.AGENT_INSTRUCTIONS)}`,
    `  endpoint: ${ctx.origin}/.well-known/search?q={query}`,
    '  method: GET',
    '  documentation: "https://developers.cloudflare.com/ai-search/how-to/search-for-agents/"',
    '---',
    '',
  ]
    .filter((l) => l !== null)
    .join('\n');
  return `${fm}\n${body}\n`;
}

export function wantsMarkdown(request) {
  const a = request.headers.get('accept') || '';
  return /\btext\/markdown\b/i.test(a);
}

// Injects the per-origin search advertisement + WebMCP tools script into HTML heads.
export function injectAgentMeta(html, ctx) {
  let out = html.replaceAll('%ORIGIN%', ctx.origin);
  if (!/name=["']agent:endpoint["']/i.test(out) && /<\/head>/i.test(out)) {
    const tags =
      `\n<meta name="agent:instructions" content="${C.AGENT_INSTRUCTIONS}">\n` +
      `<meta name="agent:endpoint" content="${ctx.origin}/.well-known/search?q={query}">\n` +
      `<meta name="agent:method" content="GET">\n` +
      `<meta name="agent:documentation" content="https://developers.cloudflare.com/ai-search/how-to/search-for-agents/">\n` +
      `<link rel="ai-catalog" href="${ctx.origin}/.well-known/ai-catalog.json">\n` +
      `<script src="/agent-tools.js" defer></script>\n`;
    out = out.replace(/<\/head>/i, tags + '</head>');
  }
  return out;
}

/* ------------------------------------------------------------------ search */

const STOP = new Set(
  'a an and are as at be by for from has have how in is it its of on or that the this to was what when where which who will with your you do does can i we our about'.split(' ')
);

function tokenize(s) {
  return (String(s).toLowerCase().match(/[a-z0-9][a-z0-9'’-]*/g) || []).filter((t) => t.length > 1 && !STOP.has(t));
}

function slugify(s) {
  return String(s)
    .toLowerCase()
    .replace(/`/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 80);
}

function splitSections(text, baseUrl) {
  const out = [];
  const parts = text.split(/\n(?=## )/);
  let title = '';
  for (const part of parts) {
    const m = part.match(/^#{1,2}\s+(.+)$/m);
    const head = m ? m[1].replace(/[*`]/g, '').trim() : '';
    const isIntro = !part.trimStart().startsWith('## ');
    const secTitle = head || (isIntro ? 'Overview' : 'Section');
    out.push({
      title: secTitle,
      anchor: slugify(secTitle),
      url: baseUrl + (slugify(secTitle) ? '#' + slugify(secTitle) : ''),
      text: part.trim(),
    });
  }
  return out;
}

function buildSections(ctx, docs) {
  const sections = [];
  for (const d of docs) {
    for (const s of splitSections(d.text, d.url)) {
      sections.push({ doc: d.id, docTitle: d.title, ...s });
    }
  }
  return sections;
}

const indexCache = new Map();

async function getIndex(ctx, opts) {
  const key = ctx.origin + '|' + ctx.kind;
  if (indexCache.has(key)) return indexCache.get(key);
  const docs = [
    { id: 'llms-full', title: 'PrivateLantern full guide for agents', url: ctx.origin + '/llms-full.txt', text: C.llmsFullTxt(ctx) },
    { id: 'llms', title: 'PrivateLantern quick index', url: ctx.origin + '/llms.txt', text: C.llmsTxt(ctx) },
    { id: 'auth', title: 'PrivateLantern auth.md', url: ctx.origin + '/auth.md', text: C.authMd(ctx) },
    ...C.skills(ctx).map((s) => ({
      id: 'skill:' + s.name,
      title: s.name,
      url: `${ctx.origin}/.well-known/agent-skills/${s.name}/SKILL.md`,
      text: s.content,
    })),
  ];
  if (opts && opts.loadHomeMarkdown) {
    try {
      const md = await opts.loadHomeMarkdown();
      if (md) docs.push({ id: 'home', title: 'This page', url: ctx.origin + '/', text: md });
    } catch {}
  }
  const sections = buildSections(ctx, docs).map((s) => ({ ...s, toks: tokenize(s.text), titleToks: tokenize(s.title) }));
  const df = new Map();
  for (const s of sections) for (const t of new Set(s.toks)) df.set(t, (df.get(t) || 0) + 1);
  for (const s of sections) s.df = df;
  indexCache.set(key, { sections, N: sections.length });
  return indexCache.get(key);
}

function excerpt(text, qToks, max = 320) {
  const flat = text.replace(/^#{1,2}\s+[^\n]*\n+/, '').replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  let at = -1;
  for (const t of qToks) {
    const i = flat.toLowerCase().indexOf(t);
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  const start = Math.max(0, (at < 0 ? 0 : at) - 80);
  return (start > 0 ? '…' : '') + flat.slice(start, start + max) + (start + max < flat.length ? '…' : '');
}

async function searchResults(ctx, opts, query, limit = 5) {
  const { sections, N } = await getIndex(ctx, opts);
  const qToks = tokenize(query);
  const phrase = query.trim().toLowerCase();
  const scored = [];
  for (const s of sections) {
    const lower = s.text.toLowerCase();
    let score = 0;
    for (const t of qToks) {
      const idf = Math.log(1 + N / Math.max(1, s.df.get(t) || N));
      const body = s.toks.reduce((n, x) => n + (x === t || x.startsWith(t) || (t.length > 4 && x.includes(t)) ? 1 : 0), 0);
      const inTitle = s.titleToks.some((x) => x === t || x.startsWith(t)) ? 1 : 0;
      score += idf * (inTitle * 3 + Math.min(body, 5));
    }
    if (phrase.length > 3 && lower.includes(phrase)) score += 4;
    if (score > 0) scored.push({ ...s, score });
  }
  scored.sort((a, b) => b.score - a.score || a.title.length - b.title.length);
  return { qToks, total: scored.length, results: scored.slice(0, Math.max(1, Math.min(10, limit))) };
}

function renderSearch(query, { qToks, total, results }, ctx) {
  const lines = [`# Search results for: ${query || '(empty query)'}`, ''];
  if (!results.length) {
    lines.push(`No matching sections. Try broader keywords, or read the full guide: ${ctx.origin}/llms-full.txt`);
  } else {
    lines.push(`${total} matching section${total === 1 ? '' : 's'} across PrivateLantern docs (showing ${results.length}).`, '');
    for (const r of results) {
      lines.push(`## [${r.title}](${r.url})`, '', excerpt(r.text, qToks), '');
    }
  }
  return lines.join('\n') + '\n';
}

/* --------------------------------------------------------------------- MCP */

const MCP_TOOLS = [
  {
    name: 'search_docs',
    description:
      'Search all PrivateLantern project documentation (llms.txt, llms-full.txt, auth.md, agent skills, page pages) and return the most relevant Markdown sections with URLs.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keywords or a natural-language question about PrivateLantern.' },
        limit: { type: 'integer', minimum: 1, maximum: 10, description: 'Maximum results (default 5).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_document',
    description:
      'Return one PrivateLantern document in full as Markdown. Documents: llms (index), llms-full (complete guide), auth (agent registration), skill:privatelantern-overview, skill:verify-privatelantern-release, skill:embed-privatelantern-widget. On the demo host also: home.',
    inputSchema: {
      type: 'object',
      properties: { document: { type: 'string', description: 'Document id.' } },
      required: ['document'],
    },
  },
  {
    name: 'list_documents',
    description: 'List the documents available from get_document with their titles and URLs.',
    inputSchema: { type: 'object', properties: {} },
  },
];

function mcpText(text) {
  return { content: [{ type: 'text', text }] };
}

async function callMcpTool(name, args, ctx, opts) {
  args = args || {};
  if (name === 'search_docs') {
    const q = String(args.query || '').trim();
    if (!q) return mcpText('search_docs requires a non-empty query.');
    const res = await searchResults(ctx, opts, q, Number(args.limit) || 5);
    return mcpText(renderSearch(q, res, ctx));
  }
  if (name === 'get_document') {
    const id = String(args.document || '').trim();
    const map = {
      llms: [C.llmsTxt(ctx), ctx.origin + '/llms.txt'],
      'llms-full': [C.llmsFullTxt(ctx), ctx.origin + '/llms-full.txt'],
      auth: [C.authMd(ctx), ctx.origin + '/auth.md'],
    };
    const skills = C.skills(ctx);
    for (const s of skills) map['skill:' + s.name] = [s.content, `${ctx.origin}/.well-known/agent-skills/${s.name}/SKILL.md`];
    if (opts && opts.loadHomeMarkdown) {
      try {
        const md = await opts.loadHomeMarkdown();
        if (md) map.home = [md, ctx.origin + '/'];
      } catch {}
    }
    if (!map[id]) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Unknown document "${id}". Available: ${Object.keys(map).join(', ')}` }],
      };
    }
    return mcpText(`<!-- ${map[id][1]} -->\n\n${map[id][0]}`);
  }
  if (name === 'list_documents') {
    const lines = [
      `# PrivateLantern documents`,
      '',
      `- llms: concise project index (${ctx.origin}/llms.txt)`,
      `- llms-full: complete project guide (${ctx.origin}/llms-full.txt)`,
      `- auth: agent registration and OAuth metadata (${ctx.origin}/auth.md)`,
      ...C.skills(ctx).map((s) => `- skill:${s.name}: ${s.description} (${ctx.origin}/.well-known/agent-skills/${s.name}/SKILL.md)`),
    ];
    if (ctx.kind !== 'landing') lines.push(`- home: this page as Markdown (${ctx.origin}/)`);
    return mcpText(lines.join('\n') + '\n');
  }
  return { isError: true, content: [{ type: 'text', text: `Unknown tool "${name}". Tools: search_docs, get_document, list_documents.` }] };
}

async function handleMcp(request, ctx, opts) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, 'access-control-allow-headers': 'content-type, mcp-protocol-version', 'access-control-allow-methods': 'POST, GET, OPTIONS' } });
  if (request.method === 'GET') {
    return txt(
      `# PrivateLantern MCP\n\nPOST JSON-RPC 2.0 to ${ctx.origin}/mcp (Streamable HTTP, JSON responses).\nTools: search_docs, get_document, list_documents.\nServer card: ${ctx.origin}/mcp/server-card\n`,
      'text/markdown; charset=utf-8'
    );
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResp({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
  }
  const { id, method, params = {} } = body || {};
  if (method === undefined) {
    return jsonResp({ jsonrpc: '2.0', id: id ?? null, error: { code: -32600, message: 'Invalid Request' } }, 400);
  }
  if (id === undefined) {
    // Notification (e.g. notifications/initialized): accept with no body.
    return new Response(null, { status: 202, headers: CORS });
  }
  const ok = (result) => jsonResp({ jsonrpc: '2.0', id, result });
  if (method === 'initialize') {
    const requested = String(params.protocolVersion || '2025-06-18');
    const supported = ['2024-11-05', '2025-03-26', '2025-06-18'];
    return ok({
      protocolVersion: supported.includes(requested) ? requested : '2025-06-18',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'privatelantern-docs', title: 'PrivateLantern Docs', version: '1.0.0' },
      instructions:
        'PrivateLantern docs server. Use search_docs to find answers about PrivateLantern (what it is, architecture, verification, pricing) and get_document to read llms-full. All answers come from PrivateLantern public documentation.',
    });
  }
  if (method === 'ping') return ok({});
  if (method === 'tools/list') return ok({ tools: MCP_TOOLS });
  if (method === 'tools/call') {
    const name = params.name;
    if (!MCP_TOOLS.some((t) => t.name === name)) {
      return ok({ isError: true, content: [{ type: 'text', text: `Unknown tool "${name}".` }] });
    }
    return ok(await callMcpTool(name, params.arguments, ctx, opts));
  }
  if (method === 'resources/list') return ok({ resources: [] });
  if (method === 'prompts/list') return ok({ prompts: [] });
  return jsonResp({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
}

/* --------------------------------------------------------------------- A2A */

async function handleA2a(request, ctx, opts) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST, OPTIONS' } });
  if (request.method !== 'POST') {
    return jsonResp({ error: 'Use POST with A2A JSON-RPC (message/send). Agent card: /.well-known/agent-card.json' }, 405);
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResp({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
  }
  const { id, method, params = {} } = body || {};
  if (method !== 'message/send' && method !== 'SendMessage') {
    return jsonResp({ jsonrpc: '2.0', id: id ?? null, error: { code: -32601, message: `Method not found: ${method}` } });
  }
  const msg = params.message || params || {};
  const parts = Array.isArray(msg.parts) ? msg.parts : [];
  const text = parts
    .map((p) => (typeof p === 'string' ? p : typeof p.text === 'string' ? p.text : ''))
    .filter(Boolean)
    .join(' ')
    .trim();
  const res = await searchResults(ctx, opts, text || 'privatelantern overview', 4);
  let answer = renderSearch(text || 'privatelantern overview', res, ctx);
  if (!res.results.length) {
    answer = `# PrivateLantern\n\n${C.llmsTxt(ctx).split('## What PrivateLantern is')[1]?.split('## How it works')[0] || ''}\n\nFull guide: ${ctx.origin}/llms-full.txt\n`;
  }
  const taskId = 'task-' + Math.random().toString(36).slice(2, 10);
  const contextId = msg.contextId || msg.context_id || 'ctx-' + Math.random().toString(36).slice(2, 10);
  const ts = new Date().toISOString();
  const reply = {
    messageId: 'msg-' + Math.random().toString(36).slice(2, 10),
    role: 'agent',
    parts: [{ kind: 'text', text: answer }],
  };
  return jsonResp({
    jsonrpc: '2.0',
    id: id ?? null,
    result: {
      kind: 'task',
      id: taskId,
      contextId,
      status: { state: 'completed', message: reply, timestamp: ts },
      artifacts: [{ artifactId: 'artifact-' + Math.random().toString(36).slice(2, 10), name: 'answer', parts: [{ kind: 'text', text: answer }] }],
      history: [msg, reply],
    },
  });
}

/* ------------------------------------------------------ agent auth (auth.md) */

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlStr = (s) => b64url(new TextEncoder().encode(s));

async function hmacKey(env) {
  const secret = env && env.AGENT_AUTH_KEY;
  if (!secret) throw new Error('AGENT_AUTH_KEY is not configured');
  return crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

async function signToken(payload, env) {
  const body = b64urlStr(JSON.stringify(payload));
  const sigBuf = await crypto.subtle.sign('HMAC', await hmacKey(env), new TextEncoder().encode(body));
  return 'cl1.' + body + '.' + b64url(sigBuf);
}

const b64urlBuf = (s) => {
  const b = String(s).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(b + '='.repeat((4 - (b.length % 4)) % 4)), (c) => c.charCodeAt(0));
};

async function verifyToken(token, env) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3 || parts[0] !== 'cl1') return null;
  try {
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(env), b64urlBuf(parts[2]), new TextEncoder().encode(parts[1]));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(b64urlBuf(parts[1])));
    if (!payload || typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

async function readBody(request) {
  const ct = request.headers.get('content-type') || '';
  if (ct.includes('application/x-www-form-urlencoded')) {
    const text = await request.text();
    return Object.fromEntries(new URLSearchParams(text));
  }
  try {
    return await request.json();
  } catch {
    return {};
  }
}

async function handleAgentAuth(request, url, ctx, env) {
  const path = url.pathname;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, 'access-control-allow-headers': 'content-type, authorization', 'access-control-allow-methods': 'GET, POST, OPTIONS' } });

  if (path === '/agent/identity' && request.method === 'POST') {
    const b = await readBody(request);
    const type = String(b.type || 'anonymous');
    if (!['anonymous', 'service_auth', 'identity_assertion'].includes(type)) {
      return jsonResp({ error: 'unsupported_identity_type', supported: ['anonymous', 'service_auth', 'identity_assertion'] }, 400);
    }
    const now = Math.floor(Date.now() / 1000);
    const payload = {
      typ: 'identity_assertion', type, sub: 'agent:' + b64urlStr(String(b.login_hint || 'anonymous')).slice(0, 16),
      scope: 'docs.read', iat: now, exp: now + 3600, iss: ctx.origin, aud: ctx.origin,
    };
    if (b.login_hint) payload.login_hint = String(b.login_hint).slice(0, 200);
    const assertion = await signToken(payload, env);
    const claim_token = await signToken({ typ: 'claim', type, sub: payload.sub, iat: now, exp: now + 600 }, env);
    return jsonResp({ type, identity_assertion: assertion, claim_token, expires_in: 3600, claim_endpoint: ctx.origin + '/agent/identity/claim' });
  }

  if (path === '/agent/identity/claim' && request.method === 'POST') {
    const b = await readBody(request);
    if (!b.claim_token) return jsonResp({ error: 'invalid_request', error_description: 'claim_token is required' }, 400);
    const ct = await verifyToken(b.claim_token, env);
    if (!ct || ct.typ !== 'claim') return jsonResp({ error: 'invalid_grant', error_description: 'claim_token is invalid or expired' }, 400);
    const email = String(b.email || '');
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      return jsonResp({ error: 'invalid_request', error_description: 'email is not valid' }, 400);
    }
    const code = String(100000 + Math.floor(Math.random() * 900000));
    return jsonResp({
      claim_token: b.claim_token,
      email: email || null,
      user_code: code,
      verification_uri: ctx.origin + '/agent/claim',
      interval: 5,
      expires_in: 600,
      note: 'Confirm the code at verification_uri, then exchange claim_token at /oauth2/token with grant_type urn:workos:agent-auth:grant-type:claim.',
    });
  }

  if (path === '/oauth2/token' && request.method === 'POST') {
    const b = await readBody(request);
    const gt = String(b.grant_type || '');
    const allowed = [
      'authorization_code',
      'refresh_token',
      'urn:ietf:params:oauth:grant-type:device_code',
      'urn:ietf:params:oauth:grant-type:jwt-bearer',
      'urn:workos:agent-auth:grant-type:claim',
    ];
    if (!allowed.includes(gt)) {
      return jsonResp({ error: 'unsupported_grant_type', error_description: `grant_type must be one of: ${allowed.join(', ')}` }, 400);
    }
    const invalid = (d) => jsonResp({ error: 'invalid_grant', error_description: d }, 400);
    if (gt === 'authorization_code') {
      if (!b.code) return jsonResp({ error: 'invalid_request', error_description: 'code is required' }, 400);
      const c = await verifyToken(b.code, env);
      if (!c || c.typ !== 'code') return invalid('code is invalid or expired');
      if (c.redirect_uri && String(b.redirect_uri || '') !== c.redirect_uri) return invalid('redirect_uri does not match the authorization request');
      if (c.challenge) {
        const verifier = String(b.code_verifier || '');
        if (!verifier) return invalid('code_verifier is required');
        const digest = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
        if (digest !== c.challenge) return invalid('code_verifier does not match code_challenge');
      }
    } else if (gt === 'refresh_token') {
      if (!b.refresh_token) return jsonResp({ error: 'invalid_request', error_description: 'refresh_token is required' }, 400);
      const t = await verifyToken(b.refresh_token, env);
      if (!t || t.typ !== 'refresh') return invalid('refresh_token is invalid or expired');
    } else if (gt === 'urn:ietf:params:oauth:grant-type:device_code') {
      if (!b.device_code) return jsonResp({ error: 'invalid_request', error_description: 'device_code is required' }, 400);
      const t = await verifyToken(b.device_code, env);
      if (!t || t.typ !== 'device') return invalid('device_code is invalid or expired');
    } else if (gt === 'urn:ietf:params:oauth:grant-type:jwt-bearer') {
      if (!b.assertion) return jsonResp({ error: 'invalid_request', error_description: 'assertion is required' }, 400);
      const t = await verifyToken(b.assertion, env);
      if (!t || t.typ !== 'identity_assertion') return invalid('assertion is invalid or expired');
    } else if (gt === 'urn:workos:agent-auth:grant-type:claim') {
      if (!b.claim_token) return jsonResp({ error: 'invalid_request', error_description: 'claim_token is required' }, 400);
      const t = await verifyToken(b.claim_token, env);
      if (!t || t.typ !== 'claim') return invalid('claim_token is invalid or expired');
    }
    const now = Math.floor(Date.now() / 1000);
    const access_token = await signToken({ typ: 'access', scope: 'docs.read', iat: now, exp: now + 3600, aud: ctx.origin }, env);
    const refresh_token = await signToken({ typ: 'refresh', scope: 'docs.read', iat: now, exp: now + 30 * 86400, aud: ctx.origin }, env);
    return jsonResp({ access_token, token_type: 'Bearer', expires_in: 3600, refresh_token, scope: 'docs.read' });
  }

  if (path === '/oauth2/revoke' && request.method === 'POST') {
    return jsonResp({ revoked: true });
  }

  if (path === '/oauth2/device_authorization' && request.method === 'POST') {
    const now = Math.floor(Date.now() / 1000);
    const user_code = String(100000 + Math.floor(Math.random() * 900000));
    const device_code = await signToken({ typ: 'device', scope: 'docs.read', iat: now, exp: now + 600, aud: ctx.origin, user_code }, env);
    return jsonResp({ device_code, user_code, verification_uri: ctx.origin + '/agent/claim', expires_in: 600, interval: 5 });
  }

  if (path === '/oauth2/authorize' && request.method === 'GET') {
    const redirect = url.searchParams.get('redirect_uri');
    const state = url.searchParams.get('state');
    const challenge = url.searchParams.get('code_challenge');
    const method = url.searchParams.get('code_challenge_method') || '';
    if (challenge && method !== 'S256') return jsonResp({ error: 'invalid_request', error_description: 'code_challenge_method must be S256' }, 400);
    let to = null;
    if (redirect) {
      try { to = new URL(redirect); } catch { return jsonResp({ error: 'invalid_request', error_description: 'redirect_uri is not a valid URL' }, 400); }
      if (!/^https?:$/.test(to.protocol) || (to.protocol === 'http:' && !/^(localhost|127\.0\.0\.1)$/.test(to.hostname))) {
        return jsonResp({ error: 'invalid_request', error_description: 'redirect_uri must be https (or localhost)' }, 400);
      }
    }
    const now = Math.floor(Date.now() / 1000);
    const code = await signToken({ typ: 'code', scope: 'docs.read', iat: now, exp: now + 300, aud: ctx.origin, ...(to ? { redirect_uri: redirect } : {}), ...(challenge ? { challenge } : {}) }, env);
    if (to) {
      to.searchParams.set('code', code);
      if (state) to.searchParams.set('state', state);
      return Response.redirect(to.toString(), 302);
    }
    return jsonResp({ code, state: state || null, scope: 'docs.read', note: 'Public docs scope is approved without a login. Exchange this code at /oauth2/token.' });
  }

  if (path === '/agent/claim' && request.method === 'GET') {
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Confirm agent registration · PrivateLantern</title><style>body{font:16px/1.6 system-ui,sans-serif;max-width:36rem;margin:4rem auto;padding:0 1rem;color:#16202b}h1{font-size:1.4rem}code{background:#f1efe8;padding:.1rem .35rem;border-radius:3px}</style></head><body><h1>Confirm an agent registration</h1><p>Enter the <code>user_code</code> an agent received when it called <code>POST /agent/identity/claim</code>.</p><p>Registration grants a one-hour <code>docs.read</code> bearer token for PrivateLantern's public documentation endpoints. No account, email, or password is required for anonymous access.</p><p><a href="/auth.md">auth.md</a> · <a href="/llms.txt">llms.txt</a> · <a href="/">PrivateLantern</a></p></body></html>`;
    return new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', ...CORS } });
  }

  return null;
}

/* ----------------------------------------------------------- agent-tools.js */

export const AGENT_TOOLS_JS = `/* PrivateLantern WebMCP tools: search and read the project docs from the page. */
(function () {
  var origin = location.origin;
  function search(query) {
    return fetch(origin + '/.well-known/search?q=' + encodeURIComponent(query), { headers: { accept: 'text/markdown' } })
      .then(function (r) { return r.text(); });
  }
  function doc(id) {
    return fetch(origin + '/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_document', arguments: { document: id } } })
    }).then(function (r) { return r.json(); }).then(function (j) {
      return (j && j.result && j.result.content && j.result.content[0] && j.result.content[0].text) || '';
    });
  }
  var tools = [
    {
      name: 'search_privatelantern',
      title: 'Search PrivateLantern docs',
      description: 'Search the PrivateLantern project documentation and this site; returns relevant Markdown sections with URLs.',
      inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Keywords or a question about PrivateLantern' } }, required: ['query'] },
      outputSchema: { type: 'object', properties: { content: { type: 'string' } } },
      execute: function (args) { return search((args && args.query) || '').then(function (t) { return { content: t }; }); }
    },
    {
      name: 'read_privatelantern_guide',
      title: 'Read the PrivateLantern agent guide',
      description: 'Return the full PrivateLantern project guide for agents (llms-full.txt) as Markdown.',
      inputSchema: { type: 'object', properties: {} },
      outputSchema: { type: 'object', properties: { content: { type: 'string' } } },
      execute: function () { return doc('llms-full').then(function (t) { return { content: t }; }); }
    }
  ];
  tools.forEach(function (t) {
    try {
      var p;
      if (window.toolManager && typeof window.toolManager.registerTool === 'function') {
        p = window.toolManager.registerTool({
          name: t.name,
          title: t.title,
          naturalLanguageProperties: { description: t.description, inputSchema: t.inputSchema, outputSchema: t.outputSchema },
          execute: t.execute
        });
      } else if (document.modelContext && typeof document.modelContext.registerTool === 'function') {
        p = document.modelContext.registerTool({
          name: t.name,
          title: t.title,
          description: t.description,
          inputSchema: t.inputSchema,
          execute: t.execute
        });
      }
      if (p && typeof p.catch === 'function') p.catch(function () {});
    } catch (e) {}
  });
})();
`;

/* ----------------------------------------------------------------- router */

export async function handleAgent(request, url, opts = {}) {
  const ctx = makeContext(url.origin, opts.kind || 'landing', opts.env || {});
  const p = url.pathname;
  const m = request.method;

  if (m === 'OPTIONS' && (p === '/mcp' || p === '/a2a' || p.startsWith('/agent/') || p.startsWith('/oauth2/'))) {
    return new Response(null, { status: 204, headers: { ...CORS, 'access-control-allow-headers': 'content-type, authorization', 'access-control-allow-methods': 'GET, POST, OPTIONS' } });
  }

  if (p === '/robots.txt') return txt(C.robotsTxt(ctx), 'text/plain; charset=utf-8', { 'cache-control': 'public, max-age=300' });
  if (p === '/sitemap.xml') return txt(C.sitemapXml(ctx), 'application/xml; charset=utf-8', { 'cache-control': 'public, max-age=300' });
  if (p === '/llms.txt') return txt(C.llmsTxt(ctx), 'text/plain; charset=utf-8', { 'cache-control': 'public, max-age=300' });
  if (p === '/llms-full.txt') return txt(C.llmsFullTxt(ctx), 'text/plain; charset=utf-8', { 'cache-control': 'public, max-age=300' });
  if (p === '/auth.md') return txt(C.authMd(ctx), 'text/markdown; charset=utf-8', { 'cache-control': 'public, max-age=300' });

  if (p === '/.well-known/api-catalog') return jsonResp(C.apiCatalog(ctx), 200, { 'cache-control': 'public, max-age=300' });
  if (p === '/.well-known/ai-catalog.json' || p === '/.well-known/ard.json') return new Response(JSON.stringify(C.aiCatalog(ctx), null, 2) + '\n', { headers: { 'content-type': 'application/ai-catalog+json; charset=utf-8', ...CORS, 'cache-control': 'public, max-age=300' } });
  if (p === '/.well-known/oauth-authorization-server' || p === '/.well-known/openid-configuration') return jsonResp(C.oauthAS(ctx), 200, { 'cache-control': 'public, max-age=300' });
  if (p === '/.well-known/oauth-protected-resource') return jsonResp(C.prm(ctx), 200, { 'cache-control': 'public, max-age=300' });
  if (p === '/.well-known/poppy.json') return jsonResp(C.poppy(ctx), 200, { 'cache-control': 'public, max-age=300' });

  if (p === '/mcp/server-card' || p === '/.well-known/mcp/server-card.json' || p === '/.well-known/mcp/server-card' || p === '/.well-known/mcp.json' || p === '/.well-known/mcp/server-cards.json') {
    return new Response(JSON.stringify(C.mcpServerCard(ctx), null, 2) + '\n', {
      headers: { 'content-type': 'application/mcp-server-card+json; charset=utf-8', ...CORS, 'cache-control': 'public, max-age=3600' },
    });
  }
  if (p === '/.well-known/agent-card.json') return jsonResp(C.a2aAgentCard(ctx), 200, { 'cache-control': 'public, max-age=300' });

  if (p === '/.well-known/agent-skills/index.json') {
    const list = C.skills(ctx);
    const entries = [];
    for (const s of list) {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s.content));
      const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
      entries.push({
        name: s.name,
        type: 'skill-md',
        description: s.description,
        url: `${ctx.origin}/.well-known/agent-skills/${s.name}/SKILL.md`,
        digest: 'sha256:' + hex,
      });
    }
    return jsonResp(
      { $schema: 'https://schemas.agentskills.io/discovery/0.2.0/schema.json', skills: entries },
      200,
      { 'cache-control': 'public, max-age=300' }
    );
  }
  const skillMatch = p.match(/^\/\.well-known\/agent-skills\/([a-z0-9-]+)\/SKILL\.md$/);
  if (skillMatch) {
    const s = C.skills(ctx).find((x) => x.name === skillMatch[1]);
    if (s) return txt(s.content, 'text/markdown; charset=utf-8', { 'cache-control': 'public, max-age=300' });
  }

  if (p === '/.well-known/http-message-signatures-directory') {
    const body = JSON.stringify(C.webBotAuthJwks(), null, 2) + '\n';
    const sig = await C.signWebBotAuthDirectory(ctx.origin, body, opts.env || {});
    return new Response(body, {
      headers: {
        'content-type': 'application/http-message-signatures-directory+json',
        ...CORS,
        'cache-control': 'public, max-age=300',
        ...sig,
      },
    });
  }

  if (p === '/agent-tools.js') {
    return new Response(AGENT_TOOLS_JS, {
      headers: { 'content-type': 'application/javascript; charset=utf-8', ...CORS, 'cache-control': 'public, max-age=300' },
    });
  }

  if (p === '/.well-known/search') {
    const q = (url.searchParams.get('q') || url.searchParams.get('query') || '').trim();
    if (!q) {
      return txt('# Search results for: \n\nPass ?q=<url-encoded query>. Example: /.well-known/search?q=how+does+verification+work\n', 'text/markdown; charset=utf-8', {
        'accept-query': 'q',
        'cache-control': 'public, max-age=60',
      });
    }
    const res = await searchResults(ctx, opts, q, Number(url.searchParams.get('limit')) || 5);
    return txt(renderSearch(q, res, ctx), 'text/markdown; charset=utf-8', { 'accept-query': 'q', 'cache-control': 'public, max-age=60' });
  }

  if (p === '/mcp') return handleMcp(request, ctx, opts);
  if (p === '/a2a') return handleA2a(request, ctx, opts);

  if (p.startsWith('/agent/') || p.startsWith('/oauth2/')) {
    const r = await handleAgentAuth(request, url, ctx, opts.env || {});
    if (r) return r;
    return jsonResp({ error: 'not_found', path: p }, 404);
  }

  return null;
}
