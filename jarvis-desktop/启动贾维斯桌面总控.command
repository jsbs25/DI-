#!/bin/bash
set -e
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
DIR="$(cd "$(dirname "$0")" && pwd)"
PORT=18791

# Start sovereign local daemon if not already listening
mkdir -p "${HOME}/.one-jarvis"
if ! curl -s "http://127.0.0.1:${PORT}/health" >/dev/null 2>&1; then
  nohup node "${DIR}/daemon.mjs" > "${HOME}/.one-jarvis/daemon.log" 2>&1 &
  for i in 1 2 3 4 5 6 7 8 9 10; do
    if curl -s "http://127.0.0.1:${PORT}/health" >/dev/null 2>&1; then
      break
    fi
    sleep 0.3
  done
fi

# Open user's own EARTH ONE website directly (no extra local popup window!)
open "https://www.xn--dqry4os3s3gb.com"
