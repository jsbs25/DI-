import assert from 'node:assert/strict';
import fs from 'node:fs';

// 每小时检查稳定性深查回归守卫（2026-11-29）：
// server.ts 的 authAttempts（登录限流 Map）此前 key 只增不删且无条数上限，
// otp-login / email-verify 的 key 含邮箱，攻击者可用海量不同邮箱把 Map 撑大（缓慢泄漏）。
// 修复口径与 oauthStates / 审查第 5 批一致：周期清扫过期条目 + 条数上限淘汰最旧。
// 本测试做源码断言（与 test_fetch_timeouts 同风格）：清扫、定时器、上限与淘汰逻辑必须都在。

function main() {
  const src = fs.readFileSync('server.ts', 'utf8');

  const declIdx = src.indexOf('const authAttempts = new Map');
  assert.ok(declIdx >= 0, 'authAttempts declaration found');
  const block = src.slice(declIdx, declIdx + 2600);

  assert.ok(/AUTH_ATTEMPTS_MAX\s*=\s*\d+/.test(block), 'AUTH_ATTEMPTS_MAX cap defined');
  console.log('[PASS] AUTH_ATTEMPTS_MAX cap defined');

  assert.ok(/function pruneAuthAttempts\(\)/.test(block), 'pruneAuthAttempts defined');
  assert.ok(/resetAt <= now/.test(block) && /authAttempts\.delete\(k\)/.test(block), 'prune deletes expired entries');
  console.log('[PASS] pruneAuthAttempts deletes expired entries');

  assert.ok(/setInterval\(pruneAuthAttempts,/.test(block), 'periodic prune interval registered');
  assert.ok(/\.unref\?\.\(\)/.test(block), 'prune interval unref-ed (does not hold process open)');
  console.log('[PASS] periodic prune interval registered with unref');

  assert.ok(/authAttempts\.size >= AUTH_ATTEMPTS_MAX/.test(block), 'insert path checks cap');
  assert.ok(/authAttempts\.keys\(\)\.next\(\)/.test(block), 'cap overflow evicts oldest entry');
  console.log('[PASS] insert path enforces cap with oldest-first eviction');

  // 原有限流语义不变：同 key 计数、超限返回 false
  assert.ok(/entry\.count \+= 1/.test(block), 'same-key counting preserved');
  assert.ok(/if \(entry\.count > limit\) return false/.test(block), 'over-limit still rejected');
  console.log('[PASS] original rate-limit semantics preserved');

  console.log('\nAll authAttempts prune checks passed.');
}

try {
  main();
} catch (err) {
  console.error('[FAIL]', err);
  process.exit(1);
}
