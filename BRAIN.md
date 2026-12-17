# Cipherline general knowledge base (the "brain")

`static/base.json` ships with the widget. It is fetched by the browser, indexed
with BM25 in the tab, and the top 5 passages are sent (encrypted) as context to
the model. Nothing in the brain leaves the tab in the clear, and updating the
file updates every widget on its next page load.

**Current size:** 82 entries, 14 categories, 58 KB (about 17 KB gzipped).
**Last verified:** 2026-12-17.

## Why it exists

An organisation's own pages answer only some visitor questions (mean 45% in our
10-site audit). The general brain fills the gap with sourced, national guidance
for definitions, options, and what to expect — while the prompt still prefers
the organisation's own pages for anything local.

## Entry schema

```json
{
  "t": "What is a protection order?",
  "s": "WomensLaw.org",
  "u": "https://www.womenslaw.org/laws/general/restraining-orders",
  "x": "2-4 plain-language sentences...",
  "scope": "base",
  "cat": "legal",
  "k": "protection order restraining order court stay away",
  "rev": "2026-12-17"
}
```

- `t` title — phrased the way a visitor asks it; used for title boosting.
- `s` source name, `u` exact source URL, linked from "Retrieved from".
- `x` the answer text. 300–560 characters. Set in the widget's prompt as a
  `(General — source)` passage.
- `k` retrieval keywords (English) — synonyms and alternate phrasings. Indexed
  alongside title + text, with title-level boost.
- `cat` category (below), `rev` date this entry was last verified by a human.

Retrieval: BM25 (`k1 = 1.4`, `b = 0.72`), synonym + fuzzy expansion, score
threshold 2.4, at least 1 matched term. Site passages get a 1.18× boost.

## Categories

| category | entries | what belongs here |
|---|---|---|
| basics | 15 | definitions, abuse types, coercive control, dynamics |
| risk | 8 | lethality indicators, strangulation, TBI, guns, pregnancy |
| safety | 7 | safety planning (staying, leaving, after, children, work), documenting |
| tech | 8 | tracking, car trackers, AirTags, stalkerware, accounts, smart home, stalking, safe browsing |
| legal | 10 | protection orders, violations, enforcement, police, custody, legal help |
| services | 14 | national hotlines, hotline call, shelter basics, who is served, CT, advocates, helping a friend |
| immigration | 3 | status & abuse, VAWA self-petition, U visa |
| housing | 2 | VAWA housing protections, housing after leaving |
| work / money | 2 | job/address privacy, money safety plan |
| health | 4 | sexual assault options, forensic exam, mental health/988, talking to a doctor |
| children | 2 | supporting children, teen dating violence |
| communities | 3 | older adults, disability, Native survivors |
| terms | 4 | professionally used terminology and assessment tools |

## Source hierarchy (use these, in order)

1. **Federal agencies** — CDC, HHS/SAMHSA, DOJ OVW, HUD, USCIS.
2. **National DV/SA organisations and their research arms** — National Domestic
   Violence Hotline (thehotline.org), NNEDV and Safety Net (techsafety.org),
   WomensLaw.org, RAINN, love is respect, StrongHearts, Duluth Model (DAIP),
   Maryland Network Against Domestic Violence (LAP).
3. **Named, peer-reviewed tools** — Danger Assessment (Jacquelyn Campbell,
   Johns Hopkins) via dangerassessment.org; Campbell's risk-factor research.
4. **State coalitions** — only for state-specific help lines (e.g.
   CTSafeConnect for Connecticut).
5. Nothing else. No blogs, no content farms, no AI-generated summaries, no
   listicles. If a source is not on this list, add it to this file and
   `data/brain-sources.json` first and explain why.

### Rules for an entry

- One claim per sentence; say "usually", "in most states", or "rules vary"
  where law or practice varies. Never promise an outcome.
- Never give legal advice. Point to advocates or legal aid.
- No statistic without a primary source URL; no stale percentage without a
  year. Statistics currently kept: strangulation ~10× homicide risk (Hotline);
  reproductive coercion 25% of 2011 Hotline contacts (Hotline); men 1 in 10
  any IPV / 1 in 7 severe physical violence (Hotline citing CDC).
- Plain language, 6th–8th grade reading level, short sentences, no jargon
  unless defined in the entry.
- Survivor-respectful: no victim-blaming, no "why don't you leave", no
  assumptions about gender, family structure, immigration status, or ability.
- Say what someone can *do* (call, ask, bring, check, save).

## Update process

1. Edit `research/brain/build_brain.py` in the project workspace (canonical
   authoring copy) or `static/base.json` directly. Bump `rev` on changed
   entries.
2. `npm run build` is not needed for base.json (it builds the site corpus).
   Run `npm run brain:eval` — quality bar: **54/54 questions hit the expected
   topic in the top 5, top-1 ≥ 75%**.
3. Run `npm run brain:check` — every source URL must be reachable (403 from
   bot protection is flagged as `bot` and should be spot-checked in a browser).
4. Add any new URL to `data/brain-sources.json`.
5. `npm run build:web` if `src/widget.js` changed; deploy the widget; rebuild
   and push the repo. If a source or a number is cited on the landing page,
   update the landing citation too.

## Review cadence

- **Every 90 days** (next due 2027-03-17): re-open each source, check for
  changed law, hotline numbers, and statistics; bump `rev`.
- **When any of these change:** VAWA reauthorisation or federal rulemaking,
  USCIS form/fee/visa-bulletin changes, hotline number or text-code changes,
  a new Danger Assessment / LAP version, model or prompt changes.
- **After any new eval question is added** to `tools/brain-eval.mjs`.

## Known gaps (honest)

- State-by-state law is deliberately out of scope: entries give the federal
  floor and tell the reader to confirm locally. A per-state layer (50 ×
  protection-order, housing, employment, gun rules) is the obvious v3.
- The brain is English; Spanish questions retrieve English passages through a
  bilingual synonym map in `src/widget.js` and the model answers in Spanish.
  A native Spanish review of the entries is still worth doing.
- Immigration entries cover VAWA self-petition and U visa; T visa, VAWA
  cancellation of removal, and I-751 waivers are only referenced in passing.
- No coordination with legal aid review yet. Before selling "Verified Answer
  Cards", a lawyer or policy reviewer should sign off on the legal and
  immigration entries.

## Eval set

`tools/brain-eval.mjs` holds 54 visitor questions (46 English, 8 Spanish) with
an expected topic regex for each, spanning every category. Current score:
43/54 top-1, 54/54 top-5. Add a case whenever a real question misses.
