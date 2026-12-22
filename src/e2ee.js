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
