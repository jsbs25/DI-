import { setTimeout as sleep } from 'node:timers/promises';

const PANEL_URL = String(process.env.PANEL_URL || '').trim().replace(/\/+$/, '');
const PANEL_API_KEY = String(process.env.PANEL_API_KEY || '').trim();
const PANEL_SERVER_ID = String(process.env.PANEL_SERVER_ID || '').trim();

if (!PANEL_URL || !PANEL_API_KEY || !PANEL_SERVER_ID) {
  console.log('Panel API credentials (PANEL_URL / PANEL_API_KEY / PANEL_SERVER_ID) not provided; skipping automatic panel restart.');
  process.exit(0);
}

const headers = {
  Authorization: `Bearer ${PANEL_API_KEY}`,
  Accept: 'application/json',
  'Content-Type': 'application/json',
};

async function getServerState() {
  const res = await fetch(`${PANEL_URL}/api/client/servers/${encodeURIComponent(PANEL_SERVER_ID)}/resources`, {
    headers,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Panel resources check failed (${res.status}): ${body.slice(0, 200)}`);
  }
  const data = await res.json();
  return String(data?.attributes?.current_state || 'unknown').toLowerCase();
}

async function main() {
  console.log(`Triggering Panel restart for server ${PANEL_SERVER_ID} at ${PANEL_URL}...`);
  const powerRes = await fetch(`${PANEL_URL}/api/client/servers/${encodeURIComponent(PANEL_SERVER_ID)}/power`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ signal: 'restart' }),
    signal: AbortSignal.timeout(15000),
  });

  if (!powerRes.ok) {
    const body = await powerRes.text().catch(() => '');
    throw new Error(`Panel power restart failed (${powerRes.status}): ${body.slice(0, 250)}`);
  }

  console.log('Restart signal accepted by Panel. Waiting for server state -> running...');
  for (let i = 0; i < 36; i++) {
    await sleep(3000);
    try {
      const state = await getServerState();
      console.log(`Panel server state [${i + 1}/36]: ${state}`);
      if (state === 'running') {
        console.log('Server is running.');
        return;
      }
    } catch (err) {
      console.warn('Transient state poll warning:', err?.message || err);
    }
  }
  throw new Error('Timed out waiting for Panel server state to reach "running".');
}

main().catch((err) => {
  console.error('[PANEL RESTART ERROR]', err);
  process.exit(1);
});
