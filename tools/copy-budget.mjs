#!/usr/bin/env node
// copy-budget.mjs: counts visible copy per landing-page block against the DISTILL budgets.
// Usage: node tools/copy-budget.mjs [site/public/index.html] [--json]
// Reference blocks (SOURCES, footer, demo mock) are reported but not budgeted.

import { readFileSync } from 'node:fs'

const BUDGETS = {
  HERO: 680,     // label + h1 + lede + 3 trust bullets + 4 stat tiles (demo mock excluded)
  PROBLEM: 990,  // 2 paragraphs + comparison table + one record line
  HOW: 1080,     // headline + inspect line + why Venice + snapshot + 3 steps
  'WHY VENICE': 1250, // three cards + closing line
  OFFER: 960,    // two plans + one contrast line
  MARKET: 600,   // three tiles + closing line
  FUND: 500,     // one paragraph + CTAs
}
const EXEMPT = new Set(['SOURCES'])
const VISUAL = ['showcase'] // demo mock inside hero: picture, not copy

const args = process.argv.slice(2)
const json = args.includes('--json')
const file = args.find(a => !a.startsWith('--')) || 'site/public/index.html'
const html = readFileSync(file, 'utf8')

// Strip a subtree: from the opening tag matching `needle` to its balanced close.
function stripSubtree(src, needle) {
  const start = src.indexOf(needle)
  if (start < 0) return src
  const open = src.lastIndexOf('<', start)
  const tag = /<([a-zA-Z0-9]+)/.exec(src.slice(open))?.[1]
  if (!tag) return src
  let i = open, depth = 0
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'g')
  re.lastIndex = open
  let m
  while ((m = re.exec(src))) {
    if (m[1]) depth--; else if (!m[0].endsWith('/>')) depth++
    if (depth === 0) return src.slice(0, open) + src.slice(re.lastIndex)
  }
  return src
}

function visible(x) {
  x = x.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<script[\s\S]*?<\/script>/gi, ' ')
  x = x.replace(/<!--[\s\S]*?-->/g, ' ')
  x = x.replace(/<(br|\/p|\/h\d|\/li|\/div|\/summary|\/dd|\/dt)[^>]*>/gi, '\n')
  x = x.replace(/<[^>]+>/g, ' ')
  x = x.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#\d+;/g, ' ').replace(/&[a-z]+;/g, ' ')
  return x.split('\n').map(l => l.replace(/[ \t]+/g, ' ').trim()).filter(Boolean).join('\n')
}

function syllables(word) {
  const w = word.toLowerCase().replace(/[^a-z]/g, '')
  if (!w) return 0
  if (w.length <= 3) return 1
  const m = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').match(/[aeiouy]{1,2}/g)
  return Math.max(1, m ? m.length : 1)
}

function metrics(text) {
  const chars = text.replace(/\n/g, ' ').length
  const words = text.split(/\s+/).filter(w => /[A-Za-z0-9’']/.test(w))
  const sentences = text.split(/(?<=[.!?])\s+(?=[A-Z“"(])|\n/).filter(s => s.trim().length > 0)
  const syl = words.reduce((n, w) => n + syllables(w), 0)
  const wps = sentences.length ? words.length / sentences.length : 0
  const flesch = words.length ? 206.835 - 1.015 * wps - 84.6 * (syl / words.length) : 0
  return {
    chars,
    words: words.length,
    sentences: sentences.length,
    wordsPerSentence: +wps.toFixed(1),
    flesch: Math.round(flesch),
  }
}

const main = (html.match(/<main[\s\S]*<\/main>/i) || [html])[0]
const parts = main.split(/<!--\s*=+\s*([^=]+?)\s*=+\s*-->/).slice(1)
const blocks = []
if (!parts.length) parts.push('PAGE', main) // no block markers (e.g. demo page): one block

for (let i = 0; i < parts.length; i += 2) {
  const name = parts[i].trim().toUpperCase().replace(/\s*\(.*\)/, '')
  let chunk = parts[i + 1] || ''
  let visual = 0
  for (const cls of VISUAL) {
    const before = visible(chunk).replace(/\n/g, ' ').length
    chunk = stripSubtree(chunk, `class="${cls}`)
    visual += before - visible(chunk).replace(/\n/g, ' ').length
  }
  const text = visible(chunk)
  const m = metrics(text)
  const budget = BUDGETS[name] ?? null
  blocks.push({
    name, ...m, visualChars: visual,
    budget,
    over: budget != null ? m.chars - budget : null,
    ok: budget == null || m.chars <= budget,
    exempt: EXEMPT.has(name),
  })
}

const budgeted = blocks.filter(b => b.budget != null)
const sum = budgeted.reduce((s, b) => s + b.chars, 0)
const bsum = budgeted.reduce((s, b) => s + b.budget, 0)
const total = blocks.reduce((s, b) => s + b.chars, 0)

if (json) {
  console.log(JSON.stringify({ file, blocks, summed: sum, budgetSum: bsum, total }, null, 2))
} else {
  const pad = (s, n) => String(s).padEnd(n)
  console.log(`\n copy budget · ${file}\n`)
  console.log(` ${pad('BLOCK', 10)} ${pad('CHARS', 6)} ${pad('BUDGET', 7)} ${pad('WORDS', 6)} ${pad('W/SENT', 6)} FLESCH  STATUS`)
  for (const b of blocks) {
    const status = b.exempt ? 'reference' : b.budget == null ? '-' : b.ok ? 'under' : `OVER +${b.over}`
    const budgetStr = b.exempt ? 'exempt' : b.budget != null ? String(b.budget) : '-'
    console.log(` ${pad(b.name, 10)} ${pad(b.chars, 6)} ${pad(budgetStr, 7)} ${pad(b.words, 6)} ${pad(b.wordsPerSentence, 6)} ${pad(b.flesch, 6)} ${status}${b.visualChars ? `  (mock ${b.visualChars} excluded)` : ''}`)
  }
  console.log(`\n body copy ${sum} / budget ${bsum} (${Math.round((sum / bsum) * 100)}% of budget) · whole page incl. sources ${total}`)
  const over = budgeted.filter(b => !b.ok)
  if (over.length) { console.log(` over: ${over.map(b => `${b.name} +${b.over}`).join(', ')}`); process.exitCode = 1 }
  else console.log(' all budgeted blocks under budget')
  console.log()
}
