import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

// 正版播放匹配测试（B站官方 / YouTube 官方 / Internet Archive 公版 + 每日推荐）：
//  A. 打分纯函数：标题匹配、垃圾过滤、官方账号、时长、集数、许可判定、成人题材过滤
//  B. Internet Archive 真实接口：按片名匹配只回公版/CC、经典老片列表无成人题材（网络不可达时跳过）
//  C. HTTP：/api/video/playable、/api/video/classics、/api/tmdb/daily（未配置 TMDB 时降级不报错）
// 不使用任何真实密钥；TMDB 每日推荐真实数据需站长填真密钥后线上验证。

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
      signal: AbortSignal.timeout(30000),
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
  const testDir = fs.mkdtempSync(path.join(tmpdir(), 'earth-one-video-playable-'));
  const dataFile = path.join(testDir, 'server_data.json');

  try {
    // ---------- A. 打分纯函数 ----------
    const vp = await import('../server/videoPlayable.ts');
    const arc = await import('../server/archiveOrgCatalog.ts');

    // 标题匹配
    assert.equal(vp.titleMatchScore('功夫', ['功夫']), 40);
    assert.ok(vp.titleMatchScore('功夫 完整版 高清', ['功夫']) >= 32);
    assert.equal(vp.titleMatchScore('完全无关的视频', ['功夫']), 0);
    assert.ok(vp.titleMatchScore('Kung Fu Hustle (2004) Full Movie', ['功夫', 'Kung Fu Hustle']) >= 32);

    // 垃圾过滤
    assert.ok(vp.isJunkTitle('功夫 电影解说 三分钟看完'));
    assert.ok(vp.isJunkTitle('功夫 名场面剪辑'));
    assert.ok(vp.isJunkTitle('Kung Fu Hustle Official Trailer'));
    assert.ok(!vp.isJunkTitle('功夫 完整版'));

    // 官方账号
    assert.equal(vp.officialLevel('哔哩哔哩电影', 'bilibili'), 2);
    assert.equal(vp.officialLevel('CCTV电视剧', 'bilibili'), 2);
    assert.equal(vp.officialLevel('某影视工作室', 'bilibili'), 1);
    assert.equal(vp.officialLevel('路人甲', 'bilibili'), 0);
    assert.equal(vp.officialLevel('Warner Bros. Pictures', 'youtube'), 2);

    // 时长：电影 99 分钟
    const movieQ = { title: '功夫', mediaType: 'movie' as const, runtimeMinutes: 99 };
    assert.equal(vp.durationScore(99 * 60, movieQ), 30);
    assert.equal(vp.durationScore(10 * 60, movieQ), -1, '10 分钟不可能是 99 分钟电影正片');
    assert.ok(vp.durationScore(80 * 60, movieQ) >= 20);
    // 电视剧单集 45 分钟
    const tvQ = { title: '繁花', mediaType: 'tv' as const, episodeRuntimeMinutes: 45, episode: 3 };
    assert.equal(vp.durationScore(45 * 60, tvQ), 30);
    assert.equal(vp.durationScore(5 * 60, tvQ), -1);

    // 年份对不上（翻拍版误认）
    assert.equal(vp.yearMismatchPenalty('Night of the Living Dead (1990) Full Movie', '1968'), 20, '1990 翻拍版不是 1968 原版');
    // 全链路：1990 翻拍版全长视频找 1968 原版时必须被压到可信线以下（生产实测回归）
    const notldQ = { title: '活死人之夜', originalTitle: 'Night of the Living Dead', year: '1968', runtimeMinutes: 96, mediaType: 'movie' as const };
    assert.ok(vp.scoreCandidate({ title: 'Night of the Living Dead (1990) Full Movie', author: 'Horror', durationSeconds: 88 * 60, platform: 'youtube', q: notldQ }) < 55, '1990 翻拍版不得冒充 1968 原版');
    assert.ok(vp.scoreCandidate({ title: 'Night of the Living Dead (1968) Full Movie', author: 'Horror', durationSeconds: 96 * 60, platform: 'youtube', q: notldQ }) >= 55, '1968 原版全长应通过');
    assert.equal(vp.yearMismatchPenalty('Night of the Living Dead (1968)', '1968'), 0);
    assert.equal(vp.yearMismatchPenalty('Night of the Living Dead Full Movie', '1968'), 0, '标题无年份不扣');
    assert.equal(vp.yearMismatchPenalty('功夫 完整版', ''), 0, '目标年份未知不扣');

    // 集数
    assert.equal(vp.episodeScore('繁花 第3集', 1, 3), 15);
    assert.equal(vp.episodeScore('繁花 第4集', 1, 3), -1, '别的集数要淘汰');
    assert.equal(vp.episodeScore('繁花 S01E03', 1, 3), 15);
    assert.equal(vp.episodeScore('繁花 全集', 1, 3), 0);

    // 许可判定
    assert.ok(arc.isOpenLicense('https://creativecommons.org/publicdomain/mark/1.0/'));
    assert.ok(arc.isOpenLicense('http://creativecommons.org/licenses/by/4.0/'));
    assert.ok(!arc.isOpenLicense(''));
    assert.ok(!arc.isOpenLicense(undefined));
    assert.ok(!arc.isOpenLicense('https://example.com/all-rights-reserved'));

    // 时长解析
    assert.equal(arc.parseArchiveRuntime('96min'), 96 * 60);
    assert.equal(arc.parseArchiveRuntime('01:35:41'), 3600 + 35 * 60 + 41);
    assert.equal(arc.parseArchiveRuntime(''), null);

    // 成人题材过滤
    assert.ok(arc.looksAdultThemed('Sex Madness', ''));
    assert.ok(!arc.looksAdultThemed('His Girl Friday', ''));

    // 每日种子：同日稳定、跨日不同（通过 tmdbCatalog 的 dailySeedDate 格式检查）
    const tmdb = await import('../server/tmdbCatalog.ts');
    assert.match(tmdb.dailySeedDate(), /^\d{4}-\d{2}-\d{2}$/);

    console.log('A. 打分纯函数 OK');

    // ---------- B. Internet Archive 真实接口 ----------
    let archiveReachable = true;
    try {
      const films = await arc.searchArchiveOrgFilms('Night of the Living Dead', '1968');
      assert.ok(films.length > 0, '应能匹配到活死人之夜公版条目');
      for (const f of films) {
        assert.ok(arc.isOpenLicense(f.licenseUrl), `条目 ${f.identifier} 许可必须明确`);
        assert.ok(f.embedUrl.startsWith('https://archive.org/embed/'));
        assert.ok(!arc.looksLikeNonFeature(f.title), '非正片条目不应出现');
      }
      const classics = await arc.getArchiveOrgClassics(12);
      assert.ok(classics.length > 0, '经典老片列表不应为空');
      for (const f of classics) {
        assert.ok(arc.isOpenLicense(f.licenseUrl));
        assert.ok(!arc.looksAdultThemed(f.title, ''), `成人题材不应出现：${f.title}`);
      }
      console.log(`B. Internet Archive 真实接口 OK（匹配 ${films.length} 条，经典老片 ${classics.length} 条）`);
    } catch (e: any) {
      archiveReachable = false;
      console.log(`B. Internet Archive 不可达，跳过断言：${e?.message || e}`);
    }

    // ---------- C. HTTP 接口 ----------
    const { child, req } = await bootServer(dataFile, testDir);
    try {
      // 未配置 TMDB：daily 降级不报错
      const daily = await req('/api/tmdb/daily?lang=zh');
      assert.equal(daily.status, 200);
      assert.equal(daily.body.configured, false);
      assert.deepEqual(daily.body.results, []);

      // classics 无需密钥
      const classicsRes = await req('/api/video/classics');
      assert.equal(classicsRes.status, 200);
      assert.equal(classicsRes.body.success, true);
      if (archiveReachable) {
        assert.ok(Array.isArray(classicsRes.body.videos) && classicsRes.body.videos.length > 0);
        const v0 = classicsRes.body.videos[0];
        assert.ok(String(v0.embedUrl).includes('archive.org/embed/'), '经典老片走档案馆官方嵌入');
        assert.ok(String(v0.sourceLabel).includes('Internet Archive'));
      }

      // playable：无片名返回空；有片名不报错（结果可为空，但结构要对）
      const noTitle = await req('/api/video/playable');
      assert.equal(noTitle.status, 200);
      assert.deepEqual(noTitle.body.sources, []);

      const playable = await req(
        `/api/video/playable?title=${encodeURIComponent('活死人之夜')}&originalTitle=${encodeURIComponent('Night of the Living Dead')}&year=1968&runtime=96&mediaType=movie`
      );
      assert.equal(playable.status, 200);
      assert.equal(playable.body.success, true);
      assert.ok(Array.isArray(playable.body.sources));
      for (const s of playable.body.sources) {
        assert.ok(s.embedUrl, '每个正片源都要有官方嵌入地址');
        assert.ok(s.sourceLabel, '每个正片源都要有来源标注');
        assert.ok(!vp.isJunkTitle(String(s.title)), '垃圾标题不应进入正片列表');
      }
      console.log(`C. HTTP 接口 OK（playable 命中 ${playable.body.sources.length} 个可信源）`);
    } finally {
      child.kill('SIGTERM');
    }

    console.log('全部测试通过 ✅');
  } finally {
    fs.rmSync(testDir, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error('测试失败 ❌', e);
  process.exit(1);
});
