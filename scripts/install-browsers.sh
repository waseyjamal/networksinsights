#!/usr/bin/env bash
# Installs Playwright's browsers in CI, and starts again when the install hangs (ADR 0095).
# It normally takes under 75 seconds; a stuck one is stopped after 5 minutes, at most 3 times.
# Usage: bash scripts/install-browsers.sh chromium
set -u

browser="${1:?name a browser: chromium, firefox or webkit}"

# Waits until no program with this exact name runs, at most the given number of seconds.
wait_for_end() {
  local name="$1" seconds="$2"
  while pgrep -x "$name" >/dev/null; do
    [ "$seconds" -gt 0 ] || return 1
    sleep 1
    seconds=$((seconds - 1))
  done
}

# Playwright runs apt-get as root, so `timeout` cannot stop it. One left behind keeps the package
# lock, and every later attempt then fails at once. What it has downloaded is kept and used again.
stop_apt() {
  pgrep -x apt-get >/dev/null || return 0
  # Let dpkg finish first: stopping it can leave a package half set up.
  wait_for_end dpkg 60
  sudo pkill -TERM -x apt-get
  wait_for_end apt-get 15 || sudo pkill -KILL -x apt-get
}

for attempt in 1 2 3; do
  if timeout --kill-after=15 300 pnpm --filter web exec playwright install --with-deps "$browser"; then
    exit 0
  fi
  echo "::warning::Installing ${browser} failed or hung (attempt ${attempt} of 3)"
  stop_apt
  # A stopped apt can leave a package half set up.
  sudo dpkg --configure -a || true
  sleep 10
done
echo "::error::${browser} could not be installed in 3 attempts" >&2
exit 1
