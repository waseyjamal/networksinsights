#!/usr/bin/env bash
# Installs Playwright's browsers in CI, and starts again when the install hangs (ADR 0095).
# It normally takes under 75 seconds; a stuck one is stopped after 5 minutes, at most 3 times.
# Usage: bash scripts/install-browsers.sh chromium
set -u

browser="${1:?name a browser: chromium, firefox or webkit}"
for attempt in 1 2 3; do
  if timeout --kill-after=15 300 pnpm --filter web exec playwright install --with-deps "$browser"; then
    exit 0
  fi
  echo "::warning::Installing ${browser} failed or hung (attempt ${attempt} of 3)"
  # A stopped apt can leave a package half set up.
  sudo dpkg --configure -a || true
  sleep 10
done
echo "::error::${browser} could not be installed in 3 attempts" >&2
exit 1
