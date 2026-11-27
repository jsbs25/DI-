import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

// 视频中心补全测试（TVmaze 剧集 / OMDb 评分 / AI 搜剧 / 影视收藏）：
//  A. store 层：OMDb 表单存取/打码/留空不改/持久化/表单优先于 env；收藏增删/去重/用户隔离/持久化
//  B. 意图解析：搜剧说法命中 search_movies，看电影/找书不误伤
//  C. HTTP（未配置密钥）：omdb/ai-search 降级不报错、favorites 未登录 401、tvmaze 无参数不报错
//  D. HTTP（TVmaze 真实接口，免费免密钥）：绝命毒师按 imdb 编号能拿到剧集列表（网络不可达时跳过断言）
// 不使用任何真实密钥；OMDb/TMDB 真实数据需站长填真密钥后线上验证。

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
  delete env.OMDB_API_KEY;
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
  async function req(ep: string, method = 'GET', body?: unknown) {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${ep}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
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
  const testDir = fs.mkdtempSync(path.join(tmpdir(), 'earth-one-video-extras-'));
  const dataFileA = path.join(testDir, 'server_data_a.json');
  const dataFileB = path.join(testDir, 'server_data_b.json');
  const fakeKey = 'test-fake-omdb-key-1234567890';

  try {
    // ---------- A. store 层 ----------
    process.env.EARTH_ONE_DATA_FILE = dataFileA;
    delete process.env.OMDB_API_KEY;
    const { store } = await import('../server/store.ts');

    assert.equal(store.omdbApiKey(), '', '未配置时密钥为空');
    assert.deepEqual(store.getOmdbSettingsMasked(), { hasApiKey: false, configured: false });
    store.setOmdbSettings({ apiKey: fakeKey });
    assert.equal(store.omdbApiKey(), fakeKey);
    const masked = store.getOmdbSettingsMasked();
    assert.equal(masked.hasApiKey, true);
    assert.equal(masked.configured, true);
    assert.ok(!JSON.stringify(masked).includes(fakeKey), '打码结果不得包含密钥原文');
    store.setOmdbSettings({ apiKey: '' });
    assert.equal(store.omdbApiKey(), fakeKey, '留空不改');

    process.env.OMDB_API_KEY = 'env-key-should-lose';
    assert.equal(store.omdbApiKey(), fakeKey, '表单优先于 env');
    delete process.env.OMDB_API_KEY;

    // 收藏：增/去重/隔离/删
    const fav1 = store.addVideoFavorite('user_a', { mediaType: 'tv', tmdbId: 123, title: '繁花', year: '2023', rating: 8.5 });
    assert.ok(fav1.id);
    const favDup = store.addVideoFavorite('user_a', { mediaType: 'tv', tmdbId: 123, title: '繁花' });
    assert.equal(favDup.id, fav1.id, '重复收藏去重');
    store.addVideoFavorite('user_b', { mediaType: 'movie', tmdbId: 999, title: '功夫' });
    assert.equal(store.listVideoFavorites('user_a').length, 1);
    assert.equal(store.listVideoFavorites('user_b').length, 1, '用户之间收藏隔离');
    assert.equal(store.removeVideoFavorite('user_a', 'tv', 123), true);
    assert.equal(store.listVideoFavorites('user_a').length, 0);
    assert.equal(store.removeVideoFavorite('user_a', 'tv', 123), false, '重复删除返回 false');
    store.addVideoFavorite('user_a', { mediaType: 'movie', tmdbId: 456, title: '流浪地球' });

    // 持久化到数据文件
    const disk = JSON.parse(fs.readFileSync(dataFileA, 'utf-8'));
    assert.equal(disk.omdbSettings?.apiKey, fakeKey, 'OMDb 密钥持久化');
    assert.ok(Array.isArray(disk.videoFavorites), '收藏持久化');
    assert.equal(disk.videoFavorites.filter((f: any) => f.userId === 'user_a').length, 1);
    assert.equal(disk.videoFavorites.filter((f: any) => f.userId === 'user_b').length, 1);

    // ---------- B. 意图解析 ----------
    const { parseInstantAgentAction } = await import('../src/utils/oneAgentController.ts');
    const a1 = parseInstantAgentAction('帮我找个周星驰的喜剧', true);
    assert.equal(a1?.type, 'search_movies', '周星驰喜剧命中搜剧');
    assert.ok((a1 as any).query.includes('周星驰'), '查询保留人名');
    const a2 = parseInstantAgentAction('找一下繁花这部剧', true);
    assert.equal(a2?.type, 'search_movies');
    assert.ok((a2 as any).query.includes('繁花'));
    const a2b = parseInstantAgentAction('有没有周星驰的电影', true);
    assert.equal(a2b?.type, 'search_movies');
    assert.ok((a2b as any).query.includes('周星驰'));
    const a2c = parseInstantAgentAction('搜一下繁花', true);
    assert.notEqual(a2c?.type, 'search_movies', '无影视词的搜一下仍走网页搜索');
    const a3 = parseInstantAgentAction('看电影', true);
    assert.notEqual(a3?.type, 'search_movies', '看电影不误伤（仍走影院）');
    const a4 = parseInstantAgentAction('帮我找书', true);
    assert.notEqual(a4?.type, 'search_movies', '找书不误伤');
    const a5 = parseInstantAgentAction('推荐几部好看的电视剧', true);
    assert.notEqual(a5?.type, 'search_movies', '无具体关键词不触发搜剧');

    // ---------- C/D. HTTP ----------
    const { child, req } = await bootServer(dataFileB, testDir);
    try {
      const omdb = await req('/api/omdb/ratings?imdbId=tt0903747');
      assert.equal(omdb.status, 200);
      assert.equal(omdb.body.configured, false, 'OMDb 未配置时降级');
      assert.equal(omdb.body.ratings, null);

      const aiSearch = await req('/api/tmdb/ai-search?q=繁花');
      assert.equal(aiSearch.status, 200);
      assert.equal(aiSearch.body.configured, false, 'TMDB 未配置时降级');
      assert.deepEqual(aiSearch.body.results, []);

      const favList = await req('/api/video/favorites');
      assert.equal(favList.status, 401, '未登录看收藏被拒');
      const favAdd = await req('/api/video/favorites', 'POST', { mediaType: 'tv', tmdbId: 1, title: 'x' });
      assert.equal(favAdd.status, 401, '未登录加收藏被拒');

      const noParams = await req('/api/tvmaze/episodes');
      assert.equal(noParams.status, 200);
      assert.equal(noParams.body.matched, false, '无参数不报错');

      // TVmaze 真实接口（免费免密钥）：网络不可达时跳过强断言
      const tv = await req('/api/tvmaze/episodes?imdbId=tt0903747&name=Breaking%20Bad&year=2008');
      assert.equal(tv.status, 200);
      assert.equal(tv.body.success, true);
      assert.ok(Array.isArray(tv.body.episodes));
      if (tv.body.matched) {
        assert.ok(tv.body.episodes.length > 50, '绝命毒师应有 60+ 集');
        const ep = tv.body.episodes[0];
        assert.equal(ep.season, 1);
        assert.equal(ep.episode, 1);
        assert.ok(ep.name, '剧集带集名');
      } else {
        console.warn('TVmaze 未匹配（可能无外网），跳过强断言');
      }
    } finally {
      child.kill('SIGKILL');
    }

    console.log('test_video_extras: all assertions passed');
  } finally {
    fs.rmSync(testDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
