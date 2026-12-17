import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createEmptyCard, fsrs, Rating, State, type Card, type Grade } from 'ts-fsrs';
import type { FlagshipLang } from './geminiLanguageEngine.ts';

export type CefrLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1';
export type FsrsGrade = 'again' | 'hard' | 'good' | 'easy';

export interface FsrsCardState {
  dueAt: string;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  state: number;
  lastReviewAt?: string;
}

export interface FsrsRatingPreview {
  dueAt: string;
  scheduledDays: number;
  label: string;
}

export interface FsrsVocabCard {
  id: string;
  learnerId: string;
  lang: FlagshipLang;
  word: string;
  vocalizedText: string;
  root: string;
  pattern: string;
  meaning: string;
  pronunciation: string;
  contextSentence: string;
  sourceType: 'library' | 'morphology' | 'graded' | 'acoustic' | 'manual';
  sourceBookId: string;
  sourceBookTitle: string;
  fsrs: FsrsCardState;
  retrievability: number;
  preview: Record<FsrsGrade, FsrsRatingPreview>;
  mastered: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PhonemeIssue {
  word: string;
  targetPhoneme: string;
  detectedIssue: string;
  articulatoryCue: string;
  status: 'accurate' | 'shift' | 'missing';
}

export interface AcousticAttemptRecord {
  id: string;
  learnerId: string;
  lang: FlagshipLang;
  targetText: string;
  transcript: string;
  heardNothing: boolean;
  overallScore: number;
  phoneticClarityScore: number;
  prosodyScore: number;
  learnerF0AvgHz: number;
  referenceF0AvgHz: number;
  learnerSps: number;
  honestNotice: string;
  coachingNote: string;
  phonemeIssues: PhonemeIssue[];
  pitchContourHz: number[];
  referenceContourHz: number[];
  createdAt: string;
}

export interface FlagshipSkillScores {
  listening: number;
  speaking: number;
  reading: number;
  writing: number;
  vocabulary: number;
  grammar: number;
  pronunciation: number;
}

export interface FlagshipProfile {
  learnerId: string;
  targetLang: FlagshipLang;
  cefrLevel: CefrLevel;
  dailyGoal: number;
  streakDays: number;
  todayCompleted: number;
  lastActiveDay: string;
  skills: FlagshipSkillScores;
}

const scheduler = fsrs({
  request_retention: 0.9,
  enable_fuzz: false,
  enable_short_term: true,
});

const GRADE_TO_RATING: Record<FsrsGrade, Grade> = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
};

function cardToState(c: Card): FsrsCardState {
  const elapsedDays = c.last_review
    ? Math.max(0, Math.round((Date.now() - new Date(c.last_review).getTime()) / 86400000))
    : 0;
  return {
    dueAt: new Date(c.due).toISOString(),
    stability: Number(c.stability || 0),
    difficulty: Number(c.difficulty || 0),
    elapsedDays,
    scheduledDays: Number(c.scheduled_days || 0),
    reps: Number(c.reps || 0),
    lapses: Number(c.lapses || 0),
    state: Number(c.state || 0),
    lastReviewAt: c.last_review ? new Date(c.last_review).toISOString() : undefined,
  };
}

function stateToCard(s: FsrsCardState): Card {
  return {
    due: new Date(s.dueAt),
    stability: Number(s.stability || 0),
    difficulty: Number(s.difficulty || 0),
    scheduled_days: Number(s.scheduledDays || 0),
    learning_steps: 0,
    reps: Number(s.reps || 0),
    lapses: Number(s.lapses || 0),
    state: (Number(s.state ?? 0) as State) || State.New,
    last_review: s.lastReviewAt ? new Date(s.lastReviewAt) : undefined,
  };
}

function formatIntervalLabel(dueAt: string, now: Date, scheduledDays: number): string {
  const diffMin = Math.max(1, Math.round((new Date(dueAt).getTime() - now.getTime()) / 60000));
  if (diffMin < 60) return `${diffMin} 分钟`;
  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 24 && scheduledDays < 1) return `${diffHours} 小时`;
  const days = Math.max(1, scheduledDays || Math.round(diffHours / 24));
  if (days >= 30) return `${Math.round(days / 30)} 个月`;
  return `${days} 天`;
}

export function previewFsrsState(state: FsrsCardState, now = new Date()): Record<FsrsGrade, FsrsRatingPreview> {
  const record = scheduler.repeat(stateToCard(state), now);
  const out = {} as Record<FsrsGrade, FsrsRatingPreview>;
  (Object.keys(GRADE_TO_RATING) as FsrsGrade[]).forEach((grade) => {
    const rating = GRADE_TO_RATING[grade];
    const nextCard = record[rating].card;
    const dueAt = new Date(nextCard.due).toISOString();
    const scheduledDays = Number(nextCard.scheduled_days || 0);
    out[grade] = {
      dueAt,
      scheduledDays,
      label: formatIntervalLabel(dueAt, now, scheduledDays),
    };
  });
  return out;
}

export function retrievabilityOfState(state: FsrsCardState, now = new Date()): number {
  try {
    const r = scheduler.retrievability(stateToCard(state), now);
    if (typeof r === 'number' && Number.isFinite(r)) {
      return state.reps === 0 ? 1 : Math.max(0, Math.min(1, Math.round(r * 1000) / 1000));
    }
  } catch {
    // New or uninitialized card
  }
  return state.reps === 0 ? 1 : 0.9;
}

function localDayStr(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const DATA_DIR = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'));
const FLAGSHIP_DB_PATH = path.join(DATA_DIR, 'language_flagship.db');

const STARTER_CARDS: Array<{
  lang: FlagshipLang;
  word: string;
  vocalizedText: string;
  root: string;
  pattern: string;
  meaning: string;
  pronunciation: string;
  contextSentence: string;
  sourceType: FsrsVocabCard['sourceType'];
  sourceBookTitle: string;
}> = [
  {
    lang: 'ar',
    word: 'بلاغة',
    vocalizedText: 'الْبَلَاغَة',
    root: 'ب-ل-غ',
    pattern: 'فَعَالَة',
    meaning: '修辞学；表达的精准与雄辩',
    pronunciation: 'al-balāgha',
    contextSentence: 'اَلْبَلَاغَةُ هِيَ مُطَابَقَةُ الْكَلَامِ لِمُقْتَضَى الْحَالِ.',
    sourceType: 'library',
    sourceBookTitle: 'لسان العرب / البلاغة الواضحة',
  },
  {
    lang: 'ar',
    word: 'إعراب',
    vocalizedText: 'الْإِعْرَاب',
    root: 'ع-ر-ب',
    pattern: 'إِفْعَال',
    meaning: '句法词尾变格分析；显明词义关系',
    pronunciation: "al-i'rāb",
    contextSentence: 'الْإِعْرَابُ تَغْيِيرُ أَوَاخِرِ الْكَلِمِ لِاخْتِلَافِ الْعَوَامِلِ.',
    sourceType: 'library',
    sourceBookTitle: 'متن الآجرومية',
  },
  {
    lang: 'ar',
    word: 'تدبر',
    vocalizedText: 'التَّدَبُّر',
    root: 'د-ب-ر',
    pattern: 'تَفَعُّل',
    meaning: '深思熟虑、参悟经文或文本的深意',
    pronunciation: 'at-tadabbur',
    contextSentence: 'قِرَاءَةُ الْكُتُبِ بِتَدَبُّرٍ تَفْتَحُ أَبْوَابَ الْفَهْمِ.',
    sourceType: 'morphology',
    sourceBookTitle: 'أساسيات النحو والتدبر',
  },
  {
    lang: 'en',
    word: 'eloquence',
    vocalizedText: 'eloquence',
    root: 'e- + loqui (speak)',
    pattern: 'noun / ˈel.ə.kwəns',
    meaning: '雄辩、流畅而有感染力的表达力',
    pronunciation: '/ˈel.ə.kwəns/',
    contextSentence: 'True eloquence consists in saying all that is necessary and nothing more.',
    sourceType: 'library',
    sourceBookTitle: 'Studio Rhetoric Collection',
  },
  {
    lang: 'en',
    word: 'resonance',
    vocalizedText: 'resonance',
    root: 're- + sonare (sound)',
    pattern: 'noun / ˈrez.ən.əns',
    meaning: '共鸣；声音的丰满回响或情感共鸣',
    pronunciation: '/ˈrez.ən.əns/',
    contextSentence: 'Notice how chest resonance deepens your stressed vowels.',
    sourceType: 'acoustic',
    sourceBookTitle: 'Acoustic Prosody Lab',
  },
];

class FlagshipLanguageDatabase {
  private db: DatabaseSync;

  constructor() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    try {
      this.db = new DatabaseSync(FLAGSHIP_DB_PATH);
      this.initSchema();
    } catch {
      try {
        if (fs.existsSync(FLAGSHIP_DB_PATH)) {
          fs.renameSync(FLAGSHIP_DB_PATH, `${FLAGSHIP_DB_PATH}.corrupt.${Date.now()}`);
        }
      } catch {}
      this.db = new DatabaseSync(FLAGSHIP_DB_PATH);
      this.initSchema();
    }
  }

  private initSchema() {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;

      CREATE TABLE IF NOT EXISTS flagship_profiles (
        learner_id TEXT PRIMARY KEY,
        target_lang TEXT NOT NULL DEFAULT 'ar',
        cefr_level TEXT NOT NULL DEFAULT 'B1',
        daily_goal INTEGER NOT NULL DEFAULT 10,
        streak_days INTEGER NOT NULL DEFAULT 1,
        today_completed INTEGER NOT NULL DEFAULT 0,
        last_active_day TEXT NOT NULL,
        skills_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS fsrs_cards (
        id TEXT PRIMARY KEY,
        learner_id TEXT NOT NULL,
        lang TEXT NOT NULL,
        word TEXT NOT NULL,
        vocalized_text TEXT NOT NULL,
        root TEXT NOT NULL DEFAULT '',
        pattern TEXT NOT NULL DEFAULT '',
        meaning TEXT NOT NULL DEFAULT '',
        pronunciation TEXT NOT NULL DEFAULT '',
        context_sentence TEXT NOT NULL DEFAULT '',
        source_type TEXT NOT NULL DEFAULT 'manual',
        source_book_id TEXT NOT NULL DEFAULT '',
        source_book_title TEXT NOT NULL DEFAULT '',
        fsrs_json TEXT NOT NULL,
        due_at TEXT NOT NULL,
        reps INTEGER NOT NULL DEFAULT 0,
        lapses INTEGER NOT NULL DEFAULT 0,
        state INTEGER NOT NULL DEFAULT 0,
        mastered INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_fsrs_learner_due
        ON fsrs_cards(learner_id, lang, due_at);

      CREATE TABLE IF NOT EXISTS acoustic_attempts (
        id TEXT PRIMARY KEY,
        learner_id TEXT NOT NULL,
        lang TEXT NOT NULL,
        target_text TEXT NOT NULL,
        transcript TEXT NOT NULL DEFAULT '',
        heard_nothing INTEGER NOT NULL DEFAULT 0,
        overall_score INTEGER NOT NULL,
        phonetic_clarity_score INTEGER NOT NULL,
        prosody_score INTEGER NOT NULL,
        learner_f0_avg_hz INTEGER NOT NULL DEFAULT 0,
        reference_f0_avg_hz INTEGER NOT NULL DEFAULT 0,
        learner_sps REAL NOT NULL DEFAULT 0,
        honest_notice TEXT NOT NULL DEFAULT '',
        coaching_note TEXT NOT NULL DEFAULT '',
        phoneme_issues_json TEXT NOT NULL DEFAULT '[]',
        pitch_contour_json TEXT NOT NULL DEFAULT '[]',
        reference_contour_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_acoustic_learner_time
        ON acoustic_attempts(learner_id, created_at DESC);
    `);
  }

  public getOrCreateProfile(learnerId: string): FlagshipProfile {
    const today = localDayStr();
    const row = this.db
      .prepare(`SELECT * FROM flagship_profiles WHERE learner_id = ?`)
      .get(learnerId) as any;

    if (!row) {
      const defaults: FlagshipSkillScores = {
        listening: 54,
        speaking: 52,
        reading: 58,
        writing: 49,
        vocabulary: 56,
        grammar: 51,
        pronunciation: 50,
      };
      const nowIso = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO flagship_profiles
           (learner_id, target_lang, cefr_level, daily_goal, streak_days, today_completed, last_active_day, skills_json, updated_at)
           VALUES (?, 'ar', 'B1', 10, 1, 0, ?, ?, ?)`
        )
        .run(learnerId, today, JSON.stringify(defaults), nowIso);

      return {
        learnerId,
        targetLang: 'ar',
        cefrLevel: 'B1',
        dailyGoal: 10,
        streakDays: 1,
        todayCompleted: 0,
        lastActiveDay: today,
        skills: defaults,
      };
    }

    let skills: FlagshipSkillScores;
    try {
      skills = JSON.parse(String(row.skills_json || '{}'));
    } catch {
      skills = {
        listening: 54,
        speaking: 52,
        reading: 58,
        writing: 49,
        vocabulary: 56,
        grammar: 51,
        pronunciation: 50,
      };
    }

    let todayCompleted = Number(row.today_completed || 0);
    if (String(row.last_active_day || '') !== today) {
      todayCompleted = 0;
    }

    return {
      learnerId: String(row.learner_id),
      targetLang: (row.target_lang || 'ar') as FlagshipLang,
      cefrLevel: (row.cefr_level || 'B1') as CefrLevel,
      dailyGoal: Number(row.daily_goal || 10),
      streakDays: Number(row.streak_days || 1),
      todayCompleted,
      lastActiveDay: String(row.last_active_day || today),
      skills,
    };
  }

  public updateProfile(
    learnerId: string,
    patch: { targetLang?: FlagshipLang; cefrLevel?: CefrLevel; dailyGoal?: number }
  ): FlagshipProfile {
    const current = this.getOrCreateProfile(learnerId);
    const next: FlagshipProfile = {
      ...current,
      targetLang: patch.targetLang || current.targetLang,
      cefrLevel: patch.cefrLevel || current.cefrLevel,
      dailyGoal:
        typeof patch.dailyGoal === 'number' && Number.isFinite(patch.dailyGoal)
          ? Math.max(3, Math.min(50, Math.round(patch.dailyGoal)))
          : current.dailyGoal,
    };
    this.db
      .prepare(
        `UPDATE flagship_profiles
         SET target_lang = ?, cefr_level = ?, daily_goal = ?, updated_at = ?
         WHERE learner_id = ?`
      )
      .run(next.targetLang, next.cefrLevel, next.dailyGoal, new Date().toISOString(), learnerId);
    return next;
  }

  public bumpSkill(
    learnerId: string,
    axis: keyof FlagshipSkillScores,
    delta: number,
    countAsDailyAction = true
  ): FlagshipProfile {
    const profile = this.getOrCreateProfile(learnerId);
    const today = localDayStr();
    const yesterdayDate = new Date();
    yesterdayDate.setDate(yesterdayDate.getDate() - 1);
    const yesterday = localDayStr(yesterdayDate);

    let nextStreak = profile.streakDays;
    let nextToday = profile.todayCompleted;
    if (profile.lastActiveDay !== today) {
      nextStreak = profile.lastActiveDay === yesterday ? profile.streakDays + 1 : 1;
      nextToday = 0;
    }
    if (countAsDailyAction) {
      nextToday += 1;
    }

    const updatedSkills: FlagshipSkillScores = {
      ...profile.skills,
      [axis]: Math.max(20, Math.min(99, Math.round((profile.skills[axis] || 50) + delta))),
    };

    this.db
      .prepare(
        `UPDATE flagship_profiles
         SET streak_days = ?, today_completed = ?, last_active_day = ?, skills_json = ?, updated_at = ?
         WHERE learner_id = ?`
      )
      .run(nextStreak, nextToday, today, JSON.stringify(updatedSkills), new Date().toISOString(), learnerId);

    return {
      ...profile,
      streakDays: nextStreak,
      todayCompleted: nextToday,
      lastActiveDay: today,
      skills: updatedSkills,
    };
  }

  public seedStarterCardsIfEmpty(learnerId: string) {
    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM fsrs_cards WHERE learner_id = ?`)
      .get(learnerId) as { cnt: number };
    if (Number(countRow?.cnt || 0) > 0) return;

    const now = new Date();
    const nowIso = now.toISOString();
    const insert = this.db.prepare(`
      INSERT INTO fsrs_cards
      (id, learner_id, lang, word, vocalized_text, root, pattern, meaning, pronunciation, context_sentence,
       source_type, source_book_id, source_book_title, fsrs_json, due_at, reps, lapses, state, mastered, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, 0, 0, 0, 0, ?, ?)
    `);

    for (const s of STARTER_CARDS) {
      const id = `fsrs_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const emptyState = cardToState(createEmptyCard(now));
      insert.run(
        id,
        learnerId,
        s.lang,
        s.word,
        s.vocalizedText,
        s.root,
        s.pattern,
        s.meaning,
        s.pronunciation,
        s.contextSentence,
        s.sourceType,
        s.sourceBookTitle,
        JSON.stringify(emptyState),
        emptyState.dueAt,
        nowIso,
        nowIso
      );
    }
  }

  public upsertFsrsCard(
    learnerId: string,
    input: {
      lang: FlagshipLang;
      word: string;
      vocalizedText?: string;
      root?: string;
      pattern?: string;
      meaning?: string;
      pronunciation?: string;
      contextSentence?: string;
      sourceType?: FsrsVocabCard['sourceType'];
      sourceBookId?: string;
      sourceBookTitle?: string;
    }
  ): { card: FsrsVocabCard; created: boolean } {
    const cleanWord = input.word.trim();
    const existing = this.db
      .prepare(
        `SELECT * FROM fsrs_cards WHERE learner_id = ? AND lang = ? AND lower(trim(word)) = lower(trim(?)) LIMIT 1`
      )
      .get(learnerId, input.lang, cleanWord) as any;

    const now = new Date();
    const nowIso = now.toISOString();

    if (existing) {
      const vocalized = input.vocalizedText?.trim() || String(existing.vocalized_text || cleanWord);
      const root = input.root?.trim() || String(existing.root || '');
      const pattern = input.pattern?.trim() || String(existing.pattern || '');
      const meaning = input.meaning?.trim() || String(existing.meaning || '');
      const pron = input.pronunciation?.trim() || String(existing.pronunciation || '');
      const ctx = input.contextSentence?.trim() || String(existing.context_sentence || '');
      const srcBookId = input.sourceBookId?.trim() || String(existing.source_book_id || '');
      const srcBookTitle = input.sourceBookTitle?.trim() || String(existing.source_book_title || '');
      this.db
        .prepare(
          `UPDATE fsrs_cards
           SET vocalized_text = ?, root = ?, pattern = ?, meaning = ?, pronunciation = ?,
               context_sentence = ?, source_book_id = ?, source_book_title = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(vocalized, root, pattern, meaning, pron, ctx, srcBookId, srcBookTitle, nowIso, existing.id);

      const refreshed = this.db.prepare('SELECT * FROM fsrs_cards WHERE id = ?').get(existing.id) as any;
      return { card: this.mapCardRow(refreshed, now), created: false };
    }

    const id = `fsrs_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const initialCard = createEmptyCard(now);
    const fsrsState = cardToState(initialCard);
    this.db
      .prepare(
        `INSERT INTO fsrs_cards
         (id, learner_id, lang, word, vocalized_text, root, pattern, meaning, pronunciation, context_sentence,
          source_type, source_book_id, source_book_title, fsrs_json, due_at, reps, lapses, state, mastered, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .run(
        id,
        learnerId,
        input.lang,
        cleanWord,
        (input.vocalizedText || cleanWord).trim(),
        (input.root || '').trim(),
        (input.pattern || '').trim(),
        (input.meaning || '').trim(),
        (input.pronunciation || '').trim(),
        (input.contextSentence || '').trim(),
        input.sourceType || 'manual',
        (input.sourceBookId || '').trim(),
        (input.sourceBookTitle || '').trim(),
        JSON.stringify(fsrsState),
        fsrsState.dueAt,
        0,
        0,
        fsrsState.state,
        nowIso,
        nowIso
      );

    const inserted = this.db.prepare('SELECT * FROM fsrs_cards WHERE id = ?').get(id) as any;
    return { card: this.mapCardRow(inserted, now), created: true };
  }

  public listDueAndAllCards(
    learnerId: string,
    lang?: FlagshipLang,
    limit = 40
  ): { dueCards: FsrsVocabCard[]; allCards: FsrsVocabCard[]; dueCount: number; masteredCount: number; librarySyncedCount: number } {
    this.seedStarterCardsIfEmpty(learnerId);
    const now = new Date();
    const nowIso = now.toISOString();
    const safeLimit = Math.max(1, Math.min(200, limit));

    const rows = (
      lang
        ? this.db
            .prepare(`SELECT * FROM fsrs_cards WHERE learner_id = ? AND lang = ? ORDER BY due_at ASC LIMIT ?`)
            .all(learnerId, lang, safeLimit)
        : this.db
            .prepare(`SELECT * FROM fsrs_cards WHERE learner_id = ? ORDER BY due_at ASC LIMIT ?`)
            .all(learnerId, safeLimit)
    ) as any[];

    const cards = rows.map((r) => this.mapCardRow(r, now));
    const dueCards = cards.filter((c) => c.fsrs.dueAt <= nowIso);
    const masteredCount = cards.filter((c) => c.mastered).length;
    const librarySyncedCount = cards.filter((c) => c.sourceType === 'library').length;
    return {
      dueCards,
      allCards: cards,
      dueCount: dueCards.length,
      masteredCount,
      librarySyncedCount,
    };
  }

  public reviewFsrsCard(
    learnerId: string,
    cardId: string,
    grade: FsrsGrade
  ): { card: FsrsVocabCard; nextLabel: string; profile: FlagshipProfile } | null {
    const row = this.db
      .prepare(`SELECT * FROM fsrs_cards WHERE id = ? AND learner_id = ?`)
      .get(cardId, learnerId) as any;
    if (!row) return null;

    const now = new Date();
    let currentState: FsrsCardState;
    try {
      currentState = JSON.parse(String(row.fsrs_json || '{}'));
    } catch {
      currentState = cardToState(createEmptyCard(now));
    }

    const scheduled = scheduler.repeat(stateToCard(currentState), now)[GRADE_TO_RATING[grade]];
    const nextState = cardToState(scheduled.card);
    const mastered = nextState.scheduledDays >= 7 && nextState.reps >= 2 ? 1 : 0;
    const nowIso = now.toISOString();

    this.db
      .prepare(
        `UPDATE fsrs_cards
         SET fsrs_json = ?, due_at = ?, reps = ?, lapses = ?, state = ?, mastered = ?, updated_at = ?
         WHERE id = ? AND learner_id = ?`
      )
      .run(
        JSON.stringify(nextState),
        nextState.dueAt,
        nextState.reps,
        nextState.lapses,
        nextState.state,
        mastered,
        nowIso,
        cardId,
        learnerId
      );

    const delta = grade === 'easy' ? 2 : grade === 'good' ? 1 : 0;
    const profile = this.bumpSkill(learnerId, 'vocabulary', delta, true);
    const refreshed = this.db.prepare(`SELECT * FROM fsrs_cards WHERE id = ?`).get(cardId) as any;
    return {
      card: this.mapCardRow(refreshed, now),
      nextLabel: formatIntervalLabel(nextState.dueAt, now, nextState.scheduledDays),
      profile,
    };
  }

  public deleteFsrsCard(learnerId: string, cardId: string): boolean {
    const res = this.db.prepare(`DELETE FROM fsrs_cards WHERE id = ? AND learner_id = ?`).run(cardId, learnerId);
    return Number((res as any)?.changes || 0) > 0;
  }

  public addAcousticAttempt(input: Omit<AcousticAttemptRecord, 'id' | 'createdAt'>): AcousticAttemptRecord {
    const id = `aco_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO acoustic_attempts
         (id, learner_id, lang, target_text, transcript, heard_nothing, overall_score, phonetic_clarity_score, prosody_score,
          learner_f0_avg_hz, reference_f0_avg_hz, learner_sps, honest_notice, coaching_note,
          phoneme_issues_json, pitch_contour_json, reference_contour_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.learnerId,
        input.lang,
        input.targetText,
        input.transcript,
        input.heardNothing ? 1 : 0,
        Math.round(input.overallScore),
        Math.round(input.phoneticClarityScore),
        Math.round(input.prosodyScore),
        Math.round(input.learnerF0AvgHz),
        Math.round(input.referenceF0AvgHz),
        Number(input.learnerSps || 0),
        input.honestNotice,
        input.coachingNote,
        JSON.stringify(input.phonemeIssues || []),
        JSON.stringify(input.pitchContourHz || []),
        JSON.stringify(input.referenceContourHz || []),
        createdAt
      );

    if (!input.heardNothing) {
      const delta = input.overallScore >= 82 ? 2 : input.overallScore >= 65 ? 1 : 0;
      this.bumpSkill(input.learnerId, 'pronunciation', delta, true);
    }

    return { ...input, id, createdAt };
  }

  public listAcousticAttempts(learnerId: string, lang?: FlagshipLang, limit = 15): AcousticAttemptRecord[] {
    const rows = (
      lang
        ? this.db
            .prepare(`SELECT * FROM acoustic_attempts WHERE learner_id = ? AND lang = ? ORDER BY created_at DESC LIMIT ?`)
            .all(learnerId, lang, limit)
        : this.db
            .prepare(`SELECT * FROM acoustic_attempts WHERE learner_id = ? ORDER BY created_at DESC LIMIT ?`)
            .all(learnerId, limit)
    ) as any[];
    return rows.map((r) => {
      let phonemeIssues: PhonemeIssue[] = [];
      let pitchContourHz: number[] = [];
      let referenceContourHz: number[] = [];
      try {
        phonemeIssues = JSON.parse(String(r.phoneme_issues_json || '[]'));
      } catch {}
      try {
        pitchContourHz = JSON.parse(String(r.pitch_contour_json || '[]'));
      } catch {}
      try {
        referenceContourHz = JSON.parse(String(r.reference_contour_json || '[]'));
      } catch {}
      return {
        id: String(r.id),
        learnerId: String(r.learner_id),
        lang: String(r.lang) as FlagshipLang,
        targetText: String(r.target_text),
        transcript: String(r.transcript || ''),
        heardNothing: Boolean(r.heard_nothing),
        overallScore: Number(r.overall_score || 0),
        phoneticClarityScore: Number(r.phonetic_clarity_score || 0),
        prosodyScore: Number(r.prosody_score || 0),
        learnerF0AvgHz: Number(r.learner_f0_avg_hz || 0),
        referenceF0AvgHz: Number(r.reference_f0_avg_hz || 0),
        learnerSps: Number(r.learner_sps || 0),
        honestNotice: String(r.honest_notice || ''),
        coachingNote: String(r.coaching_note || ''),
        phonemeIssues,
        pitchContourHz,
        referenceContourHz,
        createdAt: String(r.created_at),
      };
    });
  }

  private mapCardRow(r: any, now = new Date()): FsrsVocabCard {
    let state: FsrsCardState;
    try {
      state = JSON.parse(String(r.fsrs_json || '{}'));
    } catch {
      state = cardToState(createEmptyCard(now));
    }
    return {
      id: String(r.id),
      learnerId: String(r.learner_id),
      lang: String(r.lang) as FlagshipLang,
      word: String(r.word),
      vocalizedText: String(r.vocalized_text || r.word),
      root: String(r.root || ''),
      pattern: String(r.pattern || ''),
      meaning: String(r.meaning || ''),
      pronunciation: String(r.pronunciation || ''),
      contextSentence: String(r.context_sentence || ''),
      sourceType: (r.source_type || 'manual') as FsrsVocabCard['sourceType'],
      sourceBookId: String(r.source_book_id || ''),
      sourceBookTitle: String(r.source_book_title || ''),
      fsrs: state,
      retrievability: retrievabilityOfState(state, now),
      preview: previewFsrsState(state, now),
      mastered: Boolean(r.mastered),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }
}

export const flagshipDb = new FlagshipLanguageDatabase();
