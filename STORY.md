# STORY — the Venice reviewer's ninety seconds

Written 2026-12-18. The Typeform field "Link to your product, demo or repo" takes **one** URL,
and it is the whole first impression. This file is the argument for what that URL is, what the
reviewer must feel in the first ninety seconds, and the reasoning behind the page changes
(commit `d3e1a1f`-series, landing Worker `cipherline`).

## The decision: primary link

**`https://cipherline.grahamwork.workers.dev` stays the link.** Not the demo page, not the repo.
The landing page is the only page that can do all three jobs in one scroll: name the thing,
prove it works, and say why Venice wins. The demo stays one click away (nav CTA, hero widget,
fund section), and the repo is one click from the hero.

Requirement that follows from that: **the landing page must be the argument, not a brochure.**
Before this pass it was a shelter-facing sales page with a two-line "Why Venice" note at the
bottom. A Venice reviewer read: "a chatbot for shelters, asking for credits." After this pass
the page reads: "the reference deployment of your private stack, in the one market that has
to buy it."

## The story, in one line each

- **The thesis:** Cipherline is the reference deployment for Venice's private stack in the one
  market where a stored transcript is a liability: US confidentiality-bound nonprofits.
- **The sharper one (internal, for talking):** every AI vendor says it keeps nothing; a DV
  program, a legal-aid office, an immigration nonprofit or a Title X clinic **cannot** put a
  logging bot on its site. That is the ground where Venice's attestation is the product, not a
  feature on a comparison table.
- **The ask:** credits make the free tier free for the whole sector, so a coalition can deploy
  it without each shelter finding budget.

## Why Venice should care — the four beats (what the page now argues in §03)

1. **A claim that can be checked.** Privacy claims are unverifiable everywhere else. Here the
   visitor's browser matches the enclave signer to a fresh nonce before the first question and
   shows the ciphertext it sent. A Venice attestation becomes something an organization can
   point at on its own website.
2. **The buyer who has to have it.** Confidentiality is the purchase order: VAWA confidentiality
   (34 U.S.C. 12291(b)(2) covers "encoded, encrypted, hashed"), attorney-client privilege,
   HIPAA, 42 CFR Part 2 make a retained conversation a regulated record. A chatbot that logs
   is a liability before it is a convenience.
3. **One key, three jobs.** Private chat for the answer; `/augment` scrape and text-parser to
   read a site and its PDFs at setup; speech for the voice-first visitor. One Venice key per
   organization. This is the "broad model use" bucket as much as "privacy reliant".
4. **The multiplier (the futureproofing).** DV is the launch wedge because the threat model is
   sharpest and distribution is pre-built: 2,893 L41 programs, 56 state coalitions as the
   channel. The same trust layer, with a new topic pack and card, serves legal aid (900+ LSC
   offices; 132 grantees), immigration (420+ CLINIC affiliates; 500,000+ clients), reproductive
   health (3,954 Title X sites) and substance use disorder (42 CFR Part 2). A new sector is not
   new engineering. Every organization is another Venice key.

## What changed on the page (2026-12-18)

- **Hero showcase is now live.** The static chat mock is replaced by the real widget
  (`cipherline-demo.grahamwork.workers.dev/widget.js`, inline mode) mounted in the same
  browser-window frame. Click a starter or type: real answer from Susan B. Anthony Project's
  published pages through the Venice TEE, with the real attestation. No click needed to see it
  work. CSS overrides keep the widget borderless inside the frame; on a 390px screen the site
  mock hides and the widget runs full width inside the window with no page overflow.
- **New §03 Why Venice** (before pricing): headline "Where a transcript is a liability,
  attestation is the product." Three cards: proof a visitor can check / one key, three jobs /
  one trust layer, five sectors. Closing line: an organization that must promise
  confidentiality cannot put a logging chatbot on its site.
- Nav gains "Why Venice"; sections renumber 01–07; the §02 card kicker becomes "Venice's part"
  so the section title is not duplicated.
- Budget: new block WHY VENICE at 1,149 chars (budget 1,250); body 5,877 / 6,060. Gate passes.

## The video question

**Recommendation: do not spend credits on a hero background video.**

- A generated loop is the fastest way to read as AI slop to the exact reviewer we want. Every
  applicant can generate one. The page's credibility is specific and typographic: numbers, a
  real org, a live widget. Video is generic.
- The hero's best asset is now the real widget. A moving background behind it fights it for
  attention, adds megabytes and mobile autoplay/battery issues, and hurts LCP.
- If motion is wanted later, use **real footage**: a 6–8 second muted loop of the demo (question
  typed, ciphertext shown, attestation verified, answer streaming), with a still poster and no
  sound. That is proof, not decoration. Nothing AI-generated.
- If Venice credits are burning a hole: the best use is the live demo's own inference (the hero
  widget answers for every visitor), not media generation.

## Next, before submitting

- Fill the four TBD fields (name, email, Venice account email, Telegram/X).
- Rewrite Q5's first two lines to the thesis sentence above; keep the crawl/card description
  short, and end with the sector multiplier (legal aid, immigration, reproductive health, SUD).
- Re-read the page once on a phone: hero widget answers, attestation says verified, the
  §03 cards fit one screen each.
- Submit through the venice.ai/incentive-fund link so the hidden source/via fields populate.
