// Cloudflare Worker entry for the PrivateLantern landing page: static assets plus the
// agent-readiness surface (robots, sitemap, llms.txt, Markdown negotiation, search, MCP...).
import { handleAgent, makeContext, markdownMirror, wantsMarkdown, injectAgentMeta } from '../agent/handler.mjs';
import { htmlToMarkdown } from '../agent/convert.mjs';
import { linkHeader } from '../agent/content.mjs';

const SEC = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'geolocation=(), camera=(), microphone=()',
  'strict-transport-security': 'max-age=31536000',
  'content-security-policy':
    "default-src 'self'; script-src 'self' https://demo.privatelantern.com 'sha256-CfQNsSP79x2+sLLVpPAnGDu8RNnnUbGYUiIrZx+cl4g='; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://demo.privatelantern.com; object-src 'none'; base-uri 'self'; form-action 'self'",
};

const CONTACT_FROM = 'contact@privatelantern.com';
const CONTACT_TO = 'tyler@tylergraham.com';
const CONTACT_ORIGINS = new Set(['https://privatelantern.com', 'https://www.privatelantern.com']);
const contactHits = new Map(); // cf-connecting-ip -> [timestamps in the last hour]
let contactDay = { day: '', count: 0 };

const jsonRes = (body, status) =>
  new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

// POST /api/contact: the page's contact form. Sends one email to the owner through the
// EMAIL binding; stores nothing. Honeypot, minimum fill time, 3 messages per IP per hour,
// 150 a day per isolate.
async function handleContact(request, env) {
  if (request.method !== 'POST') return jsonRes({ error: 'Use POST.' }, 405);
  const origin = request.headers.get('origin') || '';
  if (origin && !CONTACT_ORIGINS.has(origin)) return jsonRes({ error: 'Origin not allowed.' }, 403);
  if (!(request.headers.get('content-type') || '').includes('application/json')) {
    return jsonRes({ error: 'Send JSON.' }, 415);
  }
  let d;
  try {
    d = await request.json();
  } catch {
    return jsonRes({ error: 'Bad request.' }, 400);
  }
  if (!d || typeof d !== 'object') return jsonRes({ error: 'Bad request.' }, 400);
  if (d.website) return jsonRes({ ok: true }); // honeypot field was filled: a bot
  const email = String(d.email || '').trim();
  const message = String(d.message || '').trim();
  const ts = Number(d.ts || 0);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 200) {
    return jsonRes({ error: 'Add a valid email so Tyler can reply.' }, 400);
  }
  if (message.length < 10 || message.length > 4000) {
    return jsonRes({ error: 'Message should be 10 to 4,000 characters.' }, 400);
  }
  const now = Date.now();
  if (ts && (now - ts < 2500 || now - ts > 7200000)) {
    return jsonRes({ error: 'That form expired. Reload the page and try again.' }, 400);
  }
  const ip = request.headers.get('cf-connecting-ip') || '0';
  const hits = (contactHits.get(ip) || []).filter((t) => now - t < 3600000);
  if (hits.length >= 3) {
    return jsonRes({ error: 'Too many messages from this connection. Try again later, or email contact@privatelantern.com.' }, 429);
  }
  hits.push(now);
  contactHits.set(ip, hits);
  if (contactHits.size > 5000) contactHits.clear();
  const day = new Date(now).toISOString().slice(0, 10);
  if (contactDay.day !== day) contactDay = { day, count: 0 };
  if (contactDay.count >= 150) {
    return jsonRes({ error: 'Daily limit reached. Email contact@privatelantern.com.' }, 429);
  }
  contactDay.count += 1;
  const subject = 'Contact form: ' + message.replace(/\s+/g, ' ').slice(0, 70);
  const text =
    'From: ' + email + '\n\n' + message + '\n\n---\n' +
    'Sent from the privatelantern.com contact form. Reply to this email to answer ' + email + '.';
  try {
    await env.EMAIL.send({
      from: { email: CONTACT_FROM, name: 'PrivateLantern contact form' },
      to: CONTACT_TO,
      replyTo: email,
      subject,
      text,
    });
  } catch (e) {
    return jsonRes({ error: 'Could not send just now. Email contact@privatelantern.com instead.' }, 502);
  }
  return jsonRes({ ok: true });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/contact') return handleContact(request, env);
    const loadHomeMarkdown = async () => {
      try {
        const r = await env.ASSETS.fetch(new Request(url.origin + '/'));
        return r.ok ? htmlToMarkdown(await r.text()) : '';
      } catch {
        return '';
      }
    };
    const agentRes = await handleAgent(request, url, { kind: 'landing', env, loadHomeMarkdown });
    if (agentRes) return agentRes;

    const res = await env.ASSETS.fetch(request);
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(SEC)) if (!headers.has(k)) headers.set(k, v);
    const ct = headers.get('content-type') || '';
    if (ct.includes('text/html') && request.method !== 'HEAD') {
      const ctx = makeContext(url.origin, 'landing', env);
      const html = injectAgentMeta(await res.text(), ctx);
      headers.set('link', linkHeader(ctx));
      headers.set('vary', 'Accept');
      if (wantsMarkdown(request) && res.status === 200) {
        headers.set('content-type', 'text/markdown; charset=utf-8');
        headers.set('cache-control', 'no-store');
        return new Response(markdownMirror(html, ctx, url.pathname === '/index.html' ? '/' : url.pathname), { status: 200, headers });
      }
      return new Response(html, { status: res.status, headers });
    }
    return new Response(res.body, { status: res.status, headers });
  },
};
