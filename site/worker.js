// Cloudflare Worker entry for the Cipherline landing page (static assets only).
export default {
  async fetch(request, env) {
    return env.ASSETS.fetch(request);
  },
};
