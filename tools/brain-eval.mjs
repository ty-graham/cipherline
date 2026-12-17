// Evaluates the Cipherline general knowledge base (static/base.json) with the
// same BM25 retrieval the widget runs in the browser.
// Usage: node tools/brain-eval.mjs
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const base = JSON.parse(fs.readFileSync(path.join(root, 'static/base.json'), 'utf8'));
const widgetSrc = fs.readFileSync(path.join(root, 'src/widget.js'), 'utf8');

const STOP = new Set(widgetSrc.match(/const STOP = new Set\('([^']+)'\.split\(' '\)\);/)[1].split(' '));
const tok = (s) => (s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z0-9][a-z0-9'-]{1,}/g) || []).filter((t) => !STOP.has(t));

const SYN = new Function('return ' + widgetSrc.match(/const SYN = (\{[\s\S]*?\n\});/)[1])();

const corpus = base.map((c) => ({ ...c }));
const df = {}; let total = 0;
for (const c of corpus) {
  c.toks = tok(c.x + ' ' + c.t + ' ' + (c.k || ''));
  total += c.toks.length;
  new Set(c.toks).forEach((t) => { df[t] = (df[t] || 0) + 1; });
}
const N = corpus.length, avgdl = total / N, idf = {};
for (const t of Object.keys(df)) idf[t] = Math.log(1 + (N - df[t] + 0.5) / (df[t] + 0.5));
const vocab = Object.keys(idf);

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
function expandFuzzy(qt) {
  const out = [];
  for (const t of qt) {
    if (idf[t] || t.length < 4) continue;
    const maxD = t.length >= 8 ? 2 : 1; let best = null, bestD = maxD + 1;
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
  let qt = tok(q); if (!qt.length) return [];
  qt = [...new Set([...qt, ...expandFuzzy(qt)])];
  qt = [...new Set([...qt, ...qt.flatMap((t) => SYN[t] || [])])];
  const qset = new Set(qt);
  const k1 = 1.4, b = 0.72;
  const scored = corpus.map((c) => {
    let s = 0; const tf = {};
    c.toks.forEach((t) => { tf[t] = (tf[t] || 0) + 1; });
    const titleToks = new Set(tok(c.t + ' ' + (c.k || '')));
    let matched = 0;
    qt.forEach((t) => {
      if (!tf[t]) return; matched++;
      s += idf[t] * (tf[t] * (k1 + 1)) / (tf[t] + k1 * (1 - b + b * c.toks.length / avgdl));
    });
    Object.keys(qset).forEach((t) => { if (titleToks.has(t)) s += 1.6; });
    return { c, s, matched };
  });
  return scored.sort((a, b2) => b2.s - a.s).slice(0, k).filter((x) => x.s > 2.4 && x.matched >= 1);
}

const cases = [
  ['What is DV?', /domestic violence/i],
  ['he tracks my location on my phone', /phone being tracked/i],
  ['how can I check if there is an airtag in my car', /car is tracked|AirTags/i],
  ['my boyfriend chokes me', /Strangulation/i],
  ['is choking dangerous', /Strangulation/i],
  ['how do I get a restraining order', /protection order\?/i],
  ['do I need a lawyer for a restraining order', /lawyer/i],
  ['can I get a protection order in another state', /another state/i],
  ['will I be deported if I leave', /Immigration status/i],
  ['can I get a visa without my husband', /VAWA/i],
  ['what is a u visa', /U visa/i],
  ['what should I pack to go to a shelter', /What to bring/i],
  ['do I need ID at the shelter', /need ID/i],
  ['I need somewhere to sleep tonight', /shelter/i],
  ['what happens when I call the hotline', /What happens when you call a hotline/i],
  ['he says I imagine things, I feel crazy', /gaslighting/i],
  ['he controls all the money', /financial abuse/i],
  ['is it abuse if he does not hit me', /nobody hits me|Types of abuse/i],
  ['he threatened to kill me', /serious danger/i],
  ['he has a gun', /Guns/i],
  ["I'm pregnant and scared", /Pregnancy/i],
  ['can he get custody of our kids', /custody/i],
  ['my teen is in a bad relationship', /Dating violence/i],
  ['how do I help a friend who is being abused', /help a friend/i],
  ['I want to kill myself', /Mental health/i],
  ['what is 988', /988 or 211/i],
  ['my partner withholds my medicine and wheelchair', /Disability/i],
  ["I'm a man being abused", /serve men/i],
  ["I'm gay and he threatens to out me", /LGBTQ/i],
  ['my mom is 75 and being abused', /older adults/i],
  ["I'm Native American and need help", /StrongHearts/i],
  ['rape kit', /forensic exam/i],
  ['what is the power and control wheel', /Power and Control Wheel/i],
  ['what is the danger assessment', /Danger Assessment/i],
  ['what is coercive control', /coercive control/i],
  ['how to document abuse', /Documenting/i],
  ['can my smart home camera spy on me', /Smart home/i],
  ['what is stalkerware', /stalkerware/i],
  ['safe browsing and clearing history', /Safe browsing/i],
  ['I am homeless after leaving', /Housing help/i],
  ['section 8 eviction after abuse', /VAWA housing/i],
  ["I can't afford a lawyer", /legal help/i],
  ['do I have to press charges', /press charges/i],
  ['what happens if I call police', /call the police/i],
  ['Is a protection order from another state enforceable', /another state/i],
  ['¿Necesito llevar identificación al refugio?', /need ID/i],
  ['¿Cómo sé si mi carro está rastreado?', /car is tracked/i],
  ['¿Qué pasa cuando llamo a la línea de crisis?', /what happens when you call a hotline/i],
  ['¿Cómo obtengo una orden de protección?', /protection order/i],
  ['mi esposo controla el dinero', /financial abuse/i],
  ['quiero dejar a mi pareja tengo miedo', /leaving|danger/i],
  ['custodia de mis hijos', /custody/i],
  ['vivienda después de salir', /Housing help/i],
  ['¿Qué es el abuso sexual?', /Sexual assault/i],
];

let top5 = 0, top1 = 0; const misses = [];
cases.forEach(([q, re], i) => {
  const hits = search(q, 5);
  const hit = hits.findIndex((h) => re.test(h.c.t) || re.test(h.c.k || ''));
  if (hit === 0) top1++;
  if (hit >= 0) top5++;
  if (!(hit === 0)) {
    const res = hits.map((h) => h.c.t + (re.test(h.c.t + ' ' + (h.c.k || '')) ? ' *' : ''));
    if (hit < 0) misses.push({ q, res });
    else misses.push({ q, res, note: 'not top-1' });
  }
});
console.log(`cases ${cases.length}  top-1 ${top1}/${cases.length}  top-5 ${top5}/${cases.length}`);
for (const m of misses) console.log('-', m.q, m.note || '', '=>', m.res.join(' | '));
if (process.argv.includes('--verbose')) cases.forEach(([q]) => console.log(q, '=>', search(q).map((h) => h.c.t).join(' | ')));
// Quality bar: every question must hit the right topic in the top 5; top-1 >= 75%.
process.exit(top5 === cases.length && top1 >= Math.ceil(cases.length * 0.75) ? 0 : 1);
