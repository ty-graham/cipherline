# PrivateLantern

Private, verifiable chat for domestic-violence and crisis programs.

A program adds one script tag to its site. Visitors get answers drawn from the program's own pages plus a sourced national knowledge base. Questions are encrypted in the browser to a Venice attested enclave; Venice's enclave stores no prompt and no response, and the relay sees only ciphertext and metadata; the signed knowledge base, the national oracle and the program's own pages are kept.

**Live:** landing [privatelantern.com](https://privatelantern.com) · demo [demo.privatelantern.com](https://demo.privatelantern.com) (fictional Alder Grove program, whose site at [aldergrove.privatelantern.com](https://aldergrove.privatelantern.com) loads the widget) · verifier [demo.privatelantern.com/verify](https://demo.privatelantern.com/verify)

Apache-2.0. The license grants no name or logo rights (see `LICENSE` §6).

## How it works

1. **One script tag.** `<script src="https://<edge>/c/<slug>.js" async></script>` injects a sandboxed, cross-origin iframe (no host cookies, storage or DOM access) with the chat launcher.
2. **Verify before answer.** The widget checks an Ed25519-signed release manifest against the key baked into its build, walks the hash chain, and checks every dataset's SHA-256 and entry count. Any mismatch fails closed.
3. **Retrieve in the tab.** BM25 search over the program's pages, the national knowledge base and any org documents runs in the browser; the question never leaves in clear text.
4. **Encrypt to the enclave.** The browser fetches a fresh enclave attestation nonce, checks the signer pin and nonce binding, derives a shared key, and sends only ciphertext (secp256k1 ECDH → HKDF-SHA256 → AES-256-GCM).
5. **Keep nothing.** No transcript is written anywhere. Exit closes the chat and wipes keys, transcript and attestation; Escape leaves the site. Quick exit is on by default.

The full trust model, retention ledger and what the relay can see: [`SECURITY.md`](SECURITY.md).

## Self-host

```
npm install
npm run build          # signs a release manifest; needs a seed (see below)
export VENICE_API_KEY=your_key   # your own Venice key with credits; inference is billed to it (~$0.17/mo at 60 chats)
npm start              # http://localhost:3100  →  /, /verify, /claim/aldergrove
```

**Keeping the E2EE guarantee.** The encrypted-to-an-enclave claim depends on two choices, and both are checked, not assumed. The relay has no configurable base URL: `worker/edge.js` and `server.js` call `https://api.venice.ai/api/v1` for both `/tee/attestation` and `/chat/completions`. The model is pinned: `config/pins.json` maps each E2EE model id to the enclave signer address, the build refuses a pin without `tee` and `provider`, and the widget rejects any attestation whose model or derived signer does not match, or that lacks valid TDX flags and a fresh nonce. **Protocol:** the widget speaks Venice's sealed near-v4 E2EE protocol first (whole request sealed, authenticated stream that fails closed without the end frame, and a byte-bound response receipt checked in the tab against the pinned enclave signer), tries the other pinned near-v4 model first when one is overloaded, and falls back to the legacy per-field v1 protocol only when no pinned near-v4 model answers (unsupported, or still overloaded after the short retry). An answer that comes back unencrypted is refused and never shown. Point the relay at another provider or a model without E2EE and you are no longer encrypted to an enclave; `/verify` shows the model pins of the release you are running.

The build fails closed without a signing seed: set `PRIVATELANTERN_SIGNING_KEY` (hex seed), or keep `keys/release-1.seed` (gitignored). The releases in `manifests/` and `chain.json` are signed with the project's release key. To sign your own chain with your own key, clear `manifests/` and `chain.json`, remove `keys/release-1.pub`, and run `npm run build -- --init-key` once.

Knowledge lives in `data/national.json` (national topics), `data/raw.json` (a site crawl) and `org/<slug>/` (the program's own documents: md, txt, csv, html, pdf, docx). Edit, rebuild, restart. `npm run build -- --if-changed` reuses the current release when nothing changed.

## Embed

```html
<script src="https://demo.privatelantern.com/c/aldergrove.js" async></script>
```

The loader exposes `window.PrivateLantern` (`open`, `close`, `toggle`, `exit`, `on`, and `nuke`, which wipes the session and navigates the top window to the exit URL) and relays `privatelantern:status|session|sources|bytes` events to the host page. An inline mode (no iframe, adds `kb()`) is kept for demo pages; see `src/widget.js` `data-*` options.

## Repo layout

```
build.mjs              build: widget bundle, datasets, signed manifest, hash chain, embed/loader/verify/claim pages → dist/
server.js              Node self-host server: static assets, /verify, /claim/<slug>, /api/* relay (`npm start`)
worker/edge.js         Cloudflare Worker: routing, CSP, CORS, rate limits, E2EE relay, claim commits
agent/                 llms.txt / llms-full.txt, MCP, A2A and skill documents served by the Worker
src/                   widget (retrieval, UI, verification), e2ee, verifier bundle, styles
pages/                 embed, verify, claim, demo templates
profiles/<slug>.json   organization profile: facts with sources, starters, hotline, exit URL
data/, org/            knowledge base, crawl, drop-folder documents
keys/release-1.pub     release public key (the seed never enters the repo)
manifests/, chain.json every signed release, append-only, plus the chain tip
site/                  landing page (separate static Worker)
tools/                 retrieval eval, source checker, copy budget, example-site generator
```

## Deploy

```
export CLOUDFLARE_API_TOKEN=…        # Workers Scripts:Edit + Zone:Read
npm run build
npx wrangler deploy                  # Worker privatelantern-demo, assets ./dist
```

Worker secrets: `VENICE_API_KEY`, `GITHUB_TOKEN` (claim commits), `AGENT_AUTH_KEY`, `WEBBOT_SEED`, `EMBED_TOKEN_SECRET`, `AGENTMAIL_API_KEY`. Vars: `ALLOWED_ORIGINS`, `RATE_LIMIT`, `ATTEST_LIMIT`, `CLAIM_LIMIT`, `DAILY_CAP`. The landing page deploys separately from `site/`.

## Verify

`/verify` re-runs the whole chain in the visitor's tab: release key, manifest signature, full hash-chain walk, dataset and profile hashes, widget SRI, verifier self-check, and a live enclave attestation. The enclave quote is relay-reported; the signer pin and nonce binding are re-derived in the tab. The claim flow and the full threat model are in `SECURITY.md`.
