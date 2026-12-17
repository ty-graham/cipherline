// Cloudflare Worker entry for the Cipherline landing page (static assets only).
const SEC = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'geolocation=(), camera=(), microphone=()',
};
export default {
  async fetch(request, env) {
    const res = await env.ASSETS.fetch(request);
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(SEC)) if (!headers.has(k)) headers.set(k, v);
    return new Response(res.body, { status: res.status, headers });
  },
};
