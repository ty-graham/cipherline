# DISTILL — the copy-budget process for the Cipherline landing page

Applied 2026-12-18 to `site/public/index.html` (Worker `cipherline`, deployed).
Gate: `tools/copy-budget.mjs` — body copy 7,180 → 4,735 chars, all blocks under budget.

## The diagnosis, measured

`node tools/copy-budget.mjs site/public/index.html` (body copy excludes the hero demo
mock, which is a picture of the product, not copy):

| block | chars | words | share | reading time |
|---|---:|---:|---:|---:|
| HERO | 668 | 109 | 9% | 0:33 |
| 01 PROBLEM | 2,148 | 360 | 30% | 1:48 |
| 02 HOW | 1,709 | 301 | 24% | 1:30 |
| 03 OFFER | 1,176 | 186 | 16% | 0:56 |
| 04 MARKET | 935 | 149 | 13% | 0:45 |
| 05 FUND | 544 | 89 | 8% | 0:27 |
| **body** | **7,180** | **1,194** | | **6:00** |
| + hero mock | 1,180 | | | |
| + sources (12) | 3,888 | | | reference |

That is the "nearly 9,000" — 7,180 + 1,180 = 8,360. The hero was not the problem (668) and
neither was the ask (544). The fat sat in two blocks: §01 + §02 were 54% of the page and
read like a research memo. Duplication was the tell: `309,460` appeared 3 times on the
page, `5%` 4 times, `2,893` 4 times, `$2,500` 5 times.

## The process — message budget

**Step 0. Freeze the spine (8 sentences).** Before touching copy, write the only claims the
page is allowed to make. This is what "core important messages" means mechanically: a
sentence either instantiates one of the eight, or it is a footnote or it is gone.

1. A survivor's questions go unanswered: the median program site answers 5% of the 20 questions visitors ask; 44% answer none.
2. The phone does not absorb the gap: 309,460 hotline contacts went unanswered in 2024 — 42% of calls.
3. Every question leaves a record: shared phone, browser history; VAWA treats a transcript as a record the program must protect.
4. Cipherline answers from the program's own pages, encrypted in the browser to a Venice attested enclave, gone when the tab closes.
5. The claim is inspectable (key fingerprint, signer, nonce, ciphertext), and Venice is the reason the promise can be kept.
6. Free to self-host (Apache-2.0). Managed under $2,500 flat — under the micro-purchase limit. Hope Chat: $2,500–$13,000 by budget, trains on chats, tracks the host page, keeps 3 days at best.
7. Market: 2,893 DV programs, 56 coalitions as the channel; same layer next for legal aid (900+) and immigration (420+).
8. Ask: ~$25k inference credits + ~$20k for 10–20 pilots.

**Step 1. One job, one headline, one number per block.** Write each block's job as a
sentence ("prove the gap is real and unserved"), then pick the single number that carries
it. If a block has two jobs, it is two blocks — or one of them is a footnote.

**Step 2. Budget by reading time.** 15–20 seconds per block ≈ 50–60 words ≈ 360 chars.
Budgets were set from the spine and confirmed against the applied copy:

| block | job | budget | after | before |
|---|---|---:|---:|---:|
| HERO | promise + 4 proof tiles | 680 | 668 | 668 |
| PROBLEM | gap + who else is worse (table) | 990 | 984 | 2,148 |
| HOW | mechanism in 3 steps + why Venice + snapshot | 1,080 | 1,059 | 1,709 |
| OFFER | price + contrast in one line | 960 | 945 | 1,176 |
| MARKET | three sectors, one mechanism | 600 | 590 | 935 |
| FUND | the ask | 500 | 489 | 544 |
| **body** | | **4,810** | **4,735** | **7,180** |
| SOURCES | receipt — exempt | — | 3,888 | 3,888 |

4,735 ≈ 780 words ≈ 3.9 minutes. Down from 7,180; page copy with the mock 8,360 → 5,915.
None of the 12 citations is lost; every load-bearing number is kept.

**Update 2026-12-18 (story pass, for the Venice Incentive Fund link).** §03 Why Venice added
(1,149 chars, budget 1,250) and sections renumbered 01–07; the hero chat mock was replaced by
the live widget embedded in the same frame (real answers, real attestation, no click needed);
body 5,877 / 6,060, gate passes. Argument and link decision in `STORY.md`.

**Step 3. Cut in a fixed order.** Do not start by "tightening sentences".
1. *Duplicates first.* Each number gets one home — its stat tile. The prose repeats the
   claim, not the digits.
2. *Competitor bullets → a table.* The 5-bullet Hope Chat card + the record-cost card
   became one card: a 5-row table (price / answers from / trains on chats / host page
   tracks / retention) plus a single footnote line. Same facts, a third of the characters,
   and it compares instead of accuses.
3. *Method and hedges → footnote.* Sample sizes, dates, "the median site had one page of
   extractable text", "the phone isn't absorbing the gap" — evidence the analyst wants,
   narrative the visitor skips.
4. *Duplicate components.* The §02 pull quote repeated the H2; the bottom note repeated
   the pricing tags. Removed. The session snapshot card was kept and moved into the split's
   right column (it is the visual proof of "inspectable").
5. *Paragraphs → sentences.* Only after 1–4. Each paragraph keeps at most two sentences
   and one idea.

**Step 4. Evidence moves; it never disappears.** The claim stays on the page with its
superscript; the sentence that supported it lives in the numbered source below. Sources
are reference (collapsed, 12 entries, unchanged) and never count against the budget.
That is the rule that lets you keep the citations while dropping the encyclopedia.

**Step 5. Gates before deploy.**
- `node tools/copy-budget.mjs site/public/index.html` exits 0 (all blocks under budget).
- *Billboard test:* read only H1 + H2s + the four stat tiles aloud. They must state what it
  is, who for, why different, what it costs.
- *One-home check:* each key number appears once in the body as its stat tile / tile claim;
  repeats left in the body are deliberate cross-references (the §01 claim sentence).
- *Shark test:* the eight spine sentences must each be findable on the page in order.
- Reading time ≤ 4:00 body; average sentence ≤ 25 words; Flesch ≥ 60 on prose blocks.

## Worked example — §01 PROBLEM, 2,148 → 984

Before: three paragraphs (with 309,460 restated from the stat tile, the 84,146/13,018
day-of-service survey, the 742,430/432,970 arithmetic, the 36-chatbots audit) plus two
cards (5 Hope Chat bullets, 2 record-cost paragraphs).

After:

> **01 The problem**
> **She has three questions. The site answers almost none of them.**
> Where are you? Is there parking? Can I bring my kids? Across 85 domestic-violence
> websites, the median answered **5% of the 20 questions** visitors ask — 44% answered
> none.⁴ The national hotline left **309,460 contacts unanswered** in 2024: 42% of all
> calls.³ Of 36 chatbots in the field, 16 have no privacy policy at all.¹¹
>
> Every question still leaves a mark on a shared phone. VAWA confidentiality covers
> information "encoded, encrypted, hashed" — **a transcript is a record.**⁷
>
> | What the others keep | Hope Chat⁶ | Cipherline |
> |---|---|---|
> | Price, year one | $2,500–$13,000 by budget | Free · under $2,500 managed |
> | Answers from | national articles, its directory | the program's own pages |
> | Trains on chats | Yes | No |
> | Host page tracks | Analytics, Ads, Hotjar | Nothing kept |
> | Retention | 3 days (Ruth)¹² | None |
>
> What a record costs: 4,000+ victim statements sat in an open S3 bucket; DV lethality
> assessments exposed on a Microsoft dashboard, Dec 2026.⁸

Cut: 1,164 chars (54%). Dropped: the 742,430→432,970 arithmetic, the 84,146/13,018 day
survey, the "median one page of extractable text" clause, the "encryption alone is not
compliance" editorial, the two record-cost sentences. Kept: every number that carries a
claim, every citation (4, 3, 11, 7, 6, 12, 8).

## Run it

```
cd site/public  (repo)   or   cd build/cipherline-widget  (local source of truth)
node tools/copy-budget.mjs site/public/index.html          # landing page: exit 0
node tools/copy-budget.mjs --json site/public/index.html   # machine-readable
```

Deploy: `cd site && CLOUDFLARE_API_TOKEN=$CLOUDFLARE_WORKERS wrangler deploy`
(publish the Worker, then verify the live HTML matches the local file — the edge can serve
the previous asset for a moment right after deploy).
