/**
 * ONE LANGUAGE INTELLIGENCE · 词汇系统（vocabulary.ts）
 *
 * 收藏单词 → AI 富化（词性/释义/发音/例句/同反义词/词根/词形/搭配）→ 建卡；
 * 复习走 A 路 srs.ts 的 SM-2 调度（scheduleReview）与掌握状态判定（masteryStateOf），
 * 本模块不重复实现 SRS 算法。卡片存 lang_vocab_card，全部查询带 user_id。
 *
 * AI 富化失败时卡片照样建（收藏不能丢），enriched=false 如实标注，
 * 富化字段留空，绝不编造释义。
 */
import { Type } from '@google/genai';
import { getLangMeta, normalizeStudyLang, type SupportedStudyLang } from '../languageCoach.ts';
import { getLanguageDb, newLangId, nowIso } from './db.ts';
import { logStudyEvent } from './profile.ts';
import { scheduleReview, masteryStateOf } from './srs.ts';
import {
  fsrsFromSm2,
  isFsrsEnabled,
  newFsrsState,
  parseFsrsState,
  previewFsrs,
  scheduleFsrs,
  serializeFsrsState,
  type FsrsCardState,
  type FsrsPreview,
} from './fsrs.ts';
import { recordFsrsShadowDiff } from './fsrsShadow.ts';
import { callLanguageAiJson, invalidInput, type AiFail } from './aiJson.ts';
import { GUEST_TEMP_VOCAB_CAP, isGuestTempUserId } from '../guestTemp.ts';

export type MasteryState = 'new' | 'learning' | 'mastered' | 'forgetting' | 'error_prone' | 'stale';

export interface VocabExample {
  targetText: string;
  translit: string;
  translationZh: string;
}

export interface VocabCard {
  id: string;
  lang: SupportedStudyLang;
  word: string;
  pos: string;
  definition: string;
  pronunciation: string;
  examples: VocabExample[];
  synonyms: string[];
  antonyms: string[];
  root: string;
  forms: string[];
  collocations: string[];
  repetitions: number;
  intervalDays: number;
  easeFactor: number;
  /** ISO 时间字符串（与 lang_vocab_card.due_at 同格式） */
  dueAt: string;
  masteryState: string;
  correctCount: number;
  wrongCount: number;
  /** ISO 时间字符串，从未复习为 null */
  lastReviewedAt: string | null;
  /** ISO 时间字符串 */
  createdAt: string;
  /** 当前调度器（Round 1B）：'fsrs' | 'sm2' */
  scheduler: 'fsrs' | 'sm2';
  /** FSRS 状态（scheduler='fsrs' 时有；旧卡未迁移时为按 SM-2 转换的预览状态） */
  fsrs: FsrsCardState | null;
  /** 四档间隔预览（FSRS 开时提供，前端按钮文案用） */
  preview: FsrsPreview | null;
}

export interface SaveWordOk {
  ok: true;
  card: VocabCard;
  /** AI 富化是否成功；false 时富化字段为空（诚实标注，不编造） */
  enriched: boolean;
  /** 同词已存在时返回已有卡，不重复建 */
  existed: boolean;
}

function parseJsonArray(raw: unknown): any[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function rowToCard(row: any): VocabCard {
  return {
    id: String(row.id),
    lang: normalizeStudyLang(String(row.target_lang || 'en')),
    word: String(row.word || ''),
    pos: String(row.pos || ''),
    definition: String(row.definition || ''),
    pronunciation: String(row.pronunciation || ''),
    examples: parseJsonArray(row.examples_json).map((e: any) => ({
      targetText: String(e?.targetText || ''),
      translit: String(e?.translit || ''),
      translationZh: String(e?.translationZh || ''),
    })),
    synonyms: parseJsonArray(row.synonyms_json).map((s: any) => String(s)),
    antonyms: parseJsonArray(row.antonyms_json).map((s: any) => String(s)),
    root: String(row.root || ''),
    forms: parseJsonArray(row.forms_json).map((s: any) => String(s)),
    collocations: parseJsonArray(row.collocations_json).map((s: any) => String(s)),
    repetitions: Number(row.repetitions) || 0,
    intervalDays: Number(row.interval_days) || 0,
    easeFactor: Number(row.ease_factor) || 2.5,
    dueAt: String(row.due_at || ''),
    masteryState: String(row.mastery_state || 'new'),
    correctCount: Number(row.correct_count) || 0,
    wrongCount: Number(row.wrong_count) || 0,
    lastReviewedAt: row.last_reviewed_at == null ? null : String(row.last_reviewed_at),
    createdAt: String(row.created_at || ''),
    scheduler: String(row.scheduler || 'sm2') === 'fsrs' ? 'fsrs' : 'sm2',
    fsrs: parseFsrsState(row.fsrs_json),
    preview: null,
  };
}

/**
 * 给卡片补 FSRS 预览（四档间隔标签）：已迁移的用落库状态，未迁移的按 SM-2
 * 状态临时转换出预览（不落库，首次复习时才真正迁移）。FSRS 关时不补。
 */
function withFsrsPreview(card: VocabCard, now: Date = new Date()): VocabCard {
  if (!isFsrsEnabled()) return card;
  try {
    const state =
      card.fsrs ??
      fsrsFromSm2(
        {
          repetitions: card.repetitions,
          intervalDays: card.intervalDays,
          easeFactor: card.easeFactor,
          dueAt: card.dueAt,
          lastReviewedAt: card.lastReviewedAt,
          wrongCount: card.wrongCount,
        },
        now,
      );
    return { ...card, fsrs: state, preview: previewFsrs(state, now) };
  } catch {
    return card;
  }
}

async function safeProfileWrite(fn: () => unknown): Promise<void> {
  try {
    await fn();
  } catch (err) {
    console.warn('[LanguageIntel:vocabulary] profile write failed:', String((err as any)?.message || err).slice(0, 180));
  }
}

interface Enrichment {
  pos: string;
  definition: string;
  pronunciation: string;
  examples: VocabExample[];
  synonyms: string[];
  antonyms: string[];
  root: string;
  forms: string[];
  collocations: string[];
}

const EMPTY_ENRICHMENT: Enrichment = {
  pos: '',
  definition: '',
  pronunciation: '',
  examples: [],
  synonyms: [],
  antonyms: [],
  root: '',
  forms: [],
  collocations: [],
};

/** AI 富化一个词；失败返回 null（调用方建空卡并标 enriched=false） */
async function enrichWord(lang: SupportedStudyLang, word: string, context?: string): Promise<Enrichment | null> {
  const meta = getLangMeta(lang);
  const systemInstruction = `You are ONE AI, a ${meta.nameEn} (${meta.nameZh}) dictionary editor for Chinese-speaking learners. Enrich the given word with accurate lexicographic data. For Arabic, include the triliteral root and main derived forms; label any dialect-only meaning explicitly. Give exactly 2 example sentences.`;
  const schema = {
    type: Type.OBJECT,
    properties: {
      pos: { type: Type.STRING, description: 'Part of speech in Chinese, e.g. 名词/动词/形容词' },
      definition: { type: Type.STRING, description: 'Definition in Chinese' },
      pronunciation: { type: Type.STRING, description: 'Pronunciation: romanization lowercase with ā ī ū for Arabic; IPA for English' },
      examples: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            targetText: { type: Type.STRING },
            translit: { type: Type.STRING },
            translationZh: { type: Type.STRING },
          },
          required: ['targetText', 'translit', 'translationZh'],
        },
      },
      synonyms: { type: Type.ARRAY, items: { type: Type.STRING } },
      antonyms: { type: Type.ARRAY, items: { type: Type.STRING } },
      root: { type: Type.STRING, description: 'Word root (Arabic triliteral root with hyphens, e.g. ك-ت-ب); empty if not applicable' },
      forms: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Main word forms (plural, verb forms, derived words)' },
      collocations: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Common collocations' },
    },
    required: ['pos', 'definition', 'pronunciation', 'examples', 'synonyms', 'antonyms', 'root', 'forms', 'collocations'],
  };
  const result = await callLanguageAiJson<any>({
    systemInstruction,
    prompt: `Word (${meta.nameEn}): ${word}${context ? `\nContext sentence: ${String(context).slice(0, 400)}` : ''}`,
    responseSchema: schema,
    timeoutMs: 20000,
    maxTokens: 1400,
  });
  if (!result || !String(result.definition || '').trim()) return null;
  return {
    pos: String(result.pos || '').trim(),
    definition: String(result.definition).trim(),
    pronunciation: String(result.pronunciation || '').trim(),
    examples: Array.isArray(result.examples)
      ? result.examples
          .map((e: any) => ({
            targetText: String(e?.targetText || '').trim(),
            translit: String(e?.translit || '').trim(),
            translationZh: String(e?.translationZh || '').trim(),
          }))
          .filter((e: any) => e.targetText && e.translationZh)
          .slice(0, 3)
      : [],
    synonyms: Array.isArray(result.synonyms) ? result.synonyms.map((s: any) => String(s).trim()).filter(Boolean).slice(0, 6) : [],
    antonyms: Array.isArray(result.antonyms) ? result.antonyms.map((s: any) => String(s).trim()).filter(Boolean).slice(0, 6) : [],
    root: String(result.root || '').trim(),
    forms: Array.isArray(result.forms) ? result.forms.map((s: any) => String(s).trim()).filter(Boolean).slice(0, 8) : [],
    collocations: Array.isArray(result.collocations) ? result.collocations.map((s: any) => String(s).trim()).filter(Boolean).slice(0, 8) : [],
  };
}

/**
 * 收藏一个词：AI 富化后建卡（SRS 初始状态：repetitions=0、interval=0、ease=2.5、立即到期、new）。
 * 同账号同语言同词已存在时直接返回已有卡（existed=true），不重复建。
 */
export async function saveWord(
  userId: string,
  lang: string,
  word: string,
  opts?: {
    context?: string;
    /** 调用方自带释义（旧闪卡迁移/手动建卡用）：有则直接落库，不走 AI 富化，不丢用户原有释义 */
    definition?: string;
    pronunciation?: string;
    example?: string;
  }
): Promise<SaveWordOk | AiFail> {
  const targetLang = normalizeStudyLang(lang);
  const cleanWord = String(word || '').trim().slice(0, 120);
  if (!userId) return invalidInput('未登录，不能收藏单词。');
  if (!cleanWord) return invalidInput('单词不能为空。');

  const db = getLanguageDb();
  const existing = db
    .prepare('SELECT * FROM lang_vocab_card WHERE user_id = ? AND target_lang = ? AND word = ?')
    .get(userId, targetLang, cleanWord) as any;
  if (existing) {
    return { ok: true, card: rowToCard(existing), enriched: Boolean(existing.definition), existed: true };
  }

  // 游客临时生词本上限（2026-12-13）：超限明说，不静默丢。
  if (isGuestTempUserId(userId)) {
    const countRow = db
      .prepare('SELECT COUNT(*) AS c FROM lang_vocab_card WHERE user_id = ?')
      .get(userId) as { c: number };
    if (Number(countRow?.c) >= GUEST_TEMP_VOCAB_CAP) {
      return invalidInput(`游客临时生词本最多存 ${GUEST_TEMP_VOCAB_CAP} 个词，已满；登录后可永久保存更多。`);
    }
  }

  const providedDefinition = String(opts?.definition || '').trim().slice(0, 1000);
  const enrichment = providedDefinition
    ? {
        ...EMPTY_ENRICHMENT,
        definition: providedDefinition,
        pronunciation: String(opts?.pronunciation || '').trim().slice(0, 200),
        examples: opts?.example?.trim()
          ? [{ targetText: String(opts.example).trim().slice(0, 500), translit: '', translationZh: '' }]
          : [],
      }
    : await enrichWord(targetLang, cleanWord, opts?.context);
  const data = enrichment ?? EMPTY_ENRICHMENT;
  const now = nowIso();
  const cardId = newLangId('voc');
  db.prepare(
    `INSERT INTO lang_vocab_card
     (id, user_id, target_lang, word, pos, definition, pronunciation, examples_json, synonyms_json, antonyms_json, root, forms_json, collocations_json,
      repetitions, interval_days, ease_factor, due_at, mastery_state, correct_count, wrong_count, last_reviewed_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 2.5, ?, 'new', 0, 0, NULL, ?)`
  ).run(
    cardId,
    userId,
    targetLang,
    cleanWord,
    data.pos,
    data.definition,
    data.pronunciation,
    JSON.stringify(data.examples),
    JSON.stringify(data.synonyms),
    JSON.stringify(data.antonyms),
    data.root,
    JSON.stringify(data.forms),
    JSON.stringify(data.collocations),
    now,
    now
  );

  // Round 1B：FSRS 开时新卡直接落 FSRS 初始状态（旧列保持 SM-2 初始值，双写可回滚）
  if (isFsrsEnabled()) {
    try {
      db.prepare("UPDATE lang_vocab_card SET fsrs_json = ?, scheduler = 'fsrs' WHERE id = ? AND user_id = ?").run(
        serializeFsrsState(newFsrsState(new Date(now))),
        cardId,
        userId,
      );
    } catch (err) {
      console.warn('[LanguageIntel:vocabulary] fsrs init failed:', String((err as any)?.message || err).slice(0, 180));
    }
  }

  const row = db.prepare('SELECT * FROM lang_vocab_card WHERE id = ? AND user_id = ?').get(cardId, userId) as any;
  // 游客临时生词不进正式学习档案（2026-12-13）
  if (!isGuestTempUserId(userId)) await safeProfileWrite(() =>
    logStudyEvent({
      userId,
      targetLang,
      kind: 'vocab_save',
      refId: cardId,
      summary: enrichment ? `收藏单词：${cleanWord}` : `收藏单词（富化未成功，待补）：${cleanWord}`,
    })
  );
  return { ok: true, card: withFsrsPreview(rowToCard(row)), enriched: Boolean(enrichment), existed: false };
}

/** 今日待复习卡（due_at <= 现在，按到期时间升序，带 user_id 隔离） */
export function getDueCards(userId: string, lang?: string, limit = 50): VocabCard[] {
  const cap = Math.max(1, Math.min(200, Math.round(Number(limit) || 50)));
  const now = nowIso();
  const db = getLanguageDb();
  const rows = (
    lang
      ? db
          .prepare('SELECT * FROM lang_vocab_card WHERE user_id = ? AND target_lang = ? AND due_at <= ? ORDER BY due_at ASC LIMIT ?')
          .all(userId, normalizeStudyLang(lang), now, cap)
      : db.prepare('SELECT * FROM lang_vocab_card WHERE user_id = ? AND due_at <= ? ORDER BY due_at ASC LIMIT ?').all(userId, now, cap)
  ) as any[];
  const nowDate = new Date(now);
  return rows.map((r) => withFsrsPreview(rowToCard(r), nowDate));
}

/**
 * 复习一张卡：quality 为 SM-2 质量分 0–5（>=3 算答对）。
 * 调度走 srs.scheduleReview，掌握状态走 srs.masteryStateOf（A 路契约，不重复实现）。
 * 时间一律 ISO 字符串（与 lang_vocab_card 各时间列同格式）。
 */
/** 删除一张卡（带 user_id 隔离；不存在或不属于本人返回 false） */
export function deleteCard(userId: string, cardId: string): boolean {
  if (!userId || !cardId) return false;
  const db = getLanguageDb();
  const res = db.prepare('DELETE FROM lang_vocab_card WHERE id = ? AND user_id = ?').run(cardId, userId);
  return Number(res.changes) > 0;
}

export async function reviewCard(
  userId: string,
  cardId: string,
  quality: number
): Promise<{ ok: true; card: VocabCard } | AiFail> {
  if (!userId) return invalidInput('未登录，不能复习单词卡。');
  const q = Math.max(0, Math.min(5, Math.round(Number(quality) || 0)));
  const db = getLanguageDb();
  const row = db.prepare('SELECT * FROM lang_vocab_card WHERE id = ? AND user_id = ?').get(String(cardId || ''), userId) as any;
  if (!row) return invalidInput('单词卡不存在或不属于当前账号。');
  const card = rowToCard(row);
  const nowDate = new Date();

  // Round 1B：FSRS 开时走 ts-fsrs 调度（旧卡先按 SM-2 状态近似迁移，保留 due_at）；
  // SM-2 列同步写回（repetitions/interval_days 取 FSRS 结果，ease_factor 不动），
  // env ONE_FSRS_SCHEDULER=0 时整体回滚到下面的 SM-2 路径，数据不丢。
  let fsrsState: FsrsCardState | null = null;
  let scheduled: ReturnType<typeof scheduleReview>;
  if (isFsrsEnabled()) {
    try {
      const current =
        card.fsrs ??
        fsrsFromSm2(
          {
            repetitions: card.repetitions,
            intervalDays: card.intervalDays,
            easeFactor: card.easeFactor,
            dueAt: card.dueAt || nowDate.toISOString(),
            lastReviewedAt: card.lastReviewedAt,
            wrongCount: card.wrongCount,
          },
          nowDate,
        );
      const r = scheduleFsrs(current, q, nowDate);
      fsrsState = r.state;
      scheduled = {
        repetitions: r.state.reps,
        intervalDays: r.intervalDays,
        easeFactor: card.easeFactor,
        dueAt: r.dueAt,
        lastReviewedAt: r.lastReviewedAt,
        correct: r.correct,
      };
    } catch (err) {
      console.warn('[LanguageIntel:vocabulary] scheduleFsrs failed, fallback SM-2:', String((err as any)?.message || err).slice(0, 180));
      fsrsState = null;
      scheduled = scheduleReview(
        {
          repetitions: card.repetitions,
          intervalDays: card.intervalDays,
          easeFactor: card.easeFactor,
          dueAt: card.dueAt || nowDate.toISOString(),
        },
        q,
        nowDate
      );
    }
  } else {
    try {
      scheduled = scheduleReview(
        {
          repetitions: card.repetitions,
          intervalDays: card.intervalDays,
          easeFactor: card.easeFactor,
          dueAt: card.dueAt || nowDate.toISOString(),
        },
        q,
        nowDate
      );
    } catch (err) {
      console.warn('[LanguageIntel:vocabulary] scheduleReview failed:', String((err as any)?.message || err).slice(0, 180));
      return { ok: false, reason: 'srs_unavailable', messageZh: '复习调度暂时不可用，本次复习没有保存，请稍后再试。' };
    }
  }

  const correctCount = card.correctCount + (scheduled.correct ? 1 : 0);
  const wrongCount = card.wrongCount + (scheduled.correct ? 0 : 1);

  let masteryState = card.masteryState;
  try {
    const state = masteryStateOf(
      {
        repetitions: scheduled.repetitions,
        intervalDays: scheduled.intervalDays,
        easeFactor: scheduled.easeFactor,
        dueAt: scheduled.dueAt,
        correctCount,
        wrongCount,
        lastReviewedAt: scheduled.lastReviewedAt,
        createdAt: card.createdAt || scheduled.lastReviewedAt,
      },
      nowDate
    );
    if (typeof state === 'string' && state.trim()) masteryState = state.trim();
  } catch (err) {
    console.warn('[LanguageIntel:vocabulary] masteryStateOf failed:', String((err as any)?.message || err).slice(0, 180));
  }

  if (fsrsState) {
    db.prepare(
      `UPDATE lang_vocab_card
       SET repetitions = ?, interval_days = ?, ease_factor = ?, due_at = ?, mastery_state = ?,
           correct_count = ?, wrong_count = ?, last_reviewed_at = ?, fsrs_json = ?, scheduler = 'fsrs'
       WHERE id = ? AND user_id = ?`
    ).run(
      scheduled.repetitions,
      scheduled.intervalDays,
      scheduled.easeFactor,
      scheduled.dueAt,
      masteryState,
      correctCount,
      wrongCount,
      scheduled.lastReviewedAt,
      serializeFsrsState(fsrsState),
      card.id,
      userId
    );
  } else {
    db.prepare(
      `UPDATE lang_vocab_card
       SET repetitions = ?, interval_days = ?, ease_factor = ?, due_at = ?, mastery_state = ?,
           correct_count = ?, wrong_count = ?, last_reviewed_at = ?
       WHERE id = ? AND user_id = ?`
    ).run(
      scheduled.repetitions,
      scheduled.intervalDays,
      scheduled.easeFactor,
      scheduled.dueAt,
      masteryState,
      correctCount,
      wrongCount,
      scheduled.lastReviewedAt,
      card.id,
      userId
    );
  }

  const updated = db.prepare('SELECT * FROM lang_vocab_card WHERE id = ? AND user_id = ?').get(card.id, userId) as any;
  // FSRS 影子调度：用复习前状态同时算 SM-2/FSRS 差异记日志+指标，
  // 结果不写回任何排期列，用户看到的顺序零变化；异常内部吞掉。
  recordFsrsShadowDiff({
    kind: 'vocab',
    authoritative: fsrsState ? 'fsrs' : 'sm2',
    sm2: {
      repetitions: card.repetitions,
      intervalDays: card.intervalDays,
      easeFactor: card.easeFactor,
      dueAt: card.dueAt || nowDate.toISOString(),
    },
    fsrs:
      card.fsrs ??
      fsrsFromSm2(
        {
          repetitions: card.repetitions,
          intervalDays: card.intervalDays,
          easeFactor: card.easeFactor,
          dueAt: card.dueAt || nowDate.toISOString(),
          lastReviewedAt: card.lastReviewedAt,
          wrongCount: card.wrongCount,
        },
        nowDate,
      ),
    quality: q,
    now: nowDate,
  });
  // 游客临时生词不进正式学习档案（2026-12-13）
  if (!isGuestTempUserId(userId)) await safeProfileWrite(() =>
    logStudyEvent({
      userId,
      targetLang: card.lang,
      kind: 'vocab_review',
      refId: card.id,
      summary: `复习单词：${card.word}（质量 ${q}，状态 ${masteryState}，下次 ${scheduled.intervalDays} 天后）`,
    })
  );
  return { ok: true, card: withFsrsPreview(rowToCard(updated), nowDate) };
}

export interface VocabularyStats {
  ok: true;
  total: number;
  dueNow: number;
  byState: Record<MasteryState, number>;
}

/** 词汇统计：总数、当前到期数、各掌握状态计数（带 user_id 隔离） */
export function vocabularyStats(userId: string, lang?: string): VocabularyStats {
  const db = getLanguageDb();
  const now = nowIso();
  const where = lang ? 'user_id = ? AND target_lang = ?' : 'user_id = ?';
  const params = lang ? [userId, normalizeStudyLang(lang)] : [userId];
  const totalRow = db.prepare(`SELECT COUNT(*) AS c FROM lang_vocab_card WHERE ${where}`).get(...params) as { c: number };
  const dueRow = db
    .prepare(`SELECT COUNT(*) AS c FROM lang_vocab_card WHERE ${where} AND due_at <= ?`)
    .get(...params, now) as { c: number };
  const stateRows = db
    .prepare(`SELECT mastery_state, COUNT(*) AS c FROM lang_vocab_card WHERE ${where} GROUP BY mastery_state`)
    .all(...params) as Array<{ mastery_state: string; c: number }>;
  const byState: Record<MasteryState, number> = {
    new: 0,
    learning: 0,
    mastered: 0,
    forgetting: 0,
    error_prone: 0,
    stale: 0,
  };
  for (const r of stateRows) {
    const key = String(r.mastery_state || '') as MasteryState;
    if (key in byState) byState[key] = Number(r.c) || 0;
  }
  return { ok: true, total: Number(totalRow?.c) || 0, dueNow: Number(dueRow?.c) || 0, byState };
}

/** getDueCards 的别名（路由层按 listDueCards 名字查找时兼容） */
export const listDueCards = getDueCards;

/** 卡片列表（可按掌握状态过滤，带 user_id 隔离） */
export function listCards(userId: string, lang?: string, state?: string, limit = 100): VocabCard[] {
  const cap = Math.max(1, Math.min(300, Math.round(Number(limit) || 100)));
  const db = getLanguageDb();
  const clauses = ['user_id = ?'];
  const params: any[] = [userId];
  if (lang) {
    clauses.push('target_lang = ?');
    params.push(normalizeStudyLang(lang));
  }
  if (state) {
    clauses.push('mastery_state = ?');
    params.push(String(state));
  }
  const rows = db
    .prepare(`SELECT * FROM lang_vocab_card WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT ?`)
    .all(...params, cap) as any[];
  return rows.map(rowToCard);
}

/** 游客临时生词本 3 天清空（2026-12-13）：只删 guesttemp: 前缀且 3 天未复习/未新建的卡，真删。 */
export function purgeExpiredGuestVocab(cutoffIso: string): number {
  const db = getLanguageDb();
  const res = db
    .prepare(
      `DELETE FROM lang_vocab_card
       WHERE user_id LIKE 'guesttemp:%'
         AND COALESCE(last_reviewed_at, created_at) < ?`,
    )
    .run(cutoffIso);
  return Number(res.changes) || 0;
}
