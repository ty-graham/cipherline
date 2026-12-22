// HTML → Markdown for agent-readable mirrors of PrivateLantern pages.
// Small, dependency-free, tuned to our own hand-written pages (well-formed,
// semantic blocks, tables, links). Not a general-purpose HTML parser.

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  mdash: '—', ndash: '–', hellip: '…', middot: '·', rarr: '→', larr: '←',
  copy: '©', reg: '®', trade: '™', times: '×', deg: '°', bull: '•',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', shy: '',
};

export function decodeEntities(s) {
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    return Object.prototype.hasOwnProperty.call(ENTITIES, e) ? ENTITIES[e] : m;
  });
}

const stripTags = (s) => decodeEntities(s.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();

function tableToMarkdown(tbl) {
  const rows = [];
  const trRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let m;
  while ((m = trRe.exec(tbl))) {
    const cells = [];
    const cellRe = /<(th|td)[^>]*>([\s\S]*?)<\/\1>/gi;
    let c;
    while ((c = cellRe.exec(m[1]))) {
      cells.push(stripTags(c[2]).replace(/\|/g, '\\|'));
    }
    if (cells.length) rows.push(cells);
  }
  if (!rows.length) return '';
  const width = Math.max(...rows.map((r) => r.length));
  const pad = (r) => r.concat(Array(width - r.length).fill(''));
  const out = [];
  rows.forEach((r, i) => {
    out.push('| ' + pad(r).join(' | ') + ' |');
    if (i === 0) out.push('|' + Array(width).fill(' --- ').join('|') + '|');
  });
  return out.join('\n');
}

export function htmlToMarkdown(html, { keepNav = true } = {}) {
  let body = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|svg|noscript|template|head)\b[^>]*>[\s\S]*?<\/\1>/gi, (m) => (m.slice(0, 5).toLowerCase() === '<head' ? '' : ''));
  if (!keepNav) {
    body = body.replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi, '');
  }
  // Drop decorative leftovers and the skip link.
  body = body.replace(/<a[^>]*class="skip"[^>]*>[\s\S]*?<\/a>/gi, '');
  body = body.replace(/<nav[^>]*class="mobilenav"[^>]*>[\s\S]*?<\/nav>/gi, '');
  // Adjacent inline elements with no source whitespace read as one word; split them.
  body = body.replace(/<\/(span|a|b|strong|em|small|code|sup)>\s*<(?=[a-zA-Z])/g, (m, t) => (m.includes('<\/a>') && /^<\/(span|a)/.test(m) ? m : m));
  body = body.replace(/<\/span>(?=[A-Za-z0-9])/g, '</span> ');
  body = body.replace(/<\/span>\s*<span\b/g, '</span> · <span');
  body = body.replace(/<\/a>\s*<a\b/g, '</a> · <a');
  body = body.replace(/<[^>]+aria-hidden="true"[^>]*>[\s\S]*?<\/[a-z0-9]+>/gi, '');
  body = body.replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, (t) => `\n\n${tableToMarkdown(t)}\n\n`);
  body = body.replace(/<br\s*\/?>/gi, '\n');
  body = body.replace(/<hr\s*\/?>/gi, '\n\n---\n\n');

  const tokens = body.split(/(<[^>]+>)/);
  const lines = [];
  let cur = '';
  const lists = [];
  const links = [];
  let inCode = false;

  const flush = () => {
    const text = cur.replace(/[ \t]+/g, ' ').trim();
    if (text) lines.push(text);
    cur = '';
  };
  const heading = /^h([1-6])$/;
  const blockOpen = /^(div|section|article|header|footer|main|aside|p|ul|ol|dl|dt|dd|blockquote|details|summary|figure|figcaption|form|fieldset|nav)$/i;

  for (const tok of tokens) {
    if (!tok) continue;
    if (tok[0] !== '<') {
      let t = decodeEntities(tok).replace(/[ \t\r]+/g, ' ').replace(/ ?\n ?/g, '\n');
      if (inCode) t = t.replace(/`/g, '\\`');
      cur += t;
      continue;
    }
    const close = tok[1] === '/';
    const nameMatch = tok.match(/^<\/?\s*([a-zA-Z0-9]+)/);
    if (!nameMatch) continue;
    const name = nameMatch[1].toLowerCase();
    const hm = name.match(heading);
    if (hm) {
      if (!close) {
        flush();
        cur = '#'.repeat(Number(hm[1])) + ' ';
      } else {
        flush();
      }
      continue;
    }
    if (name === 'ul' || name === 'ol') {
      if (!close) {
        flush();
        lists.push({ type: name, n: 0 });
      } else {
        flush();
        lists.pop();
      }
      continue;
    }
    if (name === 'li') {
      flush();
      if (!close) {
        const top = lists[lists.length - 1];
        if (top && top.type === 'ol') {
          top.n += 1;
          cur = `${top.n}. `;
        } else {
          cur = '- ';
        }
      }
      continue;
    }
    if (name === 'a') {
      if (!close) {
        const href = (tok.match(/\bhref\s*=\s*"([^"]*)"/i) || [])[1] || '';
        links.push({ href: decodeEntities(href), idx: cur.length });
      } else {
        const l = links.pop();
        if (l) {
          const text = cur.slice(l.idx).trim();
          if (l.href && text && !/^javascript:/i.test(l.href) && !l.href.startsWith('#')) {
            cur = cur.slice(0, l.idx) + `[${text}](${l.href})`;
          } else if (text) {
            // Keep the visible text (plus anchor) for in-page links.
            cur = cur.slice(0, l.idx) + (l.href.startsWith('#') ? text : text);
          }
        }
      }
      continue;
    }
    if (name === 'strong' || name === 'b') { cur += '**'; continue; }
    if (name === 'em') { cur += '*'; continue; }
    if (name === 'i') { continue; }
    if (name === 'small') { flush(); continue; }
    if (name === 'code') { if (!inCode) cur += '`'; continue; }
    if (name === 'pre') { if (!close) { flush(); inCode = true; cur = '```\n'; } else { cur += '\n```'; flush(); inCode = false; } continue; }
    if (name === 'img') {
      const alt = (tok.match(/\balt\s*=\s*"([^"]*)"/i) || [])[1];
      if (alt) cur += decodeEntities(alt);
      continue;
    }
    if (name === 'br') { cur += '\n'; continue; }
    if (blockOpen.test(name) || name === 'tr' || name === 'td' || name === 'th' || name === 'tbody' || name === 'thead') {
      flush();
      continue;
    }
    // Inline spans, small, sup, time, etc. contribute text only.
  }
  flush();

  // Tidy: collapse empty emphasis markers, stray punctuation, excess blank lines.
  return lines
    .map((l) => {
      let s = l.replace(/\*\*\*\*/g, '**').replace(/\*\*\s*\*\*/g, '').replace(/^\s+|\s+$/g, '');
      if ((s.match(/\*\*/g) || []).length % 2 === 1) s = s.replace(/\*\*(?=[^*]*$)/, '');
      if ((s.match(/(^|[^*])\*(?!\*)/g) || []).length % 2 === 1) s = s.replace(/\*(?=[^*]*$)/, '');
      return s.trim();
    })
    .filter((l) => l && !/^[-*#]+\s*$/.test(l) && !/^\*\*?\*?$/.test(l))
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
