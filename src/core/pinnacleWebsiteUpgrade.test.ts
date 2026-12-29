import test from 'node:test';
import assert from 'node:assert/strict';
import {
  oneCoreBus,
  getCapturedVocabBuffer,
  removeCapturedVocabItem,
} from './unifiedCore.ts';
import {
  stripArabicDiacritics,
  findTextMatchRanges,
} from '../components/library/one/libraryTypes.ts';
import { getCodeFileExtension } from '../components/ai/richTextHelpers.tsx';
import {
  buildUnifiedContextPromptPrefix,
  type UnifiedContextChip,
} from '../components/ai/UnifiedContextPicker.tsx';

function installMemoryStorage() {
  const map = new Map<string, string>();
  const storage = {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => { map.set(k, String(v)); },
    removeItem: (k: string) => { map.delete(k); },
    clear: () => { map.clear(); },
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    get length() { return map.size; },
  };
  (globalThis as any).window = {
    localStorage: storage,
    dispatchEvent: () => true,
  };
  (globalThis as any).CustomEvent = class {
    type: string;
    detail: any;
    constructor(type: string, init?: { detail?: any }) {
      this.type = type;
      this.detail = init?.detail;
    }
  };
  return storage;
}

test('oneCoreBus persists captured vocab across unmounted tabs and deduplicates', () => {
  installMemoryStorage();
  oneCoreBus.emit('one:vocab:captured', {
    word: 'مَكْتَبَة',
    meaning: 'Library',
    root: 'ك-ت-ب',
    sourceModule: 'library',
  });
  oneCoreBus.emit('one:vocab:captured', {
    word: 'مَكْتَبَة',
    meaning: 'Digital Library',
    root: 'ك-ت-ب',
    sourceModule: 'interpreter',
  });
  const list = getCapturedVocabBuffer();
  assert.equal(list.length, 1);
  assert.equal(list[0].meaning, 'Digital Library');
  assert.equal(list[0].sourceModule, 'interpreter');

  const afterRemove = removeCapturedVocabItem('مَكْتَبَة');
  assert.equal(afterRemove.length, 0);
});

test('stripArabicDiacritics and findTextMatchRanges match vocalized Arabic with unvocalized query', () => {
  const vocalized = 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ';
  assert.equal(stripArabicDiacritics(vocalized), 'بسم الله الرحمن الرحيم');

  const ranges = findTextMatchRanges(vocalized, 'الرحمن');
  assert.equal(ranges.length, 1);
  const matched = vocalized.slice(ranges[0].start, ranges[0].end);
  assert.equal(stripArabicDiacritics(matched), 'الرحمن');
});

test('AI richTextHelpers and UnifiedContextPicker format code extensions and context prompts cleanly', () => {
  assert.equal(getCodeFileExtension('typescript'), 'ts');
  assert.equal(getCodeFileExtension('python'), 'py');
  assert.equal(getCodeFileExtension('swift'), 'swift');

  const chips: UnifiedContextChip[] = [
    {
      id: 'b1',
      source: 'library',
      title: 'Muqaddimah',
      contextText: 'Ibn Khaldun notes on social cohesion (Asabiyyah).',
    },
  ];
  const prefix = buildUnifiedContextPromptPrefix(chips);
  assert.ok(prefix.includes('<unified_context>'));
  assert.ok(prefix.includes('@Library'));
  assert.ok(prefix.includes('Muqaddimah'));
  assert.ok(prefix.includes('Asabiyyah'));
});
