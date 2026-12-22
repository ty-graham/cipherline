// Checks every authoritative source URL behind data/national.json.
// Usage: node tools/brain-check.mjs [--json]
// Exit 1 if any URL fails (4xx/5xx/network) so a scheduled job can flag it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'data/brain-sources.json'), 'utf8'));
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36 PrivateLanternBrainCheck/2.0';

async function check(url) {
  const init = { redirect: 'follow', headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8' }, signal: AbortSignal.timeout(20000) };
  try {
    let r = await fetch(url, { method: 'HEAD', ...init });
    if (r.status === 405 || r.status === 501 || r.status === 403 || r.status === 404) r = await fetch(url, { method: 'GET', ...init });
    // 403 usually means Cloudflare bot protection, not a dead page; flag it but do not fail.
    return { url, status: r.status, ok: r.ok, blocked: r.status === 403, final: r.url };
  } catch (e) {
    return { url, status: 0, ok: false, error: e.message };
  }
}

const results = [];
const queue = manifest.sources.map((s) => s.url);
let i = 0;
async function worker() {
  while (i < queue.length) {
    const url = queue[i++];
    const r = await check(url);
    results.push(r);
    if (!process.argv.includes('--json')) console.log(`${r.ok ? 'ok  ' : r.blocked ? 'bot ' : 'FAIL'} ${String(r.status).padEnd(3)} ${r.url}`);
  }
}
await Promise.all(Array.from({ length: 4 }, worker));
results.sort((a, b) => a.url.localeCompare(b.url));
const failed = results.filter((r) => !r.ok && !r.blocked);
const blocked = results.filter((r) => r.blocked);
console.log(`\n${results.length - failed.length}/${results.length} sources reachable (${blocked.length} bot-blocked 403; spot-check in a browser)`);
if (process.argv.includes('--json')) console.log(JSON.stringify({ checked_at: new Date().toISOString(), results }, null, 2));
process.exit(failed.length ? 1 : 0);
