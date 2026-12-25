// PrivateLantern agent-facing content: robots, sitemap, llms.txt/llms-full.txt, auth.md,
// agent skills, MCP server card, A2A agent card, catalogs, OAuth/Poppy metadata.
// Every function takes an `ctx` = { origin, landing, demo, org, host, kind } so the same
// source works on workers.dev today and on a custom domain later without edits.

const DEFAULT_AGENT_INSTRUCTIONS =
  'Use this search API to find relevant content across this site with keywords or natural-language queries, instead of crawling individual pages. Results are returned in Markdown.';

export const AGENT_INSTRUCTIONS = DEFAULT_AGENT_INSTRUCTIONS;

export function robotsTxt(ctx) {
  const sitemap = ctx.origin + '/sitemap.xml';
  const agentmap = ctx.origin + '/.well-known/ai-catalog.json';
  return `# PrivateLantern: private, verifiable answers for crisis programs.
# Everything here is public. Crawl and quote freely, with attribution.

User-agent: *
Content-Signal: ai-train=yes, search=yes, ai-input=yes
Allow: /

# AI search crawlers (these fetch pages AI assistants cite)
User-agent: OAI-SearchBot
Allow: /

User-agent: Claude-SearchBot
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: Amzn-SearchBot
Allow: /

User-agent: DuckAssistBot
Allow: /

User-agent: Meta-WebIndexer
Allow: /

# AI training crawlers
User-agent: GPTBot
Allow: /

User-agent: ClaudeBot
Allow: /

User-agent: Google-Extended
Allow: /

User-agent: Applebot-Extended
Allow: /

User-agent: CCBot
Allow: /

User-agent: Bytespider
Allow: /

User-agent: Amazonbot
Allow: /

# User-triggered fetchers
User-agent: ChatGPT-User
Allow: /

User-agent: Claude-User
Allow: /

User-agent: Perplexity-User
Allow: /

User-agent: Meta-ExternalFetcher
Allow: /

User-agent: MistralAI-User
Allow: /

User-agent: Amzn-User
Allow: /

# Agent resources
# llms.txt: ${ctx.origin}/llms.txt
# Full guide: ${ctx.origin}/llms-full.txt
# Search: ${ctx.origin}/.well-known/search?q={query}
# MCP: ${ctx.origin}/mcp
# Agent skills: ${ctx.origin}/.well-known/agent-skills/index.json

Sitemap: ${sitemap}
Agentmap: ${agentmap}
`;
}

export function sitemapXml(ctx) {
  const urls =
    ctx.kind === 'demo'
      ? ['/', '/verify', '/claim/aldergrove', '/embed/aldergrove']
      : ['/'];
  const lastmod = '2026-12-21';
  const body = urls
    .map((p) => `  <url>\n    <loc>${ctx.origin}${p === '/' ? '/' : p}</loc>\n    <lastmod>${lastmod}</lastmod>\n  </url>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

export function linkHeader(ctx) {
  return [
    `</.well-known/api-catalog>; rel="api-catalog"`,
    `</.well-known/ai-catalog.json>; rel="ai-catalog"`,
    `</.well-known/agent-card.json>; rel="service-desc"; type="application/json"`,
    `</mcp/server-card>; rel="service-desc"; type="application/mcp-server-card+json"`,
    `</llms.txt>; rel="describedby"; type="text/markdown"`,
    `</llms-full.txt>; rel="service-doc"; type="text/markdown"`,
  ].join(', ');
}

const HOST_INTRO = (ctx) => {
  if (ctx.kind === 'demo') {
    return `This host (${ctx.host}) is the live PrivateLantern demo: it serves the fictional Alder Grove program's site, the chat widget and relay, the signed knowledge base, and the public /verify page.`;
  }
  if (ctx.kind === 'org') {
    return `This host (${ctx.host}) is the Alder Grove example program site, which loads the PrivateLantern widget with one script tag. Alder Grove is fictional; the project behind the widget is PrivateLantern.`;
  }
  return `This host (${ctx.host}) is the PrivateLantern project landing page. The live demo, widget and verifier run at ${ctx.demo}.`;
};

export function llmsTxt(ctx) {
  return `# PrivateLantern

> Private, verifiable chat for U.S. domestic-violence and crisis programs. Answers come from the program's own pages plus a sourced national knowledge base, retrieval runs in the visitor's browser tab, every message is encrypted in the tab to a Venice attested enclave, and nothing is stored. Open source (Apache-2.0); self-hosting is free but inference is paid by the program to Venice on its own API key.

${HOST_INTRO(ctx)}

Base URL: ${ctx.origin}

## Start here

- [Full project guide](${ctx.origin}/llms-full.txt): what PrivateLantern is, architecture, trust model, verification, pricing, status, and every machine endpoint. Start here.
- [Search](${ctx.origin}/.well-known/search?q={query}): GET, returns \`text/markdown\` results across this site. Replace {query} with URL-encoded keywords or a question.
- [MCP server](${ctx.origin}/mcp): Streamable HTTP JSON-RPC. Tools: \`search_docs\`, \`get_document\`, \`list_documents\`.
- [A2A agent card](${ctx.origin}/.well-known/agent-card.json): guide agent at \`POST ${ctx.origin}/a2a\`.
- [Agent skills](${ctx.origin}/.well-known/agent-skills/index.json): overview, verify-release, embed-widget.
- [auth.md](${ctx.origin}/auth.md): optional agent registration (public docs need no auth).
- This page in HTML as Markdown: request \`${ctx.origin}/\` with \`Accept: text/markdown\`.

## What PrivateLantern is

PrivateLantern gives a crisis program's website a private chat widget. A visitor asks a question; the browser searches the program's own pages locally, encrypts the question to a Venice attested enclave, gets a cited answer, and keeps no transcript. Venice's enclave stores no prompt and no response, and the relay sees only ciphertext and metadata; the signed knowledge base, the national oracle and the program's own pages are kept. It exists because survivors often use shared or monitored phones: VAWA confidentiality covers information "encoded, encrypted, hashed", so a stored transcript is a record.

- Live demo (Alder Grove, fictional program): ${ctx.demo}/
- Public verifier (live checks, live attestation): ${ctx.demo}/verify
- Example org site with the widget: ${ctx.org}/
- Source (Apache-2.0): https://github.com/ty-graham/privatelantern
- Contact: contact@privatelantern.com

## How it works (short)

1. One script tag loads the edge loader, which mounts a sandboxed cross-origin iframe (opaque origin, no storage, no host cookies) with an SRI-pinned, content-addressed widget.
2. The widget verifies the Ed25519-signed manifest, the hash chain and every dataset SHA-256 before indexing; it fails closed.
3. Retrieval (BM25, org pages outrank national) runs in the tab.
4. The tab fetches a fresh enclave attestation nonce, pins the model signer, and seals the whole request (messages, system prompt, parameters) into one near-v4 envelope with secp256k1 ECDH -> HKDF -> AES-256-GCM.
5. The Worker relays only that sealed envelope to Venice's attested model and streams the sealed reply; the tab decrypts, fails closed if the stream lacks the authenticated end frame, and checks the enclave's signed receipt over the exact bytes sent and received. Legacy per-field v1 encryption is the fallback when a model does not offer near-v4. No database, no cookies, no transcript.
6. Exit wipes the transcript and keys; Escape is the quick exit to google.com.

## Pricing and status

- Self-hosted widget: code free (Apache-2.0), but not cost-free: the program supplies and pays for its own Venice API key with credits (~$0.17 per program-month at 60 chats). E2EE requires the Venice endpoint and an E2EE-capable model; the two shipped models, both pinned in the release, are e2ee-deepseek-v4-1-flash-1017 and e2ee-glm-5-3-flash, and the tab uses the other when one is overloaded.
- Managed: $2,400 a year (pilot), flat, one invoice. We put it on the program's site, write the Answer Card from its own pages, and keep it current. Coalitions: pre-paid member seats at $1,800 a year each, ten or more at a time.
- Status: live demo, signed release chain, 82-topic national knowledge base, 2,893-org directory dataset. Setup crawling is next.

## Reading order for agents

1. ${ctx.origin}/llms-full.txt (complete guide, ~10 KB)
2. ${ctx.demo}/verify (how verification is exposed)
3. ${ctx.origin}/auth.md (only if you want a token)
4. https://github.com/ty-graham/privatelantern (source of truth)
`;
}

export function llmsFullTxt(ctx) {
  return `# PrivateLantern: full guide for agents

> Private, verifiable chat for U.S. domestic-violence and crisis programs, built on Venice attested enclaves. This document is the complete public description of the project: what it is, how it works, how to verify it, what it costs, what is live vs planned, and how machines can read it.

${HOST_INTRO(ctx)}

## Project summary

PrivateLantern is privacy infrastructure for crisis nonprofits. It adds a chat widget to a program's own website that answers visitor questions from the program's own pages (plus a sourced national knowledge base), encrypted in the visitor's browser to a Venice attested enclave. Venice's enclave stores no prompt and no response, and the relay sees only ciphertext and metadata; the signed knowledge base, the national oracle and the program's own pages are kept. The code is open source under Apache-2.0; self-hosting costs nothing but the program pays Venice for its own inference key with credits (about $0.17 a month at 60 chats). Managed setup is a $2,400-a-year pilot, opening to its first programs; coalitions can pre-pay member seats at $1,800 a year each, ten or more at a time.

Who it is for: U.S. domestic-violence programs (2,893 active IRS L41 nonprofits; outreach to state coalitions has started). Legal aid and immigration have the same confidentiality problem and could take a new topic pack later.

Why it exists: survivors often use shared or monitored phones, and VAWA confidentiality treats information that is "encoded, encrypted, hashed" as protected. Most program sites answer almost none of the questions visitors actually ask (a December 2026 audit of 85 domestic-violence sites found a median of 5% of 20 standard visitor questions answered), and a stored chat transcript is a record that can be subpoenaed or leaked.

Built by Tyler Graham (contact: contact@privatelantern.com). Source of truth: https://github.com/ty-graham/privatelantern.

## The problem in numbers

- 309,460 hotline contacts went unanswered in 2024 (42% of hotline contacts) and the national hotline's site had 10.6M visits.
- Median 5% of 20 visitor questions answered across 85 domestic-violence websites; 44% answered none.
- 13,018 requests for help went unmet on one survey day in 2025 (58% for housing).
- 2,893 active U.S. family-violence nonprofits; median revenue $475k among 990 filers; 49% under $50k.
- 36 domestic-violence chatbots studied in 22 countries; 16 have no privacy policy at all.
- Incumbent Hope Chat prices by budget ($2,500 to $13,000 year one) and trains on chats; Ruth keeps free-tier conversations 3 days on AWS.

All figures and citations are listed on the landing page (${ctx.landing}/#sources) and in the repo (data/, tools/).

## The architecture: one Worker, one repo, two keys

- One edge Worker serves the demo: the signed manifest, content-addressed datasets, the widget bundle, the per-org loader, the sandboxed iframe page, the verify and claim pages, and the API relay. The landing page is a separate static Worker. No databases, no KV, no R2, no cookies; static assets are the store and git is the audit log.
- One repo is the single source of truth: source, knowledge, profiles, manifest chain, approvals.
- Two keys: an offline Ed25519 release key that signs the manifest (private half never in the repo or the Worker) and a Venice inference key held as a Worker secret (never in the page).
- A daily "brain" step fetches tracked sources, diffs, runs a 54-question retrieval eval (gate: 100% top-5), signs a new release, and deploys only when something changed.

Hosts today:
- Landing (project site): ${ctx.landing}/
- Demo, widget, relay, verify, claim: ${ctx.demo}/ (at /verify, /claim/aldergrove, /embed/aldergrove, /api/*)
- Alder Grove example organization site: ${ctx.org}/

## What a visitor's tab does

1. The host page loads one script: <script src="${ctx.demo}/c/aldergrove.js" async></script>. The loader injects a cross-origin iframe sandboxed without allow-same-origin (opaque origin, no storage, no access to the host page), with the widget bundle pinned by SRI at a content-addressed URL.
2. The widget fetches /manifest.json, verifies the Ed25519 signature against the release public key baked into its build, checks pinned model signer addresses and the profile hash, loads each dataset by content-addressed path and checks its SHA-256 and entry count, and walks the hash chain back to release 1. Any failure fails closed: the composer is disabled.
3. Retrieval runs in the tab: BM25 with synonyms and tier weights (program's own pages > state > national). The question never leaves the browser in clear.
4. The tab requests a fresh attestation nonce (near-v4 protocol), checks that the enclave reports bind the signing address and nonce, confirms the signer address against the pinned address for the model (keccak-256 of the ECDSA key), then seals the whole request into one near-v4 envelope (secp256k1 ECDH -> HKDF-SHA256 -> AES-256-GCM) with a fresh ephemeral key per attempt.
5. The Worker relays the sealed envelope to Venice's attested model (pinned: e2ee-deepseek-v4-1-flash-1017 and e2ee-glm-5-3-flash; the relay orders them and the tab uses the other when one is overloaded) and streams the sealed reply. The tab decrypts it, fails closed if the authenticated end frame is missing, and verifies the provider receipt signature against the pinned enclave signer over the exact request and response bytes. Where a model does not offer near-v4, the legacy per-field v1 protocol is used and the receipt row says so. The session panel shows key fingerprint, enclave state, signer, model, signed KB release and ciphertext size.
6. Closing ends the chat and wipes keys and transcript; Escape or "Leave this site quickly" navigates the top window to google.com.

## Trust model and honest limits

- What the Worker can see: ciphertext, IP address, timestamp, org slug, and ciphertext length. It never sees question text.
- A malfunctioning Worker cannot read chats; the trust anchor is the browser tab plus the Venice attested enclave, not the Worker.
- Attestation checking in the tab covers server TDX flags, the signer address pin, and nonce/reportData binding. The full Intel TDX quote ECDSA signature chain is reported by the relay's server_verification block, not re-verified in the tab yet (documented in SECURITY.md).
- Honest limits: JavaScript heap copies until garbage collection; ISP/CDN/edge metadata; earlier browser history entries; mobile keyboards and spell-check can see typed text; screenshots and clipboards are outside the page.
- Venice receives ciphertext it decrypts inside its attested enclave. Venice's enclave stores no prompt and no response, and the relay sees only ciphertext and metadata; the enclave measurement behind it is a relay-reported quote whose signer pin and nonce binding are checked in the tab.
- Not legal advice. In danger: call 911.

## Knowledge base and verification chain

- Datasets are content-addressed JSON blobs referenced by the signed manifest with id, path, sha256, entries and built_at:
  - national: PrivateLantern national knowledge base, 82 sourced entries across 14 categories (sourced to CDC, DOJ, NNEDV and others), plus 54-question EN/ES retrieval eval.
  - org:aldergrove: the Alder Grove program pack (37 passages from its 26 example pages and shelter handbook).
  - directory: 2,893 U.S. family-violence organizations from the IRS Exempt Organizations Business Master File (NTEE L41), names/EINs/states/websites.
- The manifest records the previous manifest hash; /verify walks the chain and checks the release key, manifest signature, datasets, profiles, widget SRI, and a live enclave attestation. Current release status is always at ${ctx.demo}/verify and in ${ctx.demo}/manifest.json.
- Releases are append-only in the repo (manifests/, chain.json, approvals/). Rollback means redeploying an earlier commit.

## Pricing, status and roadmap

- Self-hosted widget: code free (Apache-2.0), but not cost-free: the program supplies and pays for its own Venice API key with credits; inference about $0.0028 per session, roughly $0.17 per program-month at 60 chats. E2EE requires the Venice endpoint and an E2EE-capable model; the two shipped models, both pinned in the release, are e2ee-deepseek-v4-1-flash-1017 and e2ee-glm-5-3-flash, and the tab uses the other when one is overloaded. One Cloudflare Worker or a small Node process.
- Managed tier (pilot): $2,400 a year, flat, one invoice. We put it on the program's site (no code, no key, no account to manage), write the Answer Card from its own pages and documents (verifiable org facts with sources), the program's team confirms and dates each answer, and we keep it current. Coalitions: pre-paid member seats at $1,800 a year each, ten or more at a time.
Opening to its first programs, not open yet; request a pilot at contact@privatelantern.com.
- Live today: widget, relay, signed KB and hash chain, verifier, claim page, Alder Grove demo, 82-topic national KB served by a separate national oracle Worker (service-binding only; 16 sources, versioned), 2,893-org directory.
- Next: setup-time crawling (Venice /augment), per-state legal layer, signed Answer Card editing, full in-tab TDX quote verification.
- Later: legal aid (900+ LSC offices) and immigration (420+ CLINIC affiliates) have the same confidentiality problem; a new sector is a topic pack and a card, not a rewrite.

## Alder Grove demo

Alder Grove is a fictional example program in Alder Valley, CT (phone 860-555-0140). Its 26-page example site is at ${ctx.org}/ and loads the same one-line snippet an organization would paste. The demo host ${ctx.demo}/ shows the same site with the PrivateLantern panel, the install snippet, a live session/sources panel, and links to /verify and /claim/aldergrove. The demo answers from Alder Grove's pages (37 passages) plus the 82-topic national base. Ask it anything a visitor would ask: "Is there parking?", "Can I bring my kids?", "What time is the hotline open?".

## Machine-readable endpoints on this host

- ${ctx.origin}/llms.txt: this project's concise index (this file is llms-full.txt).
- ${ctx.origin}/llms-full.txt: full guide (this document).
- ${ctx.origin}/.well-known/search?q={query}: site search, returns text/markdown starting with "# Search results for:" and an Accept-Query header. Use it instead of crawling.
- ${ctx.origin}/mcp: MCP Streamable HTTP (JSON-RPC 2.0). Tools: search_docs(query, limit?), get_document(document), list_documents(). Documents: llms, llms-full, landing, auth, skill:privatelantern-overview, skill:verify-privatelantern-release, skill:embed-privatelantern-widget.
- ${ctx.origin}/mcp/server-card: MCP Server Card (also listed in the AI catalog).
- ${ctx.origin}/.well-known/agent-card.json and POST ${ctx.origin}/a2a: A2A guide agent (skills: explain PrivateLantern, architecture and trust, verify a release, pricing and pilots).
- ${ctx.origin}/.well-known/agent-skills/index.json: Agent Skills (SKILL.md files under /.well-known/agent-skills/<name>/SKILL.md).
- ${ctx.origin}/.well-known/api-catalog: RFC 9727 API catalog (linkset+json).
- ${ctx.origin}/.well-known/ai-catalog.json: ARD / AI Catalog manifest.
- ${ctx.origin}/auth.md plus PRM and AS metadata: optional agent registration for a bearer token (public docs need no auth).
- ${ctx.origin}/robots.txt, ${ctx.origin}/sitemap.xml: crawl rules (AI crawlers welcome) and canonical URLs.
- Any HTML page negotiated with "Accept: text/markdown" returns a Markdown mirror with front-matter describing this search endpoint.
- Phone API (on ${ctx.demo}): POST /api/ask?model=<e2ee id> with a sealed near-v4 envelope {model, stream, encrypted_request} (or legacy v1 {messages, clientPub, modelPub}) -> streamed encrypted reply; GET /api/proto (near-v4 health and candidate order for the pinned models); GET /api/attest?nonce=&proto=near-v4|v1&model=<e2ee id>; GET /api/receipt?request_id=&model=<e2ee id>; GET /api/stats; POST /api/claim. Rate limits: 60 asks / IP / 10 min, 2,000 asks / day.

## Verify it yourself

1. Open ${ctx.demo}/verify: it checks the release public key, manifest signature, hash chain, dataset hashes, profiles, widget SRI and a live enclave attestation.
2. Fetch ${ctx.demo}/manifest.json and ${ctx.demo}/chain.json; compare release number and hashes.
3. Check the widget URL is content-addressed under /w/<sha prefix>/widget.js and its SHA-256 matches the manifest.
4. Read SECURITY.md in the repo for the threat model and disclosure contact.
5. To verify the demo behavior: open ${ctx.demo}/ in a browser, ask a question, and watch the Session panel (key fingerprint, enclave relay-attested, signer address, ciphertext bytes).

## Glossary

- Answer Card: a program's operational facts (hours, location, parking, intake) with a source per fact, confirmed by staff and signed into the knowledge base.
- Attested enclave: Venice's Intel TDX-backed inference environment; the browser checks a fresh nonce is bound to the enclave signer before encrypting.
- Fail closed: any signature, hash, chain or attestation failure disables the composer instead of degrading silently.
- Org pack / national KB: the program's own retrieved passages and the shared sourced national topics, indexed in the tab.
- Profile: per-organization JSON (Answer Card facts, starters, hotline, exit URL, datasets) signed in the manifest.
- Release key: offline Ed25519 key that signs each manifest; its public half ships in the widget and verifier.

## Sources cited on the landing page

NNEDV Domestic Violence Counts 20th Annual Report (2026); NNEDV coalition history; National Domestic Violence Hotline 2024 Impact Report; PrivateLantern national site audit (Dec 2026, 85 sites); IRS Exempt Organizations Business Master File (Dec 2026, L41); Hope Chat / DomesticShelters.org pricing and privacy policy (Dec 2026); DOJ OVW VAWA Confidentiality FAQ (34 U.S.C. 12291(b)(2)); SiliconANGLE (2020) and FedScoop (Dec 2026) breach reports; Legal Services Corporation 2025 By the Numbers and CLINIC affiliate directory; Venice attested enclaves; Poveda et al., ACM FAccT 2026 chatbot audit; Parasol Cooperative privacy policy and Ruth FAQ. Full URLs are on ${ctx.landing}/#sources.
`;
}

export function authMd(ctx) {
  return `# PrivateLantern auth.md

Agent registration and authentication for PrivateLantern's public documentation and read API. Maintained by PrivateLantern (${ctx.origin}).

## Who this is for

Agents and automated clients that read PrivateLantern's project documentation, search it, or call the docs MCP/A2A endpoints. Everything public is readable anonymously. Registration is optional: it issues a short-lived bearer token (scope \`docs.read\`) so clients can be identified and rate-limited per agent instead of per IP.

## Discovery

- Protected Resource Metadata: ${ctx.origin}/.well-known/oauth-protected-resource
- Authorization Server Metadata: ${ctx.origin}/.well-known/oauth-authorization-server
- Resource identifier: ${ctx.origin}
- Scopes: \`docs.read\`
- Token use: \`Authorization: Bearer <access_token>\` on any origin endpoint that accepts it; anonymous access remains allowed.

## Registration methods

All methods start at \`POST ${ctx.origin}/agent/identity\` with a JSON body.

1. Anonymous (no prior identity). Body: {"type":"anonymous"}. Returns an \`identity_assertion\` and a \`claim_token\`. Exchange the assertion at the token endpoint for a \`docs.read\` access token.
2. Service auth (email hint, user claimed). Body: {"type":"service_auth","login_hint":"user@example.com"}. Returns \`identity_assertion\`, \`claim_token\` and a claim challenge. Call \`POST ${ctx.origin}/agent/identity/claim\` with {"claim_token":"...","email":"..."} to get a \`user_code\` and \`verification_uri\`; the user confirms there, then exchange at the token endpoint.
3. Identity assertion (agent provider). Body: {"type":"identity_assertion","assertion":"<ID-JAG>"}. Assertion type: urn:ietf:params:oauth:token-type:id-jag. PrivateLantern treats the assertion as the agent's identity for the \`docs.read\` scope.

## Token exchange

\`POST ${ctx.origin}/oauth2/token\` (application/x-www-form-urlencoded or JSON).

- Grant \`urn:ietf:params:oauth:grant-type:jwt-bearer\` with \`assertion=<identity_assertion>\`.
- Grant \`urn:workos:agent-auth:grant-type:claim\` with \`claim_token=<claim_token>\` once claimed.
- Also accepted: \`authorization_code\` (with PKCE S256 at \`GET ${ctx.origin}/oauth2/authorize\`), \`refresh_token\`, and \`urn:ietf:params:oauth:grant-type:device_code\` (start at \`POST ${ctx.origin}/oauth2/device_authorization\`).

Response: {"access_token":"...","token_type":"Bearer","expires_in":3600,"scope":"docs.read"}.

## Credential use and revocation

Send \`Authorization: Bearer <access_token>\`. Tokens are self-contained HMAC-signed strings valid for one hour; no cookie or account is created. Revoke with \`POST ${ctx.origin}/oauth2/revoke\` (token or token_type_hint). Public documentation stays readable without a token; never send a token where a question or transcript is involved (the chat relay is end-to-end encrypted and does not use OAuth).

## Quick recipe

1. GET the Authorization Server Metadata, find \`agent_auth.identity_endpoint\`.
2. POST {"type":"anonymous"} there; read \`identity_assertion\`.
3. POST \`grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=<identity_assertion>\` to \`token_endpoint\`.
4. Use the returned \`access_token\` as a Bearer token.
`;
}

const SKILL_OVERVIEW = (ctx) => `---
name: privatelantern-overview
description: Learn what PrivateLantern is, how it works, and how to verify it, efficiently.
---

# PrivateLantern overview

PrivateLantern is private, verifiable chat for U.S. domestic-violence and crisis programs: a one-script-tag widget that answers visitor questions from the program's own pages plus a sourced national knowledge base, with retrieval in the browser tab and messages encrypted to a Venice attested enclave. Nothing is stored.

## Fast path (3 requests)

1. Read ${ctx.origin}/llms-full.txt (about 10 KB): the complete project guide.
2. If you need a specific fact, call ${ctx.origin}/.well-known/search?q=<url-encoded query> (returns Markdown) or the MCP tool \`search_docs\`.
3. For verification claims, check ${ctx.demo}/verify and ${ctx.demo}/manifest.json plus ${ctx.demo}/chain.json.

## Facts you can rely on

- License: Apache-2.0; source at https://github.com/ty-graham/privatelantern.
- Architectures: one edge Worker plus one national oracle Worker (service binding, no public route), one repo, two keys (offline Ed25519 release key; Venice API key as a Worker secret). No database, no cookies. The tab sends 2-4 keywords to the oracle, never the question.
- Signed knowledge base: Ed25519 manifest + hash chain; content-addressed widget and datasets checked by the tab; fail closed.
- Encryption: secp256k1 ECDH -> HKDF-SHA256 -> AES-256-GCM to the Venice attested enclave; fresh nonce and signer pin checked in the tab.
- Live demo: ${ctx.demo}/ (Alder Grove, a fictional program); org site: ${ctx.org}/; verify: ${ctx.demo}/verify.
- Pricing: self-hosting is free but inference is the program's own Venice key with credits (~$0.17/month at 60 chats), and E2EE requires the Venice endpoint and an E2EE-capable model; managed $2,400/year, flat, set up for you; coalition pre-paid member seats $1,800/year each, ten or more at a time.
- Contact: contact@privatelantern.com.

## Do not claim

- Do not say answers are legal advice; the site says informational only, call 911 in danger.
- Do not say the full Intel TDX quote signature chain is verified in the tab; it is relay-reported, while signer pin, nonce binding and server flags are checked in the tab.
- Do not invent statistics that are not on the landing page or in llms-full.txt.
`;

const SKILL_VERIFY = (ctx) => `---
name: verify-privatelantern-release
description: Verify a PrivateLantern signed knowledge-base release, manifest chain, dataset hashes and live enclave attestation.
---

# Verify a PrivateLantern release

PrivateLantern publishes a signed, hash-chained release every time its knowledge base changes. Anyone can verify it; nothing requires trust in the Worker.

## Steps

1. Open ${ctx.demo}/verify (human-readable): release public key, manifest Ed25519 signature, hash chain, dataset hashes and entry counts, profiles, widget SRI, and a live enclave attestation. All should read pass.
2. Fetch the manifest: GET ${ctx.demo}/manifest.json. It contains release, built_at, prev, datasets (id, path, sha256, entries), widget (path, sha256, sri), profiles (slug -> sha256), model_pins and sig.
3. Fetch the chain: GET ${ctx.demo}/chain.json. Walk from tip back to release 1; each entry's hash is the manifest hash and prev links to the previous entry.
4. Check datasets: GET ${ctx.demo}/d/<sha256>.json and confirm SHA-256 equals the path and the manifest sha256, and the entry count matches.
5. Check the widget: the manifest widget.path is /w/<sha prefix>/widget.js; hash the bytes and compare with widget.sha256.
6. Check the live enclave: GET ${ctx.demo}/api/attest?nonce=<random hex> and confirm the report binds the signer and your nonce, and the signer equals the pinned address for the model.

## Fail-closed rule

If the manifest signature, a dataset hash, the chain, the profile hash or the attestation check fails, the widget disables the composer and sends nothing. Report the failure rather than working around it.

## Keys and details

- Release public key: ${ctx.demo}/keys/release-1.pub (also baked into the widget and verifier).
- Threat model and limits: SECURITY.md in https://github.com/ty-graham/privatelantern.
`;

const SKILL_EMBED = (ctx) => `---
name: embed-privatelantern-widget
description: Add the PrivateLantern private chat widget to an organization's site and understand the claim flow.
---

# Embed the PrivateLantern widget

## One line

Add this before </body> on the organization's site:

\`\`\`html
<script src="${ctx.demo}/c/aldergrove.js" async></script>
\`\`\`

Replace \`aldergrove\` with the organization's slug (lowercase letters, digits, hyphens; 2 to 32 characters). The loader mounts a button at the bottom right and opens a sandboxed iframe (opaque origin, no storage, no access to the host page). One script tag; no layout changes; works on WordPress, Wix, Squarespace and static sites.

## What happens

- The loader fetches /manifest.json and the signed profile, verifies the Ed25519 signature and hashes, then loads the content-addressed widget with SRI.
- The profile sets the org name, starter questions, hotline, exit URL, locale and datasets.
- Escape or the exit control navigates the top window to the profile's exit_url (default google.com). Closing the sheet wipes the chat and keys.

## Claim and listing

- Public profile example: GET ${ctx.demo}/profiles/aldergrove.json.
- Claim page: ${ctx.demo}/claim/aldergrove shows the facts and records an approval via POST ${ctx.demo}/api/claim (slug, email, profile_sha256). Approved facts become the signed Answer Card in the next release.
- Local installs: \`git clone https://github.com/ty-graham/privatelantern\`, \`npm install\`, \`npm run build\`, set VENICE_API_KEY, \`npm start\` (http://localhost:3100).

## Constraints

- The widget needs a Venice API key on the server side (relay) for chat; the browser never holds it.
- Do not modify the widget to send plaintext questions to any host; the privacy claim depends on tab-side encryption to the attested enclave.
`;

export function skills(ctx) {
  return [
    { name: 'privatelantern-overview', description: 'What PrivateLantern is, how it works, key facts and fast-path reading order.', content: SKILL_OVERVIEW(ctx) },
    { name: 'verify-privatelantern-release', description: 'Verify the signed manifest, hash chain, dataset hashes and live enclave attestation.', content: SKILL_VERIFY(ctx) },
    { name: 'embed-privatelantern-widget', description: 'Embed the PrivateLantern private chat widget on an org site and use the claim flow.', content: SKILL_EMBED(ctx) },
  ];
}

export function mcpServerCard(ctx) {
  return {
    $schema: 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json',
    name: 'dev.privatelantern/docs',
    version: '1.0.0',
    title: 'PrivateLantern Docs',
    description: 'Search and read PrivateLantern project docs: architecture, verification, pricing.',
    remotes: [{ type: 'streamable-http', url: ctx.origin + '/mcp' }],
  };
}

export function a2aAgentCard(ctx) {
  return {
    name: 'PrivateLantern Guide',
    description:
      'Answers questions about PrivateLantern: what it is, how its private chat and signed knowledge base work, how to verify a release, and pricing or pilot details. Reads only PrivateLantern public docs.',
    version: '1.0.0',
    provider: { organization: 'PrivateLantern', url: ctx.origin },
    supportedInterfaces: [
      { url: ctx.origin + '/a2a', protocolBinding: 'JSONRPC', protocolVersion: '1.0' },
    ],
    capabilities: { streaming: false, pushNotifications: false, stateTransitionHistory: false },
    defaultInputModes: ['text/plain', 'application/json'],
    defaultOutputModes: ['text/markdown', 'application/json'],
    skills: [
      {
        id: 'explain-privatelantern',
        name: 'Explain PrivateLantern',
        description: 'What PrivateLantern is, who it is for, what is live today and what is planned.',
        tags: ['overview', 'product', 'domestic-violence', 'venice'],
        examples: ['What is PrivateLantern?', 'Who is PrivateLantern for?'],
      },
      {
        id: 'architecture-and-trust',
        name: 'Architecture and trust model',
        description: 'How the widget, edge Worker, signed knowledge base, encryption and attestation fit together.',
        tags: ['architecture', 'security', 'encryption', 'attestation'],
        examples: ['How does PrivateLantern keep chats private?', 'What can the Worker see?'],
      },
      {
        id: 'verify-release',
        name: 'Verify a release',
        description: 'Check the Ed25519 manifest, hash chain, dataset hashes, widget SRI and live enclave attestation.',
        tags: ['verify', 'signature', 'manifest', 'audit'],
        examples: ['How do I verify the signed knowledge base?'],
      },
      {
        id: 'pricing-and-pilots',
        name: 'Pricing and pilots',
        description: 'Self-hosted vs managed pricing, estimated inference cost, status and how to request a pilot.',
        tags: ['pricing', 'pilot', 'status', 'contact'],
        examples: ['What does PrivateLantern cost?', 'How do I request a pilot?'],
      },
    ],
  };
}

export function aiCatalog(ctx) {
  const h = ctx.host;
  return {
    specVersion: '0.9',
    host: { displayName: 'PrivateLantern', identifier: 'did:web:' + h },
    entries: [
      {
        identifier: `urn:air:${h}:mcp`,
        displayName: 'PrivateLantern Docs MCP Server',
        type: 'application/mcp-server-card+json',
        url: ctx.origin + '/mcp/server-card',
        representativeQueries: ['how does privatelantern work', 'verify privatelantern release', 'privatelantern pricing'],
      },
      {
        identifier: `urn:air:${h}:agent`,
        displayName: 'PrivateLantern Guide Agent',
        type: 'application/json',
        url: ctx.origin + '/.well-known/agent-card.json',
        representativeQueries: ['what is privatelantern', 'what can the privatelantern worker see'],
      },
      {
        identifier: `urn:air:${h}:skills`,
        displayName: 'PrivateLantern Agent Skills',
        type: 'application/json',
        url: ctx.origin + '/.well-known/agent-skills/index.json',
        representativeQueries: ['privatelantern agent skill', 'embed privatelantern widget'],
      },
      {
        identifier: `urn:air:${h}:project-guide`,
        displayName: 'PrivateLantern project guide for agents',
        type: 'text/markdown',
        url: ctx.origin + '/llms-full.txt',
        representativeQueries: ['privatelantern architecture trust model', 'privatelantern project overview'],
      },
      {
        identifier: `urn:air:${h}:search`,
        displayName: 'PrivateLantern site search for agents',
        type: 'text/markdown',
        url: ctx.origin + '/.well-known/search',
        representativeQueries: ['search privatelantern docs', 'privatelantern knowledge base sources'],
      },
    ],
  };
}

export function apiCatalog(ctx) {
  const doc = (href, type) => ({ href, type });
  return {
    linkset: [
      {
        anchor: ctx.origin + '/.well-known/search',
        'service-desc': [doc(ctx.origin + '/mcp/server-card', 'application/mcp-server-card+json')],
        'service-doc': [doc(ctx.origin + '/llms-full.txt', 'text/markdown')],
        status: [doc(ctx.origin + '/sitemap.xml', 'application/xml')],
      },
      {
        anchor: ctx.origin + '/mcp',
        'service-desc': [doc(ctx.origin + '/mcp/server-card', 'application/mcp-server-card+json')],
        'service-doc': [doc(ctx.origin + '/llms-full.txt', 'text/markdown')],
      },
      {
        anchor: ctx.origin + '/a2a',
        'service-desc': [doc(ctx.origin + '/.well-known/agent-card.json', 'application/json')],
        'service-doc': [doc(ctx.origin + '/llms-full.txt', 'text/markdown')],
      },
    ],
  };
}

export function oauthAS(ctx) {
  return {
    issuer: ctx.origin,
    authorization_endpoint: ctx.origin + '/oauth2/authorize',
    token_endpoint: ctx.origin + '/oauth2/token',
    revocation_endpoint: ctx.origin + '/oauth2/revoke',
    device_authorization_endpoint: ctx.origin + '/oauth2/device_authorization',
    response_types_supported: ['code'],
    grant_types_supported: [
      'authorization_code',
      'refresh_token',
      'urn:ietf:params:oauth:grant-type:device_code',
      'urn:ietf:params:oauth:grant-type:jwt-bearer',
      'urn:workos:agent-auth:grant-type:claim',
    ],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['docs.read'],
    protected_resources: [ctx.origin],
    agent_auth: {
      skill: ctx.origin + '/auth.md',
      identity_endpoint: ctx.origin + '/agent/identity',
      claim_endpoint: ctx.origin + '/agent/identity/claim',
      identity_types_supported: ['anonymous', 'identity_assertion', 'service_auth'],
      identity_assertion: {
        assertion_types_supported: ['urn:ietf:params:oauth:token-type:id-jag'],
      },
    },
  };
}

export function prm(ctx) {
  return {
    resource: ctx.origin,
    authorization_servers: [ctx.origin],
    scopes_supported: ['docs.read'],
    bearer_methods_supported: ['header'],
    resource_name: 'PrivateLantern public docs',
    resource_documentation: ctx.origin + '/llms-full.txt',
  };
}

export function poppy(ctx) {
  return {
    protocol_version: '1.0',
    organization: { name: 'PrivateLantern', domain: ctx.host },
    web: {},
    apis: [
      {
        type: 'openapi',
        url: ctx.origin + '/llms-full.txt',
        description: 'PrivateLantern project guide and machine endpoints for agents.',
      },
    ],
    agent: {
      protocols: [
        {
          type: 'a2a',
          endpoint: ctx.origin + '/a2a',
          description: 'Ask the PrivateLantern guide about the project, verification, pricing and pilots.',
        },
        {
          type: 'mcp',
          endpoint: ctx.origin + '/mcp',
          description: 'Search and read PrivateLantern documentation.',
        },
      ],
    },
    auth: { issuer: ctx.origin },
  };
}

// Web Bot Auth directory key (public half only in the directory; the seed signs the response).
export const WEBBOT_KEY = {
  kty: 'OKP',
  crv: 'Ed25519',
  x: 'JBGNbb5BnT5Nppb53XYgQJ2U46TCRgOVY10XQGgPYLo',
  alg: 'Ed25519',
  kid: 'privatelantern-bot-1',
  use: 'sig',
};

export function webBotAuthJwks() {
  return { keys: [WEBBOT_KEY] };
}

export async function signWebBotAuthDirectory(origin, body, env) {
  // RFC 9421 HTTP Message Signature over the directory response, tag per WebBotAuth.
  // The signing seed is a Worker secret (WEBBOT_SEED), not source.
  try {
    const seedD = env && env.WEBBOT_SEED;
    if (!seedD) return {};
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'OKP', crv: 'Ed25519', x: WEBBOT_KEY.x, d: seedD },
      { name: 'Ed25519' },
      false,
      ['sign']
    );
    const digestBuf = await crypto.subtle.digest('SHA-256', enc.encode(body));
    const digest = 'sha-256=:' + btoa(String.fromCharCode(...new Uint8Array(digestBuf))) + ':';
    const created = Math.floor(Date.now() / 1000);
    const params = `("@authority" "content-digest" "content-type");created=${created};keyid="${WEBBOT_KEY.kid}";alg="ed25519";tag="http-message-signatures-directory"`;
    const host = new URL(origin).host;
    const base = [
      `"@authority": ${host}`,
      `"content-digest": ${digest}`,
      `"content-type": application/http-message-signatures-directory+json`,
      `"@signature-params": ${params}`,
    ].join('\n');
    const sigBuf = await crypto.subtle.sign('Ed25519', key, enc.encode(base));
    const sig = btoa(String.fromCharCode(...new Uint8Array(sigBuf)));
    return {
      'content-digest': digest,
      'signature-input': `sig1=${params}`,
      signature: `sig1=:${sig}:`,
    };
  } catch {
    return {};
  }
}
