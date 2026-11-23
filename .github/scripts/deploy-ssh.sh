#!/usr/bin/env bash
set -euo pipefail

STAGE_DIR="${STAGE_DIR:-_deploy_stage}"
SSH_HOST="${SSH_HOST:?SSH_HOST is required}"
SSH_PORT="${SSH_PORT:-22}"
SSH_USERNAME="${SSH_USERNAME:?SSH_USERNAME is required}"
SSH_PRIVATE_KEY="${SSH_PRIVATE_KEY:-}"
SSH_PASSWORD="${SSH_PASSWORD:-}"
REMOTE_DIR="${DEPLOY_REMOTE_DIR:-~/earthone}"
APP_PORT="${APP_PORT:-26027}"
DEPLOY_RESTART_CMD="${DEPLOY_RESTART_CMD:-}"

mkdir -p ~/.ssh
chmod 700 ~/.ssh

SSH_OPTS=(-p "$SSH_PORT" -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=15 -o ServerAliveCountMax=4)

if [[ -n "$SSH_PRIVATE_KEY" ]]; then
  printf '%b\n' "$SSH_PRIVATE_KEY" > ~/.ssh/deploy_id
  chmod 600 ~/.ssh/deploy_id
  SSH_OPTS+=(-i ~/.ssh/deploy_id -o BatchMode=yes)
  RSYNC_RSH="ssh ${SSH_OPTS[*]}"
elif [[ -n "$SSH_PASSWORD" ]]; then
  export SSHPASS="$SSH_PASSWORD"
  RSYNC_RSH="sshpass -e ssh ${SSH_OPTS[*]}"
else
  echo "Either SSH_PRIVATE_KEY or SSH_PASSWORD must be provided."
  exit 1
fi

run_ssh() {
  if [[ -n "$SSH_PRIVATE_KEY" ]]; then
    ssh "${SSH_OPTS[@]}" "${SSH_USERNAME}@${SSH_HOST}" "$@"
  else
    sshpass -e ssh "${SSH_OPTS[@]}" "${SSH_USERNAME}@${SSH_HOST}" "$@"
  fi
}

echo "Ensuring remote directory exists: $REMOTE_DIR"
run_ssh "mkdir -p ${REMOTE_DIR}"

echo "Syncing application code & dist (strictly excluding .env, server_data, databases, uploads)..."
rsync -az --no-perms --no-owner --no-group \
  -e "$RSYNC_RSH" \
  --exclude='.env' \
  --exclude='.env.*' \
  --include='.env.example' \
  --exclude='server_data/' \
  --exclude='server_data.json*' \
  --exclude='uploads/' \
  --exclude='var_data/' \
  --exclude='*.db' \
  --exclude='*.db-wal' \
  --exclude='*.db-shm' \
  --exclude='*.sqlite' \
  --exclude='*.one_ai_master_key*' \
  --exclude='node_modules/' \
  --exclude='.git/' \
  "${STAGE_DIR}/" "${SSH_USERNAME}@${SSH_HOST}:${REMOTE_DIR}/"

# Clean only stale assets inside dist/assets so old hashed bundles don't accumulate
if [[ -d "${STAGE_DIR}/dist/assets" ]]; then
  rsync -az --delete --no-perms --no-owner --no-group \
    -e "$RSYNC_RSH" \
    "${STAGE_DIR}/dist/assets/" "${SSH_USERNAME}@${SSH_HOST}:${REMOTE_DIR}/dist/assets/"
fi

echo "Installing production dependencies & restarting Node.js on port ${APP_PORT}..."
run_ssh "bash -s" <<EOF
set -euo pipefail
cd ${REMOTE_DIR}
if [[ -f package-lock.json ]]; then
  npm ci --omit=dev --no-audit --no-fund || npm install --omit=dev --no-audit --no-fund
else
  npm install --omit=dev --no-audit --no-fund
fi
if [[ ! -x node_modules/.bin/tsx ]]; then
  npm install --no-save tsx --no-audit --no-fund
fi

if [[ -n "${DEPLOY_RESTART_CMD}" ]]; then
  ${DEPLOY_RESTART_CMD}
elif command -v pm2 >/dev/null 2>&1 && pm2 describe earthone >/dev/null 2>&1; then
  pm2 restart earthone --update-env
elif command -v systemctl >/dev/null 2>&1 && systemctl list-unit-files | grep -q '^earthone\.service'; then
  sudo systemctl restart earthone
else
  if command -v fuser >/dev/null 2>&1; then
    fuser -k ${APP_PORT}/tcp || true
    sleep 1
  elif command -v pkill >/dev/null 2>&1; then
    pkill -f "tsx server.ts" || true
    sleep 1
  fi
  export NODE_ENV=production
  export EARTH_ONE_SERVE_DIST=true
  export PORT=${APP_PORT}
  if [[ -f .env ]]; then
    set -a
    . ./.env
    set +a
  fi
  nohup npx tsx server.ts >> app.log 2>&1 < /dev/null &
fi
EOF

echo "SSH deployment & restart completed."
