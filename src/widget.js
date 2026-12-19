import { encrypt, decrypt, newSessionKeys, isEncrypted } from './e2ee.js';
import cssText from './widget.css';

/* ---------- config (script tag data-* attributes) ---------- */
const SCRIPT = document.currentScript || document.querySelector('script[data-cipherline]');
const ATTRS = (SCRIPT && SCRIPT.dataset) || {};
const MODE = ATTRS.mode === 'inline' ? 'inline' : 'launcher';
const ORG = ATTRS.org || 'Ask this site';
const LOCALE = ATTRS.locale || '';
const HOTLINE = ATTRS.hotline || '1-800-799-7233';
const EXIT_URL = ATTRS.exit || 'https://www.google.com/';
const TARGET = ATTRS.target || '';
const BASE = (() => {
  try { return new URL('.', SCRIPT.src).href; } catch { return new URL('/', location.href).href; }
})();
const api = (p) => BASE + p;

const DEFAULT_STARTERS = [
  { en: 'What happens when I call the hotline?', es: '¿Qué pasa cuando llamo a la línea de crisis?' },
  { en: 'Do I need to bring ID to shelter?', es: '¿Necesito llevar identificación al refugio?' },
  { en: 'How do I check if my car is tracked?', es: '¿Cómo sé si mi carro está rastreado?' },
];
let STARTERS = DEFAULT_STARTERS;
if (ATTRS.starters) {
  try {
    const arr = JSON.parse(ATTRS.starters);
    if (Array.isArray(arr) && arr.length) {
      STARTERS = arr.map((s) => (typeof s === 'string' ? { en: s, es: s } : { en: String(s.en || ''), es: String(s.es || s.en || '') }));
    }
  } catch {}
}

const S = {
  greeting: { en: 'Hi. Ask about shelter, hours, or what to bring. I answer from this site’s own pages, and nothing you type is saved.', es: 'Hola. Pregunta por el refugio, el horario o qué llevar. Respondo con las páginas de este sitio y nada de lo que escribes se guarda.' },
  trylabel: { en: 'Try asking', es: 'Prueba preguntar' },
  placeholder: { en: 'Ask a question…', es: 'Escribe tu pregunta…' },
  langnote: { en: 'Answering in English', es: 'Respondiendo en español' },
  langBtn: { en: 'Español', es: 'English' },
  langAria: { en: 'Switch to Spanish', es: 'Switch to English' },
  lockTitle: { en: 'End-to-end encrypted', es: 'Cifrado de extremo a extremo' },
  lockTxt: { en: 'Encrypted', es: 'Cifrado' },
  promise: { en: 'Nothing you type is saved: not by this site, not by us, not by the model host.', es: 'Nada de lo que escribes se guarda: ni por este sitio, ni por nosotros, ni por el proveedor del modelo.' },
  launch: { en: 'Ask a question', es: 'Haz una pregunta' },
  exit: { en: 'Exit', es: 'Salir' },
  exitAria: { en: 'Quick exit. Clears this session and leaves the site.', es: 'Salida rápida. Borra esta sesión y sale del sitio.' },
  exitTitle: { en: 'Quick exit (Esc): clears this session and leaves the site', es: 'Salida rápida (Esc): borra esta sesión y sale del sitio' },
  close: { en: 'Close', es: 'Cerrar' },
  send: { en: 'Send question', es: 'Enviar pregunta' },
  sources: { en: 'Sources', es: 'Fuentes' },
};

/* ---------- tiny DOM helpers ---------- */
const el = (tag, cls, txt) => { const n = document.createElement(tag); if (cls) n.className = cls; if (txt != null) n.textContent = txt; return n; };
const finePointer = () => window.matchMedia('(hover:hover) and (pointer:fine)').matches;
const biling = (n, pair) => { n.dataset.en = pair.en; n.dataset.es = pair.es; return n; };

const LOCK_SVG = (w) => `<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="3" stroke="currentColor" stroke-width="2.2"/><path d="M8 10V7a4 4 0 0 1 8 0v3" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`;
const CHAT_SVG = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-4.6 3.6a.6.6 0 0 1-1-.5V16A2.5 2.5 0 0 1 4 13.5v-7Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="8.6" cy="10" r="1" fill="currentColor"/><circle cx="12" cy="10" r="1" fill="currentColor"/><circle cx="15.4" cy="10" r="1" fill="currentColor"/></svg>';
const SEND_SVG = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const X_SVG = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';

/* ---------- state ---------- */
const state = { corpus: [], idf: {}, avgdl: 0, lang: 'en', keys: null, modelPub: null, attest: null, busy: false, asked: 0, bytes: 0, ctl: null };
let R = null; /* element refs */

/* ---------- events ---------- */
const subs = {};
const lastEmit = {};
function on(type, cb) {
  (subs[type] = subs[type] || []).push(cb);
  if (Object.prototype.hasOwnProperty.call(lastEmit, type)) { try { cb(lastEmit[type]); } catch {} }
  return () => { subs[type] = (subs[type] || []).filter((f) => f !== cb); };
}
function emit(type, detail) {
  lastEmit[type] = detail;
  (subs[type] || []).forEach((f) => { try { f(detail); } catch {} });
  try { window.dispatchEvent(new CustomEvent('cipherline:' + type, { detail })); } catch {}
}

/* ---------- retrieval (stays in the tab) ---------- */
const STOP = new Set('a an and are as at be by for from has have how in is it its of on or that the to was what when where which who why with you your we our do does did can could should would will como para por con sin mis mi tu su sus los las el la un una y o si lo le se me te nos es son esta este esto tengo hay al del de necesito'.split(' '));
const tok = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z0-9][a-z0-9'-]{1,}/g)?.filter((t) => !STOP.has(t)) || [];

async function loadCorpus() {
  const [site, base] = await Promise.all([
    fetch(api('corpus.json')).then((r) => r.json()),
    fetch(api('base.json')).then((r) => r.json()).catch(() => []),
  ]);
  site.forEach((c) => { c.scope = 'site'; });
  (base || []).forEach((c) => { c.scope = 'base'; });
  state.corpus = [...site, ...(base || [])];
  const df = {};
  let total = 0;
  state.corpus.forEach((c) => {
    c.toks = tok(c.x + ' ' + c.t + ' ' + (c.k || ''));
    total += c.toks.length;
    new Set(c.toks).forEach((t) => { df[t] = (df[t] || 0) + 1; });
  });
  state.avgdl = total / state.corpus.length;
  const N = state.corpus.length;
  Object.keys(df).forEach((t) => { state.idf[t] = Math.log(1 + (N - df[t] + 0.5) / (df[t] + 0.5)); });
  emit('status', { site: site.length, base: (base || []).length });
}

const SYN = {
  call: ['hotline', 'crisis', 'phone', 'line', '860-555-0140'],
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
  // Spanish query terms mapped to the English knowledge base
  refugio: ['shelter', 'housing', 'emergency'], albergue: ['shelter', 'housing'], casa: ['shelter', 'housing'],
  identificacion: ['id', 'identification', 'documents'], documento: ['documents', 'id'], documentos: ['documents', 'id'],
  llevar: ['bring', 'documents'], traer: ['bring', 'documents'],
  llamar: ['call', 'hotline', 'phone'], llamo: ['call', 'hotline'], telefono: ['phone', 'hotline', 'call'], linea: ['hotline', 'line', 'call'],
  crisis: ['crisis', 'hotline'],
  orden: ['order', 'protection', 'restraining'], proteccion: ['protection', 'order'], restriccion: ['restraining', 'order', 'protection'],
  abogado: ['lawyer', 'legal', 'attorney'], corte: ['court'], juez: ['court', 'judge'], policia: ['police', '911'], denuncia: ['police', 'report'],
  esposo: ['partner', 'abuser', 'husband'], esposa: ['partner', 'abuser', 'wife'], pareja: ['partner', 'relationship'], novio: ['partner', 'dating'], novia: ['partner', 'dating'],
  maltrato: ['abuse', 'violence'], abuso: ['abuse'], golpes: ['hitting', 'physical'], golpear: ['hitting', 'physical'], pegar: ['hitting', 'physical'],
  celos: ['jealousy', 'control'], control: ['control', 'coercive'], controla: ['control', 'coercive'],
  dinero: ['money', 'financial'], trabajo: ['work', 'job'], hijos: ['children', 'kids'], hijo: ['children', 'child'], hija: ['children', 'child'], ninos: ['children', 'kids'], bebe: ['pregnancy', 'children'],
  custodia: ['custody', 'children', 'visitation'],
  mascota: ['pet', 'pets', 'dog', 'cat'], perro: ['pet', 'dog'], gato: ['pet', 'cat'], animales: ['pets', 'pet'],
  carro: ['car', 'tracked', 'gps'], coche: ['car', 'tracked', 'gps'], auto: ['car', 'tracked', 'gps'],
  rastreado: ['tracked', 'gps', 'location'], rastrear: ['track', 'tracked', 'gps'], ubicacion: ['location', 'tracked', 'gps'],
  aplicacion: ['app', 'phone', 'stalkerware'], aplicaciones: ['app', 'phone'], camara: ['camera', 'smart home'], camaras: ['camera', 'smart home'],
  cuenta: ['account'], cuentas: ['account'], contrasena: ['password', 'account'], clave: ['password', 'account'],
  miedo: ['afraid', 'fear', 'danger'], peligro: ['danger', 'emergency'], emergencia: ['emergency', '911'], ahora: ['now', 'immediate'],
  violacion: ['rape', 'sexual assault'], agresion: ['assault', 'sexual'], sexual: ['sexual', 'assault'], consentimiento: ['consent'],
  embarazo: ['pregnancy', 'pregnant'], embarazada: ['pregnancy', 'pregnant'],
  estrangulamiento: ['strangulation', 'choking'], ahogar: ['strangulation', 'choking'], cuello: ['strangulation', 'neck'], ahorcar: ['strangulation', 'choking'],
  inmigracion: ['immigration', 'visa', 'status'], inmigrante: ['immigration', 'immigrant'], visa: ['visa', 'immigration'], papeles: ['papers', 'immigration', 'status'], deportacion: ['deport', 'immigration'], deportar: ['deport', 'immigration'],
  vivienda: ['housing', 'shelter'], alquiler: ['rent', 'housing', 'lease'], renta: ['rent', 'housing', 'lease'], desalojo: ['eviction', 'housing'],
  escuela: ['school'], colegio: ['school'], adolescente: ['teen', 'dating'], adolescentes: ['teen', 'dating'], citas: ['dating'],
  hombre: ['men', 'male'], hombres: ['men', 'male'], discapacidad: ['disability'], anciano: ['older', 'elder'], ancianos: ['older', 'elder'], mayor: ['older', 'adult'],
  indigena: ['native', 'tribal'], nativo: ['native', 'tribal'], tribal: ['tribal', 'native'],
  gratis: ['free', 'cost'], gratuito: ['free', 'cost'], libre: ['free'], confidencial: ['confidential', 'privacy'], privado: ['private', 'confidential'],
  horario: ['hours', 'open'], horas: ['hours', 'open'], abierto: ['open', 'hours'],
  seguro: ['safe', 'safety'], seguridad: ['safety', 'safe'], plan: ['plan', 'safety plan'], vecino: ['neighbor', 'code word'], codigo: ['code word', 'safety plan'],
  evidencia: ['evidence', 'documenting', 'document'], pruebas: ['evidence', 'documenting', 'proof'],
  ropa: ['clothes', 'bring'], medicina: ['medicines', 'doctor'], medico: ['doctor', 'medical'], doctor: ['doctor', 'medical'],
  salud: ['health', 'mental health'], animo: ['mental health', 'counseling'], suicidio: ['suicide', '988'], tristeza: ['depression', 'mental health'],
  apoyo: ['support', 'help'], ayuda: ['help', 'support'], consejo: ['advice', 'help'],
  jefe: ['work', 'boss'], direccion: ['address', 'privacy'],

  sleep: ['shelter', 'housing', 'emergency', 'tonight'], tonight: ['24', 'shelter', 'hotline', 'now'],
  pack: ['bring', 'bag', 'documents', 'clothes'], packing: ['bring', 'bag'], clothes: ['clothes', 'bring'],
  deported: ['deport', 'immigration'], deport: ['immigration', 'visa', 'status'],
  myself: ['suicide', '988', 'mental health'], suicidal: ['suicide', '988'], suicide: ['988', 'mental health'],
  abused: ['abuse'], abuser: ['abuse', 'partner'], abuses: ['abuse'],
  choke: ['strangulation', 'choking'], chokes: ['strangulation', 'choking'], choked: ['strangulation', 'choking'], choking: ['strangulation'],
  threat: ['threats', 'kill'], threats: ['threat', 'kill'], threatened: ['threat', 'threats', 'kill'], threatens: ['threat', 'kill'],
  gun: ['guns', 'firearm', 'weapon'], guns: ['gun', 'firearm', 'weapon'], firearm: ['gun', 'guns', 'weapon'], firearms: ['gun', 'guns', 'weapon'],
  pregnant: ['pregnancy', 'pregnant'], mom: ['mother', 'older', 'parent'], dad: ['father', 'older', 'parent'], mother: ['mom'], father: ['dad'],
  man: ['men', 'male'], gay: ['lgbtq', 'lesbian', 'queer'], lesbian: ['lgbtq', 'gay'], trans: ['lgbtq', 'transgender'], queer: ['lgbtq', 'gay'],
  homeless: ['housing', 'shelter'], eviction: ['evict', 'housing', 'rent'], evicted: ['eviction', 'housing'],
  afford: ['free', 'cost', 'legal'], officer: ['police'], cops: ['police'],
  pasa: ['happens'], pasar: ['happens'], quiero: ['want'], dejar: ['leave', 'leaving'], salir: ['leaving', 'leave'],
  despues: ['after'], que: ['what'], cuando: ['when'], donde: ['where'], cual: ['which'],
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
    const titleToks = new Set(tok(c.t + ' ' + (c.k || '')));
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
  return scored.sort((a, b2) => b2.s - a.s).slice(0, k).filter((x) => x.s > 2.4 && x.c.matched >= 1);
}

/* ---------- answer sources ---------- */
function sourceItems(hits, max = 5) {
  const seen = new Set(), site = [], gen = [];
  for (const h of hits) {
    let url = '';
    try { url = new URL(h.c.u, BASE).href; } catch { url = h.c.u || ''; }
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const item = {
      title: h.c.scope === 'base' ? `${h.c.t} · ${h.c.s}` : h.c.t.replace(/ [\u2014|-] .*$/, ''),
      url, scope: h.c.scope, s: h.s || 0,
    };
    (h.c.scope === 'base' ? gen : site).push(item);
  }
  site.sort((a, b) => b.s - a.s); gen.sort((a, b) => b.s - a.s);
  return [...site, ...gen].slice(0, max);
}
function addSources(body, items) {
  if (!items.length) return;
  const box = el('div', 'cl-srcbox');
  const lab = el('span', 'cl-srclabel');
  biling(lab, S.sources);
  box.append(lab);
  items.forEach((it, i) => {
    const a = el('a', 'cl-src', `${i + 1}. ${it.title}`);
    a.href = it.url; a.target = '_blank'; a.rel = 'noopener';
    box.append(a);
  });
  body.append(box);
  applyLang();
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
// The TDX reportData is 40 hex of signer address, 24 hex of padding, then the 32-byte client nonce.
function attestBound(j, nonce) {
  if (!j || j.verified !== true) return false;
  if (!(j.signing_public_key || j.signing_key)) return false;
  const n = String(nonce || '').toLowerCase();
  const echo = String(j.request_nonce || j.nonce || '').toLowerCase();
  if (!n || echo !== n) return false;
  const rd = String((j.server_verification && j.server_verification.tdx && j.server_verification.tdx.reportData) || '').toLowerCase();
  if (!rd) return false;
  const addr = String(j.signing_address || '').toLowerCase().replace(/^0x/, '');
  if (addr && rd.slice(0, addr.length) !== addr) return false;
  return rd.slice(64, 128) === n;
}
async function startSession() {
  state.keys = newSessionKeys();
  let a = cachedAttest();
  const delays = [0, 2000, 6000];
  for (let attempt = 0; !a && attempt < delays.length; attempt++) {
    if (delays[attempt]) await new Promise((res) => setTimeout(res, delays[attempt]));
    const nonce = [...crypto.getRandomValues(new Uint8Array(32))].map((x) => x.toString(16).padStart(2, '0')).join('');
    try {
      const r = await fetch(api(`api/attest?nonce=${nonce}`), { cache: 'no-store' });
      if (r.status === 429) continue; // Venice rate limit: back off and try the next slot
      const j = await r.json();
      if (attestBound(j, nonce)) { a = j; saveAttest(a); break; }
    } catch {}
  }
  if (!a) throw new Error('secure enclave check is busy. Try again.');
  state.attest = a;
  state.modelPub = a.signing_public_key || a.signing_key;
  emit('session', { state: 'verified', keyfp: state.keys.publicKeyHex.slice(2, 10).toUpperCase(), address: a.signing_address || '', model: a.model || a.model_name || '' });
  updateProof();
  fetch(api('api/session'), { method: 'POST' }).catch(() => {});
}
let sessionPending = null;
function beginSession() {
  if (!sessionPending) {
    emit('session', { state: 'verifying' });
    sessionPending = Promise.resolve().then(startSession)
      .catch((e) => { emit('session', { state: 'error', message: e.message }); throw e; })
      .finally(() => { sessionPending = null; });
    sessionPending.catch(() => {});
  }
  return sessionPending;
}

/* ---------- prompt ---------- */
const SYSTEM = (lang) => `You are the website assistant for ${ORG === 'Ask this site' ? 'this organization' : ORG}, a domestic-violence services agency${LOCALE ? ` serving ${LOCALE}` : ''}.

The CONTEXT contains two kinds of passages:
- "(This site · ...)" passages come from the organization's own pages.
- "(General · ...)" passages are general US domestic-violence information, true across organizations.

Rules:
- For anything about this organization (hours, address, phone, services, cost, eligibility, who is served, shelter details), answer from THIS SITE passages first.
- Use GENERAL passages for definitions, options and what to expect anywhere in the US. When you answer from general information, make clear it is general (for example "In general…" or "In most places…") and say the local advocates can confirm the details. Never use general information to override this site on a local fact.
- If the context does not contain the answer, say you do not have that on this site and give the 24-hour crisis line ${HOTLINE}. Never guess about eligibility, hours, or procedure.
- Be short: 1-3 sentences, plain language, no preamble, no markdown headings.
- Never use em dashes. Use a period, comma, colon or semicolon instead.
- ${lang === 'es' ? 'Answer in Spanish (neutral Latin American). Keep phone numbers as digits.' : 'Answer in English, 6th-grade reading level.'}
- Never give legal advice; say "the advocates can confirm" where it applies.`;

/* ---------- thread scrolling: follow the answer, never fight the reader ---------- */
function nearBottom() {
  const t = R.thread;
  return t.scrollHeight - t.scrollTop - t.clientHeight < Math.max(48, Math.round(t.clientHeight * 0.12));
}
function scrollEnd(force) {
  if (force || nearBottom()) R.thread.scrollTop = R.thread.scrollHeight;
}
function bubble(role, force) {
  const wrap = el('div', `cl-msg ${role}`);
  const body = el('div', 'cl-body');
  wrap.appendChild(body);
  R.thread.appendChild(wrap);
  scrollEnd(force);
  return body;
}

/* ---------- ask ---------- */
async function ask(q, searchQ) {
  if (state.busy || !q.trim()) return;
  state.busy = true; state.asked++;
  syncSend();
  const starters = R.thread.querySelector('.cl-starters');
  if (starters) starters.remove();
  R.thread.classList.remove('empty');
  bubble('me', true).textContent = q;
  R.input.value = '';
  if (!finePointer()) R.input.blur();

  let hits = search(searchQ || q);
  if (!hits.length) {
    const f = state.corpus.find((c) => c.scope === 'base' && /hotline|getting help|shelter near you/i.test(c.t));
    if (f) hits = [{ c: f, s: 0 }];
  }
  const srcItems = sourceItems(hits, 5);
  emit('sources', srcItems.map((h, i) => ({ n: i + 1, title: h.title, url: h.url, scope: h.scope })));
  const body = bubble('bot');
  body.innerHTML = '<span class="cl-dots"><i></i><i></i><i></i></span>';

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
    const tag = h.c.scope === 'base' ? `General · ${h.c.s}` : 'This site';
    return `[${i + 1}] (${tag} · ${h.c.t}) ${h.c.x}`;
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
    let r, attempt = 0;
    for (;;) {
      r = await fetch(api('api/ask'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ messages: payload, clientPub: state.keys.publicKeyHex, modelPub: state.modelPub }),
        signal: state.ctl.signal,
      });
      if (r.ok) break;
      if (r.status === 429 && attempt === 0) {
        const wait = Number(r.headers.get('retry-after')) || 4;
        if (wait <= 20) {
          body.textContent = `Busy right now. Trying again in ${Math.ceil(wait)}s.`;
          await new Promise((res) => setTimeout(res, wait * 1000 + 200));
          body.textContent = '';
          attempt++;
          continue;
        }
      }
      throw new Error(r.status === 429 ? 'busy' : `upstream ${r.status}`);
    }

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
    if (acc) { linkifyPhones(body, acc); addSources(body, srcItems.slice(0, 3)); }
  } catch (e) {
    if (e.name !== 'AbortError') {
      console.error(e);
      body.textContent = e.message === 'busy'
        ? `The assistant is busy right now. Ask again in a minute, or call ${HOTLINE}.`
        : `Couldn't reach the model. Ask again in a moment, or call ${HOTLINE}.`;
    }
  }
  state.ctl = null;
  emit('bytes', state.bytes);
  state.busy = false; syncSend();
  if (finePointer()) R.input.focus();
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

function syncSend() { if (R && R.send) R.send.disabled = state.busy || !R.input.value.trim(); }

/* ---------- language ---------- */
function applyLang() {
  const es = state.lang === 'es';
  if (R && R.root) R.root.lang = es ? 'es' : 'en';
  R.root.querySelectorAll('[data-en]').forEach((n) => { n.textContent = es ? n.dataset.es : n.dataset.en; });
  R.root.querySelectorAll('[data-en-ph]').forEach((n) => { n.placeholder = es ? n.dataset.esPh : n.dataset.enPh; });
  R.root.querySelectorAll('[data-en-aria]').forEach((n) => { n.setAttribute('aria-label', es ? n.dataset.esAria : n.dataset.enAria); });
  R.root.querySelectorAll('[data-en-title]').forEach((n) => { n.title = es ? n.dataset.esTitle : n.dataset.enTitle; });
}

/* ---------- quick exit ---------- */
function clearStorage() {
  // Widget-owned state only; host cookies, localStorage and caches are left alone.
  try { sessionStorage.removeItem(ATTEST_CACHE); } catch {}
  try { if (window.caches && caches.keys) caches.keys().then((ks) => ks.filter((k) => /^cl[-_]/.test(k)).forEach((k) => caches.delete(k))); } catch {}
  if (ATTRS.clear === 'all') {
    try { localStorage.clear(); } catch {}
    try { sessionStorage.clear(); } catch {}
    try {
      document.cookie.split(';').forEach((c) => {
        document.cookie = c.replace(/^ +/, '').replace(/=.*/, `=;expires=${new Date(0).toUTCString()};path=/`);
      });
    } catch {}
  }
}
function nuke() {
  try { if (state.ctl) state.ctl.abort(); } catch {}
  clearStorage();
  if (R) {
    try { R.thread.innerHTML = ''; R.input.value = ''; } catch {}
  }
  state.keys = null; state.corpus = []; state.modelPub = null; state.attest = null;
  state.busy = false; state.asked = 0; state.bytes = 0; state.ctl = null;
  try { if (window.caches?.keys) caches.keys().then((ks) => ks.forEach((k) => caches.delete(k))); } catch {}
  window.location.replace(EXIT_URL);
}

/* ---------- DOM ---------- */
function buildStarters() {
  const box = el('div', 'cl-starters');
  const lab = el('span', 'cl-trylabel');
  biling(lab, S.trylabel);
  box.append(lab);
  STARTERS.forEach((s) => {
    const b = el('button', 'cl-chip');
    b.type = 'button';
    biling(b, s);
    box.append(b);
  });
  return box;
}
function freshThread() {
  R.thread.innerHTML = '';
  R.thread.classList.add('empty');
  const g = el('div', 'cl-msg bot');
  biling(g, S.greeting);
  if (ORG && ORG !== 'Ask this site') {
    g.dataset.en = `Hi. Ask about shelter, hours, or what to bring. I answer from ${ORG}’s own pages, and nothing you type is saved.`;
    g.dataset.es = `Hola. Pregunta por el refugio, el horario o qué llevar. Respondo con las páginas de ${ORG} y nada de lo que escribes se guarda.`;
  }
  R.thread.append(g, buildStarters());
  applyLang();
}

const threadBlock = `<div class="cl-thread empty" role="log" aria-live="polite"></div>`;
const composerBlock = `<form class="cl-composer" novalidate>
  <input class="cl-input" type="text" placeholder="Ask a question…" autocomplete="off" enterkeyhint="send" aria-label="Ask a question" data-en-ph="Ask a question…" data-es-ph="Escribe tu pregunta…">
  <button class="cl-send" type="submit" aria-label="Send question" data-en-aria="Send question" data-es-aria="Enviar pregunta">${SEND_SVG}</button>
</form>`;
const promiseBlock = `<p class="cl-promise">${LOCK_SVG(11)}<span data-en="Nothing you type is saved: not by this site, not by us, not by the model host." data-es="Nada de lo que escribes se guarda: ni por este sitio, ni por nosotros, ni por el proveedor del modelo."></span></p>`;
const lockBlock = `<button class="cl-lock" type="button" aria-expanded="false" aria-label="Encrypted. Show the enclave check." data-en-aria="End-to-end encrypted. Show the enclave check." data-es-aria="Cifrado de extremo a extremo. Ver la comprobación del enclave." title="End-to-end encrypted" data-en-title="End-to-end encrypted" data-es-title="Cifrado de extremo a extremo">${LOCK_SVG(10)}<span class="cl-lock-t" data-en="Encrypted" data-es="Cifrado"></span></button>`;
const proofBlock = `<div class="cl-proof" hidden><b data-en="Enclave report checked in this tab" data-es="Informe del enclave comprobado en esta pestaña"></b><span class="cl-proof-l"></span></div>`;
function updateProof() {
  if (!R || !R.proof) return;
  const a = state.attest;
  const line = R.proof.querySelector('.cl-proof-l');
  if (!a || !line) return;
  const addr = String(a.signing_address || '');
  const short = addr.length > 16 ? addr.slice(0, 10) + '…' + addr.slice(-4) : addr;
  const model = a.model || a.model_name || '';
  line.textContent = (short ? ` · signer ${short}` : '') + (model ? ` · ${model}` : '');
}
const langBlock = `<button class="cl-lang" type="button" data-en="Español" data-es="English" aria-label="Switch to Spanish" data-en-aria="Switch to Spanish" data-es-aria="Switch to English">Español</button>`;

function mountInline(host) {
  const root = el('div', 'cl cl-inline');
  root.innerHTML = `<section class="cl-panel" aria-label="Site assistant">
    <div class="cl-head">
      <span class="cl-dot" aria-hidden="true"></span>
      <span class="cl-t"><span class="cl-org-inline"></span><small class="cl-langnote" data-en="Answering in English" data-es="Respondiendo en español"></small></span>
      ${lockBlock}${langBlock}<button class="cl-exit" type="button" data-en="Exit" data-es="Salir" aria-label="Quick exit. Clears this session and leaves the site." data-en-aria="Quick exit. Clears this session and leaves the site." data-es-aria="Salida rápida. Borra esta sesión y sale del sitio" title="Quick exit (Esc): clears this session and leaves the site" data-en-title="Quick exit (Esc): clears this session and leaves the site" data-es-title="Salida rápida (Esc): borra esta sesión y sale del sitio">Exit</button>
    </div>
    ${proofBlock}
    ${threadBlock}${composerBlock}${promiseBlock}
  </section>`;
  host.appendChild(root);
  return root;
}
function mountLauncher() {
  const root = el('div', 'cl cl-launcher');
  root.innerHTML = `<button class="cl-launch" type="button" aria-expanded="false" aria-controls="cl-sheet" aria-label="Ask a question" data-en-aria="Ask a question" data-es-aria="Haz una pregunta">${CHAT_SVG}<span data-en="Ask a question" data-es="Haz una pregunta"></span></button>
  <div class="cl-sheet" id="cl-sheet" role="dialog" aria-modal="true" aria-label="Ask this site" hidden>
    <div class="cl-sheet-head">
      <span class="cl-org"></span>
      ${langBlock}
      <button class="cl-exit" type="button" data-en="Exit" data-es="Salir" aria-label="Quick exit. Clears this session and leaves the site." data-en-aria="Quick exit. Clears this session and leaves the site." data-es-aria="Salida rápida. Borra esta sesión y sale del sitio." title="Quick exit (Esc): clears this session and leaves the site" data-en-title="Quick exit (Esc): clears this session and leaves the site" data-es-title="Salida rápida (Esc): borra esta sesión y sale del sitio">Exit</button>
      <button class="cl-close" type="button" aria-label="Close" data-en-aria="Close" data-es-aria="Cerrar">${X_SVG}</button>
    </div>
    <div class="cl-panel cl-panel-sheet">${threadBlock}${composerBlock}${promiseBlock}</div>
  </div>`;
  root.querySelectorAll('.cl-org, .cl-org-inline').forEach((n) => { n.textContent = ORG; });
  document.body.appendChild(root);
  return root;
}

/* ---------- open / close (launcher) ---------- */
let isOpen = false, pushed = false;
function pushHistory() {
  if (pushed) return;
  try { history.pushState({ clOpen: 1 }, ''); pushed = true; } catch {}
}
function dropHistory(viaPop) {
  if (!pushed) return;
  pushed = false;
  if (!viaPop) { try { history.back(); } catch {} }
}
function openSheet() {
  if (MODE !== 'launcher' || isOpen) return;
  isOpen = true;
  R.root.classList.add('open');
  R.sheet.hidden = false;
  R.launch.setAttribute('aria-expanded', 'true');
  document.documentElement.classList.add('cl-open-lock');
  pushHistory();
  fit();
  if (finePointer()) R.input.focus();
  emit('open');
}
function closeSheet(viaPop) {
  if (MODE !== 'launcher' || !isOpen) return;
  isOpen = false;
  R.root.classList.remove('open');
  R.sheet.hidden = true;
  R.launch.setAttribute('aria-expanded', 'false');
  document.documentElement.classList.remove('cl-open-lock');
  dropHistory(viaPop);
  if (finePointer()) R.launch.focus();
  emit('close');
}
function toggleSheet() { if (isOpen) closeSheet(); else openSheet(); }
window.addEventListener('popstate', () => { if (isOpen) closeSheet(true); else pushed = false; });

/* ---------- viewport fit (keyboard-aware) ---------- */
const mqCompact = window.matchMedia('(max-width:640px)');
const mqInlineMobile = window.matchMedia('(max-width:640px), (max-height:460px)');
function fit() {
  const vv = window.visualViewport;
  const vh = vv ? vv.height : window.innerHeight;
  if (MODE === 'inline') {
    if (!mqInlineMobile.matches) { R.panel.style.removeProperty('--cl-h'); return; }
    const docTop = R.panel.getBoundingClientRect().top + window.scrollY;
    R.panel.style.setProperty('--cl-h', Math.max(280, Math.round(vh - docTop - 8)) + 'px');
  } else if (isOpen) {
    if (mqCompact.matches) {
      R.sheet.style.height = Math.round(vh) + 'px';
      R.sheet.style.top = Math.round(vv ? vv.offsetTop : 0) + 'px';
    } else {
      R.sheet.style.height = Math.min(620, Math.round(vh - 32)) + 'px';
      R.sheet.style.top = '';
    }
  }
}
window.addEventListener('resize', fit);
window.addEventListener('load', fit);
window.addEventListener('orientationchange', fit);
if (window.visualViewport) window.visualViewport.addEventListener('resize', fit);
if (mqInlineMobile.addEventListener) mqInlineMobile.addEventListener('change', fit);

/* ---------- init ---------- */
function init() {
  const style = el('style');
  style.id = 'cipherline-style';
  style.textContent = cssText;
  document.head.appendChild(style);

  let root;
  if (MODE === 'inline') {
    const host = (TARGET && document.querySelector(TARGET)) || document.querySelector('[data-cipherline-target]') || document.body;
    root = mountInline(host);
  } else {
    root = mountLauncher();
  }

  R = {
    root,
    panel: root.querySelector('.cl-panel'),
    thread: root.querySelector('.cl-thread'),
    input: root.querySelector('.cl-input'),
    send: root.querySelector('.cl-send'),
    composer: root.querySelector('.cl-composer'),
    lang: root.querySelector('.cl-lang'),
    launch: root.querySelector('.cl-launch'),
    sheet: root.querySelector('.cl-sheet'),
    close: root.querySelector('.cl-close'),
    exit: root.querySelector('.cl-exit'),
    lock: root.querySelector('.cl-lock'),
    proof: root.querySelector('.cl-proof'),
  };

  root.querySelectorAll('.cl-org, .cl-org-inline').forEach((n) => { n.textContent = ORG; });
  freshThread();
  syncSend();

  R.input.addEventListener('input', syncSend);
  R.composer.addEventListener('submit', (e) => { e.preventDefault(); ask(R.input.value); });
  R.thread.addEventListener('click', (e) => {
    const c = e.target.closest && e.target.closest('.cl-chip');
    if (c) ask(c.textContent, c.dataset.en || c.textContent);
  });
  R.lang.addEventListener('click', () => { state.lang = state.lang === 'es' ? 'en' : 'es'; applyLang(); });
  if (R.launch) R.launch.addEventListener('click', openSheet);
  if (R.close) R.close.addEventListener('click', () => closeSheet(false));
  if (R.exit) R.exit.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); nuke(); });
  if (R.lock && R.proof) R.lock.addEventListener('click', () => {
    const open = R.proof.hidden;
    R.proof.hidden = !open;
    R.lock.setAttribute('aria-expanded', String(open));
    emit('proof', { open });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { nuke(); return; }
    if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName)) {
      if (MODE === 'launcher' && !isOpen) openSheet();
      e.preventDefault();
      R.input.focus();
    }
  });
  window.addEventListener('pageshow', (e) => { if (e.persisted) { R.input.value = ''; freshThread(); syncSend(); } });

  if (MODE === 'launcher') {
    fit();
  } else {
    fit();
    const proof = document.getElementById('proof');
    if (proof && window.matchMedia('(max-width: 980px)').matches) proof.open = false;
  }

  window.Cipherline = Object.assign(window.Cipherline || {}, {
    version: '0.2.0',
    mode: MODE,
    nuke,
    on,
    open: MODE === 'launcher' ? openSheet : () => {},
    close: MODE === 'launcher' ? () => closeSheet(false) : () => {},
    toggle: MODE === 'launcher' ? toggleSheet : () => {},
  });

  emit('ready', { mode: MODE });
  loadCorpus().catch((e) => emit('error', { message: e.message }));
  beginSession().catch(() => {});
}

init();
