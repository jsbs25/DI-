// 第 0 批安全急修回归测试：WS 实时层 001/002 过滤 + 地球节点过滤（2026-11-29）
// 验证：001 在全球大厅发消息/打字，普通会员收不到，002 与 Boss 能收到；
// 普通会员发消息夫妻能收到（正常流程不坏）；HTTP 发消息路径同样过滤通知；
// 地球节点接口对普通会员/访客隐藏 001/002，对夫妻/Boss 可见。
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
// @ts-ignore - ws types may not resolve in this environment
import WebSocket from 'ws';

type Result = { name: string; status: 'PASS' | 'FAIL'; detail?: string };
const results: Result[] = [];
function rec(name: string, status: Result['status'], detail?: string) {
  results.push({ name, status, detail });
  console.log(`[${status}] ${name}${detail ? ' - ' + detail : ''}`);
}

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

type WsClient = { ws: any; events: any[]; userId: string };

async function main() {
  const testDir = fs.mkdtempSync(path.join(tmpdir(), 'earth-one-ws-privacy-'));
  const dataFile = path.join(testDir, 'server_data.json');
  const port = await getAvailablePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  let child: ChildProcess | null = null;
  let childOutput = '';
  const clients: WsClient[] = [];

  function startServer() {
    childOutput = '';
    const env: Record<string, string> = {
      ...(process.env as Record<string, string>),
      EARTH_ONE_BOSS_ACCOUNT_ID: 'boss_test_acct_01',
      EARTH_ONE_BOSS_EMAIL: 'boss.test01@example.com',
      BOSS_RECOVERY_KEY: 'TestRecoveryKey12345',
      EARTH_ONE_FIXED1_CODE: 'TESTCODE001',
      EARTH_ONE_FIXED2_CODE: 'TESTCODE002',
      EARTH_ONE_FIXED_PASSWORD: 'CouplePass123',
      PORT: String(port),
      EARTH_ONE_DATA_FILE: dataFile,
      EARTH_ONE_DATA_DIR: path.join(testDir, 'data'),
      EARTH_ONE_DISCOVERY_DB_FILE: path.join(testDir, 'discovery.db'),
      EARTH_ONE_SKIP_BOOK_HARVEST: 'true',
      NODE_ENV: 'production',
    };
    delete env.BOSS_PASSWORD;
    child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
      cwd: process.cwd(),
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout?.on('data', (c) => { childOutput = (childOutput + c.toString()).slice(-16000); });
    child.stderr?.on('data', (c) => { childOutput = (childOutput + c.toString()).slice(-16000); });
    return child;
  }

  async function stopServer() {
    for (const c of clients) { try { c.ws.close(); } catch {} }
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      await Promise.race([once(child, 'exit'), sleep(4000)]);
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
        await once(child, 'exit');
      }
    }
    child = null;
  }

  async function request(endpoint: string, method = 'GET', payload?: unknown, token?: string) {
    const headers: Record<string, string> = {};
    if (payload !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method,
      headers,
      body: payload === undefined ? undefined : JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
    const text = await res.text();
    let body: any = null;
    try { body = JSON.parse(text); } catch { body = text; }
    return { status: res.status, body, text };
  }

  async function waitReady() {
    for (let i = 0; i < 600; i++) {
      if (child && child.exitCode !== null) throw new Error(`server exited early:\n${childOutput}`);
      try {
        const h = await request('/api/integrations');
        if (h.status === 200) return;
      } catch {}
      await sleep(200);
    }
    throw new Error(`server not ready:\n${childOutput}`);
  }

  function connectWs(token: string, userId: string): Promise<WsClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(token)}&deviceId=test_${userId}`);
      const client: WsClient = { ws, events: [], userId };
      ws.on('message', (raw: any) => {
        try { client.events.push(JSON.parse(String(raw))); } catch {}
      });
      ws.on('open', () => { clients.push(client); resolve(client); });
      ws.on('error', reject);
    });
  }

  function hasMessage(client: WsClient, needle: string): boolean {
    return client.events.some((e) => e?.type === 'message' && String(e?.message?.content || '').includes(needle));
  }
  function hasTyping(client: WsClient, fromUserId: string): boolean {
    return client.events.some((e) => e?.type === 'typing' && e?.userId === fromUserId && e?.on === true);
  }
  function hasPresence(client: WsClient, aboutUserId: string): boolean {
    return client.events.some((e) => e?.type === 'presence' && e?.userId === aboutUserId);
  }
  function hasNotificationFrom(client: WsClient, actorId: string): boolean {
    return client.events.some((e) => e?.type === 'notification' && e?.notification?.actorId === actorId);
  }

  try {
    startServer();
    await waitReady();
    rec('Server boot (isolated)', 'PASS');

    const reset = await request('/api/auth/boss/forgot/reset', 'POST', {
      account: 'boss_test_acct_01', method: 'recovery_key', recoveryKey: 'TestRecoveryKey12345', newPassword: 'BossPassw0rd!123',
    });
    assert.equal(reset.status, 200, `boss reset ${reset.status} ${reset.text}`);
    const bossLogin = await request('/api/auth/boss/login', 'POST', { account: 'boss_test_acct_01', password: 'BossPassw0rd!123' });
    assert.equal(bossLogin.status, 200, `boss login ${bossLogin.status} ${bossLogin.text}`);
    const bossToken = bossLogin.body.token as string;
    const bossId = bossLogin.body.user.id as string;

    const fixedRes = await request('/api/boss/fixed-accounts', 'POST',
      { code1: 'TESTCODE001', code2: 'TESTCODE002', password: 'CouplePass123', welcome1: 'hi1', welcome2: 'hi2' }, bossToken);
    assert.equal(fixedRes.status, 200, `fixed accounts ${fixedRes.status} ${fixedRes.text}`);

    const u1 = await request('/api/auth/unlock', 'POST', { code: 'TESTCODE001', password: 'CouplePass123', displayName: 'User001' });
    assert.equal(u1.status, 200, `unlock 001 ${u1.status} ${u1.text}`);
    const u2 = await request('/api/auth/unlock', 'POST', { code: 'TESTCODE002', password: 'CouplePass123', displayName: 'User002' });
    assert.equal(u2.status, 200, `unlock 002 ${u2.status} ${u2.text}`);
    const t1 = u1.body.token as string; const id1 = u1.body.user.id as string;
    const t2 = u2.body.token as string; const id2 = u2.body.user.id as string;

    const mintRes = await request('/api/boss/keys', 'POST', { duration: '1m', note: 'WsPrivacyTest', count: 1 }, bossToken);
    assert.equal(mintRes.status, 200, `mint ${mintRes.status} ${mintRes.text}`);
    const un = await request('/api/auth/unlock', 'POST', { code: mintRes.body.keys[0].code, displayName: 'NormalMember' });
    assert.equal(un.status, 200, `unlock normal ${un.status} ${un.text}`);
    const tn = un.body.token as string; const idn = un.body.user.id as string;
    rec('Seed accounts 001/002/normal/boss', 'PASS');

    const cNormal = await connectWs(tn, idn);
    const c2 = await connectWs(t2, id2);
    const cBoss = await connectWs(bossToken, bossId);
    await sleep(300);
    const c1 = await connectWs(t1, id1);
    await sleep(600);
    assert.equal(hasPresence(cNormal, id1), false, 'normal must not receive 001 presence');
    rec('Presence: normal member does not receive 001 presence', 'PASS');

    c1.ws.send(JSON.stringify({ type: 'send', conversationId: 'conv_global', content: 'WS-PRIVACY-MSG-001', clientMsgId: 'cm1' }));
    await sleep(1500);
    assert.equal(hasMessage(cNormal, 'WS-PRIVACY-MSG-001'), false, 'normal must NOT receive 001 global message');
    assert.equal(hasMessage(c2, 'WS-PRIVACY-MSG-001'), true, '002 must receive 001 global message');
    assert.equal(hasMessage(cBoss, 'WS-PRIVACY-MSG-001'), true, 'boss must receive 001 global message');
    assert.equal(hasNotificationFrom(cNormal, id1), false, 'normal must NOT get notification from 001');
    rec('Global message from 001 hidden from normal, visible to 002/Boss', 'PASS');

    c1.ws.send(JSON.stringify({ type: 'typing', conversationId: 'conv_global', on: true }));
    await sleep(800);
    assert.equal(hasTyping(cNormal, id1), false, 'normal must NOT receive 001 typing');
    assert.equal(hasTyping(c2, id1), true, '002 must receive 001 typing');
    rec('Typing from 001 hidden from normal, visible to 002', 'PASS');

    cNormal.ws.send(JSON.stringify({ type: 'send', conversationId: 'conv_global', content: 'WS-PRIVACY-MSG-NORMAL', clientMsgId: 'cm2' }));
    await sleep(1500);
    assert.equal(hasMessage(c1, 'WS-PRIVACY-MSG-NORMAL'), true, '001 must receive normal global message');
    assert.equal(hasMessage(c2, 'WS-PRIVACY-MSG-NORMAL'), true, '002 must receive normal global message');
    rec('Normal global message still reaches 001/002 (flow intact)', 'PASS');

    const httpSend = await request('/api/conversations/conv_global/messages', 'POST', { content: 'HTTP-PRIVACY-MSG-002' }, t2);
    assert.equal(httpSend.status, 200, `http send ${httpSend.status} ${httpSend.text}`);
    await sleep(1200);
    assert.equal(hasMessage(cNormal, 'HTTP-PRIVACY-MSG-002'), false, 'normal must NOT receive 002 HTTP global message via WS');
    assert.equal(hasMessage(c1, 'HTTP-PRIVACY-MSG-002'), true, '001 must receive 002 HTTP global message');
    const notifs = await request('/api/notifications', 'GET', undefined, tn);
    const leakedNotif = (notifs.body.notifications || []).some((n: any) => n.actorId === id2);
    assert.equal(leakedNotif, false, 'normal notification list must not contain 002 activity');
    rec('HTTP global message from 002 hidden from normal (WS + notifications)', 'PASS');

    const tog = await request('/api/auth/toggle-location', 'POST', {}, t1);
    assert.equal(tog.status, 200, `toggle location ${tog.status} ${tog.text}`);
    assert.equal(tog.body.isPublic, true, '001 location now public');
    const nodesAnon = await request('/api/globe/nodes', 'GET');
    assert.equal((nodesAnon.body.nodes || []).some((n: any) => n.userId === id1), false, 'anon globe nodes must hide 001');
    const nodesNormal = await request('/api/globe/nodes', 'GET', undefined, tn);
    assert.equal((nodesNormal.body.nodes || []).some((n: any) => n.userId === id1), false, 'normal globe nodes must hide 001');
    const nodes2 = await request('/api/globe/nodes', 'GET', undefined, t2);
    assert.equal((nodes2.body.nodes || []).some((n: any) => n.userId === id1), true, '002 globe nodes must show 001');
    const nodesBoss = await request('/api/globe/nodes', 'GET', undefined, bossToken);
    assert.equal((nodesBoss.body.nodes || []).some((n: any) => n.userId === id1), true, 'boss globe nodes must show 001');
    rec('Globe nodes: 001 hidden from anon/normal, visible to 002/Boss', 'PASS');

    const failed = results.filter((r) => r.status === 'FAIL');
    console.log(`\nWS couple privacy test: ${results.length - failed.length}/${results.length} passed`);
    if (failed.length) process.exitCode = 1;
  } catch (err: any) {
    rec('FATAL', 'FAIL', err?.message || String(err));
    process.exitCode = 1;
  } finally {
    await stopServer();
    try { fs.rmSync(testDir, { recursive: true, force: true }); } catch {}
  }
}

void main();
