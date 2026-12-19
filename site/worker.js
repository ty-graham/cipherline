// Cloudflare Worker entry for the Cipherline landing page (static assets only).
const SEC = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'geolocation=(), camera=(), microphone=()',
  'strict-transport-security': 'max-age=31536000',
  'content-security-policy':
    "default-src 'self'; script-src 'self' https://cipherline-demo.grahamwork.workers.dev 'sha256-oJsp1FikIBGFce1nNsaJ4+gyCznDMGjacg3RlitZIr0='; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://cipherline-demo.grahamwork.workers.dev; object-src 'none'; base-uri 'self'; form-action 'self'",
};
export default {
  async fetch(request, env) {
    const res = await env.ASSETS.fetch(request);
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(SEC)) if (!headers.has(k)) headers.set(k, v);
    return new Response(res.body, { status: res.status, headers });
  },
};
