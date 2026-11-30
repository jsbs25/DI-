/**
 * 每小时检查 2026-11-30 09:28 稳定性深查回归测试（无上限缓存补封顶）
 *
 * 覆盖：
 * - idempotencyStore 硬上限 1000：超限淘汰最旧非 inFlight 条目，inFlight 不被误杀
 *   （行为层，直接调 markIdempotencyStarted/Finished + checkIdempotency）
 * - media/scheduler searchCache、integrations/libraries cache、network probeCache
 *   源码口径：MAX 常量在位、写入走 setBoundedCache、不得再有裸 .set(
 *   （三处缓存未导出，行为由各自功能测试覆盖，此处锁源码口径防回归）
 *
 * 运行：npx tsx scripts/test-hourly-0928-stability-cache.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  checkIdempotency,
  markIdempotencyFinished,
  markIdempotencyStarted,
} from '../server/oneAi/quotaAndSecurity.ts';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

console.log('[idempotencyStore 硬上限]');
check('1100 条写入后最旧条目被淘汰、最新条目在', () => {
  for (let i = 0; i < 1100; i++) {
    markIdempotencyStarted('subj0928', `k${i}`);
    markIdempotencyFinished('subj0928', `k${i}`, { reply: `r${i}`, tokens: 1, intent: 'test' });
  }
  assert.equal(checkIdempotency('subj0928', 'k0'), null, '最旧条目应已被淘汰');
  const newest = checkIdempotency('subj0928', 'k1099');
  assert.ok(newest && newest.result?.reply === 'r1099', '最新条目应在');
});
check('inFlight 条目不被淘汰误杀', () => {
  markIdempotencyStarted('subj0928b', 'live');
  for (let i = 0; i < 1100; i++) {
    markIdempotencyStarted('subj0928b', `f${i}`);
    markIdempotencyFinished('subj0928b', `f${i}`, { reply: 'x', tokens: 1, intent: 'test' });
  }
  const live = checkIdempotency('subj0928b', 'live');
  assert.ok(live && live.inFlight === true, 'inFlight 条目应保留');
});

console.log('[缓存源码口径]');
const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

check('media/scheduler searchCache 封顶 300 且无裸 set', () => {
  const src = read('server/media/scheduler.ts');
  assert.ok(src.includes('SEARCH_CACHE_MAX = 300'));
  assert.ok(!src.includes('searchCache.set('), '不得再有裸 searchCache.set(');
  assert.equal((src.match(/setBoundedCache\(searchCache/g) || []).length, 2);
});
check('integrations/libraries cache 封顶 200 + 超大响应不缓存', () => {
  const src = read('server/integrations/libraries/index.ts');
  assert.ok(src.includes('LIBRARY_CACHE_MAX = 200'));
  assert.ok(src.includes('LIBRARY_CACHE_MAX_VALUE_CHARS'));
  assert.ok(!src.includes('cache.set(cacheKey'), '不得再有裸 cache.set(cacheKey');
});
check('network probeCache 封顶 256 且无裸 set', () => {
  const src = read('server/network/service.ts');
  assert.ok(src.includes('PROBE_CACHE_MAX = 256'));
  assert.ok(!src.includes('probeCache.set('), '不得再有裸 probeCache.set(');
  assert.equal((src.match(/setBoundedCache\(probeCache/g) || []).length, 4);
});

console.log(`\n全部通过：${passed} 项`);
