#!/bin/bash
set -e
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
DIR="$(cd "$(dirname "$0")" && pwd)"
PORT=18791

# Start sovereign local daemon if not already listening
if ! curl -s "http://127.0.0.1:${PORT}/health" >/dev/null 2>&1; then
  nohup node "${DIR}/daemon.mjs" > "${HOME}/.one-jarvis/daemon.log" 2>&1 &
  for i in 1 2 3 4 5 6 7 8 9 10; do
    if curl -s "http://127.0.0.1:${PORT}/health" >/dev/null 2>&1; then
      break
    fi
    sleep 0.3
  done
fi

# Open Standalone J.A.R.V.I.S. Desktop App Window (Chrome App Mode — independent from normal browser tabs!)
if [ -d "/Applications/Google Chrome.app" ]; then
  open -na "Google Chrome" --args --app="http://127.0.0.1:${PORT}" --window-size=480,720
else
  open "http://127.0.0.1:${PORT}"
fi
