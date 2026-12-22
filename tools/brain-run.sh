#!/usr/bin/env bash
# PrivateLantern brain cron: eval -> rebuild (only if changed) -> sign -> publish (deploy).
# Safe to run daily from Hermes cron / any scheduler. Exit non-zero on eval failure.
set -euo pipefail
cd "$(dirname "$0")/.."

# Load secrets from a local .env when the scheduler did not provide them.
if [ -z "${CLOUDFLARE_API_TOKEN:-}${CLOUDFLARE_WORKERS:-}" ] && [ -f ../.env ]; then
  set -a
  # shellcheck disable=SC1091
  . ../.env
  set +a
fi

before="$(python3 -c 'import json;print(json.load(open("chain.json"))["tip"])' 2>/dev/null || true)"

node tools/brain-eval.mjs

node build.mjs --if-changed

after="$(python3 -c 'import json;print(json.load(open("chain.json"))["tip"])' 2>/dev/null || true)"

if [ "$before" != "$after" ]; then
  echo "brain: new release — deploying"
  CLOUDFLARE_API_TOKEN="${CLOUDFLARE_API_TOKEN:-${CLOUDFLARE_WORKERS:-}}" npx wrangler deploy
else
  echo "brain: unchanged — release $after still live"
fi
