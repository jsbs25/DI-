import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveFinalTranslationText } from '../liveOutputPolicy.ts';

test('final translation uses the authoritative provider transcript', () => {
  assert.equal(resolveFinalTranslationText('  authoritative  ', 'speculative'), 'authoritative');
});

test('a speculative preview is never promoted to a final translation', () => {
  assert.equal(resolveFinalTranslationText('', 'a plausible but provisional preview'), '');
  assert.equal(resolveFinalTranslationText('   ', 'preview'), '');
});

test('missing and non-string authoritative values remain empty', () => {
  assert.equal(resolveFinalTranslationText(undefined, 'preview'), '');
  assert.equal(resolveFinalTranslationText(null, 'preview'), '');
  assert.equal(resolveFinalTranslationText(42, 'preview'), '');
});
