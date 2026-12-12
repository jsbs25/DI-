import assert from 'node:assert/strict';
import test from 'node:test';
import { parseReviewCounts } from './reviewCounts.ts';

test('review counts preserve legitimate zero values', () => {
  assert.deepEqual(parseReviewCounts({ vocabDue: 0, errorDue: 0, total: 0 }), {
    vocabDue: 0,
    errorDue: 0,
    total: 0,
  });
});

test('review counts accept numeric strings from JSON-compatible APIs', () => {
  assert.deepEqual(parseReviewCounts({ vocabDue: '3', errorDue: '2', total: '5' }), {
    vocabDue: 3,
    errorDue: 2,
    total: 5,
  });
});

test('missing or malformed counts are not silently converted to zero', () => {
  assert.throws(() => parseReviewCounts({ vocabDue: 2, errorDue: 1 }), /total/);
  assert.throws(() => parseReviewCounts({ vocabDue: null, errorDue: 1, total: 1 }), /vocabDue/);
  assert.throws(() => parseReviewCounts({ vocabDue: -1, errorDue: 1, total: 0 }), /vocabDue/);
});

test('total cannot be less than the due review categories combined', () => {
  assert.throws(() => parseReviewCounts({ vocabDue: 4, errorDue: 3, total: 6 }), /smaller/);
});
