import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isBlockedIpOrHost,
  parseFetchUrl,
  assertPublicDns,
  resolveRedirects,
  isAuthorized,
  createRateLimiter,
  cleanMarkdown,
} from './service.mjs';

test('SSRF 同步层：内网/本地/元数据/保留地址与危险写法全拦', () => {
  for (const u of [
    'http://127.0.0.1/admin',
    'http://10.0.0.5/',
    'http://172.16.1.1/',
    'http://192.168.1.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[fe80::1]/',
    'http://[fd00::1]/',
    'http://localhost:8796/fetch',
    'http://metadata.google.internal/',
    'http://2130706433/', // 127.0.0.1 整数写法（URL 解析后仍须拦）
    'file:///etc/passwd',
    'https://user:pass@example.com/',
    'gopher://example.com/',
  ]) {
    assert.equal(parseFetchUrl(u), null, u);
  }
  assert.ok(parseFetchUrl('https://example.com/a?b=1'));
  assert.equal(isBlockedIpOrHost('8.8.8.8'), false);
  assert.equal(isBlockedIpOrHost('100.64.0.1'), true);
});

test('SSRF DNS 层：解析到私网拒绝，公网放行', async () => {
  await assert.rejects(
    assertPublicDns(new URL('https://evil.example/'), async () => [{ address: '127.0.0.1', family: 4 }]),
    /blocked_dns/,
  );
  await assert.rejects(
    assertPublicDns(new URL('https://evil.example/'), async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '10.1.2.3', family: 4 },
    ]),
    /blocked_dns/,
  );
  await assertPublicDns(new URL('https://example.com/'), async () => [{ address: '93.184.216.34', family: 4 }]);
});

test('重定向复检：跳内网拒绝，正常跳转跟到最终 URL', async () => {
  const toPrivate = async () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } });
  // DNS 校验走真实解析会先查 example.com；此处用 IP 公网地址避免外部 DNS 依赖
  await assert.rejects(resolveRedirects(new URL('https://93.184.216.34/'), toPrivate), /blocked_redirect/);

  let hop = 0;
  const chain = async () => {
    hop += 1;
    if (hop === 1) return new Response(null, { status: 301, headers: { location: 'https://93.184.216.34/final' } });
    return new Response('ok', { status: 200 });
  };
  const finalUrl = await resolveRedirects(new URL('https://93.184.216.34/start'), chain);
  assert.equal(finalUrl.toString(), 'https://93.184.216.34/final');

  // 预检网络失败退回原 URL（已过 DNS 校验），不误杀
  const down = async () => { throw new Error('reset'); };
  const fallback = await resolveRedirects(new URL('https://93.184.216.34/x'), down);
  assert.equal(fallback.toString(), 'https://93.184.216.34/x');
});

test('认证：Bearer 密钥常数时间比较，错/缺一律拒', () => {
  const secret = 's'.repeat(40);
  assert.equal(isAuthorized(`Bearer ${secret}`, secret), true);
  assert.equal(isAuthorized(`Bearer ${'x'.repeat(40)}`, secret), false);
  assert.equal(isAuthorized('', secret), false);
  assert.equal(isAuthorized(undefined, secret), false);
  assert.equal(isAuthorized(`Bearer ${secret}`, ''), false);
});

test('限流：窗口内超额拒绝', () => {
  const limiter = createRateLimiter(3);
  const now = 1_700_000_000_000;
  assert.equal(limiter.allow('1.2.3.4', now), true);
  assert.equal(limiter.allow('1.2.3.4', now), true);
  assert.equal(limiter.allow('1.2.3.4', now), true);
  assert.equal(limiter.allow('1.2.3.4', now), false);
  assert.equal(limiter.allow('5.6.7.8', now), true);
  assert.equal(limiter.allow('1.2.3.4', now + 61000), true);
});

test('清洗：去脚本与内部标记、提标题', () => {
  const { title, markdown } = cleanMarkdown('# 标题\n\n<script>x</script>[[ACTION:1]]正文', 500);
  assert.equal(title, '标题');
  assert.ok(!markdown.includes('ACTION'));
  assert.ok(markdown.includes('正文'));
});
