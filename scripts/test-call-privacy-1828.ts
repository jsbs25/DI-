// 每小时检查 18:28 通讯深查回归测试（2026-11-29）
// 验证：① 普通会员发起群通话不得把夫妻固定账号 001/002 拉进通话名单；
// ② 普通会员看到的通话名单（users/participantIds/participants）不出现 001/002；
// ③ 非会话成员调用删消息接口被拒 403 且不回吐消息正文；会话成员删自己视图仍正常。
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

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

async function main() {
  const testDir = fs.mkdtempSync(path.join(tmpdir(), 'earth-one-call-privacy-'));
  const dataFile = path.join(testDir, 'server_data.json');
  const port = await getAvailablePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  let child: ChildProcess | null = null;
  let childOutput = '';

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

    const fixedRes = await request('/api/boss/fixed-accounts', 'POST',
      { code1: 'TESTCODE001', code2: 'TESTCODE002', password: 'CouplePass123', welcome1: 'hi1', welcome2: 'hi2' }, bossToken);
    assert.equal(fixedRes.status, 200, `fixed accounts ${fixedRes.status} ${fixedRes.text}`);

    const u1 = await request('/api/auth/unlock', 'POST', { code: 'TESTCODE001', password: 'CouplePass123', displayName: 'User001' });
    assert.equal(u1.status, 200, `unlock 001 ${u1.status} ${u1.text}`);
    const u2 = await request('/api/auth/unlock', 'POST', { code: 'TESTCODE002', password: 'CouplePass123', displayName: 'User002' });
    assert.equal(u2.status, 200, `unlock 002 ${u2.status} ${u2.text}`);
    const t1 = u1.body.token as string; const id1 = u1.body.user.id as string;
    const t2 = u2.body.token as string; const id2 = u2.body.user.id as string;

    const mintRes = await request('/api/boss/keys', 'POST', { duration: '1m', note: 'CallPrivacyTest', count: 3 }, bossToken);
    assert.equal(mintRes.status, 200, `mint ${mintRes.status} ${mintRes.text}`);
    const keys = mintRes.body.keys as any[];
    const mkNormal = async (i: number, name: string) => {
      const r = await request('/api/auth/unlock', 'POST', { code: keys[i].code, displayName: name });
      assert.equal(r.status, 200, `unlock ${name} ${r.status} ${r.text}`);
      return { token: r.body.token as string, id: r.body.user.id as string };
    };
    const nA = await mkNormal(0, 'NormalA');
    const nB = await mkNormal(1, 'NormalB');
    const nC = await mkNormal(2, 'NormalC');
    rec('Seed accounts 001/002/normalA/B/C/boss', 'PASS');

    // 001 建混合群（001 + normalA + normalB）
    const grp = await request('/api/conversations/group', 'POST', { name: 'CallPrivacyGroup', memberIds: [nA.id, nB.id] }, t1);
    assert.equal(grp.status, 200, `create group ${grp.status} ${grp.text}`);
    const convId = grp.body.conversation.id as string;
    assert.ok((grp.body.conversation.participantIds || []).includes(id1), 'group must contain 001 (couple-created)');
    rec('Couple-created mixed group ready', 'PASS');

    // ① normalA 发起群通话：001 不得进入通话名单
    const inviteA = await request('/api/calls/invite', 'POST', { scope: 'group', kind: 'audio', conversationId: convId }, nA.token);
    assert.equal(inviteA.status, 200, `invite by normalA ${inviteA.status} ${inviteA.text}`);
    const callA = inviteA.body.call;
    assert.equal((callA.participantIds || []).includes(id1), false, 'normal-initiated group call must NOT include 001');
    assert.equal((callA.users || []).some((u: any) => u.id === id1 || u.displayName === 'User001'), false, 'call users must not expose 001');
    assert.ok(!JSON.stringify(callA).includes('User001'), 'call payload must not contain 001 displayName');
    rec('Normal-initiated group call excludes 001 from roster', 'PASS');
    await request(`/api/calls/${callA.id}/end`, 'POST', { reason: 'hangup' }, nA.token);

    // ② 001 发起群通话：001 自己看得到全员；normalA 看到的名单不出现 001
    const invite1 = await request('/api/calls/invite', 'POST', { scope: 'group', kind: 'audio', conversationId: convId }, t1);
    assert.equal(invite1.status, 200, `invite by 001 ${invite1.status} ${invite1.text}`);
    const call1 = invite1.body.call;
    assert.ok((call1.participantIds || []).includes(nA.id), '001-initiated call must include normalA');
    const viewA = await request(`/api/calls/${call1.id}`, 'GET', undefined, nA.token);
    assert.equal(viewA.status, 200, `normalA view call ${viewA.status} ${viewA.text}`);
    assert.equal((viewA.body.call.participantIds || []).includes(id1), false, 'normalA call view must hide 001 id');
    assert.equal((viewA.body.call.users || []).some((u: any) => u.id === id1 || u.displayName === 'User001'), false, 'normalA call users must hide 001');
    assert.ok(!(id1 in (viewA.body.call.participants || {})), 'normalA call participants must hide 001');
    assert.ok(!JSON.stringify(viewA.body.call).includes('User001'), 'normalA call payload must not contain 001 displayName');
    rec('001-initiated group call: normal member view hides 001', 'PASS');
    await request(`/api/calls/${call1.id}/end`, 'POST', { reason: 'hangup' }, t1);

    // ③ 删消息 IDOR：群外 normalC 不得删/读群内消息；群内 normalA 删自己视图正常
    const send = await request(`/api/conversations/${convId}/messages`, 'POST', { content: 'SECRET-1828-CONTENT' }, t1);
    assert.equal(send.status, 200, `send msg ${send.status} ${send.text}`);
    const msgId = send.body.message.id as string;
    const delOutsider = await request(`/api/conversations/${convId}/messages/${msgId}/delete`, 'POST', {}, nC.token);
    assert.equal(delOutsider.status, 403, `outsider delete must be 403, got ${delOutsider.status} ${delOutsider.text}`);
    assert.ok(!delOutsider.text.includes('SECRET-1828-CONTENT'), 'outsider delete response must not leak message content');
    const delInsider = await request(`/api/conversations/${convId}/messages/${msgId}/delete`, 'POST', {}, nA.token);
    assert.equal(delInsider.status, 200, `insider delete ${delInsider.status} ${delInsider.text}`);
    rec('Delete-message: outsider 403 without content leak, insider still works', 'PASS');

    const failed = results.filter((r) => r.status === 'FAIL');
    console.log(`\nCall privacy 1828 test: ${results.length - failed.length}/${results.length} passed`);
    if (failed.length) process.exitCode = 1;
  } catch (err: any) {
    rec('FATAL', 'FAIL', err?.message || String(err));
    process.exitCode = 1;
  } finally {
    await stopServer();
    try { fs.rmSync(testDir, { recursive: true, force: true }); } catch {}
  }
}

main();
