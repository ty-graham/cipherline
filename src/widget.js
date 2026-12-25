import { encrypt, decrypt, newSessionKeys, isEncrypted, addressFromPublicKey, sealV4Request, verifyV4Receipt } from './e2ee.js';
import { ed25519 } from '@noble/curves/ed25519';
import { sha256 } from '@noble/hashes/sha256';
import cssText from './widget.css';

/* ---------- build-time constants (baked by build.mjs) ---------- */
const RELEASE_PUBKEY = __CL_RELEASE_PUBKEY__;
const KEY_ID = __CL_KEY_ID__;
const PINS = __CL_PINS__;
const hasPin = (m) => typeof m === 'string' && Object.prototype.hasOwnProperty.call(PINS, m);
const VERSION = __CL_VERSION__;
const MIN_RELEASE = __CL_MIN_RELEASE__;
const DEFAULT_MODEL = 'e2ee-glm-5-3-flash';

/* ---------- config (script tag data-* attributes) ---------- */
const SCRIPT = document.currentScript || document.querySelector('script[data-privatelantern],script[data-cipherline]');
const ATTRS = (SCRIPT && SCRIPT.dataset) || {};
const MODE = ATTRS.mode === 'inline' ? 'inline' : ATTRS.mode === 'frame' ? 'frame' : 'launcher';
const SLUG = ATTRS.slug || '';
const TARGET = ATTRS.target || '';
const LAUNCH_MODE = MODE === 'launcher' || MODE === 'frame';
const BASE = (() => {
  try { return new URL('/', SCRIPT.src).href; } catch { return new URL('/', location.href).href; }
})();
const api = (p) => BASE + p;
const apiUrl = (p) => new URL(api(p)); // URL object, not string: Brave iOS breaks string fetch() in opaque-origin sandboxes
const EMBED_TOKEN = (() => {
  try { const m = document.querySelector('meta[name="privatelantern-token"]') || document.querySelector('meta[name="cipherline-token"]'); return m ? String(m.content || '').trim() : ''; } catch { return ''; }
})();
const apiAuth = (p) => apiUrl(p + (EMBED_TOKEN ? (p.includes('?') ? '&' : '?') + 't=' + encodeURIComponent(EMBED_TOKEN) : ''));
const MODEL = ATTRS.model || DEFAULT_MODEL;

let ORG = ATTRS.org || 'Ask this site';
let LOCALE = ATTRS.locale || '';
let HOTLINE = ATTRS.hotline || '1-800-799-7233';
let EXIT_URL = ATTRS.exit || 'https://www.google.com/';
let profile = null;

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
  greeting: { en: 'Hi. Ask about shelter, hours, or what to bring. I answer from this site’s pages and labeled US guidance. Encrypted in this tab to a Venice enclave; Venice’s enclave stores no prompt and no response.', es: 'Hola. Pregunta por el refugio, el horario o qué llevar. Respondo con las páginas de este sitio y orientación general etiquetada de EE. UU. Cifrado en esta pestaña hacia un enclave de Venice; el enclave de Venice no guarda ni la pregunta ni la respuesta.' },
  trylabel: { en: 'Try asking', es: 'Prueba preguntar' },
  placeholder: { en: 'Ask a question…', es: 'Escribe tu pregunta…' },
  langnote: { en: 'Answering in English', es: 'Respondiendo en español' },
  langBtn: { en: 'Español', es: 'English' },
  langAria: { en: 'Switch to Spanish', es: 'Switch to English' },
  lockTitle: { en: 'End-to-end encrypted', es: 'Cifrado de extremo a extremo' },
  lockTxt: { en: 'Encrypted', es: 'Cifrado' },
  promise: { en: 'Encrypted in this tab to a Venice enclave. Venice’s enclave stores no prompt and no response. Exit wipes this chat.', es: 'Cifrado en esta pestaña hacia un enclave de Venice. El enclave de Venice no guarda ni la pregunta ni la respuesta. Salir borra esta conversación.' },
  launch: { en: 'Ask a question', es: 'Haz una pregunta' },
  exit: { en: 'Exit', es: 'Salir' },
  exitAria: { en: 'Quick exit. Clears this session and leaves the site.', es: 'Salida rápida. Borra esta sesión y sale del sitio.' },
  exitTitle: { en: 'Quick exit (Esc): clears this session and leaves the site', es: 'Salida rápida (Esc): borra esta sesión y sale del sitio' },
  close: { en: 'Close', es: 'Cerrar' },
  send: { en: 'Send question', es: 'Enviar pregunta' },
  sources: { en: 'Sources', es: 'Fuentes' },
  siteSources: { en: 'From this site', es: 'De este sitio' },
  generalSources: { en: 'General US guidance, not this site’s policy', es: 'Orientación general de EE. UU., no es política de este sitio' },
};

/* ---------- tiny DOM helpers ---------- */
const el = (tag, cls, txt) => { const n = document.createElement(tag); if (cls) n.className = cls; if (txt != null) n.textContent = txt; return n; };
const finePointer = () => window.matchMedia('(hover:hover) and (pointer:fine)').matches;
const biling = (n, pair) => { n.dataset.en = pair.en; n.dataset.es = pair.es; return n; };
// Runtime message in the interface language (for lines built after the UI is rendered).
const L = (en, es) => (state.lang === 'es' ? es : en);
const bytesToHex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const hexToBytes = (h) => Uint8Array.from((String(h).replace(/^0x/, '').match(/../g) || []), (x) => parseInt(x, 16));
const sha256Hex = (buf) => bytesToHex(sha256(new Uint8Array(buf)));
// Canonical JSON: keys sorted recursively, no spaces. Must match build.mjs and src/verify.js.
function canon(v) {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  }
  return JSON.stringify(v);
}

const LOCK_SVG = (w) => `<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="3" stroke="currentColor" stroke-width="2.2"/><path d="M8 10V7a4 4 0 0 1 8 0v3" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`;
const CHAT_SVG = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-4.6 3.6a.6.6 0 0 1-1-.5V16A2.5 2.5 0 0 1 4 13.5v-7Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="8.6" cy="10" r="1" fill="currentColor"/><circle cx="12" cy="10" r="1" fill="currentColor"/><circle cx="15.4" cy="10" r="1" fill="currentColor"/></svg>';
const SEND_SVG = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/* ---------- state ---------- */
const state = { corpus: [], idf: {}, avgdl: 0, lang: 'en', keys: null, modelPub: null, attest: null, v4: null, proto: 'v1', receipt: null, busy: false, asked: 0, bytes: 0, ctl: null, kb: null, manifest: null, session: 'idle', epoch: 0 };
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
  try { window.dispatchEvent(new CustomEvent('privatelantern:' + type, { detail })); } catch {}
  try { window.dispatchEvent(new CustomEvent('cipherline:' + type, { detail })); } catch {}
  // In iframe mode the loader relays these to the host window so host pages can still
  // render their own proof/status UI with plain privatelantern:* listeners. Sources stay
  // inside the frame: forwarding them would tell the host page what each question was about.
  if (MODE === 'frame' && type !== 'sources') { try { parent.postMessage({ source: 'privatelantern', type: 'event', name: type, detail }, '*'); } catch {} }
  if (R && (type === 'session' || type === 'status' || type === 'kb-error')) { try { updateProof(); } catch {} }
}

/* ---------- signed knowledge base (verify before indexing) ---------- */
async function fetchManifest() {
  const r = await fetch(apiUrl('manifest.json'), { cache: 'no-store' });
  if (!r.ok) throw new Error(`manifest http ${r.status}`);
  const m = await r.json();
  if (m.key_id !== KEY_ID) throw new Error(`unexpected key ${m.key_id}`);
  const { sig, ...unsigned } = m;
  if (!sig || !/^[0-9a-f]{128}$/i.test(sig)) throw new Error('manifest unsigned');
  const ok = ed25519.verify(hexToBytes(sig), new TextEncoder().encode(canon(unsigned)), hexToBytes(RELEASE_PUBKEY));
  if (!ok) throw new Error('manifest signature invalid');
  const pins = m.model_pins || {};
  if (canon(pins) !== canon(PINS)) throw new Error('model pin mismatch');
  m.__hash = sha256Hex(new TextEncoder().encode(canon(m)));
  // The manifest must be the tip of the signed hash chain, and never older than the
  // release floor baked into this widget build.
  let chain;
  try { chain = await (await fetch(apiUrl('chain.json'), { cache: 'no-store' })).json(); } catch { throw new Error('release chain unavailable'); }
  const rels = chain && Array.isArray(chain.releases) ? chain.releases : [];
  if (chain.tip !== m.__hash) throw new Error('manifest is not the current release tip');
  if (rels.length !== m.release) throw new Error('release chain length mismatch');
  for (let i = 0; i < rels.length; i++) {
    const r = rels[i];
    if (!r || r.release !== i + 1 || typeof r.hash !== 'string') throw new Error('malformed release chain');
    if (i === 0 ? r.prev !== null : r.prev !== rels[i - 1].hash) throw new Error('broken release chain');
  }
  if (!rels.length || rels[rels.length - 1].hash !== m.__hash || (m.prev || null) !== (rels.length > 1 ? rels[rels.length - 2].hash : null)) throw new Error('manifest does not match the chain tip');
  if (!Number.isInteger(m.release) || m.release < MIN_RELEASE) throw new Error(`release ${m.release} is older than this build's floor r${MIN_RELEASE}`);
  return m;
}
async function fetchVerified(path, wantSha) {
  const r = await fetch(apiUrl(path));
  if (!r.ok) throw new Error(`${path} http ${r.status}`);
  const buf = await r.arrayBuffer();
  const got = sha256Hex(buf);
  if (wantSha && got !== wantSha) throw new Error(`hash mismatch: ${path}`);
  return { text: new TextDecoder().decode(buf), sha: got };
}

async function loadKnowledge() {
  if (!SLUG) throw new Error('no profile slug');
  const manifest = await fetchManifest();
  const profSha = manifest.profiles && manifest.profiles[SLUG];
  if (!profSha) throw new Error('profile not in manifest');
  const prof = await fetchVerified(`profiles/${SLUG}.json`, profSha);
  profile = JSON.parse(prof.text);
  ORG = ATTRS.org || profile.name || ORG;
  LOCALE = ATTRS.locale || profile.locale || '';
  HOTLINE = ATTRS.hotline || profile.hotline || HOTLINE;
  EXIT_URL = ATTRS.exit || profile.exit_url || EXIT_URL;
  if (Array.isArray(profile.starters) && profile.starters.length && !ATTRS.starters) {
    STARTERS = profile.starters.map((s) => ({ en: String(s.en || ''), es: String(s.es || s.en || '') }));
  }
  const wanted = ['national', ...(profile.datasets || [])];
  const byId = Object.fromEntries(manifest.datasets.map((d) => [d.id, d]));
  const loaded = await Promise.all(wanted.map(async (id) => {
    const meta = byId[id];
    if (!meta) throw new Error(`dataset ${id} missing from manifest`);
    const got = await fetchVerified(meta.path.slice(1), meta.sha256);
    const blob = JSON.parse(got.text);
    const entries = Array.isArray(blob) ? blob : blob.entries;
    if (!Array.isArray(entries)) throw new Error(`dataset ${id} malformed`);
    if (entries.length !== meta.entries) throw new Error(`dataset ${id} entry count mismatch`);
    return { id, meta, entries };
  }));
  let siteCount = 0, baseCount = 0, stateCount = 0;
  const corpus = [];
  for (const { id, entries } of loaded) {
    const scope = id === 'national' ? 'base' : id.startsWith('state:') ? 'state' : 'site';
    if (scope === 'site') siteCount += entries.length;
    else if (scope === 'state') stateCount += entries.length;
    else baseCount += entries.length;
    entries.forEach((c) => corpus.push({ ...c, scope }));
  }
  // stable order: site, state, base (tier weights in search shape totals)
  state.corpus = [...corpus.filter((c) => c.scope === 'site'), ...corpus.filter((c) => c.scope === 'state'), ...corpus.filter((c) => c.scope === 'base')];
  const df = {}; let total = 0;
  state.corpus.forEach((c) => {
    c.toks = tok(c.x + ' ' + c.t + ' ' + (c.k || ''));
    total += c.toks.length;
    new Set(c.toks).forEach((t) => { df[t] = (df[t] || 0) + 1; });
  });
  state.avgdl = total / Math.max(1, state.corpus.length);
  const N = state.corpus.length;
  state.idf = {};
  Object.keys(df).forEach((t) => { state.idf[t] = Math.log(1 + (N - df[t] + 0.5) / (df[t] + 0.5)); });
  state.manifest = manifest;
  state.kb = { ok: true, release: manifest.release, built_at: manifest.built_at, hash: manifest.__hash, datasets: loaded.map((l) => l.id), site: siteCount, base: baseCount, state: stateCount };
  emit('status', { site: siteCount, base: baseCount, state: stateCount, release: manifest.release, built_at: manifest.built_at, kb: manifest.__hash.slice(0, 12) });
  return manifest;
}

/* ---------- retrieval (stays in the tab) ---------- */
const STOP = new Set('a an and are as at be by for from has have how in is it its of on or that the to was what when where which who why with you your we our do does did can could should would will como para por con sin mis mi tu su sus los las el la un una y o si lo le se me te nos es son esta este esto tengo hay al del de necesito'.split(' '));
const oraclePhrase = (s, max = 4) => [...new Set(tok(s))].filter((t) => t.length > 2).slice(0, max).join(' ');
const tok = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z0-9][a-z0-9'-]{1,}/g)?.filter((t) => !STOP.has(t)) || [];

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

  sleep: ['shelter', 'housing', 'emergency', 'tonight'], pack: ['bring', 'bag', 'documents', 'clothes'], packing: ['bring', 'bag'], clothes: ['clothes', 'bring'],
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
    qset.forEach((t) => { if (titleToks.has(t)) s += 1.6; });
    if (c.scope === 'site') s *= 1.18;
    else if (c.scope === 'state') s *= 1.08;
    c.matched = matched;
    return { c, s };
  });
  return scored.sort((a, b2) => b2.s - a.s).slice(0, k).filter((x) => x.s > 2.4 && x.c.matched >= 1);
}

/* ---------- answer sources ---------- */
function resolveSourceUrl(u) {
  const raw = String(u || '');
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('org/')) { try { return new URL(raw, BASE).href; } catch { return raw; } }
  try { return new URL(raw, (profile && profile.site_url) || BASE).href; } catch { return raw; }
}
function sourceItems(hits, max = 5) {
  const seen = new Set(), local = [], gen = [];
  for (const h of hits) {
    const url = resolveSourceUrl(h.c.u);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const item = {
      title: h.c.scope === 'base' ? `${h.c.t} · ${h.c.s}` : h.c.t.replace(/ [\u2014|-] .*$/, ''),
      url, scope: h.c.scope, s: h.s || 0,
    };
    (h.c.scope === 'base' ? gen : local).push(item);
  }
  local.sort((a, b) => b.s - a.s); gen.sort((a, b) => b.s - a.s);
  return [...local, ...gen].slice(0, max);
}
function prettyUrl(u) {
  // Show a readable host/path instead of a link: opening a tab would put the org's
  // page in browser history, which is the record the widget promises not to leave.
  const raw = String(u || '');
  try {
    const x = new URL(raw);
    const p = x.pathname === '/' ? '' : x.pathname.replace(/\/$/, '');
    return (x.host.replace(/^www\./, '') + p).slice(0, 96);
  } catch { return raw.replace(/^https?:\/\//i, '').slice(0, 96); }
}
function addSources(body, items) {
  if (!items.length) return;
  const box = el('div', 'cl-srcbox');
  const lab = el('span', 'cl-srclabel');
  biling(lab, S.sources);
  box.append(lab);
  const groups = [
    { base: false, label: S.siteSources },
    { base: true, label: S.generalSources },
  ];
  let n = 0;
  for (const g of groups) {
    const its = items.filter((it) => (it.scope === 'base') === g.base);
    if (!its.length) continue;
    const gl = el('span', 'cl-srcgroup');
    biling(gl, g.label);
    box.append(gl);
    for (const it of its) {
      n += 1;
      const row = el('div', 'cl-srcrow');
      row.append(el('span', 'cl-src', `${n}. ${it.title}`), el('span', 'cl-srcurl', prettyUrl(it.url)));
      box.append(row);
    }
  }
  body.append(box);
  applyLang();
}

/* ---------- encryption session ---------- */
const ATTEST_CACHE = 'cl_attest';
const ATTEST_CACHE_V4 = 'cl_attest_v4';
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const randHex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((x) => x.toString(16).padStart(2, '0')).join('');
function cachedAttest() {
  try {
    const v = JSON.parse(sessionStorage.getItem(ATTEST_CACHE) || 'null');
    if (!v || !(v.exp > Date.now()) || !attestShape(v.a)) return null;
    // The cached blob's own nonce must still match its reportData.
    const echo = String(v.a.request_nonce || v.a.nonce || '').toLowerCase();
    const rd = String((v.a.server_verification && v.a.server_verification.tdx && v.a.server_verification.tdx.reportData) || '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(echo) || rd.slice(64, 128) !== echo) return null;
    return v.a;
  } catch {}
  return null;
}
function saveAttest(a) {
  try { sessionStorage.setItem(ATTEST_CACHE, JSON.stringify({ a, exp: Date.now() + 10 * 60 * 1000 })); } catch {}
}
// Server-reported checks must all pass, then the tab re-derives the signer:
// reportData = 20-byte address | 12 zero bytes | 32-byte client nonce.
function attestShape(j) {
  if (!j || j.verified !== true) return false;
  if (j.model !== MODEL) return false;
  const sv = j.server_verification && j.server_verification.tdx;
  if (!sv) return false;
  if (sv.valid !== true || sv.signatureValid !== true || sv.certificateChainValid !== true || sv.rootCaPinned !== true || sv.attestationKeyMatch !== true) return false;
  const pub = String(j.signing_public_key || j.signing_key || '').replace(/^0x/, '');
  if (!/^[0-9a-fA-F]{130}$/.test(pub)) return false;
  const derived = addressFromPublicKey('0x' + pub).toLowerCase();
  const addr = ('0x' + String(j.signing_address || '').toLowerCase().replace(/^0x/, ''));
  if (!derived || derived !== addr) return false;
  const pin = String(PINS[MODEL] || '').toLowerCase();
  if (!pin || derived !== pin) return false;
  const rd = String((sv && sv.reportData) || '').toLowerCase();
  if (!/^[0-9a-f]{128}$/.test(rd)) return false;
  if (rd.slice(0, 40) !== derived.slice(2)) return false;
  if (!/^0{24}$/.test(rd.slice(40, 64))) return false;
  return true;
}
function attestBound(j, nonce) {
  if (!attestShape(j)) return false;
  const n = String(nonce || '').toLowerCase();
  const echo = String(j.request_nonce || j.nonce || '').toLowerCase();
  if (!n || echo !== n) return false;
  const rd = String((j.server_verification && j.server_verification.tdx && j.server_verification.tdx.reportData) || '').toLowerCase();
  return rd.slice(64, 128) === n;
}

/* near-v4 attestation: envelope verified by the relay, protocol and model match, the model
   signer re-derives to the pinned address, and both the model and gateway attestations are
   bound to this tab's fresh nonce (gateway report_data = signer | zeros | nonce). The Intel
   quote flags stay relay-reported, exactly as in v1. */
function attestShapeV4(a, nonce, m = MODEL) {
  if (!a || a.verified !== true || a.protocol !== 'near-v4') return false;
  if (a.model !== m || !hasPin(m)) return false;
  const n = String(a.nonce || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(n)) return false;
  if (nonce && n !== String(nonce).toLowerCase()) return false;
  if (String(a.nonce_source || 'client') !== 'client') return false;
  const pub = String(a.signing_public_key || '').replace(/^0x/, '');
  if (!/^[0-9a-fA-F]{128}$/.test(pub)) return false;
  const derived = addressFromPublicKey('0x' + pub).toLowerCase();
  const addr = '0x' + String(a.signing_address || '').toLowerCase().replace(/^0x/, '');
  if (!derived || derived !== addr) return false;
  if (!hasPin(m)) return false;
  const pin = String(PINS[m] || '').toLowerCase();
  if (!pin || derived !== pin) return false;
  const gw = a.gateway_attestation || {};
  const gws = '0x' + String(gw.signing_address || '').toLowerCase().replace(/^0x/, '');
  const rd = String(gw.report_data || '').toLowerCase();
  if (!/^[0-9a-f]{128}$/.test(rd)) return false;
  if (rd.slice(0, 40) !== gws.slice(2)) return false;
  if (!/^0{24}$/.test(rd.slice(40, 64))) return false;
  if (rd.slice(64, 128) !== n) return false;
  const models = Array.isArray(a.model_attestations) ? a.model_attestations : [];
  if (!models.some((m) => m && '0x' + String(m.signing_address || '').toLowerCase().replace(/^0x/, '') === addr && String(m.signing_public_key || '').replace(/^0x/, '') === pub)) return false;
  const sv = a.server_verification || {};
  const svm = sv.model || {}, svg = sv.gateway || {};
  if (sv.protocol !== 'near-v4') return false;
  if (!(sv.tdx && sv.tdx.valid === true)) return false;
  if (svm.verified !== true || svg.verified !== true) return false;
  if (!(svm.hardware && svm.hardware.status === 'pass' && svm.hardware.tcb_status === 'UpToDate')) return false;
  if (svm.gpu_evidence !== 'verified') return false;
  if (!(svg.hardware && svg.hardware.status === 'pass')) return false;
  if ('0x' + String(svm.signing_address || '').toLowerCase().replace(/^0x/, '') !== addr) return false;
  if ('0x' + String(svg.signing_address || '').toLowerCase().replace(/^0x/, '') !== gws) return false;
  return true;
}
function compactV4(a) {
  return {
    protocol: 'near-v4', model: a.model, model_name: a.model_name || '', upstream_model: a.upstream_model,
    signing_address: a.signing_address, signing_public_key: a.signing_public_key, signing_algo: a.signing_algo || 'ecdsa',
    nonce: String(a.nonce || '').toLowerCase(), gateway_address: a.gateway_attestation.signing_address,
    verified_at: (a.server_verification && a.server_verification.verifiedAt) || '',
  };
}
// A cached near-v4 attestation is the compact copy; re-check its bindings and the pin on every read.
function compactOkV4(a, m = MODEL) {
  if (!a || a.protocol !== 'near-v4' || a.model !== m || !hasPin(m)) return false;
  if (!/^[0-9a-f]{64}$/.test(String(a.nonce || ''))) return false;
  const pub = String(a.signing_public_key || '').replace(/^0x/, '');
  if (!/^[0-9a-fA-F]{128}$/.test(pub)) return false;
  const derived = addressFromPublicKey('0x' + pub).toLowerCase();
  const addrx = '0x' + String(a.signing_address || '').toLowerCase().replace(/^0x/, '');
  const pin = String(PINS[m] || '').toLowerCase();
  if (!derived || derived !== addrx || derived !== pin) return false;
  if (!/^0x[0-9a-f]{40}$/.test(String(a.gateway_address || '').toLowerCase())) return false;
  if (typeof a.upstream_model !== 'string' || !a.upstream_model) return false;
  return true;
}
function cachedAttestV4(m = MODEL) {
  try {
    const v = JSON.parse(sessionStorage.getItem(ATTEST_CACHE_V4) || 'null');
    if (!v || !(v.exp > Date.now()) || !compactOkV4(v.a, m)) return null;
    return v.a;
  } catch {}
  return null;
}
function saveAttestV4(a) {
  try { sessionStorage.setItem(ATTEST_CACHE_V4, JSON.stringify({ a, exp: Date.now() + 10 * 60 * 1000 })); } catch {}
}
async function attestV1(epoch) {
  let a = cachedAttest();
  const delays = [0, 1000, 3000, 6000, 10000];
  for (let attempt = 0; !a && attempt < delays.length; attempt++) {
    if (state.epoch !== epoch) return null;
    if (delays[attempt]) await sleep(delays[attempt]);
    if (state.epoch !== epoch) return null;
    const nonce = randHex(32);
    try {
      const r = await fetch(apiAuth(`api/attest?nonce=${nonce}`), { cache: 'no-store' });
      if (state.epoch !== epoch) return null;
      if (r.status === 429) continue; // Venice rate limit: back off and try the next slot
      const j = await r.json();
      if (state.epoch !== epoch) return null;
      if (attestBound(j, nonce)) { a = j; saveAttest(a); break; }
    } catch {}
  }
  return a;
}
async function attestV4(epoch, m = MODEL) {
  let a = cachedAttestV4(m);
  const delays = [0, 1000, 3000, 6000, 10000];
  for (let attempt = 0; !a && attempt < delays.length; attempt++) {
    if (state.epoch !== epoch) return null;
    if (delays[attempt]) await sleep(delays[attempt]);
    if (state.epoch !== epoch) return null;
    const nonce = randHex(32);
    try {
      const r = await fetch(apiAuth(`api/attest?proto=near-v4&nonce=${nonce}&model=${encodeURIComponent(m)}`), { cache: 'no-store' });
      if (state.epoch !== epoch) return null;
      if (r.status === 429) continue;
      if (r.status === 400) {
        const t = await r.text().catch(() => '');
        if (/near-v4/i.test(t)) return { unsupported: true }; // model does not advertise near-v4: use v1
        continue;
      }
      if (!r.ok) continue; // 502 fail-closed: keep retrying near-v4, never silently downgrade
      const j = await r.json();
      if (state.epoch !== epoch) return null;
      if (attestShapeV4(j, nonce, m)) { a = compactV4(j); saveAttestV4(a); break; }
    } catch {}
  }
  return a ? { attest: a } : null;
}
let v4Model = MODEL; // near-v4 model for this session (pinned; may be a failover candidate)
let v4DownUntil = 0; // in-memory: after every pinned near-v4 model failed, retry them after this
const v4Failed = new Set(); // models whose near-v4 route failed in this session (cleared on wipe)
let v4CanFailover = false; // another pinned near-v4 model is still eligible this session
// Candidate order from the relay (its healthy models first), restricted to our pinned models.
// Pinned models the relay does not list are appended, so a relay outage cannot strand the tab.
async function v4Candidates() {
  const list = [];
  const push = (m, healthy) => {
    if (hasPin(m) && !list.some((e) => e.model === m)) list.push({ model: m, nearV4: healthy !== false });
  };
  try {
    const r = await fetch(apiAuth('api/proto'), { cache: 'no-store' });
    if (r.ok) {
      const j = await r.json();
      const c = Array.isArray(j && j.candidates) ? j.candidates : (j && j.model ? [{ model: j.model, nearV4: j.nearV4 !== false }] : []);
      for (const e of c) push(e && e.model, e && e.nearV4);
    }
  } catch {}
  push(MODEL, true);
  for (const m of Object.keys(PINS)) push(m, true);
  // Stable sort: models the relay marks healthy first, relay order otherwise.
  list.sort((a, b) => Number(b.nearV4) - Number(a.nearV4));
  return list;
}
// Attest the first pinned candidate that answers near-v4. Returns { model, attest } or null.
async function beginV4(epoch, skip) {
  const list = await v4Candidates();
  const elig = (m) => !v4Failed.has(m) && !(skip && skip.has(m));
  for (const c of list) {
    if (!elig(c.model)) continue;
    const pick = (a) => { v4CanFailover = list.some((o) => o.model !== c.model && elig(o.model)); return { model: c.model, attest: a }; };
    const cached = cachedAttestV4(c.model);
    if (cached) return pick(cached);
    const r = await attestV4(epoch, c.model);
    if (state.epoch !== epoch) return null; // chat was wiped/closed while verifying
    if (r && r.attest) return pick(r.attest);
    if (r && r.unsupported) v4Failed.add(c.model);
  }
  v4CanFailover = false;
  return null;
}
function sessionVerified(proto, a, m) {
  state.proto = proto;
  state.attest = a;
  state.v4 = proto === 'near-v4' ? a : null;
  v4Model = proto === 'near-v4' ? m : MODEL;
  state.modelPub = proto === 'near-v4' ? a.signing_public_key : (a.signing_public_key || a.signing_key);
  state.session = 'verified';
  state.receipt = null;
  emit('session', {
    state: 'verified',
    proto,
    keyfp: state.keys.publicKeyHex.slice(2, 10).toUpperCase(),
    address: a.signing_address || '',
    model: a.model || a.model_name || '',
    kb: state.kb ? { release: state.kb.release, hash: state.kb.hash } : null,
  });
  updateProof();
}
async function startSession() {
  const epoch = state.epoch;
  if (state.epoch !== epoch) return;
  state.keys = newSessionKeys();
  try { updateProof(); } catch {}
  let proto = null, a = null, m = null;
  if (!(Date.now() < v4DownUntil)) {
    const r = await beginV4(epoch);
    if (state.epoch !== epoch) return; // chat was wiped/closed while verifying
    if (r) { proto = 'near-v4'; a = r.attest; m = r.model; }
  }
  if (!proto) {
    // No pinned near-v4 model is answering: legacy v1 for now. The next question retries
    // near-v4 after a short backoff instead of pinning the session to v1.
    v4DownUntil = Date.now() + 60 * 1000;
    proto = 'v1';
    a = await attestV1(epoch);
  }
  if (state.epoch !== epoch) return;
  if (!a) throw new Error('secure enclave check is busy. Try again.');
  if (proto === 'near-v4') v4DownUntil = 0;
  sessionVerified(proto, a, m);
  fetch(apiAuth('api/session'), { method: 'POST' }).catch(() => {});
}
let sessionPending = null;
function beginSession() {
  if (!sessionPending) {
    const epoch = state.epoch;
    state.session = 'verifying';
    emit('session', { state: 'verifying' });
    const p = Promise.resolve().then(startSession)
      .catch((e) => { if (state.epoch === epoch) { state.session = 'error'; emit('session', { state: 'error', message: e.message }); } throw e; })
      .finally(() => { if (sessionPending === p) sessionPending = null; });
    sessionPending = p;
    p.catch(() => {});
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
- Language: the interface is in ${lang === 'es' ? 'Spanish' : 'English'}. Always answer in ${lang === 'es' ? 'Spanish (neutral Latin American), even when the question or the CONTEXT passages are in English. Keep phone numbers as digits.' : 'English at a 6th-grade reading level, even when the question or the CONTEXT passages are in Spanish.'}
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
  if (!state.kb || !state.kb.ok) return;
  const epoch = state.epoch;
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
  // National oracle: a few keywords go to a separate read-only worker that holds reviewed
  // national guidance. It never receives the question, the conversation or any key.
  if (profile && profile.oracle) {
    try {
      const phrase = oraclePhrase(searchQ || q);
      if (phrase) {
        const r = await fetch(apiAuth('api/oracle?q=' + encodeURIComponent(phrase) + '&k=3'), { cache: 'no-store' });
        if (r.ok) {
          const j = await r.json();
          const got = (j.hits || []).slice(0, 2);
          const seen = new Set(hits.map((h) => h.c.u));
          for (const e of got) {
            if (e && e.u && !seen.has(e.u)) { hits.push({ c: { ...e, scope: 'base' }, s: 0 }); seen.add(e.u); }
          }
          if (state.epoch !== epoch) return;
          emit('oracle', { phrase, n: got.length, version: j.version || '', built_at: j.built_at || '' });
        }
      }
    } catch {}
  }
  const srcItems = sourceItems(hits, 5);
  emit('sources', srcItems.map((h, i) => ({ n: i + 1, title: h.title, url: h.url, scope: h.scope })));
  const body = bubble('bot');
  body.innerHTML = '<span class="cl-dots"><i></i><i></i><i></i></span>';

  if (!state.modelPub) {
    try { await beginSession(); }
    catch (e) {
      if (state.epoch !== epoch) return;
      body.textContent = L(`Couldn't verify the secure enclave. Ask again in a moment, or call ${HOTLINE}.`, `No se pudo verificar el enclave seguro. Inténtalo de nuevo en un momento o llama al ${HOTLINE}.`);
      state.busy = false; syncSend(); return;
    }
  }
  if (state.epoch !== epoch) return;

  if (!hits.length) {
    body.textContent = L(`That one isn't covered here yet. Call the 24-hour line at ${HOTLINE} and an advocate will answer.`, `Eso todavía no está cubierto aquí. Llama a la línea de 24 horas al ${HOTLINE} y te responderá una persona defensora.`);
    state.busy = false; syncSend(); return;
  }

  const context = hits.map((h, i) => {
    const tag = h.c.scope === 'base' ? `General · ${h.c.s}` : 'This site';
    return `[${i + 1}] (${tag} · ${h.c.t}) ${h.c.x}`;
  }).join('\n\n');
  const messages = [
    { role: 'system', content: SYSTEM(state.lang) },
    { role: 'user', content: `CONTEXT:\n${context}\n\nQUESTION: ${q}\n\nAnswer in ${state.lang === 'es' ? 'Spanish (neutral Latin American)' : 'English'}.` },
  ];
  body.textContent = '';
  try {
    // A session that fell back to legacy v1 gets another chance at near-v4 once the short
    // backoff has passed, so the tab does not stay on the legacy path for the whole session.
    if (state.proto !== 'near-v4' && Date.now() >= v4DownUntil && state.epoch === epoch) {
      v4Failed.clear();
      const up = await beginV4(epoch);
      if (state.epoch !== epoch) return;
      if (up) { state.keys = state.keys || newSessionKeys(); sessionVerified('near-v4', up.attest, up.model); }
      else v4DownUntil = Date.now() + 60 * 1000;
    }
    for (;;) {
      if (state.proto !== 'near-v4') {
        const acc = await turnV1({ epoch, body, messages, srcItems });
        if (acc === null || state.epoch !== epoch) return;
        break;
      }
      try {
        const out = await turnV4({ epoch, body, messages });
        if (out.aborted || state.epoch !== epoch) return;
        if (out.text) { linkifyPhones(body, out.text); addSources(body, srcItems.slice(0, 3)); }
        break;
      } catch (e) {
        if (e.name === 'AbortError') break;
        if (!e.fallback || state.epoch !== epoch) throw e;
        // This model's near-v4 route failed before any bytes (overload or upstream error):
        // try the next pinned near-v4 model before falling back to legacy v1.
        v4Failed.add(v4Model);
        state.v4 = null; state.attest = null; state.modelPub = null; state.session = 'idle'; state.proto = 'v1';
        try { sessionStorage.removeItem(ATTEST_CACHE_V4); } catch {}
        const up = await beginV4(epoch, v4Failed);
        if (state.epoch !== epoch) return;
        body.textContent = '';
        if (up) { state.keys = state.keys || newSessionKeys(); sessionVerified('near-v4', up.attest, up.model); continue; }
        // No pinned near-v4 model is answering: legacy v1 for this turn, retry near-v4 on a
        // later question after the backoff instead of pinning the session to v1.
        v4DownUntil = Date.now() + 60 * 1000;
        try { await beginSession(); }
        catch { if (state.epoch === epoch) body.textContent = failureText(new Error('attest')); break; }
        if (state.epoch !== epoch) return;
        body.textContent = '';
        const acc = await turnV1({ epoch, body, messages, srcItems });
        if (acc === null || state.epoch !== epoch) return;
        break;
      }
    }
  } catch (e) {
    if (e.name !== 'AbortError') { console.error(e); body.textContent = failureText(e); }
  }
  if (state.epoch !== epoch) return; // chat was closed/wiped while the answer streamed
  state.ctl = null;
  emit('bytes', state.bytes);
  state.busy = false; syncSend();
  if (finePointer()) R.input.focus();
}

function failureText(e) {
  if (e && e.message === 'busy') return L(`The assistant is busy right now. Ask again in a minute, or call ${HOTLINE}.`, `El asistente está ocupado ahora. Pregunta de nuevo en un minuto o llama al ${HOTLINE}.`);
  if (e && (e.sealed || e.message === 'unencrypted answer')) return L(`The answer didn’t come back sealed. Ask again in a moment, or call ${HOTLINE}.`, `La respuesta no llegó cifrada. Pregunta de nuevo en un momento o llama al ${HOTLINE}.`);
  return L(`Couldn't reach the model. Ask again in a moment, or call ${HOTLINE}.`, `No se pudo conectar con el modelo. Pregunta de nuevo en un momento o llama al ${HOTLINE}.`);
}

/* ---------- legacy v1 turn: per-field encryption ---------- */
async function turnV1({ epoch, body, messages, srcItems }) {
  const payload = messages.map((m) => ({ role: m.role, content: encrypt(m.content, state.modelPub) }));
  state.ctl = new AbortController();
  let r, attempt = 0;
  for (;;) {
    r = await fetch(apiAuth('api/ask'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: payload, clientPub: state.keys.publicKeyHex, modelPub: state.modelPub }),
      signal: state.ctl.signal,
    });
    if (r.ok) break;
    if (r.status === 429 && attempt === 0) {
      const wait = Number(r.headers.get('retry-after')) || 4;
      if (wait <= 20) {
        body.textContent = L(`Busy right now. Trying again in ${Math.ceil(wait)}s.`, `Está ocupado ahora. Reintentando en ${Math.ceil(wait)} s.`);
        await new Promise((res) => setTimeout(res, wait * 1000 + 200));
        body.textContent = '';
        attempt++;
        continue;
      }
    }
    throw new Error(r.status === 429 ? 'busy' : `upstream ${r.status}`);
  }
  let acc = '';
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
      if (state.epoch !== epoch) return null;
      if (!line.startsWith('data: ') || line.includes('[DONE]')) continue;
      let chunk;
      try { chunk = JSON.parse(line.slice(6)); } catch { continue; }
      const raw = chunk.choices?.[0]?.delta?.content;
      if (!raw) continue;
      state.bytes += raw.length / 2;
      if (!isEncrypted(raw)) throw new Error('unencrypted answer');
      acc += decrypt(raw, state.keys.privateKey);
      body.textContent = acc;
      scrollEnd();
    }
  }
  if (acc) { linkifyPhones(body, acc); addSources(body, srcItems.slice(0, 3)); }
  return acc;
}

/* ---------- near-v4 turn: sealed envelope, authenticated stream, byte-bound receipt ---------- */
async function turnV4({ epoch, body, messages }) {
  const inner = {
    model: '',
    messages,
    // Ceiling on visible answer + reasoning tokens. Venice's E2EE guidance is to carry this field
    // inside the sealed inner body (the outer envelope is only model, stream, encrypted_request).
    // Measured on the real prompts: typical questions use 105-383, the hardest regular ones 263-746;
    // 1500 leaves about 2x headroom so a long-thinking answer is never cut off or returned blank.
    max_tokens: 1500,
    stream: true,
    stream_options: { include_usage: true },
  };
  let sealed = null;
  let rawRequest = null;
  let r = null;
  let attempt = 0;
  for (;;) {
    if (state.epoch !== epoch) return { aborted: true };
    inner.model = state.v4.upstream_model;
    state.keys = newSessionKeys(); // fresh ephemeral key for every attempt; ciphertext is never reused
    sealed = sealV4Request(inner, state.v4.signing_public_key);
    rawRequest = new TextEncoder().encode(JSON.stringify(sealed.envelope));
    state.ctl = new AbortController();
    try {
      r = await fetch(apiAuth('api/ask?model=' + encodeURIComponent(state.v4.model)), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-pl-e2ee-version': 'near-v4',
          'x-pl-signing-algo': 'ecdsa',
          'x-pl-client-pub-key': sealed.clientPubKeyHex,
          'x-pl-model-pub-key': state.v4.signing_public_key,
        },
        body: rawRequest,
        signal: state.ctl.signal,
      });
    } catch (e) {
      if (e.name === 'AbortError') return { aborted: true };
      throw Object.assign(new Error('reach'), { fallback: attempt === 0 });
    }
    if (r.status === 421 && attempt < 2) {
      // The enclave rotated its key: evict the attestation for THIS model, re-attest it, re-seal
      // with a fresh key, retry. If it cannot be re-attested, fail over like any other outage.
      const curModel = state.v4 ? state.v4.model : v4Model;
      try { sessionStorage.removeItem(ATTEST_CACHE_V4); } catch {}
      state.v4 = null; state.modelPub = null; state.session = 'idle'; updateProof();
      const fresh = await attestV4(epoch, curModel);
      if (state.epoch !== epoch) return { aborted: true };
      if (!fresh || !fresh.attest) throw Object.assign(new Error('attest'), { fallback: true });
      state.v4 = fresh.attest; state.attest = fresh.attest; v4Model = curModel;
      state.modelPub = fresh.attest.signing_public_key; state.session = 'verified'; updateProof();
      attempt++;
      continue;
    }
    if (r.status === 429) {
      const wait = Number(r.headers.get('retry-after')) || 4;
      // Retry the same model only when it is the last pinned option; otherwise fail over to
      // the other pinned near-v4 model at once instead of waiting out the rate limit.
      if (attempt === 0 && wait <= 20 && !v4CanFailover) {
        body.textContent = L(`Busy right now. Trying again in ${Math.ceil(wait)}s.`, `Está ocupado ahora. Reintentando en ${Math.ceil(wait)} s.`);
        const until = Date.now() + wait * 1000 + 200;
        while (Date.now() < until) { if (state.epoch !== epoch) return { aborted: true }; await new Promise((res) => setTimeout(res, 250)); }
        body.textContent = '';
        attempt++;
        continue;
      }
      throw Object.assign(new Error('busy'), { fallback: true });
    }
    if (!r.ok) {
      const err = new Error(r.status === 429 ? 'busy' : `upstream ${r.status}`);
      if (attempt === 0 && (r.status === 429 || r.status >= 500)) err.fallback = true;
      throw err;
    }
    break;
  }

  let acc = '';
  let completionId = null;
  const rawChunks = [];
  const reader = r.body.getReader();
  const dec2 = new TextDecoder();
  let buf = '';
  const sealedErr = (msg) => Object.assign(new Error(msg || 'sealed stream'), { sealed: true });
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (state.epoch !== epoch) { try { reader.cancel(); } catch {} return { aborted: true }; }
    if (value && value.length) rawChunks.push(value);
    buf += dec2.decode(value, { stream: true });
    for (;;) {
      const m = buf.match(/\r?\n\r?\n/);
      if (!m) break;
      const record = buf.slice(0, m.index);
      buf = buf.slice(m.index + m[0].length);
      let payloads;
      try {
        state.bytes += record.length / 2;
        payloads = sealed.reader.pushSseRecord(record);
      } catch (e) { throw sealedErr(); }
      for (const p of payloads) {
        if (typeof p.id === 'string' && p.id) completionId = p.id;
        const d = p.choices && p.choices[0] && p.choices[0].delta;
        if (d && typeof d.content === 'string' && d.content) {
          acc += d.content;
          body.textContent = acc;
          scrollEnd();
        }
      }
    }
  }
  if (state.epoch !== epoch) return { aborted: true };
  try { sealed.reader.finish(); } catch (e) { throw sealedErr(); }
  if (buf.trim()) throw sealedErr();

  // Byte-bound receipt: the attested enclave signs sha256(request bytes):sha256(response bytes).
  if (completionId) {
    state.receipt = { state: 'verifying' };
    try { updateProof(); } catch {}
    try {
      const rr = await fetch(apiAuth('api/receipt?request_id=' + encodeURIComponent(completionId) + '&model=' + encodeURIComponent(state.v4.model)), { cache: 'no-store' });
      if (rr.ok) {
        const receipt = await rr.json();
        const raw = new Uint8Array(rawChunks.reduce((n, c) => n + c.length, 0));
        let o = 0;
        for (const c of rawChunks) { raw.set(c, o); o += c.length; }
        const v = verifyV4Receipt({
          receipt, requestBytes: rawRequest, responseBytes: raw, canonicalModel: inner.model,
          modelSigner: state.v4.signing_address, gatewaySigner: state.v4.gateway_address,
        });
        state.receipt = v.ok ? { state: 'verified', kind: v.kind, signer: v.signer } : { state: 'failed', reason: v.reason };
      } else {
        state.receipt = { state: 'failed', reason: 'receipt http ' + rr.status };
      }
    } catch {
      state.receipt = { state: 'failed', reason: 'receipt unavailable' };
    }
    emit('receipt', state.receipt);
    try { updateProof(); } catch {}
  }
  return { text: acc };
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

function syncSend() {
  if (!R || !R.send) return;
  R.send.disabled = state.busy || !R.input.value.trim() || !state.kb || !state.kb.ok;
}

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
  try { sessionStorage.removeItem(ATTEST_CACHE_V4); } catch {}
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
let exited = false;
function wipeChat() {
  // Erase everything the conversation held: stream, transcript, keys, attestation cache.
  // The signed knowledge base is public and stays loaded, so the widget can be reused.
  state.epoch++;
  try { if (state.ctl) state.ctl.abort(); } catch {}
  clearStorage();
  sessionPending = null;
  state.keys = null; state.modelPub = null; state.attest = null; state.v4 = null; state.receipt = null; state.proto = 'v1'; v4Model = MODEL; v4Failed.clear(); v4DownUntil = 0; v4CanFailover = false;
  state.busy = false; state.asked = 0; state.bytes = 0; state.ctl = null; state.session = 'idle';
  try { if (window.caches?.keys) caches.keys().then((ks) => ks.filter((k) => /^cl[-_]/.test(k)).forEach((k) => caches.delete(k))); } catch {}
  if (R) {
    try { R.input.value = ''; R.input.disabled = !(state.kb && state.kb.ok); } catch {}
    emit('session', { state: 'idle' });
    emit('sources', []);
    emit('bytes', 0);
  }
}
function endChat() {
  // Closing the sheet ends the chat for good: transcript, session keys and attestation are
  // gone, so reopening starts fresh and nothing typed survives in the frame.
  wipeChat();
  if (R) { try { freshThread(); updateProof(); syncSend(); } catch {} }
}
function exitChat() {
  // Exit button: the chat only ever lived in this widget, so end it in place.
  // Wipe the session and close the sheet; the host page is unchanged and no history entry is added.
  if (MODE === 'inline') { nuke(); return; }
  closeSheet(false);
}
function nuke() {
  // Escape / inline-mode quick exit: wipe and leave the site for EXIT_URL.
  if (exited) return;
  const ex = /^https?:\/\//i.test(EXIT_URL) ? EXIT_URL : 'https://www.google.com/';
  wipeChat();
  state.corpus = []; state.kb = null; state.manifest = null;
  if (R) { try { R.thread.innerHTML = ''; } catch {} }
  if (MODE === 'frame') {
    exited = true;
    try { parent.postMessage({ source: 'privatelantern', type: 'exit', exit: ex }, '*'); } catch {}
    // if the host embedded /embed directly (no loader listener), try the top window too
    try { window.top.location.replace(ex); } catch {}
    setTimeout(() => { try { window.location.replace(ex); } catch {} }, 500);
  } else {
    window.location.replace(ex);
  }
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
    g.dataset.en = `Hi. Ask about shelter, hours, or what to bring. I answer from ${ORG}’s pages and labeled US guidance. Encrypted in this tab to a Venice enclave; Venice’s enclave stores no prompt and no response.`;
    g.dataset.es = `Hola. Pregunta por el refugio, el horario o qué llevar. Respondo con las páginas de ${ORG} y orientación general etiquetada de EE. UU. Cifrado en esta pestaña hacia un enclave de Venice; el enclave de Venice no guarda ni la pregunta ni la respuesta.`;
  }
  R.thread.append(g, buildStarters());
  applyLang();
}

const threadBlock = `<div class="cl-thread empty" role="log" aria-live="polite"></div>`;
const composerBlock = `<form class="cl-composer" novalidate>
  <input class="cl-input" type="text" placeholder="Ask a question…" autocomplete="off" enterkeyhint="send" maxlength="500" aria-label="Ask a question" data-en-ph="Ask a question…" data-es-ph="Escribe tu pregunta…">
  <button class="cl-send" type="submit" aria-label="Send question" data-en-aria="Send question" data-es-aria="Enviar pregunta">${SEND_SVG}</button>
</form>`;
const promiseBlock = `<p class="cl-promise">${LOCK_SVG(11)}<span><span data-en="Encrypted in this tab to a Venice enclave. Venice’s enclave stores no prompt and no response. Exit wipes this chat." data-es="Cifrado en esta pestaña hacia un enclave de Venice. El enclave de Venice no guarda ni la pregunta ni la respuesta. Salir borra esta conversación."></span><br><a href="tel:911" data-en="In danger now? Call 911." data-es="¿En peligro ahora? Llama al 911."></a></span></p>`;
const lockBlock = `<button class="cl-lock" type="button" aria-expanded="false" aria-label="Encrypted. Show the enclave check." data-en-aria="End-to-end encrypted. Show the enclave check." data-es-aria="Cifrado de extremo a extremo. Ver la comprobación del enclave." title="End-to-end encrypted" data-en-title="End-to-end encrypted" data-es-title="Cifrado de extremo a extremo">${LOCK_SVG(10)}<span class="cl-lock-t" data-en="Encrypted" data-es="Cifrado"></span></button>`;
const proofBlock = `<div class="cl-proof" hidden><b data-en="Enclave report relay-attested" data-es="Informe del enclave atestiguado por el relay"></b><span class="cl-proof-l"></span></div>`;
const proofPop = `<div class="cl-proof-pop" role="dialog" aria-label="Session verification" data-en-aria="Session verification" data-es-aria="Comprobación de la sesión" hidden>
  <div class="cl-pop-head">${LOCK_SVG(11)}<b data-en="End-to-end encrypted" data-es="Cifrado de extremo a extremo">End-to-end encrypted</b></div>
  <dl class="cl-pop-kv">
    <dt data-en="Session key" data-es="Clave de sesión">Session key</dt><dd class="cl-pop-key">…</dd>
    <dt data-en="Enclave" data-es="Enclave">Enclave</dt><dd class="cl-pop-att">…</dd>
    <dt data-en="Signer" data-es="Firmante">Signer</dt><dd class="cl-pop-signer">…</dd>
    <dt data-en="Model" data-es="Modelo">Model</dt><dd class="cl-pop-model">…</dd>
    <dt data-en="Knowledge base" data-es="Base de conocimiento">Knowledge base</dt><dd class="cl-pop-kb">…</dd>
    <dt data-en="Answer receipt" data-es="Recibo de la respuesta">Answer receipt</dt><dd class="cl-pop-receipt">…</dd>
  </dl>
  <p class="cl-pop-note" data-en="Key generated in this tab, held in memory, never sent to a server. The signed release and every dataset hash are checked before indexing. secp256k1 ECDH → HKDF-SHA256 → AES-256-GCM." data-es="Clave generada en esta pestaña, en memoria, nunca enviada a un servidor. La versión firmada y cada hash se comprueban antes de indexar. secp256k1 ECDH → HKDF-SHA256 → AES-256-GCM.">Key generated in this tab, held in memory, never sent to a server. The signed release and every dataset hash are checked before indexing. secp256k1 ECDH → HKDF-SHA256 → AES-256-GCM.</p>
  <p class="cl-pop-note cl-pop-venice" data-en="Venice’s enclave stores no prompt and no response; the relay sees only ciphertext and metadata. The signed knowledge base, the national oracle and this site’s pages are kept." data-es="El enclave de Venice no guarda ni la pregunta ni la respuesta; el relay solo ve el cifrado y los metadatos. Sí se conservan la base de conocimiento firmada, el oráculo nacional y las páginas de este sitio.">Venice’s enclave stores no prompt and no response; the relay sees only ciphertext and metadata. The signed knowledge base, the national oracle and this site’s pages are kept.</p>
  <p class="cl-pop-note cl-pop-by"><span data-en="Powered by " data-es="Con tecnología de ">Powered by </span><a href="https://venice.ai/" target="_blank" rel="noopener">Venice</a></p>
</div>`;
function setPair(node, en, es) {
  if (!node) return;
  node.dataset.en = en; node.dataset.es = es;
  node.textContent = state.lang === 'es' ? es : en;
}
function updateProof() {
  if (!R || (!R.proof && !R.proofPop)) return;
  if (R.proof) {
    const b = R.proof.querySelector('b');
    const line = R.proof.querySelector('.cl-proof-l');
    if (b && state.kb && state.kb.ok) {
      const date = String(state.kb.built_at || '').slice(0, 10);
      b.dataset.en = `Signed KB r${state.kb.release} verified${date ? ' · ' + date : ''}`;
      b.dataset.es = `Base firmada r${state.kb.release} verificada${date ? ' · ' + date : ''}`;
    }
    const parts = [];
    if (state.kb && state.kb.ok) parts.push(`manifest ${String(state.kb.hash || '').slice(0, 10)}…`);
    const a = state.attest;
    if (a) {
      const addr = String(a.signing_address || '');
      const short = addr.length > 16 ? addr.slice(0, 10) + '…' + addr.slice(-4) : addr;
      const model = a.model || a.model_name || '';
      if (short) parts.push(`signer ${short}`);
      if (model) parts.push(model);
    }
    if (line && parts.length) line.textContent = ' · ' + parts.join(' · ');
  }
  if (R.proofPop) {
    const q = (s) => R.proofPop.querySelector(s);
    const pub = state.keys && state.keys.publicKeyHex ? state.keys.publicKeyHex : '';
    const key = q('.cl-pop-key');
    if (key) {
      if (pub) { key.textContent = pub.length > 26 ? pub.slice(0, 10) + '…' + pub.slice(-8) : pub; key.title = pub; }
      else { key.textContent = '…'; key.removeAttribute('title'); }
    }
    const attRow = q('.cl-pop-att');
    const attMap = { idle: ['not checked yet', 'sin comprobar aún'], verifying: ['verifying…', 'comprobando…'], verified: ['relay-attested', 'atestiguado por el relay'], error: ['check failed. Tap to retry', 'falló · toca para reintentar'] };
    if (attRow) { const p = attMap[state.session] || attMap.idle; setPair(attRow, p[0], p[1]); attRow.style.cursor = state.session === 'error' ? 'pointer' : ''; }
    const a = state.attest;
    const signer = q('.cl-pop-signer'); if (signer) signer.textContent = (a && a.signing_address) ? a.signing_address : '…';
    const model = q('.cl-pop-model'); if (model) model.textContent = (a && (a.model || a.model_name)) || MODEL;
    const kb = q('.cl-pop-kb');
    if (kb) {
      if (state.kb && state.kb.ok) {
        const d = String(state.kb.built_at || '').slice(0, 10);
        const h = String(state.kb.hash || '').slice(0, 12);
        setPair(kb, `r${state.kb.release}${d ? ' · signed ' + d : ''}${h ? ' · ' + h + '…' : ''}`, `r${state.kb.release}${d ? ' · firmada ' + d : ''}${h ? ' · ' + h + '…' : ''}`);
      } else setPair(kb, 'not verified', 'no verificada');
    }
    const rc = q('.cl-pop-receipt');
    if (rc) {
      const r = state.receipt;
      const rp = !r
        ? (state.proto === 'v1' ? ['not checked (legacy protocol)', 'sin comprobar (protocolo anterior)'] : ['none yet', 'ninguno aún'])
        : r.state === 'verifying' ? ['checking…', 'comprobando…']
        : r.state === 'verified' ? (r.kind === 'provider_tee' ? ['signed by the enclave, checked in this tab', 'firmado por el enclave, comprobado en esta pestaña'] : ['signed by the gateway, checked in this tab', 'firmado por la pasarela, comprobado en esta pestaña'])
        : ['not verified', 'no verificado'];
      setPair(rc, rp[0], rp[1]);
      rc.title = r && r.state === 'failed' && r.reason ? String(r.reason) : '';
    }
  }
  if (R.root) applyLang();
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
  const root = el('div', 'cl cl-launcher' + (MODE === 'frame' ? ' cl-frame' : ''));
  root.innerHTML = `<button class="cl-launch" type="button" aria-expanded="false" aria-controls="cl-sheet" aria-label="Ask a question" data-en-aria="Ask a question" data-es-aria="Haz una pregunta">${CHAT_SVG}<span data-en="Ask a question" data-es="Haz una pregunta"></span></button>
  <div class="cl-sheet" id="cl-sheet" role="dialog" aria-modal="true" aria-label="Ask this site" hidden>
    <div class="cl-sheet-head">
      <span class="cl-org"></span>
      ${lockBlock}
      ${langBlock}
      <button class="cl-exit" type="button" data-en="Exit" data-es="Salir" aria-label="Exit the chat. Clears this session and closes the chat." data-en-aria="Exit the chat. Clears this session and closes the chat." data-es-aria="Salir de la conversación. Borra esta sesión y cierra el chat." title="Exit the chat: clears this session and closes (Esc leaves the site)" data-en-title="Exit the chat: clears this session and closes (Esc leaves the site)" data-es-title="Salir de la conversación: borra esta sesión y cierra (Esc sale del sitio)">Exit</button>
    </div>
    ${proofPop}
    <div class="cl-panel cl-panel-sheet">${threadBlock}${composerBlock}${promiseBlock}</div>
  </div>`;
  root.querySelectorAll('.cl-org, .cl-org-inline').forEach((n) => { n.textContent = ORG; });
  document.body.appendChild(root);
  return root;
}

/* ---------- open / close (launcher and iframe) ---------- */
let isOpen = false, pushed = false;
function frameTell(open) {
  if (MODE !== 'frame') return;
  try { parent.postMessage({ source: 'privatelantern', type: 'state', open: !!open }, '*'); } catch {}
}
function pushHistory() {
  if (pushed || MODE !== 'launcher') return;
  try { history.pushState({ clOpen: 1 }, ''); pushed = true; } catch {}
}
function dropHistory(viaPop) {
  if (!pushed) return;
  pushed = false;
  if (!viaPop) { try { history.back(); } catch {} }
}
function openSheet() {
  if (!LAUNCH_MODE || isOpen) return;
  isOpen = true;
  R.root.classList.add('open');
  R.sheet.hidden = false;
  R.launch.setAttribute('aria-expanded', 'true');
  if (MODE === 'launcher') document.documentElement.classList.add('cl-open-lock');
  pushHistory();
  fit();
  frameTell(true);
  // After an Exit the session was wiped; start a fresh one when the sheet reopens so the
  // padlock popover shows a real key and signer without waiting for a question.
  if ((!state.keys || state.session === 'error') && !sessionPending && state.kb && state.kb.ok) beginSession().catch(() => {});
  if (finePointer()) R.input.focus();
  emit('open');
}
function closeSheet(viaPop) {
  if (!LAUNCH_MODE || !isOpen) return;
  isOpen = false;
  R.root.classList.remove('open');
  R.sheet.hidden = true;
  R.launch.setAttribute('aria-expanded', 'false');
  document.documentElement.classList.remove('cl-open-lock');
  dropHistory(viaPop);
  if (R && R.proofPop) { R.proofPop.hidden = true; if (R.lock) R.lock.setAttribute('aria-expanded', 'false'); }
  endChat();
  frameTell(false);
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
  } else if (MODE === 'launcher' && isOpen) {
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

/* ---------- fail closed ---------- */
function failClosed(msg) {
  if (!R) return;
  const panel = R.panel || R.root;
  const box = el('div', 'cl-fail');
  box.textContent = L(`Signed knowledge base not verified (${msg}). Answers are paused; refresh to try again.`, `Base de conocimiento firmada no verificada (${msg}). Las respuestas están en pausa; recarga para intentarlo de nuevo.`);
  const head = panel.querySelector('.cl-head, .cl-sheet-head');
  if (head) head.after(box); else panel.prepend(box);
  if (R.input) R.input.disabled = true;
  syncSend();
  emit('kb-error', { message: msg });
  window.addEventListener('privatelantern:kb-error', () => {});
}

/* ---------- init ---------- */
function init() {
  const style = el('style');
  style.id = 'privatelantern-style';
  style.textContent = cssText;
  document.head.appendChild(style);

  let root;
  if (MODE === 'inline') {
    const host = (TARGET && document.querySelector(TARGET)) || document.querySelector('[data-privatelantern-target],[data-cipherline-target]') || document.body;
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
    exit: root.querySelector('.cl-exit'),
    lock: root.querySelector('.cl-lock'),
    proof: root.querySelector('.cl-proof'),
    proofPop: root.querySelector('.cl-proof-pop'),
  };

  root.querySelectorAll('.cl-org, .cl-org-inline').forEach((n) => { n.textContent = ORG; });
  freshThread();
  syncSend();

  R.input.addEventListener('input', syncSend);
  R.composer.addEventListener('submit', (e) => { e.preventDefault(); ask(R.input.value); });
  // Direct handlers so the composer still sends if a host sandboxes the embed without allow-forms
  // (sandbox blocks the submit event entirely). ask() is busy-guarded, so a double fire is a no-op.
  R.send.addEventListener('click', (e) => { e.preventDefault(); ask(R.input.value); });
  R.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing && !e.shiftKey) { e.preventDefault(); ask(R.input.value); }
  });
  R.thread.addEventListener('click', (e) => {
    const c = e.target.closest && e.target.closest('.cl-chip');
    if (c) ask(c.textContent, c.dataset.en || c.textContent);
  });
  R.lang.addEventListener('click', () => { state.lang = state.lang === 'es' ? 'en' : 'es'; applyLang(); });
  if (R.launch) R.launch.addEventListener('click', openSheet);
  if (R.exit) R.exit.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); exitChat(); });
  if (R.lock) R.lock.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation();
    if (R.proof) {
      const open = R.proof.hidden;
      R.proof.hidden = !open;
      R.lock.setAttribute('aria-expanded', String(open));
      emit('proof', { open });
    } else if (R.proofPop) {
      const open = R.proofPop.hidden;
      if (open) updateProof();
      R.proofPop.hidden = !open;
      R.lock.setAttribute('aria-expanded', String(open));
      emit('proof', { open });
    }
  });
  if (R.proofPop) R.proofPop.addEventListener('click', (e) => {
    if (state.session === 'error' && e.target && e.target.closest && e.target.closest('.cl-pop-att')) beginSession().catch(() => {});
  });
  document.addEventListener('click', (e) => {
    if (!R || !R.proofPop || R.proofPop.hidden) return;
    if (R.proofPop.contains(e.target) || (R.lock && R.lock.contains(e.target))) return;
    R.proofPop.hidden = true;
    if (R.lock) R.lock.setAttribute('aria-expanded', 'false');
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { nuke(); return; }
    if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName)) {
      if (LAUNCH_MODE && !isOpen) openSheet();
      e.preventDefault();
      R.input.focus();
    }
  });
  if (MODE === 'frame') window.addEventListener('message', (e) => {
    if (e.source !== parent) return;
    const d = e.data;
    if (!d || d.source !== 'privatelantern') return;
    if (d.type === 'nuke') nuke();
    else if (d.type === 'open') openSheet();
    else if (d.type === 'close') closeSheet(false);
    else if (d.type === 'toggle') toggleSheet();
    else if (d.type === 'layout') document.documentElement.classList.toggle('cl-fullscreen', !!d.full);
  });
  window.addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    endChat();
    if (LAUNCH_MODE && isOpen && state.kb && state.kb.ok) beginSession().catch(() => {});
  });

  fit();
  if (MODE === 'inline') {
    const proof = document.getElementById('proof');
    if (proof && window.matchMedia('(max-width: 980px)').matches) proof.open = false;
  }

  window.PrivateLantern = Object.assign(window.PrivateLantern || {}, {
    version: VERSION,
    mode: MODE,
    slug: SLUG,
    nuke,
    on,
    open: LAUNCH_MODE ? openSheet : () => {},
    close: LAUNCH_MODE ? () => closeSheet(false) : () => {},
    toggle: LAUNCH_MODE ? toggleSheet : () => {},
    kb: () => state.kb,
  });
  window.Cipherline = Object.assign(window.Cipherline || {}, window.PrivateLantern);

  emit('ready', { mode: MODE, slug: SLUG, version: VERSION });
  if (MODE === 'frame') { try { parent.postMessage({ source: 'privatelantern', type: 'ready', slug: SLUG }, '*'); } catch {} }
}

async function boot() {
  let err = null;
  try { await loadKnowledge(); } catch (e) { err = e; state.kb = { ok: false, error: String(e && e.message || e) }; }
  init();
  if (err) { failClosed(state.kb.error); return; }
  updateProof();
  beginSession().catch(() => {});
}

boot();
