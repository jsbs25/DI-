import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLiveTranslationStyleHints } from '../translationEngine.ts';

test('local fallback translation receives the selected formal register', () => {
  const hints = buildLiveTranslationStyleHints('formal', []);
  assert.ok(hints.some((hint) => /formal, courteous, professional register/i.test(hint)));
});

test('local fallback translation receives casual register and exact glossary terms', () => {
  const hints = buildLiveTranslationStyleHints('casual', [
    { source: 'University of Jordan', target: 'الجامعة الأردنية' },
    { source: 'One', target: 'One' },
  ]);
  assert.ok(hints.some((hint) => /natural, relaxed conversational register/i.test(hint)));
  assert.ok(hints.some((hint) => hint.includes('"University of Jordan"') && hint.includes('"الجامعة الأردنية"')));
  assert.ok(hints.some((hint) => hint.includes('"One"')));
});

test('local fallback glossary sanitization ignores empty terms and caps the prompt size', () => {
  const entries = Array.from({ length: 30 }, (_, index) => ({
    source: 'term-' + index,
    target: 'target-' + index,
  }));
  entries[0] = { source: ' ', target: 'ignored' };
  const hints = buildLiveTranslationStyleHints('natural', entries);
  const glossaryHints = hints.filter((hint) => hint.startsWith('Mandatory terminology:'));
  assert.equal(glossaryHints.length, 23);
  assert.ok(!glossaryHints.some((hint) => hint.includes('term-24')));
  assert.ok(hints.some((hint) => /natural register/i.test(hint)));
});