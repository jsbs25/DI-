import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

// TMDB 搜剧目录测试：
//  A. store 层：表单存取/打码/留空不改/持久化/表单优先于 env
//  B. HTTP（已配假密钥）：status 生效、搜索失败不泄露密钥、Boss 接口未登录被拒
//  C. HTTP（未配置）：status/search/detail/season 全部降级不报错
// 不使用任何真实密钥；TMDB 真实数据需站长填真密钥后线上验证。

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

async function bootServer(dataFile: string, testDir: string) {
  const port = await getAvailablePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const env = { ...process.env };
  delete env.TMDB_API_KEY;
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env: {
      ...env,
      PORT: String(port),
      EARTH_ONE_DATA_FILE: dataFile,
      EARTH_ONE_DISCOVERY_DB_FILE: path.join(testDir, 'discovery.db'),
      EARTH_ONE_SKIP_BOOK_HARVEST: 'true',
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
      signal: AbortSignal.timeout(15000),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  }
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
  return { child, req };
}

async function main() {
  const testDir = fs.mkdtempSync(path.join(tmpdir(), 'earth-one-tmdb-'));
  const dataFileA = path.join(testDir, 'server_data_a.json');
  const dataFileB = path.join(testDir, 'server_data_b.json');
  const fakeKey = 'test-fake-tmdb-key-1234567890';

  try {
    // ---------- A. store 层 ----------
    process.env.EARTH_ONE_DATA_FILE = dataFileA;
    delete process.env.TMDB_API_KEY;
    const { store } = await import('../server/store.ts');

    assert.equal(store.tmdbApiKey(), '');
    assert.deepEqual(store.getTmdbSettingsMasked(), { hasApiKey: false, configured: false });

    // env 兜底（hasApiKey 与 LiveKit 同语义：反映生效配置，表单或 env 任一有值即 true）
    process.env.TMDB_API_KEY = 'env-fallback-key';
    assert.equal(store.tmdbApiKey(), 'env-fallback-key');
    assert.equal(store.getTmdbSettingsMasked().configured, true);
    assert.equal(store.getTmdbSettingsMasked().hasApiKey, true);

    // 表单优先于 env
    store.setTmdbSettings({ apiKey: fakeKey });
    assert.equal(store.tmdbApiKey(), fakeKey);
    const masked = store.getTmdbSettingsMasked();
    assert.equal(masked.hasApiKey, true);
    assert.equal(masked.configured, true);
    assert.ok(!JSON.stringify(masked).includes(fakeKey), 'masked output must not contain the key');

    // 留空不改
    store.setTmdbSettings({ apiKey: '' });
    assert.equal(store.tmdbApiKey(), fakeKey);

    // 持久化到数据文件
    const disk = JSON.parse(fs.readFileSync(dataFileA, 'utf-8'));
    assert.equal(disk.tmdbSettings?.apiKey, fakeKey);
    delete process.env.TMDB_API_KEY;
    console.log('[PASS] A. store 层：存取/打码/留空不改/持久化/表单优先');

    // ---------- B. HTTP（数据文件 A 已有假密钥） ----------
    {
      const { child, req } = await bootServer(dataFileA, testDir);
      try {
        const st = await req('/api/tmdb/status');
        assert.equal(st.status, 200);
        assert.equal(st.body.configured, true);

        const noAuth = await req('/api/boss/tmdb-settings');
        assert.notEqual(noAuth.status, 200);
        console.log('[PASS] B1. status 生效 + Boss 接口未登录被拒');

        const s = await req('/api/tmdb/search?q=test');
        assert.equal(s.body.success, false, `expected failure with fake key, got: ${JSON.stringify(s.body).slice(0, 200)}`);
        assert.ok(!JSON.stringify(s.body).includes(fakeKey), 'error response must not leak the key');
        console.log(`[PASS] B2. 假密钥搜索失败路径（status=${s.status}, error=${s.body.error}）`);
      } finally {
        child.kill('SIGKILL');
        await sleep(300);
      }
    }

    // ---------- C. HTTP（未配置降级） ----------
    {
      const { child, req } = await bootServer(dataFileB, testDir);
      try {
        const st = await req('/api/tmdb/status');
        assert.equal(st.status, 200);
        assert.equal(st.body.configured, false);

        const s1 = await req('/api/tmdb/search?q=' + encodeURIComponent('繁花'));
        assert.equal(s1.status, 200);
        assert.equal(s1.body.configured, false);
        assert.deepEqual(s1.body.results, []);

        const d1 = await req('/api/tmdb/detail?type=tv&id=1');
        assert.equal(d1.status, 200);
        assert.equal(d1.body.configured, false);
        assert.equal(d1.body.detail, null);

        const se1 = await req('/api/tmdb/season?id=1&season=1');
        assert.equal(se1.status, 200);
        assert.equal(se1.body.configured, false);
        assert.deepEqual(se1.body.episodes, []);
        console.log('[PASS] C. 未配置时 TMDB 接口全部降级（configured:false，不报错）');
      } finally {
        child.kill('SIGKILL');
        await sleep(300);
      }
    }

    console.log('ALL TMDB TESTS PASSED');
  } finally {
    fs.rmSync(testDir, { recursive: true, force: true });
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('[FAIL]', err);
    process.exit(1);
  });
