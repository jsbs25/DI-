import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLiveTranslationInstruction } from '../liveTranslationInstruction.ts';

test('direct live translation receives the selected tone and glossary', () => {
  const instruction = buildLiveTranslationInstruction({
    sourceLanguage: 'en',
    tone: 'formal',
    glossary: [{ source: 'University of Jordan', target: '约旦大学' }],
  });
  assert.ok(instruction);
  assert.match(instruction, /Formal/);
  assert.match(instruction, /University of Jordan/);
  assert.match(instruction, /约旦大学/);
});

test('Arabic source sessions receive Levantine and Jordanian dialect guidance', () => {
  const instruction = buildLiveTranslationInstruction({
    sourceLanguage: 'ar-JO',
    tone: 'natural',
    glossary: [],
  });
  assert.ok(instruction);
  assert.match(instruction, /Jordanian and Levantine colloquial Arabic/);
  assert.match(instruction, /intended meaning/);
});

test('no unnecessary system instruction is sent for a neutral session without glossary', () => {
  assert.equal(
    buildLiveTranslationInstruction({ sourceLanguage: 'en', tone: 'natural', glossary: [] }),
    undefined,
  );
});

test('AUTO source infers Arabic as a possible speaker language in bidirectional sessions', () => {
  const instruction = buildLiveTranslationInstruction({
    sourceLanguage: 'auto',
    targetLanguage: 'zh',
    languagePair: ['zh-CN', 'ar-JO'],
    tone: 'natural',
    glossary: [],
  });
  assert.ok(instruction);
  assert.match(instruction, /Jordanian and Levantine colloquial Arabic/);
});

test('Arabic target alone does not misclassify the spoken source as Arabic', () => {
  const instruction = buildLiveTranslationInstruction({
    sourceLanguage: 'auto',
    targetLanguage: 'ar',
    languagePair: ['zh', 'ar'],
    tone: 'natural',
    glossary: [],
  });
  assert.equal(instruction, undefined);
});
