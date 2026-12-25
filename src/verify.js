// Public verifier: re-checks the signed release, hash chain, dataset hashes, widget
// hash, profile hashes and a live enclave attestation in the browser.
import { ed25519 } from '@noble/curves/ed25519';
import { sha256 } from '@noble/hashes/sha256';
import { addressFromPublicKey } from './e2ee.js';

const PUB = __CL_RELEASE_PUBKEY__;
const KEY_ID = __CL_KEY_ID__;
const PINS = __CL_PINS__;
const MODEL = 'e2ee-glm-5-3-flash';
const MIN_RELEASE = __CL_MIN_RELEASE__;

const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (h) => Uint8Array.from((String(h).replace(/^0x/, '').match(/../g) || []), (x) => parseInt(x, 16));
const shaHex = (buf) => hex(sha256(new Uint8Array(buf)));
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
function canon(v) {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  return JSON.stringify(v);
}
const $ = (id) => document.getElementById(id);
let okAll = true;
function add(list, ok, label, detail, cls) {
  const li = document.createElement('li');
  const pill = document.createElement('span');
  pill.className = 'pill ' + (cls || (ok ? 'ok' : 'bad'));
  pill.textContent = cls === 'skip' ? 'skip' : ok ? 'ok' : 'FAIL';
  const box = document.createElement('div');
  const k = document.createElement('div'); k.className = 'k'; k.textContent = label;
  box.appendChild(k);
  if (detail) { const d = document.createElement('div'); d.className = 'd' + (detail.length > 60 ? ' mono' : ''); d.textContent = detail; box.appendChild(d); }
  li.append(pill, box);
  $(list).appendChild(li);
  if (!ok && cls !== 'skip') okAll = false;
}

function verifyManifest(m) {
  const { sig, ...unsigned } = m;
  if (!sig) return { ok: false, hash: null };
  const ok = ed25519.verify(unhex(sig), new TextEncoder().encode(canon(unsigned)), unhex(PUB));
  return { ok, hash: shaHex(new TextEncoder().encode(canon(m))) };
}

async function getJson(url) {
  const r = await fetch(new URL(url, location.href), { cache: 'no-store' });
  if (!r.ok) throw new Error(`${url} ${r.status}`);
  return r.json();
}
async function getBytes(url) {
  const r = await fetch(new URL(url, location.href), { cache: 'no-store' });
  if (!r.ok) throw new Error(`${url} ${r.status}`);
  return r.arrayBuffer();
}

async function run() {
  let m;
  try {
    m = await getJson('/manifest.json');
  } catch (e) {
    add('c-manifest', false, 'Manifest fetch failed', e.message);
    verdict(false, 'Manifest unavailable');
    return;
  }
  const v = verifyManifest(m);
  add('c-manifest', true, 'Release public key', `key ${KEY_ID} · 0x${PUB.slice(0, 16)}…${PUB.slice(-8)}`);
  add('c-manifest', m.key_id === KEY_ID, 'Key id matches the verifier build', `manifest says ${m.key_id}`);
  add('c-manifest', v.ok, 'Manifest signature (Ed25519)', v.ok ? 'signature valid over the canonical manifest' : 'signature invalid');
  const hash = v.hash;
  add('c-manifest', true, `Release ${m.release}`, `built ${m.built_at} · manifest hash ${hash}`);

  // verifier bundle self-check
  try {
    const s = document.querySelector('script[data-verify]');
    if (!s) throw new Error('verifier script tag has no data-verify');
    const got = shaHex(await getBytes(s.getAttribute('src')));
    const ok = !!m.verifier && got === m.verifier.sha256 && s.getAttribute('src') === m.verifier.path;
    add('c-manifest', ok, 'Verifier bundle matches the signed manifest', m.verifier ? `${got.slice(0, 24)}… · ${m.verifier.path}` : 'manifest has no verifier entry');
  } catch (e) { add('c-manifest', false, 'Verifier self-check failed', e.message); }

  // release key endpoint matches the key baked into this verifier
  try {
    const got = new TextDecoder().decode(await getBytes('/keys/release-1.pub')).trim().toLowerCase();
    add('c-manifest', got === String(PUB).toLowerCase(), 'Release key endpoint matches the baked key', got.slice(0, 24) + '…');
  } catch (e) { add('c-manifest', false, 'Release key endpoint failed', e.message); }

  // chain: the manifest must be the tip of /chain.json, and the full prev walk must match it
  let chain = { tip: null, releases: [] };
  try { chain = await getJson('/chain.json'); } catch (e) { add('c-chain', false, 'Chain file fetch failed', e.message); }
  const rels = Array.isArray(chain.releases) ? chain.releases : [];
  let chainRowsOk = true;
  for (let i = 0; i < rels.length; i++) {
    const r = rels[i];
    if (!r || r.release !== i + 1 || typeof r.hash !== 'string' || (i === 0 ? r.prev !== null : r.prev !== rels[i - 1].hash)) chainRowsOk = false;
  }
  const top = rels[rels.length - 1];
  const tipOk = !!top && chain.tip === hash && top.hash === hash && top.release === m.release && rels.length === m.release && chainRowsOk;
  add('c-chain', tipOk, 'Manifest is the current chain tip', `tip ${String(chain.tip || '').slice(0, 24)}… · ${rels.length} releases`);
  add('c-chain', Number.isInteger(m.release) && m.release >= MIN_RELEASE, 'Release is not below this build\'s floor', `release ${m.release} · floor r${MIN_RELEASE}`);

  let cur = m, curHash = hash, hops = 0;
  add('c-chain', true, `Head r${cur.release}`, `hash ${String(curHash).slice(0, 24)}…`);
  while (cur.prev && hops < 100) {
    let prevM;
    try { prevM = await getJson(`/manifests/${cur.prev}.json`); }
    catch { add('c-chain', false, `Missing prior manifest ${String(cur.prev).slice(0, 16)}…`, 'chain gap'); chainRowsOk = false; break; }
    const pv = verifyManifest(prevM);
    const linked = pv.hash === cur.prev;
    const contiguous = prevM.release === cur.release - 1;
    const inChain = !!(rels[prevM.release - 1] && rels[prevM.release - 1].hash === pv.hash);
    add('c-chain', pv.ok && linked && contiguous && inChain, `r${prevM.release} → r${cur.release}`, `hash ${String(pv.hash).slice(0, 24)}… · signature ${pv.ok ? 'ok' : 'bad'} · prev link ${linked ? 'ok' : 'broken'} · release ${contiguous ? 'contiguous' : 'gap'} · chain ${inChain ? 'ok' : 'mismatch'}`);
    if (!(pv.ok && linked && contiguous && inChain)) chainRowsOk = false;
    cur = prevM; curHash = pv.hash; hops++;
  }
  if (!cur.prev) add('c-chain', cur.release === 1, 'Chain reaches release 1', cur.release === 1 ? 'genesis reached' : `stopped at r${cur.release}`);
  if (cur.prev && hops >= 100) add('c-chain', false, 'Chain walk stopped at 100 releases', `history before r${cur.release} was not checked`);

  // datasets
  for (const d of m.datasets || []) {
    try {
      const buf = await getBytes(d.path);
      const got = shaHex(buf);
      const blob = JSON.parse(new TextDecoder().decode(buf));
      const n = Array.isArray(blob) ? blob.length : (blob.entries || []).length;
      const ok = got === d.sha256 && n === d.entries;
      add('c-datasets', ok, `${d.id} · ${d.entries} entries`, `sha256 ${got.slice(0, 24)}… · ${ok ? 'matches manifest' : 'MISMATCH'}`);
    } catch (e) {
      add('c-datasets', false, d.id, e.message);
    }
  }

  // profiles + widget
  for (const [slug, want] of Object.entries(m.profiles || {})) {
    try {
      const got = shaHex(await getBytes(`/profiles/${slug}.json`));
      add('c-profiles', got === want, `profile ${slug}`, `sha256 ${got.slice(0, 24)}… · ${got === want ? 'matches manifest' : 'MISMATCH'}`);
    } catch (e) { add('c-profiles', false, `profile ${slug}`, e.message); }
  }
  try {
    const wbuf = await getBytes(m.widget.path);
    const got = shaHex(wbuf);
    const sri = 'sha256-' + b64(sha256(new Uint8Array(wbuf)));
    const ok = got === m.widget.sha256 && sri === m.widget.sri;
    add('c-profiles', ok, `widget ${m.widget.path}`, `${wbuf.byteLength} bytes · sha256 ${got.slice(0, 24)}… · SRI ${sri}`);
  } catch (e) { add('c-profiles', false, 'widget fetch', e.message); }

  // per-org loaders match the signed manifest
  for (const slug of Object.keys(m.profiles || {})) {
    try {
      const want = m.loaders && m.loaders[slug];
      if (!want) throw new Error('loader hash missing from manifest');
      const got = shaHex(await getBytes(`/c/${slug}.js`));
      add('c-profiles', got === want, `loader /c/${slug}.js`, `sha256 ${got.slice(0, 24)}… · ${got === want ? 'matches manifest' : 'MISMATCH'}`);
    } catch (e) { add('c-profiles', false, `loader /c/${slug}.js`, e.message); }
  }

  // published source files match manifest.code
  try {
    const rows = Object.entries(m.code || {});
    if (!rows.length) throw new Error('manifest has no code map');
    const bad = [];
    for (const [file, want] of rows) {
      const got = shaHex(await getBytes(`/code/${file}`));
      if (got !== want) bad.push(file);
    }
    add('c-profiles', bad.length === 0, `Published source (${rows.length} files)`, bad.length ? 'mismatch: ' + bad.join(', ') : 'all hashes match manifest.code');
  } catch (e) { add('c-profiles', false, 'Published source hashes', e.message); }

  // model pins baked in this verifier vs manifest
  const pinsMatch = canon(m.model_pins || {}) === canon(PINS);
  add('c-profiles', pinsMatch, 'Model pins match the verifier build', Object.entries(m.model_pins || {}).map(([k, a]) => `${k} → ${a}`).join(', '));

  // live enclave attestation for every pinned near-v4 model (the demo fails over between them)
  for (const [m, pin0] of Object.entries(PINS)) {
    const nonce = hex(crypto.getRandomValues(new Uint8Array(32)));
    try {
      const vt = (document.querySelector('meta[name="privatelantern-token"]') || document.querySelector('meta[name="cipherline-token"]') || {}).content || '';
      const a = await getJson(`/api/attest?proto=near-v4&nonce=${nonce}&model=${encodeURIComponent(m)}${vt ? '&t=' + encodeURIComponent(vt) : ''}`);
      const gw = a.gateway_attestation || {};
      const sv = a.server_verification || {};
      const svm = sv.model || {}, svg = sv.gateway || {};
      const pub = String(a.signing_public_key || '').replace(/^0x/, '');
      const derived = addressFromPublicKey('0x' + pub);
      const addr = '0x' + String(a.signing_address || '').toLowerCase().replace(/^0x/, '');
      const pin = PINS[m];
      const rd = String(gw.report_data || '').toLowerCase();
      const n = nonce.toLowerCase();
      add('c-attest', a.verified === true && a.protocol === 'near-v4', `Attestation verified by the relay (near-v4) · ${m}`, `model ${a.model} · protocol ${a.protocol} · upstream ${a.upstream_model}`);
      add('c-attest', a.model === m, `Attestation model matches this build · ${m}`, `model ${a.model}`);
      add('c-attest', derived === addr && derived === String(pin || '').toLowerCase(), `ECDSA signer key matches the pinned address · ${m}`, `${derived} · pinned ${pin}`);
      const models = Array.isArray(a.model_attestations) ? a.model_attestations : [];
      add('c-attest', models.some((x) => x && '0x' + String(x.signing_address || '').toLowerCase().replace(/^0x/, '') === addr && String(x.signing_public_key || '').replace(/^0x/, '') === pub), `Model attestation carries the same signer · ${m}`, `${models.length} model attestation(s)`);
      add('c-attest', '0x' + String(svm.signing_address || '').toLowerCase().replace(/^0x/, '') === addr && '0x' + String(svg.signing_address || '').toLowerCase().replace(/^0x/, '') === '0x' + String(gw.signing_address || '').toLowerCase().replace(/^0x/, ''), `Server verification names the same model and gateway signers · ${m}`, `model ${String(svm.signing_address || '').slice(0, 12)}… · gateway ${String(svg.signing_address || '').slice(0, 12)}…`);
      add('c-attest', rd.slice(0, 40) === String(gw.signing_address || '').toLowerCase().replace(/^0x/, '') && /^0{24}$/.test(rd.slice(40, 64)) && rd.slice(64, 128) === n, `Gateway report data binds its signer and this tab's fresh nonce · ${m}`, rd.slice(0, 64));
      add('c-attest', sv.protocol === 'near-v4' && !!sv.tdx && sv.tdx.valid === true && svm.verified === true && svg.verified === true && svm.gpu_evidence === 'verified', `Intel TDX and GPU evidence checks (relay-reported) · ${m}`, `tdx ${sv.tdx && sv.tdx.valid} · model ${svm.verified} (gpu ${svm.gpu_evidence}) · gateway ${svg.verified}`);
    } catch (e) {
      add('c-attest', false, `Live attestation failed · ${m}`, e.message);
    }
  }
  $('attest-note').textContent = 'The relay reports the Intel TDX and GPU evidence checks. The checks in this tab confirm that the enclave signer matches the pinned address and that the gateway report data binds a fresh nonce issued by this tab. The pinned signer key is the trust root; the quote itself is not re-verified here.';
  verdict(okAll, okAll ? `All checks passed · release ${m.release} · signed ${m.key_id}` : 'One or more checks failed');
}

function verdict(ok, text) {
  const el = $('verdict');
  el.className = ok ? 'ok' : 'bad';
  el.textContent = text;
}

run().catch((e) => { verdict(false, 'Verifier error: ' + e.message); });
