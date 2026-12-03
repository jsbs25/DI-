/**
 * ONE LEARNING LOOP · 跨模块学习上下文聚合引擎
 *
 * 将「图书馆阅读轨迹 + 批注摘录」与「语言中心生词本 + 错题本 + 复习进度」以及
 * 「AI 中心复习卷状态」聚合为单一实时视图，并生成紧凑的 AI 中心系统提示词上下文段，
 * 让 AI 中心天然知道你在图书馆读了什么、收藏了哪些生词、哪些词最薄弱。
 */
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { getLearningLoopDb, listReadingEvents, listReviewPapers, type LearningReadingEvent } from './db.ts';
import { getLanguageDb, LANGUAGE_DB_PATH } from '../languageIntel/db.ts';
import { LIBRARY_DB_PATH } from '../libraryIntel/db.ts';
import { store } from '../store.ts';

export interface UnifiedBookActivity {
  bookTitle: string;
  author: string;
  chapterTitle: string;
  percent: number | null;
  lastExcerpt: string;
  highlights: string[];
  updatedAt: number;
}

export interface UnifiedVocabSnapshotItem {
  id: string;
  word: string;
  lang: string;
  definition: string;
  pronunciation: string;
  masteryState: string;
  dueAt: string;
  wrongCount: number;
  correctCount: number;
  sourceBook?: string;
  context?: string;
}

export interface UnifiedErrorItem {
  id: string;
  lang: string;
  skill: string;
  original: string;
  corrected: string;
  explanation: string;
}

export interface UserLearningSnapshot {
  recentBooks: UnifiedBookActivity[];
  recentHighlights: Array<{ bookTitle: string; chapterTitle: string; quote: string; note: string; createdAt: number }>;
  librarySentWords: Array<{ word: string; targetLang: string; bookTitle: string; excerpt: string; createdAt: number }>;
  vocabStats: { total: number; dueNow: number; weakCount: number };
  focusVocab: UnifiedVocabSnapshotItem[];
  recentErrors: UnifiedErrorItem[];
  unreadPaperCount: number;
  totalPaperCount: number;
  latestCompletedPaper: {
    id: string;
    title: string;
    score: number;
    maxScore: number;
    completedAt: number;
  } | null;
}

function readLanguageDataSafe(userId: string): {
  total: number;
  dueNow: number;
  weakCount: number;
  cards: UnifiedVocabSnapshotItem[];
  errors: UnifiedErrorItem[];
} {
  try {
    if (!fs.existsSync(LANGUAGE_DB_PATH)) {
      return { total: 0, dueNow: 0, weakCount: 0, cards: [], errors: [] };
    }
    const db = getLanguageDb();
    const nowIso = new Date().toISOString();
    const totalRow = db
      .prepare('SELECT COUNT(*) AS c FROM lang_vocab_card WHERE user_id = ?')
      .get(userId) as { c: number } | undefined;
    const dueRow = db
      .prepare('SELECT COUNT(*) AS c FROM lang_vocab_card WHERE user_id = ? AND due_at <= ?')
      .get(userId, nowIso) as { c: number } | undefined;
    const weakRow = db
      .prepare(
        `SELECT COUNT(*) AS c FROM lang_vocab_card
         WHERE user_id = ? AND (mastery_state IN ('forgetting', 'error_prone', 'new') OR wrong_count > 0)`,
      )
      .get(userId) as { c: number } | undefined;

    const cardRows = db
      .prepare(
        `SELECT id, target_lang, word, definition, pronunciation, mastery_state, due_at, wrong_count, correct_count, examples_json
         FROM lang_vocab_card
         WHERE user_id = ?
         ORDER BY
           CASE WHEN mastery_state IN ('error_prone', 'forgetting') THEN 0 WHEN due_at <= ? THEN 1 WHEN mastery_state = 'new' THEN 2 ELSE 3 END ASC,
           created_at DESC
         LIMIT 24`,
      )
      .all(userId, nowIso) as any[];

    const cards: UnifiedVocabSnapshotItem[] = cardRows.map((r) => {
      let context = '';
      try {
        const arr = JSON.parse(String(r.examples_json || '[]'));
        if (Array.isArray(arr) && arr[0]?.targetText) {
          context = String(arr[0].targetText).slice(0, 220);
        }
      } catch {}
      return {
        id: String(r.id),
        word: String(r.word || ''),
        lang: String(r.target_lang || 'en'),
        definition: String(r.definition || ''),
        pronunciation: String(r.pronunciation || ''),
        masteryState: String(r.mastery_state || 'new'),
        dueAt: String(r.due_at || ''),
        wrongCount: Number(r.wrong_count) || 0,
        correctCount: Number(r.correct_count) || 0,
        context,
      };
    });

    const errRows = db
      .prepare(
        `SELECT id, target_lang, skill, original, corrected, explanation
         FROM lang_error_log
         WHERE user_id = ? AND resolved = 0
         ORDER BY occurred_at DESC LIMIT 10`,
      )
      .all(userId) as any[];
    const errors: UnifiedErrorItem[] = errRows.map((r) => ({
      id: String(r.id),
      lang: String(r.target_lang || 'en'),
      skill: String(r.skill || 'vocab'),
      original: String(r.original || ''),
      corrected: String(r.corrected || ''),
      explanation: String(r.explanation || ''),
    }));

    return {
      total: Number(totalRow?.c) || 0,
      dueNow: Number(dueRow?.c) || 0,
      weakCount: Number(weakRow?.c) || 0,
      cards,
      errors,
    };
  } catch {
    return { total: 0, dueNow: 0, weakCount: 0, cards: [], errors: [] };
  }
}

function readLibraryIntelDataSafe(userId: string): {
  books: UnifiedBookActivity[];
  annotations: Array<{ bookTitle: string; chapterTitle: string; quote: string; note: string; createdAt: number }>;
} {
  let db: DatabaseSync | null = null;
  try {
    if (!fs.existsSync(LIBRARY_DB_PATH)) {
      return { books: [], annotations: [] };
    }
    db = new DatabaseSync(LIBRARY_DB_PATH, { readOnly: true });
    const progRows = db
      .prepare(
        `SELECT p.percent, p.updated_at, d.title, d.author
         FROM lib_progress p
         JOIN lib_documents d ON d.id = p.doc_id
         WHERE p.user_id = ?
         ORDER BY p.updated_at DESC LIMIT 8`,
      )
      .all(userId) as any[];

    const annRows = db
      .prepare(
        `SELECT a.quote, a.note, a.created_at, d.title
         FROM lib_annotations a
         JOIN lib_documents d ON d.id = a.doc_id
         WHERE a.user_id = ?
         ORDER BY a.created_at DESC LIMIT 12`,
      )
      .all(userId) as any[];

    const books: UnifiedBookActivity[] = progRows.map((r) => ({
      bookTitle: String(r.title || ''),
      author: String(r.author || ''),
      chapterTitle: '',
      percent: r.percent == null ? null : Math.round(Number(r.percent) * 100),
      lastExcerpt: '',
      highlights: [],
      updatedAt: Date.parse(String(r.updated_at || '')) || 0,
    }));

    const annotations = annRows
      .filter((r) => String(r.quote || r.note || '').trim())
      .map((r) => ({
        bookTitle: String(r.title || ''),
        chapterTitle: '',
        quote: String(r.quote || '').slice(0, 320),
        note: String(r.note || '').slice(0, 240),
        createdAt: Date.parse(String(r.created_at || '')) || 0,
      }));

    return { books, annotations };
  } catch {
    return { books: [], annotations: [] };
  } finally {
    try {
      db?.close();
    } catch {}
  }
}

function readLegacyStoreLibrarySafe(userId: string): {
  books: UnifiedBookActivity[];
  annotations: Array<{ bookTitle: string; chapterTitle: string; quote: string; note: string; createdAt: number }>;
} {
  try {
    const shelf = store.getBookShelf(userId) || [];
    const bookById = new Map(store.books.map((b) => [b.id, b]));
    const books: UnifiedBookActivity[] = [];
    for (const item of shelf.slice(0, 10)) {
      const book = bookById.get(item.bookId);
      if (!book || !book.title) continue;
      const ch = item.lastReadChapterId
        ? book.chapters?.find((c) => c.id === item.lastReadChapterId)
        : book.chapters?.[0];
      const pct = Number.isFinite(Number(item.progress))
        ? Number(item.progress) <= 1 && Number(item.progress) > 0
          ? Math.round(Number(item.progress) * 100)
          : Math.round(Number(item.progress))
        : null;
      books.push({
        bookTitle: book.title,
        author: book.author || '',
        chapterTitle: ch?.title || '',
        percent: pct,
        lastExcerpt: (ch?.content || book.description || '').slice(0, 320),
        highlights: [],
        updatedAt: Date.parse(String(item.updatedAt || item.savedAt || '')) || 0,
      });
    }

    const annotations: Array<{ bookTitle: string; chapterTitle: string; quote: string; note: string; createdAt: number }> = [];
    for (const ann of store.bookAnnotations || []) {
      if (ann.userId !== userId) continue;
      const quote = String(ann.selectedText || '').trim();
      const note = String(ann.note || '').trim();
      if (!quote && !note) continue;
      const book = bookById.get(ann.bookId);
      const ch = book?.chapters?.find((c) => c.id === ann.chapterId);
      annotations.push({
        bookTitle: book?.title || '图书馆书籍',
        chapterTitle: ch?.title || '',
        quote: quote.slice(0, 320),
        note: note.slice(0, 240),
        createdAt: Date.parse(String(ann.createdAt || '')) || 0,
      });
    }
    annotations.sort((a, b) => b.createdAt - a.createdAt);
    return { books, annotations: annotations.slice(0, 12) };
  } catch {
    return { books: [], annotations: [] };
  }
}

export function getUserLearningSnapshot(userId: string): UserLearningSnapshot {
  const uid = String(userId || '').trim();
  if (!uid) {
    return {
      recentBooks: [],
      recentHighlights: [],
      librarySentWords: [],
      vocabStats: { total: 0, dueNow: 0, weakCount: 0 },
      focusVocab: [],
      recentErrors: [],
      unreadPaperCount: 0,
      totalPaperCount: 0,
      latestCompletedPaper: null,
    };
  }

  let events: LearningReadingEvent[] = [];
  let papers: ReturnType<typeof listReviewPapers> = [];
  try {
    getLearningLoopDb();
    events = listReadingEvents(uid, { limit: 60 });
    papers = listReviewPapers(uid, 20);
  } catch {
    events = [];
    papers = [];
  }

  const libIntel = readLibraryIntelDataSafe(uid);
  const legacyLib = readLegacyStoreLibrarySafe(uid);
  const langData = readLanguageDataSafe(uid);

  // Merge books from learning_reading_events + library.db progress + store bookshelf
  const bookMap = new Map<string, UnifiedBookActivity>();
  for (const ev of events) {
    if (!ev.bookTitle) continue;
    const key = ev.bookTitle.toLowerCase();
    const existing = bookMap.get(key);
    if (!existing) {
      bookMap.set(key, {
        bookTitle: ev.bookTitle,
        author: ev.author,
        chapterTitle: ev.chapterTitle,
        percent: ev.percent,
        lastExcerpt: ev.excerpt.slice(0, 420),
        highlights: ev.eventKind === 'highlight' || ev.eventKind === 'note'
          ? [ev.excerpt || ev.note].filter(Boolean).slice(0, 3)
          : [],
        updatedAt: ev.createdAt,
      });
    } else {
      if (!existing.lastExcerpt && ev.excerpt) existing.lastExcerpt = ev.excerpt.slice(0, 420);
      if (!existing.chapterTitle && ev.chapterTitle) existing.chapterTitle = ev.chapterTitle;
      if ((ev.eventKind === 'highlight' || ev.eventKind === 'note') && existing.highlights.length < 3) {
        const h = (ev.excerpt || ev.note).trim();
        if (h && !existing.highlights.includes(h)) existing.highlights.push(h.slice(0, 260));
      }
    }
  }
  for (const b of [...libIntel.books, ...legacyLib.books]) {
    if (!b.bookTitle) continue;
    const key = b.bookTitle.toLowerCase();
    if (!bookMap.has(key)) bookMap.set(key, b);
  }

  const recentBooks = [...bookMap.values()]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 8);

  const recentHighlights: UserLearningSnapshot['recentHighlights'] = [];
  const seenHighlightKeys = new Set<string>();
  const pushHighlight = (h: { bookTitle: string; chapterTitle: string; quote: string; note: string; createdAt: number }) => {
    const k = `${h.bookTitle.toLowerCase()}|${h.quote.slice(0, 80)}|${h.note.slice(0, 60)}`;
    if (seenHighlightKeys.has(k)) return;
    seenHighlightKeys.add(k);
    recentHighlights.push(h);
  };
  for (const ev of events) {
    if ((ev.eventKind === 'highlight' || ev.eventKind === 'note') && (ev.excerpt || ev.note)) {
      pushHighlight({
        bookTitle: ev.bookTitle,
        chapterTitle: ev.chapterTitle,
        quote: ev.excerpt.slice(0, 320),
        note: ev.note.slice(0, 240),
        createdAt: ev.createdAt,
      });
    }
  }
  for (const ann of [...libIntel.annotations, ...legacyLib.annotations]) {
    pushHighlight(ann);
  }
  recentHighlights.sort((a, b) => b.createdAt - a.createdAt);

  // Words sent from Library -> Language Center
  const sentWordMap = new Map<string, { word: string; targetLang: string; bookTitle: string; excerpt: string; createdAt: number }>();
  for (const ev of events) {
    if (ev.eventKind === 'vocab_sent' && ev.word) {
      const k = ev.word.toLowerCase();
      if (!sentWordMap.has(k)) {
        sentWordMap.set(k, {
          word: ev.word,
          targetLang: ev.targetLang || 'en',
          bookTitle: ev.bookTitle,
          excerpt: ev.excerpt.slice(0, 240),
          createdAt: ev.createdAt,
        });
      }
    }
  }
  const librarySentWords = [...sentWordMap.values()].slice(0, 20);

  // Attach sourceBook info to language cards when matched
  const focusVocab = langData.cards.map((c) => {
    const match = sentWordMap.get(c.word.toLowerCase());
    return match
      ? { ...c, sourceBook: match.bookTitle, context: c.context || match.excerpt }
      : c;
  });

  const unreadPaperCount = papers.filter((p) => p.status !== 'completed').length;
  const completed = papers.find((p) => p.status === 'completed' && p.score != null);

  return {
    recentBooks,
    recentHighlights: recentHighlights.slice(0, 10),
    librarySentWords,
    vocabStats: {
      total: langData.total,
      dueNow: langData.dueNow,
      weakCount: langData.weakCount,
    },
    focusVocab,
    recentErrors: langData.errors,
    unreadPaperCount,
    totalPaperCount: papers.length,
    latestCompletedPaper: completed
      ? {
          id: completed.id,
          title: completed.title,
          score: completed.score ?? 0,
          maxScore: completed.maxScore,
          completedAt: completed.completedAt ?? completed.createdAt,
        }
      : null,
  };
}

/**
 * 构建注入 AI 中心系统提示词的紧凑学习闭环摘要（同步读库 <2ms；无学习数据时返回空串）。
 * 绝不影响未登录用户或纯翻译模式；让 AI 中心天然知晓用户在图书馆与语言中心的最新学习内容。
 */
export function buildLearningLoopPromptSection(userId: string): string {
  try {
    const uid = String(userId || '').trim();
    if (!uid || uid.startsWith('anon:') || uid.startsWith('guest:')) return '';
    const snap = getUserLearningSnapshot(uid);
    const lines: string[] = [];

    if (snap.recentBooks.length > 0) {
      const bookSummaries = snap.recentBooks.slice(0, 4).map((b) => {
        const pct = b.percent != null ? `（进度约 ${Math.round(b.percent)}%）` : '';
        const ch = b.chapterTitle ? ` · ${b.chapterTitle}` : '';
        const exc = b.lastExcerpt ? `\n  最近读到的段落片段：${b.lastExcerpt.slice(0, 180).replace(/\s+/g, ' ')}` : '';
        return `- 《${b.bookTitle}》${ch}${pct}${exc}`;
      });
      lines.push(`用户在图书馆近期阅读的内容：\n${bookSummaries.join('\n')}`);
    }

    if (snap.recentHighlights.length > 0) {
      const hl = snap.recentHighlights
        .slice(0, 3)
        .map((h) => `- 《${h.bookTitle}》摘录：“${(h.quote || h.note).slice(0, 140)}”${h.note && h.quote ? `（笔记：${h.note.slice(0, 80)}）` : ''}`);
      lines.push(`用户近期高亮或笔记：\n${hl.join('\n')}`);
    }

    if (snap.vocabStats.total > 0 || snap.librarySentWords.length > 0) {
      const topWords = snap.focusVocab
        .slice(0, 8)
        .map((w) => {
          const fromBook = w.sourceBook ? `[来自《${w.sourceBook}》]` : '';
          const def = w.definition ? `=${w.definition.slice(0, 36)}` : '';
          return `${w.word}(${w.lang}${def}${fromBook})`;
        })
        .join('、');
      lines.push(
        `用户在语言中心的词汇复习状态：共收藏 ${snap.vocabStats.total} 词，当前到期需复习 ${snap.vocabStats.dueNow} 词` +
          (topWords ? `；重点/新收生词：${topWords}` : ''),
      );
    }

    if (snap.recentErrors.length > 0) {
      const errs = snap.recentErrors
        .slice(0, 3)
        .map((e) => `${e.original} → ${e.corrected}`)
        .join('；');
      lines.push(`语言中心近期待巩固错题：${errs}`);
    }

    if (snap.unreadPaperCount > 0 || snap.latestCompletedPaper) {
      const parts: string[] = [];
      if (snap.unreadPaperCount > 0) parts.push(`有 ${snap.unreadPaperCount} 套待完成的综合复习卷`);
      if (snap.latestCompletedPaper) {
        parts.push(
          `最近一次《${snap.latestCompletedPaper.title}》得分 ${snap.latestCompletedPaper.score}/${snap.latestCompletedPaper.maxScore}`,
        );
      }
      lines.push(`AI 中心复习卷状态：${parts.join('，')}。`);
    }

    if (lines.length === 0) return '';
    return [
      '跨模块学习闭环实时感知（图书馆 + 语言中心，用户主动聊到看过的书、生词或要你考考他时自然运用，闲聊时不要强行背诵）：',
      ...lines,
    ].join('\n');
  } catch {
    return '';
  }
}
