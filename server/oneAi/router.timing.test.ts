import assert from 'node:assert/strict';
import test from 'node:test';
import { activeCandidateLimit, firstByteTimeoutMsFor } from './router.ts';

test('streaming interactive turns try at most 3 candidates serially', () => {
  assert.equal(activeCandidateLimit({ mode: 'general', stream: true, hasOnDelta: true }), 3);
  assert.equal(activeCandidateLimit({ mode: 'agent', stream: true, hasOnDelta: true }), 3);
  assert.equal(activeCandidateLimit({ mode: 'voice-agent', stream: true, hasOnDelta: true }), 2);
});

test('non-streaming turns keep the full candidate list', () => {
  assert.equal(activeCandidateLimit({ mode: 'general', stream: false, hasOnDelta: false }), null);
  assert.equal(activeCandidateLimit({ mode: 'library-fast', stream: true, hasOnDelta: false }), null);
});

test('streaming first-byte wait is capped at 5s per candidate', () => {
  // 策略值再大也不许单个候选空等超过 5s（旧口径普通流式轮封顶 8.5s）
  assert.equal(
    firstByteTimeoutMsFor({ mode: 'general', stream: true, hasOnDelta: true, policyMaxFirstByteTimeoutMs: 8500 }),
    5000
  );
  assert.equal(
    firstByteTimeoutMsFor({ mode: 'agent', stream: true, hasOnDelta: true, policyMaxFirstByteTimeoutMs: 8500 }),
    5000
  );
  // 策略值在区间内时尊重策略，下限 4.5s
  assert.equal(
    firstByteTimeoutMsFor({ mode: 'general', stream: true, hasOnDelta: true, policyMaxFirstByteTimeoutMs: 4800 }),
    4800
  );
  assert.equal(
    firstByteTimeoutMsFor({ mode: 'general', stream: true, hasOnDelta: true, policyMaxFirstByteTimeoutMs: 1000 }),
    4500
  );
});

test('voice first-byte bounds unchanged, non-streaming has no first-byte timeout', () => {
  assert.equal(
    firstByteTimeoutMsFor({ mode: 'voice-agent', stream: true, hasOnDelta: true, policyMaxFirstByteTimeoutMs: 1000 }),
    3500
  );
  assert.equal(
    firstByteTimeoutMsFor({ mode: 'general', stream: false, hasOnDelta: false, policyMaxFirstByteTimeoutMs: 8500 }),
    0
  );
});

test('worst-case serial first-byte wait for a streaming turn shrinks', () => {
  // 代码路径算术（非实测）：旧口径 5 候选 × 8.5s；新口径 3 候选 × 5s
  const limit = activeCandidateLimit({ mode: 'general', stream: true, hasOnDelta: true }) ?? 5;
  const perCandidate = firstByteTimeoutMsFor({
    mode: 'general',
    stream: true,
    hasOnDelta: true,
    policyMaxFirstByteTimeoutMs: 8500,
  });
  assert.equal(limit * perCandidate, 15_000);
  assert.ok(limit * perCandidate < 5 * 8500);
});
