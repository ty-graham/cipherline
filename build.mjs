#!/usr/bin/env node
// PrivateLantern build: one command from source to deployable dist/.
//   node build.mjs [--no-sign] [--skip-pages]
// Outputs: dist/ (static assets for the edge Worker), manifest + chain.
// The release signing key never enters the repo: PRIVATELANTERN_SIGNING_KEY (hex seed) or
// ~/business/privatelantern/keys/release-1.seed on the build box.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import * as esbuild from 'esbuild';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const R = (...p) => path.join(ROOT, ...p);
const DIST = R('dist');
const EDGE = process.env.EDGE_ORIGIN || 'https://demo.privatelantern.com';
const KEY_ID = 'release-1';
// Release key: the public half is committed and baked into the widget; the seed comes
// from PRIVATELANTERN_SIGNING_KEY or a local seed file and never enters the repo. A missing
// seed fails closed; --init-key is the only way to generate a brand-new keypair.
fs.mkdirSync(R('keys'), { recursive: true });
const NO_SIGN = process.argv.includes('--no-sign');
const INIT_KEY = process.argv.includes('--init-key');
const pubFromSeed = (seedHex) => {
  const pkcs = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(seedHex, 'hex')]);
  const k = crypto.createPrivateKey({ key: pkcs, format: 'der', type: 'pkcs8' });
  return crypto.createPublicKey(k).export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');
};
let SEED_HEX = (process.env.PRIVATELANTERN_SIGNING_KEY || process.env.CIPHERLINE_SIGNING_KEY || '').trim();
if (!SEED_HEX) {
  for (const p of [R('keys', KEY_ID + '.seed')]) {
    if (fs.existsSync(p)) { SEED_HEX = fs.readFileSync(p, 'utf8').trim(); break; }
  }
}
let PUB_HEX = fs.existsSync(R('keys', KEY_ID + '.pub')) ? fs.readFileSync(R('keys', KEY_ID + '.pub'), 'utf8').trim() : '';
if (!SEED_HEX && INIT_KEY) {
  if (PUB_HEX) throw new Error(`--init-key refuses to overwrite existing keys/${KEY_ID}.pub; remove it explicitly first`);
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  PUB_HEX = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');
  SEED_HEX = privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32).toString('hex');
  fs.writeFileSync(R('keys', KEY_ID + '.pub'), PUB_HEX + '\n');
  fs.writeFileSync(R('keys', KEY_ID + '.seed'), SEED_HEX + '\n', { mode: 0o600 });
  console.log(`initialized new ${KEY_ID} signing key (keys/${KEY_ID}.seed — keep it out of git)`);
}
if (SEED_HEX) {
  const derived = pubFromSeed(SEED_HEX);
  if (!PUB_HEX) {
    if (!INIT_KEY) throw new Error(`keys/${KEY_ID}.pub is missing; run with --init-key only for a brand-new key`);
    PUB_HEX = derived; fs.writeFileSync(R('keys', KEY_ID + '.pub'), PUB_HEX + '\n');
  }
  if (PUB_HEX !== derived) throw new Error(`keys/${KEY_ID}.pub does not match the signing seed (${derived.slice(0, 16)}…)`);
} else if (!NO_SIGN) {
  throw new Error(`signing seed for ${KEY_ID} not found: set PRIVATELANTERN_SIGNING_KEY or place keys/${KEY_ID}.seed (use --init-key only to create a new key)`);
} else if (!PUB_HEX) {
  throw new Error(`cannot build unsigned: keys/${KEY_ID}.pub is missing`);
}
const NOW = new Date().toISOString();
const VERSION = JSON.parse(fs.readFileSync(R('package.json'), 'utf8')).version;

const sha256hex = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const sha256b64 = (buf) => crypto.createHash('sha256').update(buf).digest('base64');
const write = (rel, data) => {
  const abs = R('dist', rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, data);
  return abs;
};
// Canonical JSON: object keys sorted recursively, no insignificant whitespace.
// Mirrored verbatim in src/widget.js and src/verify.js; change all three together.
function canon(v) {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  }
  return JSON.stringify(v);
}
const sign = (msg) => {
  const pkcs = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(SEED_HEX, 'hex')]);
  const key = crypto.createPrivateKey({ key: pkcs, format: 'der', type: 'pkcs8' });
  return crypto.sign(null, Buffer.from(msg), key).toString('hex');
};

/* ------------------------------------------------------- verify previous chain */
const prevChain = fs.existsSync(R('chain.json')) ? JSON.parse(fs.readFileSync(R('chain.json'), 'utf8')) : { tip: null, releases: [] };
const prevReleases = Array.isArray(prevChain.releases) ? prevChain.releases : [];
if (prevReleases.length) {
  const tip = prevReleases[prevReleases.length - 1];
  if (!prevChain.tip || !tip || tip.hash !== prevChain.tip || tip.release !== prevReleases.length) throw new Error('chain.json is malformed: tip/length mismatch');
  for (let i = 0; i < prevReleases.length; i++) {
    const r = prevReleases[i];
    if (!r || r.release !== i + 1 || typeof r.hash !== 'string' || (i === 0 ? r.prev !== null : r.prev !== prevReleases[i - 1].hash)) throw new Error('chain.json is malformed: broken release row');
  }
  const prevPath = R('manifests', `${prevChain.tip}.json`);
  if (!fs.existsSync(prevPath)) throw new Error(`previous manifest missing for chain tip ${prevChain.tip.slice(0, 16)}…`);
  const pm = JSON.parse(fs.readFileSync(prevPath, 'utf8'));
  const { sig: psig, ...punsigned } = pm;
  if (!psig || !/^[0-9a-f]{128}$/i.test(psig)) throw new Error('previous manifest is unsigned');
  const pubKey = crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(PUB_HEX, 'hex')]), format: 'der', type: 'spki' });
  if (!crypto.verify(null, Buffer.from(canon(punsigned)), pubKey, Buffer.from(psig, 'hex'))) throw new Error('previous manifest signature does not match the release key');
  const pmHash = sha256hex(canon(pm));
  if (pmHash !== prevChain.tip) throw new Error('previous manifest hash does not match chain.json tip');
  if (pm.release !== prevReleases.length) throw new Error('previous manifest release does not match chain length');
  if ((pm.prev || null) !== (prevReleases.length > 1 ? prevReleases[prevReleases.length - 2].hash : null)) throw new Error('previous manifest prev link does not match chain.json');
}
const nextRelease = prevReleases.length + 1;
// The widget/verifier reject anything older than this floor. --if-changed may reuse the
// current tip release, so it keeps the tip as the floor instead of demanding the next one.
const MIN_RELEASE = process.argv.includes('--if-changed') ? Math.max(1, prevReleases.length || 1) : nextRelease;

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

/* ------------------------------------------------------------------ profiles */
const profiles = {};
for (const name of fs.readdirSync(R('profiles')).filter((f) => f.endsWith('.json')).sort()) {
  const p = JSON.parse(fs.readFileSync(R('profiles', name), 'utf8'));
  if (!/^[a-z0-9][a-z0-9-]{1,31}$/.test(p.slug || '')) throw new Error(`bad profile slug: ${name}`);
  profiles[p.slug] = p;
}
const profileHashes = {};
for (const slug of Object.keys(profiles).sort()) {
  const bytes = fs.readFileSync(R('profiles', slug + '.json'));
  profileHashes[slug] = sha256hex(bytes);
  write(`profiles/${slug}.json`, bytes);
}

/* ------------------------------------------------------------------- widget */
const pinsCfg = JSON.parse(fs.readFileSync(R('config', 'pins.json'), 'utf8'));
// E2EE is a property of the endpoint and the model, not of the widget: refuse to build a
// release whose pins are not Venice E2EE (TEE) models with a signing address.
for (const [m, o] of Object.entries(pinsCfg)) {
  if (!/^e2ee-/.test(m)) throw new Error(`pins.json: ${m} is not a Venice e2ee-* model id`);
  if (!/^0x[0-9a-fA-F]{40}$/.test(o.signing_address || '')) throw new Error(`pins.json: ${m} needs a 0x signing_address`);
  if (!o.tee || !o.provider) throw new Error(`pins.json: ${m} needs tee and provider`);
}
if (!Object.keys(pinsCfg).length) throw new Error('pins.json has no pinned E2EE models');
// The relay's near-v4 failover list must cover every pinned model: the widget only accepts
// attestations for its own pins, so a pinned model the relay cannot route is dead weight.
const edgeSrc = fs.readFileSync(R('worker', 'edge.js'), 'utf8');
const nodeSrc = fs.readFileSync(R('server.js'), 'utf8');
for (const m of Object.keys(pinsCfg)) {
  if (!edgeSrc.includes(`'${m}'`)) throw new Error(`worker/edge.js MODEL_ORDER is missing pinned model ${m}`);
  if (!nodeSrc.includes(`'${m}'`)) throw new Error(`server.js MODEL_ORDER is missing pinned model ${m}`);
}
const PINS = Object.fromEntries(Object.entries(pinsCfg).map(([m, o]) => [m, o.signing_address]));
const widgetDefs = {
  __CL_RELEASE_PUBKEY__: JSON.stringify(PUB_HEX),
  __CL_KEY_ID__: JSON.stringify(KEY_ID || 'dev'),
  __CL_PINS__: JSON.stringify(PINS),
  __CL_VERSION__: JSON.stringify(VERSION),
  __CL_MIN_RELEASE__: JSON.stringify(MIN_RELEASE),
};
const tmpWidget = path.join(ROOT, '.widget.bundle.js');
await esbuild.build({
  entryPoints: [R('src', 'widget.js')],
  bundle: true,
  minify: true,
  format: 'iife',
  loader: { '.css': 'text' },
  target: ['es2020'],
  define: widgetDefs,
  outfile: tmpWidget,
  logLevel: 'warning',
});
const widgetBytes = fs.readFileSync(tmpWidget);
fs.unlinkSync(tmpWidget);
const widgetSha = sha256hex(widgetBytes);
const widgetPath = `/w/${widgetSha.slice(0, 16)}/widget.js`;
const widgetSri = 'sha256-' + sha256b64(widgetBytes);
write(widgetPath.slice(1), widgetBytes);
write('widget.js', widgetBytes); // legacy tag path; same bytes as the release widget

/* ----------------------------------------------------------------- verifier */
const tmpVerify = path.join(ROOT, '.verify.bundle.js');
await esbuild.build({
  entryPoints: [R('src', 'verify.js')], bundle: true, minify: true, format: 'iife', target: ['es2020'],
  define: widgetDefs, outfile: tmpVerify, logLevel: 'warning',
});
const verifyBytes = fs.readFileSync(tmpVerify);
fs.unlinkSync(tmpVerify);
const verifySha = sha256hex(verifyBytes);
const verifyPath = `/v/${verifySha}/verify.js`;
const verifySri = 'sha256-' + sha256b64(verifyBytes);
write(verifyPath.slice(1), verifyBytes);
write('verify/verify.js', verifyBytes); // legacy path for previously cached verify pages

/* ------------------------------------------------------------------ loaders */
const loaderHashes = {};
for (const slug of Object.keys(profiles).sort()) loaderHashes[slug] = sha256hex(Buffer.from(loaderJs(slug)));

/* --------------------------------------------------------------------- data */
const raw = JSON.parse(fs.readFileSync(R('data', 'raw.json'), 'utf8'));
const national = JSON.parse(fs.readFileSync(R('data', 'national.json'), 'utf8'));

/* ---------- org/ drop folder (ported from the original build.js) ---------- */
const NOISE = /^(menu|skip to content|search for:|back to top|share this|follow us|subscribe|sign up|donate now)$/i;
const clean = (t) =>
  t.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l.length > 2 && !NOISE.test(l)).join(' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`#]+/g, '')
    .replace(/\(\+186\*{4}\d+\)/g, '').replace(/\s+/g, ' ');
const ORG_SKIP = new Set(['readme.md', 'readme.txt', '.gitkeep', '.ds_store']);
const ORG_EXT = new Set(['.md', '.markdown', '.txt', '.csv', '.html', '.htm', '.pdf', '.docx']);
function walk(dir, base = dir) {
  const out = [];
  for (const name of fs.readdirSync(dir).sort()) {
    const abs = path.join(dir, name);
    if (fs.statSync(abs).isDirectory()) out.push(...walk(abs, base));
    else out.push(path.relative(base, abs));
  }
  return out;
}
const decodeEnt = (s) => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#0*39;|&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)));
const stripHtml = (html) => decodeEnt(html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<\/(p|div|li|tr|h[1-6]|section|article)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' '));
function unescapePdf(s) {
  return s.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_, c) => /^[0-7]/.test(c) ? String.fromCharCode(parseInt(c, 8))
    : ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' }[c] ?? c));
}
function naivePdf(buf) {
  const s = buf.toString('latin1'); const out = []; const re = /stream\r?\n([\s\S]*?)\r?\nendstream/g; let m;
  while ((m = re.exec(s))) {
    let content = m[1];
    try { content = zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1'); } catch {}
    if (!/BT[\s\S]*ET/.test(content)) continue;
    for (const b of content.match(/BT[\s\S]*?ET/g) || []) {
      const parts = [];
      for (const p of b.matchAll(/\(((?:\\.|[^\\()])*)\)/g)) parts.push(unescapePdf(p[1]));
      if (parts.length) out.push(parts.join(' '));
    }
  }
  return out.join('\n');
}
function readDoc(abs, ext) {
  if (ext === '.pdf') {
    try { return execFileSync('pdftotext', ['-layout', abs, '-'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); } catch {}
    try { return naivePdf(fs.readFileSync(abs)); } catch { return ''; }
  }
  if (ext === '.docx') {
    try {
      const xml = execFileSync('unzip', ['-p', abs, 'word/document.xml'], { encoding: 'utf8', maxBuffer: 96 * 1024 * 1024 });
      return decodeEnt(xml.replace(/<\/w:p>/g, '\n').replace(/<w:tab\/>/g, '\t').replace(/<[^>]+>/g, ''));
    } catch { return ''; }
  }
  if (ext === '.html' || ext === '.htm') return stripHtml(fs.readFileSync(abs, 'utf8'));
  let text = fs.readFileSync(abs, 'utf8');
  if (ext === '.csv') text = text.replace(/,/g, ' ');
  return text;
}
function titleFor(abs, text, rel) {
  if (/\.html?$/i.test(rel)) {
    const t = fs.readFileSync(abs, 'utf8').match(/<title[^>]*>([^<]+)<\/title>/i);
    if (t && t[1].trim()) return decodeEnt(t[1].trim()).slice(0, 120);
  }
  const h = text.match(/^\s{0,3}#\s+(.+)$/m) || text.match(/^\s*(.+)\n[-=]{3,}\s*$/m);
  if (h && h[1].trim()) return h[1].replace(/[*_`]/g, '').trim().slice(0, 120);
  return path.basename(rel, path.extname(rel)).replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
}

const datasets = {};
const datasetMeta = {};
function addDataset(id, entries, meta = {}) {
  // The blob carries no timestamp: identical knowledge produces byte-identical files and cache hits.
  const blob = JSON.stringify({ id, entries });
  const bytes = Buffer.from(blob);
  const hash = sha256hex(bytes);
  write(`d/${hash}.json`, bytes);
  datasets[id] = entries;
  datasetMeta[id] = { id, path: `/d/${hash}.json`, sha256: hash, entries: entries.length, built_at: NOW, ...meta };
}

addDataset('national', national, { title: 'PrivateLantern national knowledge base', publisher: 'PrivateLantern (sourced to CDC, DOJ, NNEDV and others)' });

// directory: IRS L41 family-violence nonprofits (public Exempt Organizations data)
{
  const csv = fs.readFileSync(R('data', 'universe.csv'), 'utf8').replace(/\r/g, '').split('\n').filter(Boolean);
  const head = csv[0].split(',');
  const idx = Object.fromEntries(head.map((h, i) => [h, i]));
  const entries = csv.slice(1).map((line) => {
    const c = line.split(',');
    const pick = (k) => (c[idx[k]] || '').trim();
    return { name: pick('NAME'), city: pick('CITY'), state: pick('STATE'), ein: pick('EIN'), ntee: pick('NTEE_CD') };
  }).filter((e) => e.name);
  addDataset('directory', entries, { title: 'U.S. family-violence organizations (IRS L41)', publisher: 'IRS Exempt Organizations Business Master File' });
}

// org packs
const orgDocsBySlug = {};
for (const [slug, profile] of Object.entries(profiles)) {
  if (!profile.source) continue;
  const docsDir = profile.source.docs ? R(profile.source.docs) : null;
  const orgDocs = [];
  if (docsDir && fs.existsSync(docsDir)) {
    for (const rel of walk(docsDir)) {
      const base = path.basename(rel);
      if (ORG_SKIP.has(base.toLowerCase()) || base.startsWith('.')) continue;
      const ext = path.extname(rel).toLowerCase();
      if (!ORG_EXT.has(ext)) continue;
      const abs = path.join(docsDir, rel);
      const text = readDoc(abs, ext);
      if (!text || !text.trim()) continue;
      // copy raw doc next to dist so citations can link to it
      const destRel = `org/${slug}/${rel.split(path.sep).join('/')}`;
      write(destRel, fs.readFileSync(abs));
      orgDocs.push({ url: destRel, title: titleFor(abs, text, rel), text });
      orgDocsBySlug[slug] = (orgDocsBySlug[slug] || 0) + 1;
    }
  }
  const pages = profile.source.raw ? JSON.parse(fs.readFileSync(R(profile.source.raw), 'utf8')) : [];
  const sources = [...pages, ...orgDocs];
  const chunks = [];
  for (const p of sources) {
    const body = clean(p.text || '');
    const sentences = body.split(/(?<=[.!?:])\s+/);
    let buf = '';
    for (const s of sentences) {
      if ((buf + ' ' + s).length > 850 && buf) { chunks.push({ u: p.url, t: p.title, x: buf.trim() }); buf = s; }
      else buf += ' ' + s;
    }
    const minLen = p.url.startsWith('org/') ? 30 : 120;
    if (buf.trim().length > minLen) chunks.push({ u: p.url, t: p.title, x: buf.trim() });
  }
  const seen = new Set();
  const uniq = chunks.filter((c) => { const k = c.x.slice(0, 120); if (seen.has(k)) return false; seen.add(k); return true; });
  addDataset(`org:${slug}`, uniq, { title: `${profile.name} site pack`, publisher: profile.name });
  if (profile.source.raw) fs.writeFileSync(R('data', 'pages.json'), JSON.stringify(sources.map((p) => ({ u: p.url, t: p.title }))));
}

/* ------------------------------------------------------------------ manifest */
// Code that deploys with the Worker: a release must be minted when any of it changes,
// not only when the knowledge base or widget bundle changes.
const codeFiles = [
  'build.mjs',
  'worker/edge.js',
  'src/verify.js',
  ...fs.readdirSync(R('agent')).filter((f) => /\.(mjs|js)$/.test(f)).sort().map((f) => 'agent/' + f),
  ...fs.readdirSync(R('pages')).filter((f) => /\.(html|js)$/.test(f)).sort().map((f) => 'pages/' + f),
];
const codeMeta = Object.fromEntries(codeFiles.map((f) => [f, sha256hex(fs.readFileSync(R(f)))]));
// Publish the exact source bytes the verifier can hash against manifest.code.
for (const f of codeFiles) write(`code/${f}`, fs.readFileSync(R(f)));
const unsigned = {
  schema: 1,
  release: nextRelease,
  built_at: NOW,
  prev: prevChain.tip || null,
  edge: EDGE,
  code: codeMeta,
  datasets: Object.values(datasetMeta).sort((a, b) => a.id.localeCompare(b.id)),
  profiles: profileHashes,
  widget: { version: VERSION, path: widgetPath, sha256: widgetSha, sri: widgetSri, bytes: widgetBytes.length },
  verifier: { path: verifyPath, sha256: verifySha, sri: verifySri, bytes: verifyBytes.length },
  loaders: loaderHashes,
  model_pins: PINS,
  key_id: KEY_ID || 'unsigned',
};
// --if-changed: when the knowledge, widget and profiles are byte-identical to the tip
// release, reuse the tip manifest instead of minting a new release (used by the brain cron).
const prevManifest = prevChain.tip && fs.existsSync(R('manifests', `${prevChain.tip}.json`)) ? JSON.parse(fs.readFileSync(R('manifests', `${prevChain.tip}.json`), 'utf8')) : null;
const core = (m) => canon({
  edge: m.edge,
  code: m.code || null,
  datasets: (m.datasets || []).map((d) => ({ id: d.id, path: d.path, sha256: d.sha256, entries: d.entries })).sort((a, b) => a.id.localeCompare(b.id)),
  profiles: m.profiles,
  widget: m.widget,
  verifier: m.verifier || null,
  loaders: m.loaders || null,
  model_pins: m.model_pins,
});
let manifest, manifestHash, release;
if (process.argv.includes('--if-changed') && prevManifest && core(prevManifest) === core(unsigned)) {
  manifest = prevManifest;
  manifestHash = prevChain.tip;
  release = prevManifest.release;
  console.log(`unchanged: reusing release ${release} (${manifestHash.slice(0, 16)}…)`);
} else {
  release = nextRelease;
  unsigned.release = release;
  const sig = NO_SIGN ? null : sign(canon(unsigned));
  manifest = sig ? { ...unsigned, sig } : { ...unsigned };
  manifestHash = sha256hex(canon(manifest));
  fs.mkdirSync(R('manifests'), { recursive: true });
  fs.writeFileSync(R('manifests', `${manifestHash}.json`), JSON.stringify(manifest, null, 2) + '\n');
  const chain = { tip: manifestHash, releases: [...(prevChain.releases || []), { release, hash: manifestHash, built_at: NOW, prev: unsigned.prev }] };
  fs.writeFileSync(R('chain.json'), JSON.stringify(chain, null, 2) + '\n');
  write('chain.json', JSON.stringify(chain, null, 2) + '\n');
}
write('manifest.json', JSON.stringify(manifest, null, 2) + '\n');
write(`manifests/${manifestHash}.json`, JSON.stringify(manifest, null, 2) + '\n');
// keep the whole chain walkable from static assets
for (const f of fs.readdirSync(R('manifests'))) {
  if (f.endsWith('.json')) write(`manifests/${f}`, fs.readFileSync(R('manifests', f)));
}
write('chain.json', JSON.stringify(JSON.parse(fs.readFileSync(R('chain.json'), 'utf8')), null, 2) + '\n');
write('keys/' + (KEY_ID || 'release-1') + '.pub', PUB_HEX + '\n');

/* -------------------------------------------------------------------- pages */
if (!process.argv.includes('--skip-pages')) {
  const tpl = (f) => fs.readFileSync(R('pages', f), 'utf8');
  const fill = (s, vars) => s.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? '');

  // embed iframe shell: static, content-addressed widget + SRI, sandboxed by the loader
  const embedTpl = tpl('embed.html');
  for (const [slug, p] of Object.entries(profiles)) {
    write(`embed/${slug}/index.html`, fill(embedTpl, {
      NAME: p.name, SLUG: slug, WIDGET_PATH: widgetPath, SRI: widgetSri, TITLE: p.name + ' · private site assistant',
    }));
  }

  // per-org loader /c/<slug>.js — injects the sandboxed iframe; no host-page access
  for (const slug of Object.keys(profiles)) {
    write(`c/${slug}.js`, loaderJs(slug));
  }

  // claim page per profile
  const claimTpl = tpl('claim.html');
  for (const [slug, p] of Object.entries(profiles)) {
    write(`claim/${slug}/index.html`, fill(claimTpl, { NAME: p.name, SLUG: slug, TITLE: p.name + ' · claim your card' }));
  }
  write('claim.js', fs.readFileSync(R('pages', 'claim.js')));

  // verify page: content-addressed verifier bundle with SRI
  write('verify/index.html', fill(tpl('verify.html'), { TITLE: 'Verify · PrivateLantern', VERIFY_PATH: verifyPath, VERIFY_SRI: verifySri }));

  // demo host page + assets
  write('index.html', fs.readFileSync(R('pages', 'demo.html')));
  for (const f of fs.existsSync(R('static', 'fonts')) ? fs.readdirSync(R('static', 'fonts')) : []) {
    write(`fonts/${f}`, fs.readFileSync(R('static', 'fonts', f)));
  }
  if (fs.existsSync(R('static', 'og.png'))) write('og.png', fs.readFileSync(R('static', 'og.png')));
}

/* ------------------------------------------------------------------- summary */
console.log(`built dist/ release ${release}${NO_SIGN ? ' (unsigned)' : ''}`);
console.log(`  widget  ${widgetPath}  ${widgetBytes.length} bytes  sri ${widgetSri}`);
console.log(`  verifier ${verifyPath}  ${verifyBytes.length} bytes  sri ${verifySri}`);
for (const d of Object.values(datasetMeta).sort((a, b) => a.id.localeCompare(b.id))) {
  console.log(`  dataset ${d.id.padEnd(18)} ${String(d.entries).padStart(5)} entries  ${d.path}`);
}
console.log(`  manifest ${manifestHash.slice(0, 16)}…  prev ${unsigned.prev ? unsigned.prev.slice(0, 16) + '…' : 'genesis'}`);
if (NO_SIGN) console.log('  WARNING: unsigned build (PRIVATELANTERN_SIGNING_KEY not set)');

/* ------------------------------------------------------------------- helpers */
function loaderJs(slug) {
  const p = profiles[slug];
  const name = p.name.replace(/'/g, "\\'");
  const exitUrl = /^https?:\/\//i.test(p.exit_url || '') ? p.exit_url : 'https://www.google.com/';
  return `/* PrivateLantern loader · ${slug} · Apache-2.0 */
(function(){
  var s=document.currentScript;
  var base=new URL('/',(s&&s.src)||'${EDGE}/c/${slug}.js').href;
  var id='privatelantern-${slug}';
  function mount(){
    if(document.getElementById(id)||!document.body)return;
    var f=document.createElement('iframe');
    f.id=id; f.title=${JSON.stringify(name + ' private assistant')}; f.src=base+'embed/${slug}';
    f.setAttribute('sandbox','allow-scripts allow-forms allow-top-navigation-by-user-activation allow-popups allow-popups-to-escape-sandbox');
    f.setAttribute('allow','');
    f.setAttribute('data-privatelantern','${slug}');
    var open=false, gone=false, full=false;
    var locked=false, lockY=0, lockStyle=null;
    function compact(){ try{ return window.matchMedia('(max-width:640px),(max-height:480px)').matches; }catch(_){ return window.innerWidth<=640; } }
    function tell(msg){
      try{ f.contentWindow.postMessage(Object.assign({ source:'privatelantern' }, msg), '*'); }catch(_){}
    }
    function lock(){
      if(locked||!document.body)return;
      locked=true;
      lockY=window.scrollY||document.documentElement.scrollTop||0;
      lockStyle=document.createElement('style');
      lockStyle.id=id+'-lock';
      lockStyle.textContent='html.privatelantern-open{overflow:hidden!important;overscroll-behavior:none!important}'+
        'html.privatelantern-open body{position:fixed!important;top:-'+lockY+'px!important;left:0!important;right:0!important;width:100%!important;overflow:hidden!important;overscroll-behavior:none!important}';
      document.head.appendChild(lockStyle);
      document.documentElement.classList.add('privatelantern-open');
    }
    function unlock(){
      if(!locked)return;
      locked=false;
      document.documentElement.classList.remove('privatelantern-open');
      if(lockStyle&&lockStyle.parentNode)lockStyle.parentNode.removeChild(lockStyle);
      lockStyle=null;
      try{ window.scrollTo(0,lockY); }catch(_){}
    }
    function fit(){
      var vv=window.visualViewport;
      var isFull=open&&compact();
      if(isFull){
        var w=Math.round(vv?vv.width:window.innerWidth);
        var h=Math.round(vv?vv.height:window.innerHeight);
        var top=Math.round(vv?vv.offsetTop:0);
        f.style.left='0'; f.style.right='0'; f.style.bottom='auto'; f.style.top=top+'px';
        f.style.width=w+'px'; f.style.height=h+'px';
      } else if(open){
        f.style.left='auto'; f.style.top='auto';
        f.style.right='14px'; f.style.bottom='14px';
        f.style.width=Math.min(432,Math.max(280,window.innerWidth-28))+'px';
        f.style.height=Math.min(640,Math.max(360,window.innerHeight-28))+'px';
      } else {
        f.style.left='auto'; f.style.top='auto';
        f.style.right='0'; f.style.bottom='0';
        f.style.width='92px'; f.style.height='72px';
      }
      if(isFull!==full){ full=isFull; tell({ type:'layout', full:full }); }
    }
    function sync(){
      if(open&&compact())lock(); else unlock();
      fit();
    }
    function leave(ex){
      if(gone)return; gone=true;
      unlock();
      var to=typeof ex==='string'&&(ex.indexOf('http://')===0||ex.indexOf('https://')===0)?ex:'${exitUrl}';
      try{ f.remove(); }catch(_){}
      try{ (window.top||window).location.replace(to); }catch(_){ try{ location.href=to; }catch(__){} }
    }
    f.style.cssText='position:fixed;right:0;bottom:0;border:0;background:transparent;z-index:2147483000;width:92px;height:72px;color-scheme:light';
    fit();
    f.addEventListener('load',function(){ tell({ type:'layout', full:full }); });
    window.addEventListener('message',function(e){
      var d=e.data;
      if(!d||d.source!=='privatelantern'||e.source!==f.contentWindow)return;
      if(d.type==='state'){ open=!!d.open; sync(); }
      else if(d.type==='event'){
        try{ window.dispatchEvent(new CustomEvent('privatelantern:'+d.name,{detail:d.detail})); }catch(_){}
      }
      else if(d.type==='exit'){ leave(d.exit); }
    });
    window.addEventListener('resize',sync);
    window.addEventListener('orientationchange',function(){ sync(); setTimeout(sync,250); });
    if(window.visualViewport){
      window.visualViewport.addEventListener('resize',sync);
      window.visualViewport.addEventListener('scroll',fit);
    }
    document.addEventListener('keydown',function(e){ if(e.key==='Escape'){ try{ tell({ type:'nuke' }); }catch(_){} leave(null); } });
    window.PrivateLantern=Object.assign(window.PrivateLantern||{},{
      open:function(){ tell({ type:'open' }); },
      close:function(){ tell({ type:'close' }); },
      toggle:function(){ tell({ type:'toggle' }); },
      nuke:function(){ leave(null); },
      exit:function(){ leave(null); },
      on:function(name,cb){
        var h=function(ev){ try{ cb(ev.detail); }catch(_){} };
        window.addEventListener('privatelantern:'+name,h);
        return function(){ window.removeEventListener('privatelantern:'+name,h); };
      }
    });
    window.Cipherline=window.Cipherline||window.PrivateLantern;
    document.body.appendChild(f);
  }
  if(document.body) mount(); else document.addEventListener('DOMContentLoaded',mount);
})();
`;
}
