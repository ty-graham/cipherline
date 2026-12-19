# Cipherline widget (self-hosted)

> Live demo: https://cipherline-demo.grahamwork.workers.dev: the widget answering from the example pages of Alder Grove, a fictional program, deployed as a Cloudflare Worker. Landing page: https://cipherline.grahamwork.workers.dev. The demo corpus and source are in this repo.

This is the self-hosted, open-source tier of Cipherline. You run it, and you bring your own Venice API key. The project holds no data for you: no conversations, no analytics, no account. There is no support, no SLA, no warranty, and no liability; you accept those by running it. The hosted and verified version, with signed Answer Cards, managed hosting, onboarding and funder-facing usage reports, is what Cipherline charges for.

What this is: a browser widget and a small Node relay (or Cloudflare Worker) that answers visitor questions from your own website text, plus a small built-in general domestic-violence knowledge base (`static/base.json`) so answers still work where your site is thin. Every answer says whether it came from this site or from the general guides, and links its source. Retrieval happens in the visitor's browser over a bundled corpus, and each message is encrypted in the browser to the key of a Venice.ai attested enclave before it leaves the page. The relay only ever forwards ciphertext.

What this is not:

- Not compliance. Encryption is transport, not a legal or grant-compliance program. Confidentiality rules that cover your data still apply.
- Not legal advice, and not a human. It is a retrieval interface over text you crawled from your own site. It does not know anything you did not put in the corpus. If the corpus lacks an answer, the prompt tells it to say so and give the crisis line.
- Not a store of conversations. The relay keeps only in-memory counters (sessions, questions, uptime) and a short-lived rate-limit count keyed by a rotating hash of the client IP, not the IP itself (≲11 min, in the colo cache, if the Cache API is available). It logs no request bodies; the hosted demo turns Workers Logs off.

## Repository layout

```
build.js            builds static/corpus.json and data/pages.json from data/raw.json plus org/
server.js           Node relay: serves static/, proxies attestation and chat with server-side key
worker/index.js     Cloudflare Worker entry: static assets plus the same API relay
wrangler.jsonc      Cloudflare Worker config (name cipherline-demo, assets ./static)
site/public/index.html  landing page served by a separate Worker
site/worker.js      landing Worker entry (static assets)
site/wrangler.jsonc landing Worker config (name cipherline, assets ./public)
src/widget.js       widget source (retrieval, UI, session, streaming, launcher/sheet)
src/widget.css      widget styles, scoped under .cl
src/e2ee.js         browser crypto: ephemeral ECDH + HKDF + AES-GCM
static/index.html   demo page (inline widget mode)
static/embed.html   example host page (launcher mode)
static/widget.js    prebuilt browser bundle (includes the CSS)
static/corpus.json  demo corpus (example pages of Alder Grove, a fictional program)
static/base.json    built-in general DV/crisis knowledge base (82 topics, sourced)
data/brain-sources.json  source URL manifest behind base.json
tools/brain-eval.mjs  retrieval eval (54 questions)
tools/brain-check.mjs  source-link checker
org/                the organization's own documents (handbook, policies, FAQs): see below
static/org/         built copies of org/ documents, served so citations open them
data/raw.json       crawled pages: [{ url, title, text }]
data/pages.json     page index written by build.js
LICENSE             Apache-2.0
```

## Requirements

Node 18 or newer (the relay uses global `fetch` and streaming bodies). Tested on Node 24. `npm install` installs `@noble/ciphers`, `@noble/hashes`, `@noble/secp256k1` and `esbuild`.

## Quickstart

```
export VENICE_API_KEY=your_key_here
npm install
npm run build
npm start
```

The server listens on port 3100 by default. Environment variables:

- `VENICE_API_KEY`: required. Used only by the relay for upstream Venice requests. If it is unset, the server also checks a `.env` file in the working directory for a `KEY=VALUE` line named `VENICE_API_KEY`. If still missing, it prints an error and exits.
- `MODEL`: optional. Default `e2ee-glm-5-3-flash`.
- `PORT`: optional. Default `3100`.

Scripts:

- `npm start`: runs `node server.js`.
- `npm run build`: runs `node build.js`, rebuilding `static/corpus.json` and `data/pages.json` from `data/raw.json`.
- `npm run build:web`: bundles `src/widget.js` (with `src/widget.css` inlined) into `static/widget.js` with esbuild. Run this after editing anything under `src/`. The checked-in `static/widget.js` is already built and servable without this step.
- `npm run brain:eval`: runs the 54-question retrieval eval against `static/base.json`. Bar: every question hits its topic in the top 5, top-1 ≥ 75%.
- `npm run brain:check`: checks every source URL in `data/brain-sources.json`; 403 from bot protection is reported but does not fail.

## Adding the widget to a page

One script tag. Two modes:

```
<!-- floating launcher + full-screen sheet (any host page) -->
<script src="https://your-relay.example/widget.js" data-mode="launcher"
        data-org="Your Organization" data-hotline="555-555-5555"></script>

<!-- inline panel rendered into a container on your page -->
<div id="cipherline"></div>
<script src="https://your-relay.example/widget.js" data-mode="inline"
        data-target="#cipherline" data-org="Your Organization" data-hotline="555-555-5555"></script>
```

`data-*` options: `mode` (`launcher` default, or `inline`), `org` (shown in the sheet header and used in the prompt), `hotline` (digits shown in prompts and fallbacks), `exit` (quick-exit URL, default google.com), `target` (inline mount selector), `starters` (JSON array of questions, or of `{en, es}` pairs, replacing the default starter buttons).

The widget fetches `corpus.json`, `base.json`, `/api/*` relative to the directory its script is served from, so it can be embedded cross-origin on a host page: the Worker sends `access-control-allow-origin: *` when the request carries an `Origin` header. The host page gets events on `window` (`cipherline:status`, `cipherline:session`, `cipherline:sources`, `cipherline:bytes`, `cipherline:open`, `cipherline:close`) and a small API at `window.Cipherline` (`open()`, `close()`, `toggle()`, `nuke()`, `on(type, fn)`).

## Deploy on Cloudflare Workers

The demo and the landing page are two separate Workers:

```
# the assistant (demo)
npm install -g wrangler        # requires a Cloudflare account
wrangler deploy                # worker name: cipherline-demo
wrangler secret put VENICE_API_KEY --name cipherline-demo

# the landing page (static only)
cd site && wrangler deploy     # worker name: cipherline
```

Font (Lato: 400, 700, 900 and 400 italic) is self-hosted in `static/fonts/` and `site/public/fonts/` under the SIL Open Font License 1.1; see `LICENSE.txt` in each folder. The social preview card is generated from `site/public/og.html` and committed as `og.png` at each asset root.

The app Worker serves `static/` and exposes the same `/api/attest`, `/api/ask`, `/api/session` and `/api/stats` routes; `VENICE_API_KEY` is a Worker secret, never in the page. Set `MODEL` as a var in the Worker config to change the default model. The landing page is a static Worker with no API. Point a custom domain at it first, and `demo.<domain>` at the app Worker when a domain is available.

## Pointing it at your own site

Replace `data/raw.json` with a JSON array of pages crawled from your site:

```json
[{"url": "page-address", "title": "Page title", "text": "Full page text..."}]
```

Then run `npm run build`. `build.js` strips common boilerplate lines and markdown, splits each page into chunks of at most about 850 characters, drops near-duplicate chunks, and writes `static/corpus.json` plus a page index in `data/pages.json`.

### Drop in your own documents (`org/`)

Anything a visitor might need to ask about that is not already on the website (a shelter handbook, eligibility rules, policies, FAQs, translated flyers) goes in the `org/` folder (subfolders are fine). Supported: `.md`, `.txt`, `.csv`, `.html`, `.pdf`, `.docx`. `org/README.md` is skipped.

Run `npm run build` again. Each document is extracted, cleaned, chunked and merged into `static/corpus.json` beside the crawled pages, cited as `org/<filename>`; the original is copied to `static/org/` so the citation link opens it. A markdown `# Heading` or HTML `<title>` becomes the document title; otherwise the filename is used.

- **Everything in `org/` is public.** Its text ships in `static/corpus.json` to every visitor's browser, and the file is served from `static/org/`. Never put survivor data, client records, internal notes or staff contact sheets there, only what the organization is willing to publish.
- **PDFs:** `pdftotext` (poppler-utils) is used when installed; otherwise a built-in best-effort text extractor runs. Scanned / image-only PDFs need OCR first, or paste the text as `.md`.
- **DOCX:** uses `unzip` (standard on Linux and macOS) to read `word/document.xml`.
- **Size:** the whole corpus is fetched by every visitor. Watch the `bytes` line the build prints; a few MB is fine, a scanned 200-page report is not.

The general knowledge base in `static/base.json` ships with the widget. It is a plain JSON array of `{ "t", "s", "u", "x", "scope": "base" }` entries (title, source name, source URL, text) plus optional `cat` (category), `k` (retrieval keywords) and `rev` (last verified date). The current set has 82 entries; see [BRAIN.md](BRAIN.md) for the taxonomy, source hierarchy, update process and review cadence. Entries cover basics such as hotlines, protection orders, shelter, safety planning and immigration. Review it, edit it for your area, or replace it; answers drawn from it are cited to the source named in `s`. Keep the "general information, not legal advice" language if you change the wording.

Also change the parts that are specific to the demo:

- The crisis line defaults to the National Domestic Violence Hotline (`1-800-799-7233`) and should be set per page with `data-hotline`; it appears in the system prompt and fallback text. Set `data-locale` (for example `data-locale="northwest Connecticut"`) so the model introduces the organization as serving that area; otherwise the prompt stays generic.
- Quick exit (button in the panel header plus the Escape key) drops the widget's own tab state and navigates to `data-exit` (default `https://www.google.com/`).
- `static/index.html` (and `static/embed.html`) contain a mock org page for the demo, with its own copy, styles and crisis number. Replace the text and contact details with yours.
- Check the synonym table in `src/widget.js` (`SYN`); it was tuned for the demo site's vocabulary and may need terms from your services.

## Safety checklist for self-hosters

- **Quick exit is always on.** The widget adds an "Exit" button (panel header) and answers the Escape key. It aborts any streaming request, wipes the transcript and sources from the page, drops the in-memory keys and corpus, removes `cl_attest` from sessionStorage, deletes Cache API entries named `cl-*`, and then `location.replace()`s to google.com, so the page does not stay in the tab's back button. Host cookies, host localStorage and host caches are left alone; add `data-clear="all"` to the script tag for the old full-origin wipe. In launcher mode the sheet header carries an Exit pill and the Escape key exits from anywhere. Change `EXIT_URL` in `src/widget.js` (or pass `data-exit`) if you want a different landing page. It cannot clear history entries earlier than your page, nor what the browser itself keeps outside the page (autofill, screenshots, downloads).
- Serve the widget over HTTPS only. Do not expose the relay over plain HTTP on the public internet.
- Never commit keys. Keep `VENICE_API_KEY` in the environment or a `.env` that is gitignored and readable only by the service user. Rotate it if a host or backup leaks.
- Do not log request bodies. Keep the relay's no-body-logging behavior if you modify it; debug logging of `/api/ask` payloads captures visitor questions.
- Restrict or remove `/api/stats`. It exposes session and question counts to anyone who can reach the relay; put it behind a private path or delete the route if you do not need it.
- Verify attestation in the browser. The widget fetches `/api/attest` with a fresh nonce and checks the verified flag, nonce, signing key, and that `server_verification.tdx.reportData` binds the signing address and the nonce (40 hex address, 24 hex padding, 64 hex nonce) before asking anything. Two hex comparisons; do not weaken or skip them.
- Keep the corpus current. Re-crawl and rebuild when hours, services or eligibility change. Stale text produces confidently stale answers.
- Review what you crawl and drop in `org/`. The corpus is served publicly from `static/corpus.json` and `static/org/`. Do not include internal pages, staff notes, client stories or anything not meant for visitors.

## License and trademark

The code in this repository is licensed under Apache-2.0; see `LICENSE`. The Cipherline name and logo are reserved. Forks and modified deployments must rename the project and must not present themselves as Cipherline or as the official service. No trademark rights are granted by the code license.

## Security

See `SECURITY.md` for the threat model, what the relay can and cannot see, and how to report a problem privately.

Worker environment variables (demo/relay): `ALLOWED_ORIGINS` (comma-separated origins allowed to call `/api/*`; leave unset for any origin, which is what self-hosters want), `RATE_LIMIT` (asks per IP per 10 minutes, default 30), `ATTEST_LIMIT` (attest calls per IP per 10 minutes, default 60), `MAX_TOKENS` (completion cap, default 450), `DAILY_CAP` (asks per day across all IPs, default 5000). The limiter uses the colo Cache API (shared across isolates in that colo, not atomic) with an in-memory fallback; pair it with a Cloudflare Rate Limiting rule for a hard global edge limit. `/api/ask` also validates message shape/length/keys and caps completion `max_tokens`.
