import { setTimeout as sleep } from 'node:timers/promises';

const BASE_URL = String(process.env.DEPLOY_HEALTHCHECK_URL || 'https://www.xn--dqry4os3s3gb.com')
  .trim()
  .replace(/\/+$/, '');

const MAX_ATTEMPTS = Number(process.env.HEALTHCHECK_ATTEMPTS || 24);
const INTERVAL_MS = Number(process.env.HEALTHCHECK_INTERVAL_MS || 4000);
const FILES_UPLOADED_AT = Number(process.env.DEPLOY_FILES_UPLOADED_AT || 0);
const PROCESS_BOOT_TOLERANCE_SEC = 60;

async function checkOnce() {
  const [homeRes, healthRes, authRes, setupRes, commandRes] = await Promise.all([
    fetch(`${BASE_URL}/`, { signal: AbortSignal.timeout(10000) }),
    fetch(`${BASE_URL}/api/system/health`, { signal: AbortSignal.timeout(10000) }),
    fetch(`${BASE_URL}/api/auth/status`, { signal: AbortSignal.timeout(10000) }),
    fetch(`${BASE_URL}/api/jarvis/console/setup.sh`, { signal: AbortSignal.timeout(10000) }),
    fetch(`${BASE_URL}/api/jarvis/console/connect-mac.command`, { signal: AbortSignal.timeout(10000) }),
  ]);

  if (!homeRes.ok) {
    throw new Error(`GET / returned HTTP ${homeRes.status}`);
  }
  const html = await homeRes.text();
  if (!html.includes('<div id="root"') && !html.toLowerCase().includes('earth one')) {
    throw new Error('GET / response did not contain expected EARTH ONE HTML shell');
  }

  if (!healthRes.ok) {
    throw new Error(`GET /api/system/health returned HTTP ${healthRes.status}`);
  }
  const healthJson = await healthRes.json();
  if (!healthJson?.success || healthJson?.health?.status !== 'healthy') {
    throw new Error(`Unexpected /api/system/health payload: ${JSON.stringify(healthJson).slice(0, 200)}`);
  }

  if (!authRes.ok) {
    throw new Error(`GET /api/auth/status returned HTTP ${authRes.status}`);
  }
  const authJson = await authRes.json();
  if (!authJson?.success) {
    throw new Error(`Unexpected /api/auth/status payload: ${JSON.stringify(authJson).slice(0, 200)}`);
  }

  // Missing code must reach the pairing handlers and return their intentional 400,
  // not a 404 from a stale server build, wrong route mount, or proxy rewrite.
  if (setupRes.status !== 400) {
    throw new Error(`GET /api/jarvis/console/setup.sh expected HTTP 400 without a code, received ${setupRes.status}`);
  }
  if (commandRes.status !== 400) {
    throw new Error(`GET /api/jarvis/console/connect-mac.command expected HTTP 400 without a code, received ${commandRes.status}`);
  }

  const uptimeSec = Number(healthJson.health.uptimeSec);
  if (!Number.isFinite(uptimeSec) || uptimeSec < 0) {
    throw new Error('Production health endpoint returned an invalid Node.js uptime.');
  }

  // SFTP transfers files but cannot reload the running Node process. Prove that the
  // process started after this deployment finished syncing, using process.uptime().
  const processStartedAt = Math.floor(Date.now() / 1000 - uptimeSec);
  if (FILES_UPLOADED_AT > 0 && processStartedAt < FILES_UPLOADED_AT - PROCESS_BOOT_TOLERANCE_SEC) {
    const ageBeforeUploadSec = Math.max(0, FILES_UPLOADED_AT - processStartedAt);
    throw new Error(
      `Production Node process did not restart after file sync (process started about ${ageBeforeUploadSec}s before sync completed). Restart the Node service, then verify again.`,
    );
  }

  return {
    uptimeSec,
    processStartedAt,
    filesUploadedAt: FILES_UPLOADED_AT || null,
    nodeVersion: healthJson.health.nodeVersion,
    env: authJson.env,
    bossClaimed: authJson.bossClaimed,
    usersCount: healthJson.health.store?.users,
  };
}

async function main() {
  console.log(`Checking production health at ${BASE_URL}...`);
  let lastErr = null;
  for (let i = 1; i <= MAX_ATTEMPTS; i++) {
    try {
      const info = await checkOnce();
      console.log(`[HEALTH OK] Attempt ${i}/${MAX_ATTEMPTS}:`, JSON.stringify(info));
      return;
    } catch (err) {
      lastErr = err;
      console.log(`[WAIT ${i}/${MAX_ATTEMPTS}] ${err?.message || err}`);
      if (i < MAX_ATTEMPTS) await sleep(INTERVAL_MS);
    }
  }
  console.error('[HEALTHCHECK FAILED]', lastErr);
  process.exit(1);
}

main();
