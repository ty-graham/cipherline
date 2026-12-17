import { encrypt, decrypt, newSessionKeys, isEncrypted } from './e2ee.js';

const HOTLINE = '860-482-7133';
const EXIT_URL = 'https://www.google.com/';
const state = { corpus: [], idf: {}, avgdl: 0, lang: 'en', keys: null, modelPub: null, attest: null, busy: false, asked: 0, bytes: 0, ctl: null };

const $ = (s) => document.querySelector(s);
const el = (tag, cls, txt) => { const n = document.createElement(tag); if (cls) n.className = cls; if (txt != null) n.textContent = txt; return n; };

/* ---------- retrieval (stays in the tab) ---------- */
const STOP = new Set('a an and are as at be by for from has have how in is it its of on or that the to was what when where which who why with you your we our do does did can could should would will'.split(' '));
const tok = (s) => s.toLowerCase().match(/[a-z0-9][a-z0-9'-]{1,}/g)?.filter((t) => !STOP.has(t)) || [];

async function loadCorpus() {
  const [site, base] = await Promise.all([
    fetch('/corpus.json').then((r) => r.json()),
    fetch('/base.json').then((r) => r.json()).catch(() => []),
  ]);
  site.forEach((c) => { c.scope = 'site'; });
  base.forEach((c) => { c.scope = 'base'; });
  state.corpus = [...site, ...base];
  const df = {};
  let total = 0;
  state.corpus.forEach((c) => {
    c.toks = tok(c.x + ' ' + c.t);
    total += c.toks.length;
    new Set(c.toks).forEach((t) => { df[t] = (df[t] || 0) + 1; });
  });
  state.avgdl = total / state.corpus.length;
  const N = state.corpus.length;
  Object.keys(df).forEach((t) => { state.idf[t] = Math.log(1 + (N - df[t] + 0.5) / (df[t] + 0.5)); });
  $('#status').textContent = `${site.length} passages · ${base.length} general topics`;
}

const SYN = {
  call: ['hotline', 'crisis', 'phone', 'line', '860-482-7133'],
  phone: ['hotline', 'call', 'number'],
  hotline: ['call', 'crisis', 'line', 'phone'],
  id: ['identification', 'documents', 'bring', 'intake'],
  bring: ['documents', 'bring', 'intake', 'shelter'],
  shelter: ['housing', 'safe', 'emergency', 'transitional'],
  house: ['shelter', 'housing'],
  cost: ['free', 'confidential', 'no charge'],
  pay: ['free', 'cost', 'donation'],
  tracked: ['gps', 'location', 'technology', 'stalkerware', 'monitor'],
  tracker: ['gps', 'stalkerware', 'technology', 'airtag', 'location'],
  order: ['restraining', 'protective', 'court', 'advocate'],
  restraining: ['order', 'court', 'advocate'],
  court: ['advocate', 'advocacy', 'court'],
  lawyer: ['legal', 'advocate', 'court'],
  kids: ['children', 'child', 'parenting'],
  spanish: ['español', 'linea', 'interpret'],
  hours: ['open', '24', 'office', 'available'],
  tonight: ['24', 'shelter', 'hotline'],
  lawyer: ['legal', 'attorney', 'aid', 'court'],
  custody: ['children', 'kids', 'visitation'],
  immigration: ['visa', 'vawa', 'papers', 'deport', 'status'],
  pet: ['pets', 'dog', 'cat', 'animal'],
  pets: ['pet', 'dog', 'cat', 'animal'],
  teen: ['teens', 'dating', 'youth', 'school'],
  teens: ['teen', 'dating', 'youth', 'school'],
  stalking: ['stalker', 'following', 'tracked', 'gps'],
  free: ['cost', 'pay', 'charge', 'fees'],
  confidential: ['privacy', 'private', 'anonymous'],
  track: ['tracked', 'tracking', 'gps', 'location', 'stalkerware'],
  nearest: ['near', 'nearby', 'closest', 'shelter', 'location', 'area'],
  closest: ['near', 'nearby', 'nearest', 'shelter', 'location'],
  ct: ['connecticut'],
  connecticut: ['ct'],
};

function osa(a, b) {
  const m = a.length, n = b.length;
  const d = Array.from({ length: m + 1 }, (_, i) => { const r = Array(n + 1).fill(0); r[0] = i; return r; });
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) {
    const cost = a[i - 1] === b[j - 1] ? 0 : 1;
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[m][n];
}
let vocab = null;
function expandFuzzy(qt) {
  if (!vocab) vocab = Object.keys(state.idf);
  const out = [];
  for (const t of qt) {
    if (state.idf[t] || t.length < 4) continue;
    const maxD = t.length >= 8 ? 2 : 1;
    let best = null, bestD = maxD + 1;
    for (const v of vocab) {
      if (v.length < 4 || Math.abs(v.length - t.length) > maxD) continue;
      const d = osa(t, v);
      if (d <= maxD && d < bestD) { bestD = d; best = v; }
    }
    if (best) out.push(best);
  }
  return out;
}

function search(q, k = 5) {
  let qt = tok(q);
  if (!qt.length) return [];
  qt = [...new Set([...qt, ...expandFuzzy(qt)])];
  qt = [...new Set([...qt, ...qt.flatMap((t) => SYN[t] || [])])];
  const qset = new Set(qt);
  const k1 = 1.4, b = 0.72;
  const scored = state.corpus.map((c) => {
    let s = 0;
    const tf = {};
    c.toks.forEach((t) => { tf[t] = (tf[t] || 0) + 1; });
    const titleToks = new Set(tok(c.t));
    let matched = 0;
    qt.forEach((t) => {
      if (!tf[t]) return;
      matched++;
      s += state.idf[t] * (tf[t] * (k1 + 1)) / (tf[t] + k1 * (1 - b + b * c.toks.length / state.avgdl));
    });
    Object.keys(qset).forEach((t) => { if (titleToks.has(t)) s += 1.6; });
    if (c.scope === 'site') s *= 1.18;
    c.matched = matched;
    return { c, s };
  });
  return scored.sort((a, b2) => b2.s - a.s).slice(0, k).filter((x) => x.s > 2.2 && x.c.matched >= 2);
}

/* ---------- encryption session ---------- */
const ATTEST_CACHE = 'cl_attest';
function cachedAttest() {
  try {
    const v = JSON.parse(sessionStorage.getItem(ATTEST_CACHE) || 'null');
    if (v && v.exp > Date.now() && v.a && v.a.verified && (v.a.signing_public_key || v.a.signing_key)) return v.a;
  } catch {}
  return null;
}
function saveAttest(a) {
  try { sessionStorage.setItem(ATTEST_CACHE, JSON.stringify({ a, exp: Date.now() + 10 * 60 * 1000 })); } catch {}
}
async function startSession() {
  state.keys = newSessionKeys();
  let a = cachedAttest();
  const delays = [0, 2000, 6000];
  for (let attempt = 0; !a && attempt < delays.length; attempt++) {
    if (delays[attempt]) await new Promise((res) => setTimeout(res, delays[attempt]));
    const nonce = [...crypto.getRandomValues(new Uint8Array(32))].map((x) => x.toString(16).padStart(2, '0')).join('');
    try {
      const r = await fetch(`/api/attest?nonce=${nonce}`, { cache: 'no-store' });
      if (r.status === 429) continue; // Venice rate limit — back off and try the next slot
      const j = await r.json();
      if (j && j.verified && (j.request_nonce || j.nonce) === nonce && (j.signing_public_key || j.signing_key)) { a = j; saveAttest(a); break; }
    } catch {}
  }
  if (!a) throw new Error('secure enclave check is busy — try again');
  state.attest = a;
  state.modelPub = a.signing_public_key || a.signing_key;
  const fp = state.keys.publicKeyHex.slice(2, 10).toUpperCase();
  $('#keyfp').textContent = fp;
  $('#attaddr').textContent = a.signing_address;
  $('#attstate').textContent = 'verified';
  $('#attstate').className = 'ok';
  fetch('/api/session', { method: 'POST' });
}
let sessionPending = null;
function beginSession() {
  if (!sessionPending) {
    $('#attstate').textContent = 'verifying…';
    $('#attstate').className = '';
    sessionPending = startSession().finally(() => { sessionPending = null; });
    sessionPending.catch(() => {});
  }
  return sessionPending;
}

/* ---------- ask ---------- */
const SYSTEM = (lang) => `You are the website assistant for Susan B. Anthony Project, a domestic and sexual violence agency in northwest Connecticut.

The CONTEXT contains two kinds of passages:
- "(This site — ...)" passages come from the organization's own pages.
- "(General — ...)" passages are general US domestic-violence information, true across organizations.

Rules:
- For anything about this organization — hours, address, phone, services, cost, eligibility, who is served, shelter details — answer from THIS SITE passages first.
- Use GENERAL passages for definitions, options and what to expect anywhere in the US. When you answer from general information, make clear it is general (for example "In general…" or "In most places…") and say the local advocates can confirm the details. Never use general information to override this site on a local fact.
- If the context does not contain the answer, say you do not have that on this site and give the 24-hour crisis line ${HOTLINE}. Never guess about eligibility, hours, or procedure.
- Be short: 1-3 sentences, plain language, no preamble, no markdown headings.
- ${
  lang === 'es'
    ? 'Answer in Spanish (neutral Latin American). Keep phone numbers as digits.'
    : 'Answer in English, 6th-grade reading level.'
}
- Never give legal advice; say "the advocates can confirm" where it applies.`;

/* ---------- thread scrolling: follow the answer, never fight the reader ---------- */
const finePointer = () => window.matchMedia('(hover:hover) and (pointer:fine)').matches;
function nearBottom() {
  const t = $('#thread');
  return t.scrollHeight - t.scrollTop - t.clientHeight < Math.max(48, Math.round(t.clientHeight * 0.12));
}
function scrollEnd(force) {
  const t = $('#thread');
  if (force || nearBottom()) t.scrollTop = t.scrollHeight;
}

function bubble(role, force) {
  const wrap = el('div', `msg ${role}`);
  const body = el('div', 'body');
  wrap.appendChild(body);
  $('#thread').appendChild(wrap);
  scrollEnd(force);
  return body;
}

async function ask(q) {
  if (state.busy || !q.trim()) return;
  state.busy = true; state.asked++;
  syncSend();
  const starters = $('#starters');
  if (starters) starters.remove();
  $('#thread').classList.remove('empty');
  bubble('me', true).textContent = q;
  $('#input').value = '';
  if (!finePointer()) $('#input').blur();

  let hits = search(q);
  if (!hits.length) {
    const f = state.corpus.find((c) => c.scope === 'base' && /hotline|getting help|shelter near you/i.test(c.t));
    if (f) hits = [{ c: f, s: 0 }];
  }
  renderSources(hits);
  const body = bubble('bot');
  body.innerHTML = '<span class="dots"><i></i><i></i><i></i></span>';

  if (!state.modelPub) {
    try { await beginSession(); }
    catch (e) {
      body.textContent = `Couldn't verify the secure enclave. Ask again in a moment, or call ${HOTLINE}.`;
      state.busy = false; syncSend(); return;
    }
  }

  if (!hits.length) {
    body.textContent = `That one isn't covered here yet. Call the 24-hour line at ${HOTLINE} and an advocate will answer.`;
    state.busy = false; syncSend(); return;
  }

  const context = hits.map((h, i) => {
    const tag = h.c.scope === 'base' ? `General — ${h.c.s}` : 'This site';
    return `[${i + 1}] (${tag} — ${h.c.t}) ${h.c.x}`;
  }).join('\n\n');
  const messages = [
    { role: 'system', content: SYSTEM(state.lang) },
    { role: 'user', content: `CONTEXT:\n${context}\n\nQUESTION: ${q}` },
  ];
  body.textContent = '';
  let acc = '';
  try {
    const payload = messages.map((m) => ({ role: m.role, content: encrypt(m.content, state.modelPub) }));
    state.ctl = new AbortController();
    const r = await fetch('/api/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: payload, clientPub: state.keys.publicKeyHex, modelPub: state.modelPub }),
      signal: state.ctl.signal,
    });
    if (!r.ok) throw new Error(`upstream ${r.status}`);

    const reader = r.body.getReader();
    const dec2 = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec2.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data: ') || line.includes('[DONE]')) continue;
        let chunk;
        try { chunk = JSON.parse(line.slice(6)); } catch { continue; }
        const raw = chunk.choices?.[0]?.delta?.content;
        if (!raw) continue;
        state.bytes += raw.length / 2;
        if (isEncrypted(raw)) acc += decrypt(raw, state.keys.privateKey);
        else acc += raw;
        body.textContent = acc;
        scrollEnd();
      }
    }
    if (acc) linkifyPhones(body, acc);
  } catch (e) {
    if (e.name !== 'AbortError') body.textContent = `Couldn't reach the model. Call the 24-hour line at ${HOTLINE}. (${e.message})`;
  }
  state.ctl = null;
  $('#cipherbytes').textContent = `${Math.round(state.bytes / 1024)} KB`;
  state.busy = false; syncSend();
  if (finePointer()) $('#input').focus();
}

function linkifyPhones(node, text) {
  const re = /(?:\+?1[-. ]?)?\(?\d{3}\)?[-. ]\d{3}[-.]\d{4}/g;
  node.textContent = '';
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) node.append(text.slice(last, m.index));
    const a = el('a', 'tel', m[0]);
    a.href = 'tel:' + m[0].replace(/[^\d+]/g, '');
    node.append(a);
    last = m.index + m[0].length;
  }
  if (last < text.length) node.append(text.slice(last));
}

function renderSources(hits) {
  const box = $('#sources');
  box.innerHTML = '';
  if (!hits.length) { box.append(el('span', 'muted', 'no passage scored above threshold')); return; }
  hits.forEach((h, i) => {
    const label = h.c.scope === 'base' ? `${h.c.t} — ${h.c.s}` : h.c.t.replace(/ [—|-] .*$/, '');
    const a = el('a', 'src', `${i + 1}. ${label.slice(0, 56)}`);
    a.href = h.c.u; a.target = '_blank'; a.rel = 'noopener';
    box.append(a);
  });
}

/* ---------- quick exit ---------- */
function clearStorage() {
  try { localStorage.clear(); } catch {}
  try { sessionStorage.clear(); } catch {}
  try {
    document.cookie.split(';').forEach((c) => {
      document.cookie = c.replace(/^ +/, '').replace(/=.*/, `=;expires=${new Date(0).toUTCString()};path=/`);
    });
  } catch {}
}
function nukeSession() {
  try { if (state.ctl) state.ctl.abort(); } catch {}
  clearStorage();
  $('#thread').innerHTML = '';
  $('#sources').innerHTML = '';
  $('#input').value = '';
  state.keys = null; state.corpus = []; state.modelPub = null; state.attest = null;
  state.busy = false; state.asked = 0; state.bytes = 0; state.ctl = null;
  try { if (window.caches?.keys) caches.keys().then((ks) => ks.forEach((k) => caches.delete(k))); } catch {}
  window.location.replace(EXIT_URL);
}
function mountExit() {
  const b = el('button', '', 'Exit site');
  b.id = 'exit-site'; b.type = 'button';
  b.title = 'Quick exit (Esc): clears this session and leaves the site';
  b.setAttribute('aria-label', 'Quick exit. Clears this session and leaves the site.');
  b.style.cssText = 'background:#b3261e;color:#fff;border:1px solid rgba(255,255,255,.16);border-radius:999px;padding:0 15px;font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;font-weight:560;font-size:13px;letter-spacing:.005em;cursor:pointer;box-shadow:0 10px 22px -14px rgba(120,24,16,.75),inset 0 1px 0 rgba(255,255,255,.18);min-height:44px';
  const kbd = el('span', 'exit-kbd', 'Esc');
  kbd.style.cssText = 'margin-left:7px;font-size:10px;font-weight:600;line-height:1;letter-spacing:.03em;background:rgba(255,255,255,.22);border-radius:5px;padding:3px 5px;vertical-align:1px';
  b.appendChild(kbd);
  b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); nukeSession(); });
  const slot = document.querySelector('#exit-slot');
  if (slot) { slot.appendChild(b); return; }
  const bar = el('div');
  bar.id = 'exit-bar';
  bar.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:9999;display:flex;justify-content:flex-end;align-items:center;padding:7px 12px;padding-top:calc(7px + env(safe-area-inset-top,0px));background:rgba(246,243,238,.94);border-bottom:1px solid rgba(18,33,31,.08)';
  bar.appendChild(b);
  document.body.appendChild(bar);
  document.body.style.paddingTop = 'calc(56px + env(safe-area-inset-top,0px))';
}
mountExit();
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') nukeSession();
  else if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName)) {
    const i = $('#input'); if (i) { e.preventDefault(); i.focus(); }
  }
});
window.addEventListener('pageshow', (e) => {
  if (e.persisted) { $('#thread').innerHTML = ''; $('#sources').innerHTML = ''; $('#input').value = ''; }
});

/* ---------- wire up ---------- */
const inputEl = $('#input'), sendEl = $('#send');
function syncSend() { sendEl.disabled = state.busy || !inputEl.value.trim(); }
inputEl.addEventListener('input', syncSend);
syncSend();
$('#composer').addEventListener('submit', (e) => { e.preventDefault(); ask(inputEl.value); });
function applyLang() {
  const es = state.lang === 'es';
  document.querySelectorAll('[data-en]').forEach((n) => { n.textContent = es ? n.dataset.es : n.dataset.en; });
  document.querySelectorAll('[data-en-ph]').forEach((n) => { n.placeholder = es ? n.dataset.esPh : n.dataset.enPh; });
  $('#lang').textContent = es ? 'English' : 'Español';
  $('#lang').setAttribute('aria-label', es ? 'Switch to English' : 'Switch to Spanish');
  $('#langnote').textContent = es ? 'Respondiendo en español' : 'Answering in English';
}
$('#lang').addEventListener('click', () => {
  state.lang = state.lang === 'en' ? 'es' : 'en';
  applyLang();
});
document.querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => ask(c.textContent)));
const proof = $('#proof');
if (proof && window.matchMedia('(max-width: 980px)').matches) proof.open = false;

/* ---------- mobile panel fills the visible viewport (keyboard-aware) ---------- */
const mqMobile = window.matchMedia('(max-width: 640px), (max-height: 460px)');
function fitPanel() {
  const panel = document.querySelector('.side > .panel');
  if (!panel) return;
  if (!mqMobile.matches) { panel.style.removeProperty('--panel-h'); return; }
  const vv = window.visualViewport;
  const vh = vv ? vv.height : window.innerHeight;
  const docTop = panel.getBoundingClientRect().top + window.scrollY;
  panel.style.setProperty('--panel-h', Math.max(280, Math.round(vh - docTop - 8)) + 'px');
}
function queueFit() { fitPanel(); }
window.addEventListener('resize', queueFit);
window.addEventListener('load', queueFit);
window.addEventListener('orientationchange', queueFit);
if (window.visualViewport) window.visualViewport.addEventListener('resize', queueFit);
if (mqMobile.addEventListener) mqMobile.addEventListener('change', queueFit);
queueFit();

loadCorpus();
beginSession().catch((e) => { $('#attstate').textContent = e.message; $('#attstate').className = 'bad'; });
