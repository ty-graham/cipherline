// Builds static/corpus.json: cleaned, chunked, deduped page text from data/raw.json
const fs = require('fs');

const raw = JSON.parse(fs.readFileSync('data/raw.json', 'utf8'));
const NOISE = /^(menu|skip to content|search for:|back to top|share this|follow us|subscribe|sign up|donate now)$/i;

const clean = (t) =>
  t.split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length > 2 && !NOISE.test(l))
    .join(' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`#]+/g, '')
    .replace(/\(\+186\*{4}\d+\)/g, '')
    .replace(/\s+/g, ' ');

const chunks = [];
for (const p of raw) {
  const body = clean(p.text);
  const sentences = body.split(/(?<=[.!?:])\s+/);
  let buf = '';
  for (const s of sentences) {
    if ((buf + ' ' + s).length > 850 && buf) {
      chunks.push({ u: p.url, t: p.title, x: buf.trim() });
      buf = s;
    } else buf += ' ' + s;
  }
  if (buf.trim().length > 120) chunks.push({ u: p.url, t: p.title, x: buf.trim() });
}

// dedupe identical text
const seen = new Set();
const uniq = chunks.filter((c) => {
  const k = c.x.slice(0, 120);
  if (seen.has(k)) return false;
  seen.add(k);
  return true;
});

fs.mkdirSync('static', { recursive: true });
fs.writeFileSync('static/corpus.json', JSON.stringify(uniq));
console.log('chunks', uniq.length, 'bytes', fs.statSync('static/corpus.json').size);
fs.writeFileSync('data/pages.json', JSON.stringify(raw.map((p) => ({ u: p.url, t: p.title }))));
