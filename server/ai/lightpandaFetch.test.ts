import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanLightpandaMarkdown,
  fetchWithLightpanda,
  resolveLightpandaConfig,
  type LightpandaConfig,
} from './lightpandaFetch.ts';

const onCfg: LightpandaConfig = { enabled: true, bin: '/bin/true', timeoutMs: 5000, concurrency: 2 };

test('开关：0/off 关，auto 无二进制不启用，超时并发钳制', () => {
  assert.equal(resolveLightpandaConfig({ ONE_AI_LIGHTPANDA: '0' } as any, '/nonexistent').enabled, false);
  assert.equal(resolveLightpandaConfig({} as any, '/nonexistent').enabled, false);
  const c = resolveLightpandaConfig(
    { ONE_LIGHTPANDA_TIMEOUT_MS: '999999', ONE_LIGHTPANDA_CONCURRENCY: '99' } as any,
    '/nonexistent',
  );
  assert.equal(c.timeoutMs, 20000);
  assert.equal(c.concurrency, 8);
});

test('清洗：去脚本与内部标记、提标题、截断', () => {
  const { title, markdown } = cleanLightpandaMarkdown(
    '# 安曼天气\n\n<script>alert(1)</script>\n[[ACTION:{"x":1}]]\n\n\n正文内容',
    500,
  );
  assert.equal(title, '安曼天气');
  assert.ok(!markdown.includes('alert'));
  assert.ok(!markdown.includes('ACTION'));
  assert.ok(markdown.includes('正文内容'));
});

test('成功：来源 URL 绑定真实地址', async () => {
  const r = await fetchWithLightpanda('https://example.com/a', {
    config: onCfg,
    runner: async () => '# 标题\n\n正文',
  });
  assert.equal(r?.sourceUrl, 'https://example.com/a');
  assert.equal(r?.title, '标题');
  assert.ok(r?.markdown.includes('正文'));
});

test('回退：开关关/失败/空结果/非法协议/带凭据一律 null', async () => {
  assert.equal(await fetchWithLightpanda('https://example.com', { config: { ...onCfg, enabled: false }, runner: async () => 'x' }), null);
  assert.equal(await fetchWithLightpanda('https://example.com', { config: onCfg, runner: async () => { throw new Error('boom'); } }), null);
  assert.equal(await fetchWithLightpanda('https://example.com', { config: onCfg, runner: async () => '   ' }), null);
  assert.equal(await fetchWithLightpanda('file:///etc/passwd', { config: onCfg, runner: async () => 'x' }), null);
  assert.equal(await fetchWithLightpanda('https://user:pass@example.com/', { config: onCfg, runner: async () => 'x' }), null);
  // 导航失败页（exit 0 伪装正文）必须回退
  assert.equal(await fetchWithLightpanda('https://example.com', { config: onCfg, runner: async () => '# Navigation failed\n\nReason: SslConnectError' }), null);
});

test('超时与并发：慢 runner 被超时参数约束，并发满直接回退', async () => {
  let seenTimeout = 0;
  const slow = async (_bin: string, _args: string[], timeoutMs: number) => {
    seenTimeout = timeoutMs;
    await new Promise((r) => setTimeout(r, 60));
    return '# T\n\nbody';
  };
  const cfg1: LightpandaConfig = { enabled: true, bin: '/bin/true', timeoutMs: 1234, concurrency: 1 };
  const [a, b] = await Promise.all([
    fetchWithLightpanda('https://example.com/1', { config: cfg1, runner: slow }),
    fetchWithLightpanda('https://example.com/2', { config: cfg1, runner: slow }),
  ]);
  assert.equal(seenTimeout, 1234);
  assert.ok((a === null) !== (b === null), '并发=1 时一个成功一个回退');
});
