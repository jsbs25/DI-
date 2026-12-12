import assert from 'node:assert/strict';
import test from 'node:test';
import type { DatabaseSync } from 'node:sqlite';
import { createLibraryBridge } from './libraryBridge.ts';

const SOURCE_TEXT =
  'هذا كتاب جميل يتحدث عن اللغة العربية والتعلم والقراءة. ' +
  'يقرأ الطالب النص ثم يكتب الكلمات الجديدة ويحاول استعمالها في جمل مفيدة. ' +
  'الممارسة اليومية تساعد المتعلم على فهم اللغة والتحدث بثقة أكبر.';

function makeBridge(options?: { modelAvailable?: boolean }) {
  const savedWords: string[] = [];
  const listeningSources: string[] = [];
  const studyEvents: string[] = [];
  const archivedPacks: Array<{ userId: string; targetLang: string; sourceBookId: string; bookTitle: string }> = [];
  let modelCalls = 0;
  const bridge = createLibraryBridge({
    libDb: {} as DatabaseSync,
    runModel: async () => {
      modelCalls += 1;
      if (options?.modelAvailable === false) {
        return { success: false, content: '', errorMessage: 'model unavailable' };
      }
      return {
        success: true,
        content: JSON.stringify({
          words: ['اللغة', 'التعلم'],
          grammarPoints: [{ title: 'الجملة الفعلية', explanation: 'تبدأ بالفعل.', example: 'يقرأ الطالب النص.' }],
          speakingPrompts: ['تحدث عن كتاب قرأته.'],
          readingQuestions: [{ question: 'ماذا يفعل الطالب؟', answer: 'يقرأ النص.' }],
          writingTask: { title: 'تلخيص', instruction: 'لخص الفقرة بثلاث جمل.' },
        }),
      };
    },
    vocabulary: {
      saveWord: async (_userId, _lang, word) => {
        savedWords.push(word);
        return { ok: true };
      },
    },
    listening: {
      saveMaterial: async (input) => {
        listeningSources.push(input.source || '');
        return { id: 'listening_test_1' };
      },
    },
    profile: {
      recordEvent: async (input) => {
        studyEvents.push(input.summary);
      },
      savePracticePack: async (input) => {
        archivedPacks.push({
          userId: input.userId,
          targetLang: input.targetLang,
          sourceBookId: input.sourceBookId,
          bookTitle: input.bookTitle,
        });
        return { id: 'lpack_test_1' };
      },
    },
  });
  return { bridge, savedWords, listeningSources, studyEvents, archivedPacks, get modelCalls() { return modelCalls; } };
}

test('generates a study pack and persists vocabulary/listening for the current learner', async () => {
  const harness = makeBridge();
  const result = await harness.bridge.generateFromText(
    'learner_a',
    'book_a',
    'Arabic Reader',
    'ar',
    SOURCE_TEXT,
    'chapter_1',
    'Chapter One',
  );

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.source, 'ai');
  assert.deepEqual(result.value.savedWords, ['اللغة', 'التعلم']);
  assert.equal(result.value.listening.persisted, true);
  assert.equal(result.value.listening.materialId, 'listening_test_1');
  assert.equal(result.value.grammarPoints.length, 1);
  assert.equal(harness.savedWords.length, 2);
  assert.equal(harness.listeningSources[0], 'library:book_a');
  assert.equal(harness.studyEvents.length, 1);
  assert.equal(result.value.savedToArchive, true);
  assert.equal(result.value.archiveId, 'lpack_test_1');
  assert.deepEqual(harness.archivedPacks[0], {
    userId: 'learner_a',
    targetLang: 'ar',
    sourceBookId: 'book_a',
    bookTitle: 'Arabic Reader',
  });
});

test('rejects short source text without calling the model or writing learning records', async () => {
  const harness = makeBridge();
  const result = await harness.bridge.generateFromText(
    'learner_a',
    'book_a',
    'Empty Book',
    'ar',
    'Too short.',
  );

  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, 'BOOK_TEXT_UNAVAILABLE');
  assert.equal(harness.modelCalls, 0);
  assert.equal(harness.savedWords.length, 0);
  assert.equal(harness.listeningSources.length, 0);
});

test('clearly marks rule-based fallback when the model is unavailable', async () => {
  const harness = makeBridge({ modelAvailable: false });
  const result = await harness.bridge.generateFromText(
    'learner_a',
    'book_a',
    'Arabic Reader',
    'ar',
    SOURCE_TEXT,
  );

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.source, 'fallback');
  assert.match(result.value.notice, /AI.*不可用|词频\+模板/);
  assert.equal(harness.modelCalls, 1);
});
