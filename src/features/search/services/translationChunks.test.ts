import assert from 'node:assert/strict';
import test from 'node:test';
import { splitTextIntoTranslationChunks } from './translationChunks.ts';

test('empty input produces no translation requests', () => {
  assert.deepEqual(splitTextIntoTranslationChunks('  \n '), []);
});

test('short text stays in a single chunk', () => {
  assert.deepEqual(splitTextIntoTranslationChunks('A short paragraph.'), ['A short paragraph.']);
});

test('long text stays within the request limit and preserves every character', () => {
  const source = Array.from({ length: 130 }, (_, i) =>
    `Paragraph ${i + 1}. This is a sentence with enough context to test safe chunk boundaries.`
  ).join('\n\n');
  const chunks = splitTextIntoTranslationChunks(source, 180);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => chunk.length <= 180));
  assert.equal(chunks.join(''), source);
});

test('unbroken text is hard-split rather than silently discarded', () => {
  const source = 'x'.repeat(1001);
  const chunks = splitTextIntoTranslationChunks(source, 200);
  assert.equal(chunks.length, 6);
  assert.equal(chunks.join(''), source);
});

test('invalid chunk limits are rejected', () => {
  assert.throws(() => splitTextIntoTranslationChunks('hello', 0), RangeError);
});
