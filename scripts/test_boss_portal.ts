import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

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
  const testDir = fs.mkdtempSync(path.join(tmpdir(), 'earth-one-boss-portal-'));
  const dataFile = path.join(testDir, 'server_data.json');
  const port = await getAvailablePort();
  const baseUrl = `http://127.0.0.1:${port}`;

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
      signal: AbortSignal.timeout(10000),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  }

  try {
    let ready = false;
    for (let i = 0; i < 80; i++) {
      try {
        const r = await req('/api/auth/status');
        if (r.status === 200) {
          ready = true;
          break;
        }
      } catch {}
      await sleep(200);
    }
    assert.ok(ready, 'Server failed to boot');

    // 1. Initial auth status & closed registration
    const st0 = await req('/api/auth/status');
    assert.equal(st0.status, 200);
    assert.equal(st0.body.accessMode, 'unlock_key');
    assert.equal(st0.body.bossClaimed, false);

    const regBlocked = await req('/api/auth/register', 'POST', {
      email: 'someone@example.test',
      password: 'Password!123',
      displayName: 'ShouldFail',
    });
    assert.equal(regBlocked.status, 403);
    console.log('[PASS] Auth status initialized & public register blocked in access-key mode');

    // 2. Boss claim + login verification
    const claimRes = await req('/api/auth/boss/claim', 'POST', {
      account: 'boss.test01@example.com',
      password: 'BossPassword!999',
      displayName: 'Boss',
    });
    assert.equal(claimRes.status, 200, `Boss claim failed: ${JSON.stringify(claimRes.body)}`);
    assert.equal(claimRes.body.user?.isBoss, true);
    assert.equal(claimRes.body.user?.role, 'boss');
    const bossToken = claimRes.body.token as string;
    assert.ok(bossToken);

    const st1 = await req('/api/auth/status');
    assert.equal(st1.body.bossClaimed, true);

    const badLogin = await req('/api/auth/boss/login', 'POST', {
      account: '999999@qq.com',
      password: 'BossPassword!999',
    });
    assert.equal(badLogin.status, 403);

    const wrongPwd = await req('/api/auth/boss/login', 'POST', {
      account: 'boss_test_acct_01',
      password: 'WrongPassword',
    });
    assert.equal(wrongPwd.status, 401);

    const bossLogin = await req('/api/auth/boss/login', 'POST', {
      account: 'boss_test_acct_01',
      password: 'BossPassword!999',
    });
    assert.equal(bossLogin.status, 200);
    assert.equal(bossLogin.body.user?.isBoss, true);
    assert.equal(bossLogin.body.user?.role, 'boss');
    console.log('[PASS] Boss account (test identity) claim, login, and role separation verified');

    // 3. Mint single + batch access keys, extend key, unlock member
    const singleMint = await req('/api/boss/keys', 'POST', { duration: '1m', note: 'VIP-Single' }, bossToken);
    assert.equal(singleMint.status, 200);
    assert.ok(singleMint.body.key?.code);

    const batchMint = await req('/api/boss/keys', 'POST', { duration: '3m', note: 'VIP-Batch', count: 3 }, bossToken);
    assert.equal(batchMint.status, 200);
    assert.equal(batchMint.body.keys?.length, 3);

    const extendRes = await req(`/api/boss/keys/${singleMint.body.key.id}/extend`, 'POST', { duration: '2m' }, bossToken);
    assert.equal(extendRes.status, 200);
    assert.ok(extendRes.body.key?.durationDays >= 90, `Expected extended days >= 90, got ${extendRes.body.key?.durationDays}`);

    const unlockRes = await req('/api/auth/unlock', 'POST', {
      code: singleMint.body.key.code,
      displayName: 'StandardMember',
    });
    assert.equal(unlockRes.status, 200);
    assert.equal(unlockRes.body.user?.isBoss, false);
    assert.equal(unlockRes.body.user?.role, 'member');
    const memberToken = unlockRes.body.token as string;
    const memberId = unlockRes.body.user.id as string;
    console.log('[PASS] Single/batch key minting, extension, and member unlock verified');

    // 4. Member strictly blocked from all Boss & AI Admin routes
    const forbiddenEndpoints = [
      '/api/boss/overview',
      '/api/boss/users',
      '/api/boss/keys',
      '/api/boss/comms/overview',
      '/api/boss/library/overview',
      '/api/boss/audit',
      '/api/admin/ai/overview',
      '/api/admin/ai/self-dev/overview',
    ];
    for (const ep of forbiddenEndpoints) {
      const r = await req(ep, 'GET', undefined, memberToken);
      assert.equal(r.status, 403, `Expected 403 for member on ${ep}, got ${r.status}`);
    }
    console.log('[PASS] Member strictly denied (403) across all Boss & AI Admin endpoints');

    // 5. Boss accesses all Management Backend endpoints
    for (const ep of forbiddenEndpoints) {
      const r = await req(ep, 'GET', undefined, bossToken);
      assert.equal(r.status, 200, `Expected 200 for Boss on ${ep}, got ${r.status}: ${JSON.stringify(r.body)}`);
    }
    console.log('[PASS] Boss authenticated (200) across all Management Backend, AI Admin, and Self-Dev endpoints');

    // 6. Boss Governance: upgrade AI tier, global broadcast, terminate member session
    const patchUser = await req(`/api/boss/users/${memberId}`, 'PATCH', { aiTier: 'pro' }, bossToken);
    assert.equal(patchUser.status, 200);
    assert.equal(patchUser.body.user?.aiTier, 'pro');

    const broadcastRes = await req('/api/boss/comms/broadcast', 'POST', {
      title: '系统公告',
      body: 'System maintenance completed.',
      alsoPostToGlobal: true,
    }, bossToken);
    assert.equal(broadcastRes.status, 200, `Broadcast failed: ${JSON.stringify(broadcastRes.body)}`);
    assert.ok(String(broadcastRes.body.globalMessage?.content || '').includes('System maintenance completed.'));

    const kickRes = await req(`/api/boss/users/${memberId}/terminate-sessions`, 'POST', {}, bossToken);
    assert.equal(kickRes.status, 200);
    assert.ok(kickRes.body.terminatedCount >= 1);

    const meAfterKick = await req('/api/auth/me', 'GET', undefined, memberToken);
    assert.equal(meAfterKick.body.user, null, 'Member token should be invalidated after Boss terminated sessions');
    console.log('[PASS] Boss governance (AI tier update, global broadcast, session termination) verified');

    // 7. Boss password change & member restriction verification
    const member2Unlock = await req('/api/auth/unlock', 'POST', {
      code: batchMint.body.keys[0].code,
      displayName: 'MemberForPwdCheck',
    });
    assert.equal(member2Unlock.status, 200);
    const member2PwdAttempt = await req('/api/auth/password/change', 'POST', {
      currentPassword: 'BossPassword!999',
      newPassword: 'UpdatedPassword!456',
    }, member2Unlock.body.token);
    assert.equal(member2PwdAttempt.status, 403);

    const badCurrentPwd = await req('/api/auth/password/change', 'POST', {
      currentPassword: 'WrongCurrentPassword',
      newPassword: 'UpdatedPassword!456',
    }, bossToken);
    assert.equal(badCurrentPwd.status, 401);

    const changePwdOk = await req('/api/auth/password/change', 'POST', {
      currentPassword: 'BossPassword!999',
      newPassword: 'UpdatedPassword!456',
    }, bossToken);
    assert.equal(changePwdOk.status, 200);
    assert.equal(changePwdOk.body.success, true);

    const oldPwdLogin = await req('/api/auth/boss/login', 'POST', {
      account: 'boss.test01@example.com',
      password: 'BossPassword!999',
    });
    assert.equal(oldPwdLogin.status, 401);

    const newPwdLogin = await req('/api/auth/boss/login', 'POST', {
      account: 'boss_test_acct_01',
      password: 'UpdatedPassword!456',
    });
    assert.equal(newPwdLogin.status, 200);
    assert.equal(newPwdLogin.body.user?.isBoss, true);
    console.log('[PASS] Boss password change, member denial (403), and new-password login verified');

    // 8. Boss recovery key rotation & login-screen forgot-password reset flow
    const recStatus = await req('/api/boss/security/recovery-key', 'GET', undefined, newPwdLogin.body.token);
    assert.equal(recStatus.status, 200);
    assert.equal(recStatus.body.configured, true);

    const recRotate = await req('/api/boss/security/recovery-key/rotate', 'POST', {}, newPwdLogin.body.token);
    assert.equal(recRotate.status, 200);
    const issuedRecoveryKey = recRotate.body.recoveryKey as string;
    assert.ok(issuedRecoveryKey && issuedRecoveryKey.startsWith('BOSS-'));

    const forgotBadKey = await req('/api/auth/boss/forgot/reset', 'POST', {
      account: 'boss_test_acct_01',
      method: 'recovery_key',
      recoveryKey: 'BOSS-0000-0000-0000-0000',
      newPassword: 'ReRegisteredPwd!789',
    });
    assert.equal(forgotBadKey.status, 401);

    const forgotOk = await req('/api/auth/boss/forgot/reset', 'POST', {
      account: 'boss.test01@example.com',
      method: 'recovery_key',
      recoveryKey: issuedRecoveryKey,
      newPassword: 'ReRegisteredPwd!789',
    });
    assert.equal(forgotOk.status, 200, `Forgot reset failed: ${JSON.stringify(forgotOk.body)}`);
    assert.equal(forgotOk.body.user?.isBoss, true);
    assert.ok(forgotOk.body.token);

    const loginAfterForgot = await req('/api/auth/boss/login', 'POST', {
      account: 'boss_test_acct_01',
      password: 'ReRegisteredPwd!789',
    });
    assert.equal(loginAfterForgot.status, 200);
    console.log('[PASS] Boss recovery key rotation & forgot-password re-registration verified');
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
