# Security

This describes the threat model for the self-hosted widget and relay in plain terms, and how to report a problem. It is best-effort engineering documentation, not a warranty or a compliance statement.

## What the relay sees

The relay is the Node process in `server.js`. It holds `VENICE_API_KEY` and forwards requests to Venice:

- The API key, in server-side memory and in the `authorization` header to Venice.
- Ciphertext envelopes submitted to `/api/ask`. Message contents are encrypted before they leave the browser, so the relay receives hex blobs, not plaintext.
- Message sizes and the number of messages per request.
- Timing: when requests arrive and how long upstream responses take.
- Client IP addresses, as any HTTP server does, if your hosting or logging records them.
- The model name and public keys sent alongside a request.
- In-memory counters exposed by `/api/stats`: sessions, questions, start time, uptime and model name.

## What the relay cannot see

- The plaintext of questions, retrieved context passages, or model answers. The browser fetches the enclave attestation with a fresh nonce, checks it, and seals the whole inner chat request (system prompt, retrieved passages, question, parameters) into one near-v4 envelope with the enclave's public key (secp256k1 ECDH -> HKDF-SHA256 -> AES-256-GCM), using a fresh ephemeral key for every attempt. The relay forwards the sealed envelope byte for byte and sees only model, stream flag, ciphertext length and timing. Where a model does not offer the near-v4 protocol the widget falls back to the legacy per-field v1 envelope, which encrypts each message content with its own ephemeral key.
- The client private key. It is generated in the browser per session and never sent to the relay.
- Past conversations. Nothing is stored. The relay keeps only counters and buffers one request at a time to forward it.

## Retention ledger (where the demo keeps anything at all)

- **The question and answer:** nowhere on a server in plaintext. Held in the browser tab's memory for the session, encrypted on the wire to the Venice enclave, gone when the tab closes or Exit/Escape is pressed.
- **Browser storage:** the attestation result is cached in `sessionStorage` for up to 10 minutes so a follow-up question does not re-fetch it: under `cl_attest` for v1 (signing key, nonce, model, intel quote) and under `cl_attest_v4` for near-v4 (a compact copy: protocol, model, upstream model, signer and gateway addresses, public key, nonce; the ~1 MB of quotes is not kept). Neither contains question text. Quick exit removes both keys and its own `cl-*` cache entries, aborts the stream and navigates away; host cookies, `localStorage` and the host site's caches are left alone unless the embed sets `data-clear="all"`.
- **Relay (Cloudflare Worker or Node):** ciphertext envelopes, message sizes, timing, in-memory counters (`sessions`, `questions`, uptime). The hosted demo disables Workers Logs (`observability`) and sets no cookies.
- **Rate limiting (hosted demo):** a colo-cache entry holding a count, keyed by a rotating SHA-256 hash of the client IP for that 10-minute window; the raw IP is not written. Self-hosters can omit it; the in-memory fallback leaves nothing behind when the isolate recycles.
- **Venice:** the enclave decrypts inside the TEE to answer and is documented not to retain prompt or response; the widget verifies the attestation with a fresh nonce in the browser.
- **The principle:** a 3-minute, 3-day or 3-year retention window is still a record, and a record still has to be protected. The point here is that there is no window.

## What a compromised self-hoster relay means

If someone takes over the relay host, they get the API key and can spend the operator's Venice credits, relay requests of their own, and read traffic metadata at that host. They do not gain past conversation plaintext, because none is stored and request bodies are ciphertext.

One caveat: the same process serves `static/`. An attacker who can modify static files can change the JavaScript served to future browsers, and modified frontend code could capture plaintext before encrypting it. Host integrity and HTTPS are what protect visitors from that. The encryption protects data in transit through the relay, not a browser running tampered code.

## Key handling

- `VENICE_API_KEY` is read from the environment, or from a `KEY=VALUE` line in a `.env` file in the working directory. It never reaches the browser.
- Do not commit `.env` files or bake keys into `static/`. Use a key scoped to this deployment and rotate it if the host is lost or shared.
- The browser session private key exists only in the page and is discarded when the session ends or the page reloads. No key material is written to storage by this code.

## Hosted edge: what changed in the rewrite

- **Sandboxed iframe.** The loader `/c/<slug>.js` puts the widget in a cross-origin iframe whose `sandbox` omits `allow-same-origin`: the frame runs in an opaque origin. It cannot read host cookies, localStorage/sessionStorage from the host, or the host DOM. It can open popups (`allow-popups allow-popups-to-escape-sandbox`), submit forms (`allow-forms`; the composer's form is intercepted by script, and the embed CSP limits `form-action` to the edge origin), and ask the top window to navigate only after a click (`allow-top-navigation-by-user-activation`) for quick exit. Because the origin is opaque, sessionStorage inside the frame is unavailable; the attestation cache is in-memory per frame.
- **Signed release manifest.** The widget fetches `/manifest.json`, verifies the Ed25519 signature against the release public key baked into its build (`keys/release-1.pub`), confirms the model-signer pins match its baked copy, requires the manifest to be the tip of `/chain.json` with a contiguous chain at or above the release floor baked into the build, verifies the profile hash, and verifies every dataset it loads by SHA-256 and entry count before indexing. Any failure **fails closed**: a visible banner, composer disabled, no request sent. The manifest (including `sig`) is content-addressed; `prev` links each release to the previous manifest hash, and `/verify` walks the chain back to genesis and checks the tip, release floor, loader hashes, published source hashes and its own bundle hash.
- **Content-addressed widget + SRI.** The embed page loads `/w/<sha-prefix>/widget.js` with `integrity="sha256-…"` (SRI). `/verify` re-fetches the bundle and compares its hash to the manifest.
- **Signer pinning in the tab.** For attestation, the widget checks `verified`, the server TDX flags, derives the Ethereum-style address from `signing_public_key` (keccak-256 of the uncompressed key), requires it to equal `signing_address` and the pinned address for the model in `config/pins.json`, and requires `server_verification.tdx.reportData` = address ‖ 12 zero bytes ‖ the fresh client nonce. The release pins two near-v4 models (`e2ee-deepseek-v4-1-flash-1017` and `e2ee-glm-5-3-flash`, in the relay's order); the tab prefers the first and, when Venice reports it overloaded (429/5xx) or the relay marks it down, attests and seals to the other pinned model, which is checked against its own pin the same way. Only when neither pinned model answers near-v4 (unsupported, or both still overloaded after a short retry) does the tab use the legacy v1 protocol, for that turn, and it retries near-v4 on a later question. Each model's signer address is pinned separately; the tab never accepts an attestation for a model it does not pin. For the near-v4 protocol it additionally requires `protocol: near-v4`, that every one of those bindings holds, that the gateway attestation's `report_data` = gateway signer address || 12 zero bytes || the fresh client nonce, and that the relay-reported `server_verification` says the TDX quote is valid, the model and gateway are `verified`, the model hardware is `pass`/`UpToDate` with `gpu_evidence: verified`, and the gateway hardware is `pass`. It does not independently re-verify the Intel TDX quote's ECDSA signature chain in the tab; it relies on the relay response plus the address/binding/pin checks. TDX quote and GPU evidence checks are reported by the relay's `server_verification` block. **Response receipt:** for each near-v4 answer the widget fetches `/api/receipt` and checks the Venice signature over `sha256(request bytes):sha256(response bytes)` (provider_tee) or the same without the model id (gateway): the signed text must bind the exact bytes this tab sent and received, the signer must be the attested enclave (model or gateway), and the ECDSA signature must recover to that address. A stream that ends without the authenticated `encrypted_end` frame and `[DONE]` is treated as tampered and the answer is not shown. HTTP 421 (enclave key rotation) discards the cached attestation, re-attests, re-seals with a new ephemeral key and retries once.
- **Claim approvals.** `/claim/<slug>` asks `/api/claim/start` for a 6-digit email code (10-minute HMAC window, sent via AgentMail), then posts the code to `/api/claim`; the Worker re-hashes the served profile, verifies the code, appends the approval (timestamp, profile SHA-256, release, SHA-256 of the normalized email, not the address itself) and commits `approvals/<slug>.json` to `main` via the GitHub API using the `GITHUB_TOKEN` Worker secret. Dedupe scans the whole list and caps it at 50 entries; the commit message carries no user text. Both claim routes require an exact allowlisted `Origin`. The token is a fine-grained PAT with contents:write on the repository; if it leaks, an attacker can write commits to the repo (not to the Worker or the release key).
- **Public CORS on assets.** Datasets, manifest, profiles, chain files and bundles are public and serve `access-control-allow-origin: *` so an opaque-origin iframe can fetch them. `/api/*` uses the `ALLOWED_ORIGINS` allowlist. `Origin: null` (the sandboxed iframe) must present the short-lived HMAC embed token minted into the `/embed/<slug>/` page; requests without an Origin header are allowed only when the browser marks `Sec-Fetch-Site: same-origin` or they carry the token. Mutating claim routes require an exact, non-null allowlisted Origin. The embed CSP restricts `frame-ancestors` to `ALLOWED_ORIGINS`.
- **New edge secrets.** `VENICE_API_KEY` (upstream inference), `GITHUB_TOKEN` (claim commits), `EMBED_TOKEN_SECRET` (embed tokens), `AGENTMAIL_API_KEY` (claim code email). None reaches the browser.

## Reporting

Open a private security advisory on the repository. Do not include personal contact details in the repo. Please do not open a public issue with exploit details before a fix is available.

There is no bug bounty. Reports are handled on a best-effort basis. Scope is the code in this repository: the widget, the relay and the corpus builder. Your own hosting, network configuration and Venice's upstream service are outside this repository's scope.

## Common misconfigurations

- TLS terminated without care: serving the relay over plain HTTP, or terminating TLS at a proxy without forwarding original client context or stripping plaintext logs. Visitors' metadata and, if code is tampered with, content are exposed. Use HTTPS end to end from the visitor to your host.
- Debug logging of request bodies: adding logging of `/api/ask` payloads captures the encrypted envelopes but also metadata, and any logging added inside the browser or proxy may capture plaintext. Keep request-body logging off.
- Exposing `/api/stats`: leaving the counters route public on the internet. Restrict it or remove the route.
- Corpus containing unintentionally private text: each `org:<slug>` dataset (`/d/<sha256>.json`) is served to every visitor. A crawl that includes internal pages, unpublished drafts, staff notes or client stories publishes them. Review `data/raw.json` before building and serving.
