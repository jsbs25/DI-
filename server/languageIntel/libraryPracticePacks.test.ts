import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  getLanguageDb,
  listLibraryPracticePacks,
  upsertLibraryPracticePack,
} from './db.ts';

test('Library practice-pack archive upserts by learner/book/chapter and never crosses accounts', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'one-library-practice-packs-'));
  const db = getLanguageDb(path.join(tempDir, 'language.db'));
  try {
    const first = upsertLibraryPracticePack(db, {
      userId: 'learner_a',
      targetLang: 'ar',
      sourceBookId: 'book_1',
      bookTitle: 'Arabic Reader',
      chapterId: 'chapter_1',
      chapterTitle: 'Chapter One',
      pack: { savedWords: ['اللغة'], grammarPoints: [{ title: 'الجملة الفعلية' }] },
    });
    const updated = upsertLibraryPracticePack(db, {
      userId: 'learner_a',
      targetLang: 'ar',
      sourceBookId: 'book_1',
      bookTitle: 'Arabic Reader · updated',
      chapterId: 'chapter_1',
      chapterTitle: 'Chapter One',
      pack: { savedWords: ['اللغة', 'التعلم'], grammarPoints: [] },
    });

    assert.equal(updated.id, first.id, 're-generating the same chapter updates one archive record');
    assert.ok(updated.updatedAt >= first.updatedAt);

    upsertLibraryPracticePack(db, {
      userId: 'learner_a',
      targetLang: 'ar',
      sourceBookId: 'book_1',
      bookTitle: 'Arabic Reader',
      chapterId: 'chapter_2',
      chapterTitle: 'Chapter Two',
      pack: { savedWords: ['الكتاب'] },
    });
    const userAPacks = listLibraryPracticePacks(db, 'learner_a', 'ar');
    assert.equal(userAPacks.length, 2);
    assert.equal(userAPacks.find((pack) => pack.chapterId === 'chapter_1')?.bookTitle, 'Arabic Reader · updated');
    assert.deepEqual(userAPacks.find((pack) => pack.chapterId === 'chapter_1')?.pack.savedWords, ['اللغة', 'التعلم']);

    const userBFirst = upsertLibraryPracticePack(db, {
      userId: 'learner_b',
      targetLang: 'ar',
      sourceBookId: 'book_1',
      bookTitle: 'Arabic Reader',
      chapterId: 'chapter_1',
      pack: { savedWords: ['كلمة أخرى'] },
    });
    assert.notEqual(userBFirst.id, first.id);
    assert.equal(listLibraryPracticePacks(db, 'learner_b', 'ar').length, 1);
    assert.equal(listLibraryPracticePacks(db, 'learner_b', 'ar')[0].pack.savedWords instanceof Array, true);
    assert.equal(listLibraryPracticePacks(db, 'learner_c', 'ar').length, 0);
  } finally {
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
