// 第 0 批安全急修回归测试：Boss 登录标识迁移（2026-11-29）
// 验证：标识走环境变量/数据文件、GET 只回打码、轮换后旧标识失效新标识可用、
// 删除数据文件里的标识设置后能从已有 Boss 记录推导播种（模拟生产存量数据迁移）、
// Cloudflare accountId 不再明文回显。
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

const ACCT1 = 'boss_test_acct_01';
const EMAIL1 = 'boss.test01@example.com';
const ACCT2 = 'boss_test_acct_02';
const EMAIL2 = 'boss.test02@example.com';
const BOSS_PWD = 'BossPassw0rd!123';
const CF_ACCOUNT = 'cf-test-account-1234567890abcdef';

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
  const testDir = fs.mkdtempSync(path.join(tmpdir(), 'earth-one-boss-identity-'));
  const dataFile = path.join(testDir, 'server_data.json');
  const port = await getAvailablePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  let child: ChildProcess | null = null;
  let childOutput = '';

  function startServer(withBossEnv: boolean) {
    childOutput = '';
    const env: Record<string, string> = {
      ...(process.env as Record<string, string>),
      BOSS_RECOVERY_KEY: 'TestRecoveryKey12345',
      PORT: String(port),
      EARTH_ONE_DATA_FILE: dataFile,
      EARTH_ONE_PERSIST_DEBOUNCE_MS: '0',
      EARTH_ONE_DATA_DIR: path.join(testDir, 'data'),
      EARTH_ONE_DISCOVERY_DB_FILE: path.join(testDir, 'discovery.db'),
      EARTH_ONE_SKIP_BOOK_HARVEST: 'true',
      NODE_ENV: 'production',
    };
    delete env.BOSS_PASSWORD;
    if (withBossEnv) {
      env.EARTH_ONE_BOSS_ACCOUNT_ID = ACCT1;
      env.EARTH_ONE_BOSS_EMAIL = EMAIL1;
    } else {
      delete env.EARTH_ONE_BOSS_ACCOUNT_ID;
      delete env.EARTH_ONE_BOSS_EMAIL;
    }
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
    startServer(true);
    await waitReady();
    rec('Server boot with env Boss identity', 'PASS');

    const reset = await request('/api/auth/boss/forgot/reset', 'POST', {
      account: ACCT1, method: 'recovery_key', recoveryKey: 'TestRecoveryKey12345', newPassword: BOSS_PWD,
    });
    assert.equal(reset.status, 200, `boss reset ${reset.status} ${reset.text}`);
    const login1 = await request('/api/auth/boss/login', 'POST', { account: ACCT1, password: BOSS_PWD });
    assert.equal(login1.status, 200, `boss login env acct ${login1.status} ${login1.text}`);
    const bossToken = login1.body.token as string;
    assert.ok(bossToken, 'boss token');
    rec('Boss login via env-configured identifier', 'PASS');

    const wrongAcct = await request('/api/auth/boss/login', 'POST', { account: 'not_the_boss', password: BOSS_PWD });
    assert.equal(wrongAcct.status, 403, `wrong acct expected 403 got ${wrongAcct.status}`);
    rec('Wrong identifier rejected (403)', 'PASS');

    const getSettings = await request('/api/boss/boss-login-settings', 'GET', undefined, bossToken);
    assert.equal(getSettings.status, 200, `get settings ${getSettings.status}`);
    assert.equal(getSettings.body.settings.configured, true, 'configured');
    assert.ok(!getSettings.text.includes(ACCT1), 'GET must not echo accountId plaintext');
    assert.ok(!getSettings.text.includes(EMAIL1), 'GET must not echo email plaintext');
    rec('Boss login settings GET masked (no plaintext)', 'PASS');

    const rotate = await request('/api/boss/boss-login-settings', 'POST', { accountId: ACCT2, email: EMAIL2 }, bossToken);
    assert.equal(rotate.status, 200, `rotate ${rotate.status} ${rotate.text}`);
    assert.ok(!rotate.text.includes(ACCT2) && !rotate.text.includes(EMAIL2), 'POST response masked');
    const oldLogin = await request('/api/auth/boss/login', 'POST', { account: ACCT1, password: BOSS_PWD });
    assert.equal(oldLogin.status, 403, `old acct after rotate expected 403 got ${oldLogin.status}`);
    const newLogin = await request('/api/auth/boss/login', 'POST', { account: ACCT2, password: BOSS_PWD });
    assert.equal(newLogin.status, 200, `new acct login ${newLogin.status} ${newLogin.text}`);
    const bossToken2 = newLogin.body.token as string;
    rec('Rotation: old identifier dead, new identifier works, password unchanged', 'PASS');

    const cfPost = await request('/api/boss/cloudflare-image-settings', 'POST', { apiToken: 'cf-test-token-xyz', accountId: CF_ACCOUNT }, bossToken2);
    assert.equal(cfPost.status, 200, `cf post ${cfPost.status} ${cfPost.text}`);
    const cfGet = await request('/api/boss/cloudflare-image-settings', 'GET', undefined, bossToken2);
    assert.equal(cfGet.status, 200, `cf get ${cfGet.status}`);
    assert.equal(cfGet.body.settings.hasAccountId, true, 'hasAccountId');
    assert.equal(cfGet.body.settings.accountId, undefined, 'accountId field must be absent');
    assert.ok(!cfGet.text.includes(CF_ACCOUNT), 'GET must not echo accountId plaintext');
    assert.ok(!cfGet.text.includes('cf-test-token-xyz'), 'GET must not echo token plaintext');
    rec('Cloudflare accountId masked on GET', 'PASS');

    await stopServer();

    // Simulate pre-migration production data: remove the new settings field,
    // restart without env vars -> identity must be derived from the Boss record.
    const data = JSON.parse(fs.readFileSync(dataFile, 'utf-8'));
    delete data.bossLoginSettings;
    fs.writeFileSync(dataFile, JSON.stringify(data, null, 2), 'utf-8');

    startServer(false);
    await waitReady();
    const migratedLogin = await request('/api/auth/boss/login', 'POST', { account: ACCT2, password: BOSS_PWD });
    assert.equal(migratedLogin.status, 200, `migrated login ${migratedLogin.status} ${migratedLogin.text}`);
    rec('Pre-migration data file: identity derived from Boss record, login works', 'PASS');

    const data2 = JSON.parse(fs.readFileSync(dataFile, 'utf-8'));
    assert.equal(data2.bossLoginSettings?.accountId, ACCT2, 'settings re-seeded into data file');
    assert.equal(data2.bossLoginSettings?.email, EMAIL2, 'email re-seeded into data file');
    rec('Derived identity seeded back into data file', 'PASS');

    await stopServer();
    startServer(false);
    await waitReady();
    const persistedLogin = await request('/api/auth/boss/login', 'POST', { account: EMAIL2, password: BOSS_PWD });
    assert.equal(persistedLogin.status, 200, `persisted login by email ${persistedLogin.status} ${persistedLogin.text}`);
    rec('Persisted settings survive restart (login by email)', 'PASS');

    const failed = results.filter((r) => r.status === 'FAIL');
    console.log(`\nBoss identity migration test: ${results.length - failed.length}/${results.length} passed`);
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
