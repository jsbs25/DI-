import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fsrsFromSm2, newFsrsState, scheduleFsrs } from './fsrs.ts';
import { scheduleReview } from './srs.ts';
import {
  compareSchedulers,
  getFsrsShadowMetrics,
  recordFsrsShadowDiff,
  resetFsrsShadowMetrics,
} from './fsrsShadow.ts';

const NOW = new Date('2026-12-17T12:00:00.000Z');
const matureSm2 = { repetitions: 5, intervalDays: 21, easeFactor: 2.5, dueAt: NOW.toISOString() };

test('compareSchedulers: mature card good — both sides match direct scheduler calls', () => {
  const fsrs = fsrsFromSm2({ ...matureSm2, lastReviewedAt: '2026-11-26T12:00:00.000Z' }, NOW);
  const diff = compareSchedulers({ kind: 'vocab', authoritative: 'fsrs', sm2: matureSm2, fsrs, quality: 4, now: NOW });
  assert.equal(diff.sm2IntervalDays, scheduleReview(matureSm2, 4, NOW).intervalDays);
  assert.equal(diff.fsrsIntervalDays, scheduleFsrs(fsrs, 4, NOW).intervalDays);
  assert.equal(diff.intervalDeltaDays, diff.fsrsIntervalDays - diff.sm2IntervalDays);
  assert.equal(diff.grade, 'good');
  assert.ok(diff.fsrsIntervalDays >= 1);
  assert.ok(['agree', 'fsrs_longer', 'fsrs_shorter'].includes(diff.bucket));
});

test('compareSchedulers: again — both relearn soon, delta within agree band', () => {
  const fsrs = fsrsFromSm2({ ...matureSm2, lastReviewedAt: '2026-11-26T12:00:00.000Z' }, NOW);
  const diff = compareSchedulers({ kind: 'vocab', authoritative: 'fsrs', sm2: matureSm2, fsrs, quality: 1, now: NOW });
  assert.equal(diff.grade, 'again');
  assert.equal(diff.sm2IntervalDays, 0);
  assert.equal(diff.fsrsIntervalDays, 0);
  assert.equal(diff.bucket, 'agree');
});

test('compareSchedulers: new card easy — FSRS vs SM-2 first interval recorded', () => {
  const sm2 = { repetitions: 0, intervalDays: 0, easeFactor: 2.5, dueAt: NOW.toISOString() };
  const diff = compareSchedulers({
    kind: 'vocab',
    authoritative: 'sm2',
    sm2,
    fsrs: newFsrsState(NOW),
    quality: 5,
    now: NOW,
  });
  assert.equal(diff.sm2IntervalDays, 4);
  assert.ok(diff.fsrsIntervalDays >= 1);
  assert.equal(diff.authoritative, 'sm2');
});

test('compareSchedulers: error legacy baseline is interval 0 / due now', () => {
  const diff = compareSchedulers({
    kind: 'error',
    authoritative: 'legacy',
    sm2: null,
    fsrs: newFsrsState(NOW),
    quality: 4,
    now: NOW,
  });
  assert.equal(diff.sm2IntervalDays, 0);
  assert.equal(diff.sm2DueAt, NOW.toISOString());
  assert.equal(diff.intervalDeltaDays, diff.fsrsIntervalDays);
});

test('compareSchedulers: quality clamped and grade mapped', () => {
  const diff = compareSchedulers({
    kind: 'vocab',
    authoritative: 'fsrs',
    sm2: matureSm2,
    fsrs: newFsrsState(NOW),
    quality: 99,
    now: NOW,
  });
  assert.equal(diff.quality, 5);
  assert.equal(diff.grade, 'easy');
});

test('recordFsrsShadowDiff: aggregates metrics, returns diff, never mutates inputs', () => {
  resetFsrsShadowMetrics();
  const fsrs = newFsrsState(NOW);
  const fsrsSnapshot = { ...fsrs };
  const sm2 = { ...matureSm2 };
  const d1 = recordFsrsShadowDiff({ kind: 'vocab', authoritative: 'fsrs', sm2, fsrs, quality: 4, now: NOW });
  const d2 = recordFsrsShadowDiff({ kind: 'error', authoritative: 'legacy', sm2: null, fsrs, quality: 2, now: NOW });
  assert.ok(d1 && d2);
  assert.deepEqual(fsrs, fsrsSnapshot);
  assert.deepEqual(sm2, matureSm2);
  const m = getFsrsShadowMetrics();
  assert.equal(m.total, 2);
  assert.equal(m.byKind.vocab, 1);
  assert.equal(m.byKind.error, 1);
  assert.equal(m.byGrade.good, 1);
  assert.equal(m.byGrade.again, 1);
  assert.equal(m.byBucket.agree + m.byBucket.fsrs_longer + m.byBucket.fsrs_shorter, 2);
  assert.equal(m.last?.kind, 'error');
  assert.ok(m.maxAbsIntervalDeltaDays >= Math.abs(d1!.intervalDeltaDays));
});

test('recordFsrsShadowDiff: env ONE_FSRS_SHADOW=0 disables logging and metrics', () => {
  resetFsrsShadowMetrics();
  process.env.ONE_FSRS_SHADOW = '0';
  try {
    const d = recordFsrsShadowDiff({
      kind: 'vocab',
      authoritative: 'fsrs',
      sm2: matureSm2,
      fsrs: newFsrsState(NOW),
      quality: 4,
      now: NOW,
    });
    assert.equal(d, null);
    assert.equal(getFsrsShadowMetrics().total, 0);
  } finally {
    delete process.env.ONE_FSRS_SHADOW;
  }
});

test('recordFsrsShadowDiff: garbage input returns null instead of throwing', () => {
  resetFsrsShadowMetrics();
  const d = recordFsrsShadowDiff({
    kind: 'vocab',
    authoritative: 'fsrs',
    sm2: null as any,
    fsrs: null as any,
    quality: Number.NaN,
    now: NOW,
  });
  assert.equal(d, null);
  assert.equal(getFsrsShadowMetrics().total, 0);
});
