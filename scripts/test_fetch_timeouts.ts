import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';

// 审查第 5 批①：10 处无超时 fetch 补 AbortSignal.timeout 的回归守卫
// - 源码断言：盘点出的每个 fetch 都带 signal 超时（YouTube 两文件原有 4.8s 超时一并断言）
// - 行为断言：上游挂起时 AbortSignal.timeout 能按时中断（注入挂起服务器）

const SITES: Array<{ file: string; marker: string; label: string }> = [
  { file: 'server.ts', marker: 'api.weixin.qq.com/sns/oauth2/access_token', label: '微信 OAuth token' },
  { file: 'server.ts', marker: 'api.weixin.qq.com/sns/userinfo', label: '微信 OAuth userinfo' },
  { file: 'server.ts', marker: 'oauth2.googleapis.com/token', label: 'Google OAuth token' },
  { file: 'server.ts', marker: 'openidconnect.googleapis.com/v1/userinfo', label: 'Google OAuth userinfo' },
  { file: 'server/mailProvider.ts', marker: 'api.resend.com/emails', label: 'Resend 邮件' },
  { file: 'server/mailProvider.ts', marker: 'api.brevo.com/v3/smtp/email', label: 'Brevo 邮件' },
  { file: 'server/smsProvider.ts', marker: 'api.twilio.com', label: 'Twilio 短信' },
  { file: 'server/webFetcher.ts', marker: 'archive.org/metadata/', label: 'IA 元数据' },
  { file: 'server/youtubeSearch.ts', marker: 'youtubei/v1/search', label: 'YouTube 搜索 InnerTube' },
  { file: 'server/youtubeSearch.ts', marker: 'youtube.com/results?search_query', label: 'YouTube 搜索 HTML' },
  { file: 'server/youtubeMusicSearch.ts', marker: 'youtubei/v1/search', label: 'YouTube 音乐搜索 InnerTube' },
  { file: 'server/youtubeMusicSearch.ts', marker: 'youtube.com/results?search_query', label: 'YouTube 音乐搜索 HTML' },
];

async function main() {
  for (const site of SITES) {
    const src = fs.readFileSync(site.file, 'utf8');
    const idx = src.indexOf(site.marker);
    assert.ok(idx >= 0, `${site.label}: marker found in ${site.file}`);
    // fetch 调用块（marker 后 1200 字符内）必须带 AbortSignal.timeout 或 controller.signal
    const block = src.slice(idx, idx + 1200);
    assert.ok(
      /AbortSignal\.timeout\(|signal:\s*controller\.signal|signal:\s*ctrl\.signal/.test(block),
      `${site.label}: fetch has timeout signal`
    );
    console.log(`[PASS] ${site.label} has timeout`);
  }

  // 行为：挂起上游 + AbortSignal.timeout(300) 必须快速失败而不是无限等待
  const server = http.createServer(() => { /* 永不响应，模拟上游挂起 */ });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as any).port;
  const started = Date.now();
  let rejected = false;
  try {
    await fetch(`http://127.0.0.1:${port}/hang`, { signal: AbortSignal.timeout(300) });
  } catch {
    rejected = true;
  } finally {
    server.close();
  }
  const elapsed = Date.now() - started;
  assert.ok(rejected, 'hanging upstream fetch rejects on timeout');
  assert.ok(elapsed < 3000, `timeout fires promptly (${elapsed}ms)`);
  console.log(`[PASS] hanging upstream aborted by timeout in ${elapsed}ms`);

  console.log('\nAll fetch timeout checks passed.');
}

main().catch((err) => {
  console.error('[FAIL]', err);
  process.exit(1);
});
