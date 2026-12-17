// Builds static/corpus.json: cleaned, chunked, deduped text from data/raw.json
// (the site crawl) plus every document in org/ (the program's own drop folder).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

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

/* ---------- org/ drop folder ---------- */

const ORG_DIR = 'org';
const ORG_OUT = path.join('static', 'org');
const ORG_SKIP = new Set(['readme.md', 'readme.txt', '.gitkeep', '.ds_store']);
const ORG_EXT = new Set(['.md', '.markdown', '.txt', '.csv', '.html', '.htm', '.pdf', '.docx']);

function walk(dir, base = dir) {
  const out = [];
  for (const name of fs.readdirSync(dir).sort()) {
    const abs = path.join(dir, name);
    const st = fs.statSync(abs);
    if (st.isDirectory()) out.push(...walk(abs, base));
    else out.push(path.relative(base, abs));
  }
  return out;
}

const decodeEnt = (s) =>
  s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0*39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)));

function stripHtml(html) {
  return decodeEnt(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<\/(p|div|li|tr|h[1-6]|section|article)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  );
}

function unescapePdf(s) {
  return s.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_, c) => {
    if (/^[0-7]/.test(c)) return String.fromCharCode(parseInt(c, 8));
    return { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' }[c] ?? c;
  });
}

// Last-resort PDF text: inflate streams and read the strings inside BT ... ET blocks.
// Works for simple text PDFs; anything with embedded/CID fonts should use pdftotext.
function naivePdf(buf) {
  const s = buf.toString('latin1');
  const out = [];
  const re = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m;
  while ((m = re.exec(s))) {
    let content = m[1];
    try {
      const inf = zlib.inflateSync(Buffer.from(m[1], 'latin1'));
      content = inf.toString('latin1');
    } catch {}
    if (!/BT[\s\S]*ET/.test(content)) continue;
    const blocks = content.match(/BT[\s\S]*?ET/g) || [];
    for (const b of blocks) {
      const parts = [];
      for (const p of b.matchAll(/\(((?:\\.|[^\\()])*)\)/g)) parts.push(unescapePdf(p[1]));
      if (parts.length) out.push(parts.join(' '));
    }
  }
  return out.join('\n');
}

function readPdf(abs) {
  try {
    return execFileSync('pdftotext', ['-layout', abs, '-'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch {}
  try { return naivePdf(fs.readFileSync(abs)); } catch { return ''; }
}

function readDocx(abs) {
  try {
    const xml = execFileSync('unzip', ['-p', abs, 'word/document.xml'], { encoding: 'utf8', maxBuffer: 96 * 1024 * 1024 });
    return decodeEnt(xml.replace(/<\/w:p>/g, '\n').replace(/<w:tab\/>/g, '\t').replace(/<[^>]+>/g, ''));
  } catch { return ''; }
}

function titleFor(abs, text, rel) {
  const html = /\.html?$/i.test(rel) ? fs.readFileSync(abs, 'utf8') : '';
  if (html) {
    const t = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    if (t && t[1].trim()) return decodeEnt(t[1].trim()).slice(0, 120);
  }
  const h = text.match(/^\s{0,3}#\s+(.+)$/m) || text.match(/^\s*(.+)\n[-=]{3,}\s*$/m);
  if (h && h[1].trim()) return h[1].replace(/[*_`]/g, '').trim().slice(0, 120);
  return path.basename(rel, path.extname(rel)).replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
}

const orgDocs = [];
fs.rmSync(ORG_OUT, { recursive: true, force: true });
fs.mkdirSync(ORG_OUT, { recursive: true });

if (fs.existsSync(ORG_DIR) && fs.statSync(ORG_DIR).isDirectory()) {
  for (const rel of walk(ORG_DIR)) {
    const base = path.basename(rel);
    if (ORG_SKIP.has(base.toLowerCase()) || base.startsWith('.')) continue;
    const ext = path.extname(rel).toLowerCase();
    const abs = path.join(ORG_DIR, rel);
    if (!ORG_EXT.has(ext)) {
      console.warn(`org: skipping ${rel} (unsupported type ${ext || 'none'}; use md/txt/csv/html/pdf/docx)`);
      continue;
    }
    let text = '';
    try {
      if (ext === '.pdf') text = readPdf(abs);
      else if (ext === '.docx') text = readDocx(abs);
      else if (ext === '.html' || ext === '.htm') text = stripHtml(fs.readFileSync(abs, 'utf8'));
      else text = fs.readFileSync(abs, 'utf8');
    } catch (e) {
      console.warn(`org: could not read ${rel}: ${e.message}`);
      continue;
    }
    if (ext === '.csv') text = text.replace(/,/g, ' ');
    if (!text || !text.trim()) {
      console.warn(`org: no text extracted from ${rel} (scanned PDF? paste the text as .md or run pdftotext/OCR)`);
      continue;
    }
    const dest = path.join(ORG_OUT, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(abs, dest);
    orgDocs.push({
      url: 'org/' + rel.split(path.sep).map(encodeURIComponent).join('/'),
      title: titleFor(abs, text, rel),
      text,
    });
  }
}

/* ---------- chunk the crawl + the drop folder ---------- */

const sources = [...raw, ...orgDocs];
const chunks = [];
for (const p of sources) {
  const body = clean(p.text);
  const sentences = body.split(/(?<=[.!?:])\s+/);
  let buf = '';
  for (const s of sentences) {
    if ((buf + ' ' + s).length > 850 && buf) {
      chunks.push({ u: p.url, t: p.title, x: buf.trim() });
      buf = s;
    } else buf += ' ' + s;
  }
  const minLen = p.url.startsWith('org/') ? 30 : 120;
  if (buf.trim().length > minLen) chunks.push({ u: p.url, t: p.title, x: buf.trim() });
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
console.log('pages', raw.length, '· org docs', orgDocs.length, '· chunks', uniq.length, '· bytes', fs.statSync('static/corpus.json').size);
fs.writeFileSync('data/pages.json', JSON.stringify(sources.map((p) => ({ u: p.url, t: p.title }))));
