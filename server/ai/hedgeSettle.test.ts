import assert from 'node:assert/strict';
import test from 'node:test';
import { settleHedgeLanes, type HedgeLane } from './hedgeSettle.ts';

const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

test('winner completes: returns without waiting for a loser that ignores abort', async () => {
  let winner: HedgeLane | null = 'A';
  let earlySettled = false;
  const startedAt = Date.now();
  const outcome = await settleHedgeLanes(
    {
      A: delay(30).then(() => 'winner-text'),
      // 输家不响应取消、挂满自己的超时（旧 allSettled 口径要等满这段时间）
      B: delay(600).then(() => 'loser-text'),
    },
    () => winner,
    () => {
      earlySettled = true;
    }
  );
  const elapsed = Date.now() - startedAt;
  assert.equal(outcome.early?.lane, 'A');
  assert.equal(outcome.early?.value, 'winner-text');
  assert.equal(outcome.settled, null);
  assert.equal(earlySettled, true);
  assert.ok(elapsed < 300, `expected early return, took ${elapsed}ms`);
  void winner;
});

test('no winner yet: first complete lane wins immediately', async () => {
  const outcome = await settleHedgeLanes(
    {
      A: delay(200).then(() => 'slow'),
      B: delay(20).then(() => 'fast'),
    },
    () => null
  );
  assert.equal(outcome.early?.lane, 'B');
  assert.equal(outcome.early?.value, 'fast');
});

test('loser completes first while winner still streaming: winner result is used', async () => {
  const outcome = await settleHedgeLanes(
    {
      A: delay(80).then(() => 'winner-text'),
      B: delay(10).then(() => 'loser-text'),
    },
    () => 'A'
  );
  assert.equal(outcome.early?.lane, 'A');
  assert.equal(outcome.early?.value, 'winner-text');
});

test('winner fails mid-stream: other lane success is the fallback', async () => {
  const outcome = await settleHedgeLanes(
    {
      A: delay(20).then(() => {
        throw new Error('winner died');
      }),
      B: delay(60).then(() => 'fallback-text'),
    },
    () => 'A'
  );
  assert.equal(outcome.early?.lane, 'B');
  assert.equal(outcome.early?.value, 'fallback-text');
});

test('winner fails after loser already completed: loser result is used', async () => {
  const outcome = await settleHedgeLanes(
    {
      A: delay(60).then(() => {
        throw new Error('winner died');
      }),
      B: delay(10).then(() => 'loser-text'),
    },
    () => 'A'
  );
  assert.equal(outcome.early?.lane, 'B');
  assert.equal(outcome.early?.value, 'loser-text');
});

test('both lanes fail: settled results returned for serial fallback', async () => {
  const outcome = await settleHedgeLanes(
    {
      A: delay(10).then(() => {
        throw new Error('a failed');
      }),
      B: delay(20).then(() => {
        throw new Error('b failed');
      }),
    },
    () => null
  );
  assert.equal(outcome.early, null);
  assert.equal(outcome.settled?.[0].status, 'rejected');
  assert.equal(outcome.settled?.[1].status, 'rejected');
});
