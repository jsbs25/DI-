import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
// @ts-ignore
import WebSocket from 'ws';
import { INTRO_TOTAL_DURATION_SEC, SceneTimelineDirector } from '../src/components/intro/cinematicTimeline.ts';

async function getAvailablePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Unable to reserve port');
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return address.port;
}

async function main() {
  // 1. Verify Short Refined Intro Timeline invariants
  assert.ok(INTRO_TOTAL_DURATION_SEC <= 5.5, `Expected short intro <= 5.5s, got ${INTRO_TOTAL_DURATION_SEC}`);
  assert.ok(INTRO_TOTAL_DURATION_SEC >= 4.0, `Expected readable intro >= 4.0s, got ${INTRO_TOTAL_DURATION_SEC}`);
  const director = new SceneTimelineDirector();
  const endEval = director.evaluate(INTRO_TOTAL_DURATION_SEC, 'Tester');
  assert.ok(Math.abs(endEval.cameraPos.x - -4.5) < 0.05, 'Camera end X should match Overlook preset');
  assert.ok(Math.abs(endEval.cameraPos.y - 8.2) < 0.05, 'Camera end Y should match Overlook preset');
  assert.ok(Math.abs(endEval.cameraPos.z - 23.5) < 0.05, 'Camera end Z should match Overlook preset');
  assert.ok(endEval.brandOpacity === 0 && endEval.welcomeOpacity === 0, 'Overlays fade cleanly before end');
  console.log(`[PASS] Short Refined Intro Timeline (${INTRO_TOTAL_DURATION_SEC}s) -> Overlook handoff`);

  // 2. Verify Main Screen Real-Time Message Push & Unread Counts (while active_conversation = null)
  const testDir = fs.mkdtempSync(path.join(tmpdir(), 'earth-one-home-rt-'));
  const dataFile = path.join(testDir, 'server_data.json');
  const port = await getAvailablePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws`;
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      EARTH_ONE_DATA_FILE: dataFile,
      EARTH_ONE_DISCOVERY_DB_FILE: path.join(testDir, 'discovery.db'),
      EARTH_ONE_SKIP_BOOK_HARVEST: 'true',
      EARTH_ONE_BOSS_ACCOUNT_ID: 'boss_test_acct_01',
      EARTH_ONE_BOSS_EMAIL: 'boss.test01@example.com',
      NODE_ENV: 'development',
      DEV_LOGIN_ENABLED: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  async function req(ep: string, method = 'GET', body?: unknown, token?: string) {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${ep}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  }

  function wsConnect(token: string): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${wsUrl}?token=${encodeURIComponent(token)}`);
      const t = setTimeout(() => reject(new Error('WS timeout')), 6000);
      ws.once('open', () => {
        clearTimeout(t);
        resolve(ws);
      });
      ws.once('error', (e: Error) => {
        clearTimeout(t);
        reject(e);
      });
    });
  }

  function wsWait(ws: WebSocket, pred: (d: any) => boolean, label: string, ms = 6000): Promise<any> {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        ws.off('message', onMsg);
        reject(new Error(`Timeout waiting for ${label}`));
      }, ms);
      const onMsg = (raw: any) => {
        try {
          const d = JSON.parse(String(raw));
          if (pred(d)) {
            clearTimeout(t);
            ws.off('message', onMsg);
            resolve(d);
          }
        } catch {}
      };
      ws.on('message', onMsg);
    });
  }

  try {
    let ready = false;
    for (let i = 0; i < 80; i++) {
      try {
        const r = await req('/api/integrations');
        if (r.status === 200) {
          ready = true;
          break;
        }
      } catch {}
      await sleep(200);
    }
    assert.ok(ready, 'Server failed to boot');

    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const bossClaim = await req('/api/auth/boss/claim', 'POST', {
      account: 'boss.test01@example.com',
      password: 'BossPassw0rd!123',
      displayName: 'Boss Sovereign',
    });
    assert.equal(bossClaim.status, 200, `Boss claim failed: ${JSON.stringify(bossClaim.body)}`);
    const bossToken = bossClaim.body.token;
    assert.ok(bossToken);

    const mintRes = await req('/api/boss/keys', 'POST', {
      duration: '1m',
      note: 'MainScreenRT',
      count: 2,
    }, bossToken);
    assert.equal(mintRes.status, 200, `Key mint failed: ${JSON.stringify(mintRes.body)}`);
    const mintedKeys = mintRes.body.keys || [];
    assert.equal(mintedKeys.length, 2);

    const ra = await req('/api/auth/unlock', 'POST', {
      code: mintedKeys[0].code,
      displayName: `SenderA_${suffix}`,
    });
    const rb = await req('/api/auth/unlock', 'POST', {
      code: mintedKeys[1].code,
      displayName: `HomeUserB_${suffix}`,
    });
    assert.equal(ra.status, 200, `Unlock A failed: ${JSON.stringify(ra.body)}`);
    assert.equal(rb.status, 200, `Unlock B failed: ${JSON.stringify(rb.body)}`);
    const tokenA = ra.body.token;
    const tokenB = rb.body.token;
    const idB = rb.body.user.id;

    const wsA = await wsConnect(tokenA);
    const wsB = await wsConnect(tokenB);

    // User B stays on Main Screen (active_conversation: null)
    wsB.send(JSON.stringify({ type: 'active_conversation', conversationId: null }));
    await sleep(100);

    // A: Send message in Global Lounge via WS while B is on main screen
    const waitGlobalMsg = wsWait(
      wsB,
      (d) => d.type === 'message' && d.conversationId === 'conv_global' && d.message?.content === 'Hello Home Screen Global!',
      'WS global channel message on main screen'
    );
    const waitGlobalNotif = wsWait(
      wsB,
      (d) => d.type === 'notification' && d.notification?.conversationId === 'conv_global',
      'WS global channel notification on main screen'
    );
    wsA.send(JSON.stringify({ type: 'send', conversationId: 'conv_global', content: 'Hello Home Screen Global!', clientMsgId: `g_${suffix}` }));
    await Promise.all([waitGlobalMsg, waitGlobalNotif]);
    console.log('[PASS] User on Main Screen received live WS global channel message & notification without clicking into chat');

    // B: Check /api/conversations shows unreadCount >= 1 for conv_global
    const convRes1 = await req('/api/conversations', 'GET', undefined, tokenB);
    const globalConv = (convRes1.body.conversations || []).find((c: any) => c.id === 'conv_global');
    assert.ok(globalConv && globalConv.unreadCount >= 1, `Expected conv_global unreadCount >= 1, got ${globalConv?.unreadCount}`);

    // A: Create direct chat & send HTTP message while B stays on main screen
    const dc = await req('/api/conversations/direct', 'POST', { targetUserId: idB }, tokenA);
    assert.equal(dc.status, 200);
    const directId = dc.body.conversation.id;

    const waitDirectMsg = wsWait(
      wsB,
      (d) => d.type === 'message' && d.conversationId === directId && d.message?.content === 'Ping Main Screen Direct!',
      'WS direct message on main screen'
    );
    const waitDirectNotif = wsWait(
      wsB,
      (d) => d.type === 'notification' && d.notification?.conversationId === directId,
      'WS direct notification on main screen'
    );
    await req(`/api/conversations/${directId}/messages`, 'POST', { content: 'Ping Main Screen Direct!' }, tokenA);
    await Promise.all([waitDirectMsg, waitDirectNotif]);
    console.log('[PASS] User on Main Screen received live direct message & notification without clicking into chat');

    const convRes2 = await req('/api/conversations', 'GET', undefined, tokenB);
    const directConv = (convRes2.body.conversations || []).find((c: any) => c.id === directId);
    assert.ok(directConv && directConv.unreadCount >= 1, `Expected direct unreadCount >= 1, got ${directConv?.unreadCount}`);

    // Mark direct read -> unreadCount returns to 0
    await req(`/api/conversations/${directId}/read`, 'POST', {}, tokenB);
    const convRes3 = await req('/api/conversations', 'GET', undefined, tokenB);
    const directConvAfter = (convRes3.body.conversations || []).find((c: any) => c.id === directId);
    assert.equal(directConvAfter?.unreadCount, 0);
    console.log('[PASS] Unread counts accurate for both Global Lounge and Direct Chats');

    wsA.close();
    wsB.close();
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      await Promise.race([once(child, 'exit'), sleep(3000)]);
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }
    try {
      fs.rmSync(testDir, { recursive: true, force: true });
    } catch {}
  }
}

main().catch((err) => {
  console.error('[FAIL]', err);
  process.exit(1);
});
