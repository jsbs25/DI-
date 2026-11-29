// 夫妻通道鉴权回归测试（2026-11-27 全面审查必须改第 2 项）
// 验证：/api/partner/* 与 /api/presence/report 必须登录且会话为固定账号 00001/00002；
// 编号以会话为准，自报编号冒充一律拒；夫妻正常互叫/传话/通话信令不受影响。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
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
  const testDir = fs.mkdtempSync(path.join(tmpdir(), 'earth-one-partner-auth-'));
  const dataFile = path.join(testDir, 'server_data.json');
  const port = await getAvailablePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  let childOutput = '';
  let spawnError: Error | undefined;
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      BOSS_PASSWORD: '',
      BOSS_RECOVERY_KEY: 'TestRecoveryKey12345',
      EARTH_ONE_BOSS_ACCOUNT_ID: 'boss_test_acct_01',
      EARTH_ONE_BOSS_EMAIL: 'boss.test01@example.com',
      EARTH_ONE_FIXED1_CODE: 'TESTCODE001',
      EARTH_ONE_FIXED2_CODE: 'TESTCODE002',
      EARTH_ONE_FIXED_PASSWORD: 'CouplePass123',
      PORT: String(port),
      EARTH_ONE_DATA_FILE: dataFile,
      EARTH_ONE_DATA_DIR: path.join(testDir, 'data'),
      EARTH_ONE_DISCOVERY_DB_FILE: path.join(testDir, 'discovery.db'),
      EARTH_ONE_SKIP_BOOK_HARVEST: 'true',
      NODE_ENV: 'development',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.on('error', (e: Error) => {
    spawnError = e;
  });
  child.stdout?.on('data', (c) => {
    childOutput = (childOutput + c.toString()).slice(-16000);
  });
  child.stderr?.on('data', (c) => {
    childOutput = (childOutput + c.toString()).slice(-16000);
  });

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
    let body: any = null;
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/json')) body = await res.json();
    else body = await res.text();
    return { status: res.status, body };
  }

  async function stopServer() {
    try {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM');
        await Promise.race([once(child, 'exit'), sleep(4000)]);
        if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL');
          await once(child, 'exit');
        }
      }
    } finally {
      try {
        fs.rmSync(testDir, { recursive: true, force: true });
      } catch {}
    }
  }

  try {
    let ready = false;
    for (let i = 0; i < 100; i++) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null) throw new Error(`server exited early:\n${childOutput}`);
      try {
        const h = await request('/api/integrations');
        if (h.status === 200) {
          ready = true;
          break;
        }
      } catch {}
      await sleep(200);
    }
    if (!ready) throw new Error(`server not ready:\n${childOutput}`);
    rec('Server boot (isolated)', 'PASS');

    // 种子账号：Boss（恢复密钥重置密码后登录）→ 固定账号 00001/00002（env 码）→ 普通会员
    const bossReset = await request('/api/auth/boss/forgot/reset', 'POST', {
      account: 'boss_test_acct_01',
      method: 'recovery_key',
      recoveryKey: 'TestRecoveryKey12345',
      newPassword: 'BossPassw0rd!123',
    });
    assert.equal(bossReset.status, 200, `boss reset ${bossReset.status} ${JSON.stringify(bossReset.body)}`);
    const bossLogin = await request('/api/auth/boss/login', 'POST', {
      account: 'boss_test_acct_01',
      password: 'BossPassw0rd!123',
    });
    assert.equal(bossLogin.status, 200, `boss login ${bossLogin.status} ${JSON.stringify(bossLogin.body)}`);
    const bossToken = bossLogin.body.token as string;
    assert.ok(bossToken, 'boss token');

    const fixedRes = await request(
      '/api/boss/fixed-accounts',
      'POST',
      { code1: 'TESTCODE001', code2: 'TESTCODE002', password: 'CouplePass123', welcome1: 'hi1', welcome2: 'hi2' },
      bossToken,
    );
    assert.equal(fixedRes.status, 200, `fixed accounts ${fixedRes.status} ${JSON.stringify(fixedRes.body)}`);

    const u1 = await request('/api/auth/unlock', 'POST', { code: 'TESTCODE001', password: 'CouplePass123', displayName: 'User001' });
    assert.equal(u1.status, 200, `unlock 001 ${u1.status} ${JSON.stringify(u1.body)}`);
    const u2 = await request('/api/auth/unlock', 'POST', { code: 'TESTCODE002', password: 'CouplePass123', displayName: 'User002' });
    assert.equal(u2.status, 200, `unlock 002 ${u2.status} ${JSON.stringify(u2.body)}`);
    const t1 = u1.body.token as string;
    const t2 = u2.body.token as string;
    assert.ok(t1 && t2, 'fixed tokens');

    const mintRes = await request('/api/boss/keys', 'POST', { duration: '1m', note: 'PartnerAuthTest', count: 1 }, bossToken);
    assert.equal(mintRes.status, 200, `mint ${mintRes.status}`);
    const normalKey = mintRes.body.keys[0].code;
    const un = await request('/api/auth/unlock', 'POST', { code: normalKey, displayName: 'NormalMember' });
    assert.equal(un.status, 200, `unlock normal ${un.status}`);
    const tn = un.body.token as string;
    rec('Seed accounts 001/002/normal', 'PASS');

    // 1) 未登录自报编号 → 全部 401
    const anonCases: Array<[string, string, unknown?]> = [
      ['/api/presence/report', 'POST', { memberNumber: '00001', activity: 'x' }],
      ['/api/partner/send', 'POST', { memberNumber: '00001', kind: 'message', text: 'hi' }],
      ['/api/partner/pending?memberNumber=00001', 'GET'],
      ['/api/partner/call/start', 'POST', { memberNumber: '00001', offer: '{}' }],
      ['/api/partner/call/offer', 'POST', { memberNumber: '00001', offer: '{}' }],
      ['/api/partner/call/answer', 'POST', { memberNumber: '00002', answer: '{}' }],
      ['/api/partner/call/candidate', 'POST', { memberNumber: '00001', candidate: '{}' }],
      ['/api/partner/call/end', 'POST', { memberNumber: '00001', reason: 'x' }],
      ['/api/partner/call/state?memberNumber=00001', 'GET'],
    ];
    for (const [ep, method, payload] of anonCases) {
      const r = await request(ep, method, payload);
      assert.equal(r.status, 401, `anon ${ep} expected 401 got ${r.status}`);
    }
    rec('Anonymous self-reported memberNumber rejected (401) x9', 'PASS');

    // 2) 普通会员登录后自报 00001 → 401
    const spoof1 = await request('/api/partner/send', 'POST', { memberNumber: '00001', kind: 'message', text: 'spoof' }, tn);
    assert.equal(spoof1.status, 401, `normal spoof send ${spoof1.status}`);
    const spoof2 = await request('/api/partner/pending?memberNumber=00002', 'GET', undefined, tn);
    assert.equal(spoof2.status, 401, `normal spoof pending ${spoof2.status}`);
    const spoof3 = await request('/api/partner/call/state?memberNumber=00001', 'GET', undefined, tn);
    assert.equal(spoof3.status, 401, `normal spoof call state ${spoof3.status}`);
    rec('Normal member spoofing 00001/00002 rejected (401)', 'PASS');

    // 3) 001 正常上报 + 传话，002 能收到
    const rep = await request('/api/presence/report', 'POST', { memberNumber: '00001', activity: '在图书馆看书' }, t1);
    assert.equal(rep.status, 200, `001 report ${rep.status}`);
    assert.equal(rep.body.recorded, true, '001 report recorded');

    const send = await request('/api/partner/send', 'POST', { memberNumber: '00001', kind: 'message', text: '测试留言' }, t1);
    assert.equal(send.status, 200, `001 send ${send.status}`);
    assert.equal(send.body.ok, true, `001 send ok ${JSON.stringify(send.body)}`);

    const pend2 = await request('/api/partner/pending?memberNumber=00002', 'GET', undefined, t2);
    assert.equal(pend2.status, 200, `002 pending ${pend2.status}`);
    const got = (pend2.body.deliveries || []).some((d: any) => d.kind === 'message' && String(d.text || '').includes('测试留言'));
    assert.ok(got, `002 received delivery ${JSON.stringify(pend2.body)}`);
    rec('001 -> 002 presence + delivery flow works', 'PASS');

    // 4) 001 登录但 body 自报 00002 → 按会话 00001 处理（消息去 002，不去 001 自己）
    const spoofSelf = await request('/api/partner/send', 'POST', { memberNumber: '00002', kind: 'message', text: '冒充测试' }, t1);
    assert.equal(spoofSelf.status, 200, `001 send with spoofed body ${spoofSelf.status}`);
    const pend1 = await request('/api/partner/pending?memberNumber=00001', 'GET', undefined, t1);
    const leakedToSelf = (pend1.body.deliveries || []).some((d: any) => String(d.text || '').includes('冒充测试'));
    assert.equal(leakedToSelf, false, 'spoofed-body message must not land in 001 inbox');
    const pend2b = await request('/api/partner/pending?memberNumber=00002', 'GET', undefined, t2);
    const landedPartner = (pend2b.body.deliveries || []).some((d: any) => String(d.text || '').includes('冒充测试'));
    assert.ok(landedPartner, 'message routed by session (001 -> 002)');
    rec('Session number wins over self-reported body number', 'PASS');

    // 5) 夫妻通话信令：001 发起 → 002 看见 → 002 应答 → 001 挂断
    const fakeOffer = JSON.stringify({ type: 'offer', sdp: 'v=0 fake' });
    const fakeAnswer = JSON.stringify({ type: 'answer', sdp: 'v=0 fake' });
    const start = await request('/api/partner/call/start', 'POST', { memberNumber: '00001', offer: fakeOffer, withVideo: false }, t1);
    assert.equal(start.status, 200, `call start ${start.status}`);
    assert.equal(start.body.ok, true, `call start ok ${JSON.stringify(start.body)}`);
    const state2 = await request('/api/partner/call/state?memberNumber=00002', 'GET', undefined, t2);
    assert.equal(state2.status, 200, `002 call state ${state2.status}`);
    assert.ok(state2.body.call, '002 sees incoming call');
    const ans = await request('/api/partner/call/answer', 'POST', { memberNumber: '00002', answer: fakeAnswer }, t2);
    assert.equal(ans.status, 200, `call answer ${ans.status}`);
    assert.equal(ans.body.success, true, 'call answer success');
    const cand = await request('/api/partner/call/candidate', 'POST', { memberNumber: '00001', candidate: JSON.stringify({ candidate: 'x' }) }, t1);
    assert.equal(cand.status, 200, `call candidate ${cand.status}`);
    const end = await request('/api/partner/call/end', 'POST', { memberNumber: '00001', reason: 'hangup' }, t1);
    assert.equal(end.status, 200, `call end ${end.status}`);
    rec('Couple call signaling flow works (start/state/answer/candidate/end)', 'PASS');

    // 6) Boss 会话不是固定账号 → 夫妻通道拒（Boss 管理走后台，不走夫妻通道）
    const bossTry = await request('/api/partner/pending?memberNumber=00001', 'GET', undefined, bossToken);
    assert.equal(bossTry.status, 401, `boss on partner channel ${bossTry.status}`);
    rec('Non-fixed session (Boss) rejected on partner channel', 'PASS');

    const failed = results.filter((r) => r.status === 'FAIL');
    console.log(`\nPartner auth test: ${results.length - failed.length}/${results.length} passed`);
    if (failed.length) process.exitCode = 1;
  } catch (err: any) {
    rec('FATAL', 'FAIL', err?.message || String(err));
    process.exitCode = 1;
  } finally {
    await stopServer();
  }
}

void main();
