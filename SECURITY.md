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

- The plaintext of questions, retrieved context passages, or model answers. The browser fetches the enclave attestation with a fresh nonce, checks it, derives a shared key with the enclave's public key, and encrypts each message with AES-GCM. The streamed reply is decrypted in the browser with the client private key.
- The client private key. It is generated in the browser per session and never sent to the relay.
- Past conversations. Nothing is stored. The relay keeps only counters and buffers one request at a time to forward it.

## What a compromised self-hoster relay means

If someone takes over the relay host, they get the API key and can spend the operator's Venice credits, relay requests of their own, and read traffic metadata at that host. They do not gain past conversation plaintext, because none is stored and request bodies are ciphertext.

One caveat: the same process serves `static/`. An attacker who can modify static files can change the JavaScript served to future browsers, and modified frontend code could capture plaintext before encrypting it. Host integrity and HTTPS are what protect visitors from that. The encryption protects data in transit through the relay, not a browser running tampered code.

## Key handling

- `VENICE_API_KEY` is read from the environment, or from a `KEY=VALUE` line in a `.env` file in the working directory. It never reaches the browser.
- Do not commit `.env` files or bake keys into `static/`. Use a key scoped to this deployment and rotate it if the host is lost or shared.
- The browser session private key exists only in the page and is discarded when the session ends or the page reloads. No key material is written to storage by this code.

## Reporting

Open a private security advisory on the repository. Do not include personal contact details in the repo. Please do not open a public issue with exploit details before a fix is available.

There is no bug bounty. Reports are handled on a best-effort basis. Scope is the code in this repository: the widget, the relay and the corpus builder. Your own hosting, network configuration and Venice's upstream service are outside this repository's scope.

## Common misconfigurations

- TLS terminated without care: serving the relay over plain HTTP, or terminating TLS at a proxy without forwarding original client context or stripping plaintext logs. Visitors' metadata and, if code is tampered with, content are exposed. Use HTTPS end to end from the visitor to your host.
- Debug logging of request bodies: adding logging of `/api/ask` payloads captures the encrypted envelopes but also metadata, and any logging added inside the browser or proxy may capture plaintext. Keep request-body logging off.
- Exposing `/api/stats`: leaving the counters route public on the internet. Restrict it or remove the route.
- Corpus containing unintentionally private text: `static/corpus.json` is served to every visitor. A crawl that includes internal pages, unpublished drafts, staff notes or client stories publishes them. Review `data/raw.json` before building and serving.
