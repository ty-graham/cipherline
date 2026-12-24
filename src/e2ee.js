import * as secp from '@noble/secp256k1';
import { gcm } from '@noble/ciphers/aes';
import { hkdf } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha256';
import { keccak_256 } from '@noble/hashes/sha3';

const INFO = new TextEncoder().encode('ecdsa_encryption');
const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);

const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (s) => Uint8Array.from(s.match(/../g) || [], (h) => parseInt(h, 16));

function aesKeyFrom(privateKey, serverPubRaw) {
  const pub = serverPubRaw.length === 64 ? concat([Uint8Array.of(4), serverPubRaw]) : serverPubRaw;
  const point = secp.getSharedSecret(privateKey, pub, true); // 33 bytes, prefix + x
  return hkdf(sha256, point.slice(1), undefined, INFO, 32);
}
const concat = (parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

/* ================= legacy v1: per-field encryption ================= */

// Encrypt one message -> hex(ephemeral_pub 65 | nonce 12 | ciphertext)
export function encrypt(plaintext, serverPubUncompressedHex) {
  const serverPub = unhex(serverPubUncompressedHex);
  const eph = secp.utils.randomPrivateKey();
  const ephPub = secp.getPublicKey(eph, false); // 65 bytes
  const key = aesKeyFrom(eph, serverPub);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const ct = gcm(key, nonce).encrypt(enc(plaintext));
  const out = new Uint8Array(65 + 12 + ct.length);
  out.set(ephPub, 0); out.set(nonce, 65); out.set(ct, 77);
  return hex(out);
}

// Decrypt one chunk -> utf8 text
export function decrypt(hexStr, clientPrivateKey) {
  const raw = unhex(hexStr.trim());
  const ephPub = raw.slice(0, 65), nonce = raw.slice(65, 77), ct = raw.slice(77);
  const key = aesKeyFrom(clientPrivateKey, ephPub);
  return dec(gcm(key, nonce).decrypt(ct));
}

export function newSessionKeys() {
  const priv = secp.utils.randomPrivateKey();
  const pub = hex(secp.getPublicKey(priv, false));
  return { privateKey: priv, publicKeyHex: pub };
}

export const isEncrypted = (s) => typeof s === 'string' && s.length >= 186 && /^[0-9a-fA-F]+$/.test(s);

// Ethereum-style address of an uncompressed secp256k1 signing key: last 20 bytes of keccak256(pubkey[1:]).
// The TDX report data commits this address; the widget pins the expected address per model.
export function addressFromPublicKey(pubHex) {
  const raw = unhex(String(pubHex || '').replace(/^0x/, ''));
  const body = raw.length === 65 && raw[0] === 4 ? raw.slice(1) : raw;
  if (body.length !== 64) return '';
  const h = keccak_256(body);
  return '0x' + hex(h.slice(12));
}

/* ================= near-v4: sealed full-envelope E2EE (Venice protocol near-v4) =================
   Wire format and framing mirror @nearai/inference-sdk 0.5.0 (MIT, nearai/inference-sdk),
   ecdsa suite (secp256k1 + AES-256-GCM, the suite the pinned Venice signer uses). */

const V4_REQ_DOMAIN = 'nearai-e2ee-request-v4';
const V4_RESP_KEY_DOMAIN = 'nearai-e2ee-response-key-v4';
const V4_RESP_DOMAIN = 'nearai-e2ee-response-v4';
const V4_REQ_MIN_BLOCK = 256;
const V4_RESP_MIN_BLOCK = 64;
const V4_REQ_NONCE = 16;
const V4_RESP_SALT = 16;
const V4_SUITE_ECDSA = 1;
const V4_KIND = { response: 1, event: 2, end: 3, abort: 4 };
const V4_AUTH_TAG = 16;
const u32be = (n) => Uint8Array.of((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const u64be = (n) => {
  const out = new Uint8Array(8);
  const hi = Math.floor(n / 4294967296);
  out.set(u32be(hi >>> 0), 0); out.set(u32be((n >>> 0)), 4);
  return out;
};
function padmeLen(len) {
  if (len <= 1) return len;
  const e = Math.floor(Math.log2(len));
  const s = Math.floor(Math.log2(e)) + 1;
  const z = e - s;
  if (z <= 0) return len;
  const step = 2 ** z;
  return Math.ceil(len / step) * step;
}
function paddedFrameLen(unpaddedLen, minBlock) {
  const padded = Math.max(padmeLen(unpaddedLen), minBlock);
  return Math.ceil(padded / minBlock) * minBlock;
}
// 65-byte uncompressed model public key (0x04 prefix), the canonical key form the AAD binds.
function canonicalModelKey(pubHex) {
  const raw = unhex(String(pubHex || '').replace(/^0x/, ''));
  if (raw.length === 64) return concat([Uint8Array.of(4), raw]);
  if (raw.length === 65 && raw[0] === 4) return raw;
  throw new Error('bad model public key');
}
function v4SharedSecret(priv, canonicalKey) {
  const point = secp.getSharedSecret(priv, canonicalKey, true); // 33 bytes compressed
  return point.slice(1); // x coordinate = shared secret (32 bytes)
}
const v4CipherKey = (sharedSecret) => hkdf(sha256, sharedSecret, undefined, INFO, 32);

// Seal one inner chat request. Returns the outer envelope plus what the reader needs.
export function sealV4Request(inner, modelPubHex, endpointPath = '/v1/chat/completions') {
  const outerModel = inner && inner.model;
  if (typeof outerModel !== 'string' || !outerModel.trim()) throw new Error('inner request needs a model');
  const outerStream = inner.stream === true;
  const modelKey65 = canonicalModelKey(modelPubHex);
  const nonce = crypto.getRandomValues(new Uint8Array(V4_REQ_NONCE));
  const unixSecs = Math.floor(Date.now() / 1000);
  const innerBytes = enc(JSON.stringify(inner));
  const frameLen = paddedFrameLen(29 + innerBytes.length, V4_REQ_MIN_BLOCK);
  const frame = new Uint8Array(frameLen);
  frame[0] = 4;
  frame.set(u64be(unixSecs), 1);
  frame.set(nonce, 9);
  frame.set(u32be(innerBytes.length), 25);
  frame.set(innerBytes, 29);
  // The AAD binds the client's reply key (canonical 65-byte form), as in the near-v4 reference client.
  const priv = secp.utils.randomPrivateKey();
  const pub65 = secp.getPublicKey(priv, false);
  const replyKey65 = pub65;
  const aad = concat([
    enc(V4_REQ_DOMAIN), Uint8Array.of(V4_SUITE_ECDSA), replyKey65, Uint8Array.of(0),
    enc(endpointPath), Uint8Array.of(0), enc(outerModel), Uint8Array.of(0, outerStream ? 1 : 0),
  ]);
  const sharedSecret = v4SharedSecret(priv, modelKey65);
  const key = v4CipherKey(sharedSecret);
  const gcmNonce = crypto.getRandomValues(new Uint8Array(12));
  const ct = gcm(key, gcmNonce, aad).encrypt(frame);
  const encryptedRequest = hex(concat([pub65, gcmNonce, ct]));
  const envelope = { model: outerModel, stream: outerStream, encrypted_request: encryptedRequest };
  return {
    envelope,
    clientPrivateKey: priv,
    clientPubKeyHex: hex(pub65.slice(1)), // 64-byte raw public key for X-Venice-TEE-Client-Pub-Key
    reader: makeV4Reader({ replyKey: replyKey65, clientPrivateKey: priv, sharedSecret, requestNonce: nonce, endpointPath, outerStream }),
  };
}

function v4ResponseKey(sharedSecret, salt, replyKey, requestNonce) {
  const info = concat([enc(V4_RESP_KEY_DOMAIN), Uint8Array.of(V4_SUITE_ECDSA), replyKey, Uint8Array.of(0), requestNonce]);
  return hkdf(sha256, sharedSecret, salt, info, 32);
}
function v4ResponseAad({ replyKey, requestNonce, salt, endpointPath, outerStream, frameKind, seq, isFinal }) {
  return concat([
    enc(V4_RESP_DOMAIN), Uint8Array.of(V4_SUITE_ECDSA), replyKey, Uint8Array.of(0),
    requestNonce, Uint8Array.of(0), salt, Uint8Array.of(0),
    enc(endpointPath), Uint8Array.of(0, outerStream ? 1 : 0, 0, frameKind, 0),
    u64be(seq), Uint8Array.of(isFinal ? 1 : 0),
  ]);
}

// Stateful reader for one sealed response (SSE stream or single JSON body). Fails closed.
// pushRecord(text) -> array of decrypted payload objects (OpenAI chunks); throws on any tamper.
export function makeV4Reader({ replyKey, clientPrivateKey, sharedSecret, requestNonce, endpointPath, outerStream }) {
  let seq = 0;
  let salt = null;
  let endSeen = false;
  let doneSeen = false;
  let abortErr = null;
  const decodeFrame = (frame) => {
    if (frame.length < 4) throw new Error('short frame');
    const innerLen = (frame[0] << 24 | frame[1] << 16 | frame[2] << 8 | frame[3]) >>> 0;
    const payloadEnd = 4 + innerLen;
    if (!innerLen || payloadEnd > frame.length || frame.length !== paddedFrameLen(payloadEnd, V4_RESP_MIN_BLOCK)) throw new Error('bad frame length');
    for (let i = payloadEnd; i < frame.length; i++) if (frame[i] !== 0) throw new Error('bad frame padding');
    return frame.subarray(4, payloadEnd);
  };
  const decryptPayload = (ciphertext, frameKind, isFinal) => {
    if (typeof ciphertext !== 'string' || !ciphertext || ciphertext.length % 2 || !/^[0-9a-fA-F]+$/.test(ciphertext)) throw new Error('bad ciphertext');
    const blob = unhex(ciphertext);
    if (blob.length < V4_RESP_SALT + 12 + V4_AUTH_TAG) throw new Error('short ciphertext');
    const gotSalt = blob.subarray(0, V4_RESP_SALT);
    if (salt && !equalBytes(salt, gotSalt)) throw new Error('response salt changed');
    salt = salt || gotSalt;
    const gcmNonce = blob.subarray(V4_RESP_SALT, V4_RESP_SALT + 12);
    const ctwt = blob.subarray(V4_RESP_SALT + 12);
    const key = v4ResponseKey(sharedSecret, salt, replyKey, requestNonce);
    const aad = v4ResponseAad({ replyKey, requestNonce, salt, endpointPath, outerStream, frameKind, seq, isFinal });
    let plain;
    try { plain = gcm(key, gcmNonce, aad).decrypt(ctwt); } catch { throw new Error('decrypt failed'); }
    const payloadBytes = decodeFrame(plain);
    let payload;
    try { payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payloadBytes)); } catch { throw new Error('bad payload json'); }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('bad payload');
    return payload;
  };
  const ALLOWED_META = new Set(['id', 'object', 'created', 'model', 'service_tier', 'usage']);
  const checkOuterMeta = (obj, cipherKeys) => {
    for (const k of Object.keys(obj)) {
      if (cipherKeys.includes(k)) continue;
      if (!ALLOWED_META.has(k)) throw new Error('unexpected field ' + k);
    }
  };
  return {
    get ended() { return endSeen && doneSeen; },
    // One SSE record (data payload string). Returns decrypted OpenAI chunk objects.
    pushSseRecord(recordText) {
      if (doneSeen) { if (recordText.trim() !== '') throw new Error('trailing data after DONE'); return []; }
      const lines = recordText.split(/\r\n|\r|\n/);
      const data = lines.filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n');
      if (data === '') throw new Error('empty record');
      if (data === '[DONE]') {
        if (!endSeen) throw new Error('stream ended without encrypted_end');
        doneSeen = true;
        return [];
      }
      let obj;
      try { obj = JSON.parse(data); } catch { throw new Error('bad sse json'); }
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('bad sse chunk');
      checkOuterMeta(obj, ['encrypted_event', 'encrypted_end', 'encrypted_abort']);
      const kinds = ['encrypted_event', 'encrypted_end', 'encrypted_abort'].filter((k) => Object.prototype.hasOwnProperty.call(obj, k));
      if (kinds.length !== 1) throw new Error('bad sse chunk');
      if (endSeen) throw new Error('event after encrypted_end');
      if (kinds[0] === 'encrypted_event') {
        const payload = decryptPayload(obj.encrypted_event, V4_KIND.event, false);
        if (obj.id != null && payload.id !== obj.id) throw new Error('id mismatch');
        seq++;
        return [payload];
      }
      if (kinds[0] === 'encrypted_end') {
        const payload = decryptPayload(obj.encrypted_end, V4_KIND.end, true);
        const keys = Object.keys(payload);
        if (keys.length !== 1 || keys[0] !== 'chunk_count' || payload.chunk_count !== seq || !Number.isInteger(payload.chunk_count)) throw new Error('bad encrypted_end');
        endSeen = true;
        return [];
      }
      const payload = decryptPayload(obj.encrypted_abort, V4_KIND.abort, true);
      if (payload.chunk_count !== seq) throw new Error('bad encrypted_abort');
      const msg = (payload.error && payload.error.message) || 'stream aborted';
      abortErr = new Error('aborted: ' + msg);
      endSeen = true;
      throw abortErr;
    },
    // Non-streaming body: { encrypted_response: hex, ...meta }
    pushJsonBody(obj) {
      checkOuterMeta(obj, ['encrypted_response']);
      const payload = decryptPayload(obj.encrypted_response, V4_KIND.response, true);
      if (obj.id != null && payload.id !== obj.id) throw new Error('id mismatch');
      endSeen = true; doneSeen = true;
      return payload;
    },
    // Call after the body ends: throws unless a complete, authenticated stream was read.
    finish() {
      if (abortErr) throw abortErr;
      if (!endSeen || !doneSeen) throw new Error('stream truncated before encrypted_end');
    },
  };
}
function equalBytes(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

/* ---- byte-bound response receipts (GET /api/v1/tee/signature, near-v4) ---- */
const sha256hex = (bytes) => hex(sha256(bytes));
const ethPersonalHash = (text) => {
  const msg = enc(text);
  return keccak_256(concat([enc(`\x19Ethereum Signed Message:\n${msg.length}`), msg]));
};
// Recover the Ethereum address that signed `text` (65-byte r|s|v signature hex).
export function recoverSignerAddress(text, sigHex) {
  const sig = unhex(String(sigHex || '').replace(/^0x/, ''));
  if (sig.length !== 65) return '';
  const r = sig.subarray(0, 32), s = sig.subarray(32, 64);
  let v = sig[64];
  if (v >= 27) v -= 27;
  if (v !== 0 && v !== 1) return '';
  const hash = ethPersonalHash(text);
  const sSig = new secp.Signature(bytesToBigInt(r), bytesToBigInt(s), v, false);
  let pub;
  try { pub = sSig.recoverPublicKey(hash); } catch { return ''; }
  const raw = pub.toBytes ? pub.toBytes(false) : pub;
  const body = raw.length === 65 && raw[0] === 4 ? raw.slice(1) : raw;
  if (body.length !== 64) return '';
  return '0x' + hex(keccak_256(body).slice(12));
}
const bytesToBigInt = (b) => BigInt('0x' + (hex(b) || '0'));
// Verify a near-v4 receipt against the attestation this tab verified before sending.
// attest: { modelSigner, gatewaySigner } (lowercase 0x addresses), canonicalModel: inner model id.
export function verifyV4Receipt({ receipt, requestBytes, responseBytes, canonicalModel, modelSigner, gatewaySigner }) {
  if (!receipt || typeof receipt !== 'object') return { ok: false, reason: 'no receipt' };
  const kind = receipt.signature_kind;
  const algo = String(receipt.signing_algo || '');
  if (algo !== 'ecdsa') return { ok: false, reason: 'unexpected signing algorithm' };
  const reqHash = sha256hex(requestBytes);
  const respHash = sha256hex(responseBytes);
  const expectedText = kind === 'provider_tee' ? `${canonicalModel}:${reqHash}:${respHash}` : `${reqHash}:${respHash}`;
  if (kind !== 'provider_tee' && kind !== 'gateway') return { ok: false, reason: 'unknown signature kind' };
  if (String(receipt.text || '') !== expectedText) return { ok: false, reason: 'signed text does not bind these bytes' };
  const want = String(kind === 'provider_tee' ? modelSigner : gatewaySigner || '').toLowerCase();
  const signed = String(receipt.signing_address || '').toLowerCase();
  if (!want || signed !== want) return { ok: false, reason: 'receipt signer is not the attested enclave' };
  const recovered = recoverSignerAddress(expectedText, receipt.signature).toLowerCase();
  if (!recovered || recovered !== want) return { ok: false, reason: 'signature does not recover to the attested enclave' };
  return { ok: true, kind, signer: want, requestHash: reqHash, responseHash: respHash };
}
