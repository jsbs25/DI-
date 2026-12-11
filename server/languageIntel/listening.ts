/**
 * ONE LANGUAGE INTELLIGENCE · 听力训练（listening.ts）
 *
 * 分级听力材料生成（AI，失败降级内置小题库并如实标 source='builtin'）、
 * 听写逐句比对评分与错误分析、材料列表。
 * 听写比对口径复用 languageExam.normalizeAnswerText 的归一化思路
 * （去标音符号、统一字母变体、去标点），再做词级命中统计。
 * 材料存 lang_listening_material，听写结果存 lang_listening_session。
 */
import { Type } from '@google/genai';
import { getLangMeta, normalizeStudyLang, type SupportedStudyLang } from '../languageCoach.ts';
import { getLanguageDb, newLangId, nowIso } from './db.ts';
import { isGuestSubject, logStudyEvent, updateSkillScores } from './profile.ts';
import { callLanguageAiJson, invalidInput, type AiFail } from './aiJson.ts';

/* 游客听力材料暂存（内存 Map，3 小时过期；游客不写库，听写评分从这里取材料）。 */
const guestMaterials = new Map<string, { material: ListeningMaterial; createdAt: number }>();
function pruneGuestMaterials(): void {
  const cutoff = Date.now() - 3 * 60 * 60 * 1000;
  for (const [id, entry] of guestMaterials) {
    if (entry.createdAt < cutoff) guestMaterials.delete(id);
  }
  if (guestMaterials.size > 500) {
    const sorted = [...guestMaterials.entries()].sort((a, b) => a[1].createdAt - b[1].createdAt);
    for (const [id] of sorted.slice(0, guestMaterials.size - 500)) guestMaterials.delete(id);
  }
}

export type ListeningKind = 'words' | 'sentences' | 'dialogue' | 'short_passage' | 'news' | 'academic';
export type ListeningLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1';

export interface ListeningSentence {
  text: string;
  translit: string;
  translationZh: string;
}

export interface ListeningMaterial {
  id: string;
  lang: SupportedStudyLang;
  level: string;
  kind: string;
  title: string;
  sentences: ListeningSentence[];
  /** ai=AI 生成；builtin=内置降级；library=图书馆原文转化落库（libraryBridge） */
  source: 'ai' | 'builtin' | 'library';
  /** ISO 时间字符串（与 lang_listening_material.created_at 同格式） */
  createdAt: string;
}

export interface GenerateListeningOk {
  ok: true;
  material: ListeningMaterial;
}

export interface DictationSentenceResult {
  index: number;
  targetText: string;
  userAnswer: string;
  exact: boolean;
  /** 本句得分 0–100（词级命中比例） */
  score: number;
  missingWords: string[];
  extraWords: string[];
}

export interface ScoreDictationOk {
  ok: true;
  sessionId: string;
  materialId: string;
  lang: SupportedStudyLang;
  /** 总分 0–100（各句平均） */
  score: number;
  perSentence: DictationSentenceResult[];
  errorsSummaryZh: string;
}

const VALID_KINDS = new Set(['words', 'sentences', 'dialogue', 'short_passage', 'news', 'academic']);
const VALID_LEVELS = new Set(['A1', 'A2', 'B1', 'B2', 'C1']);
const ARABIC_RE = /[\u0600-\u06FF]/;

/** 内置降级材料（原创简单句，AI 不可用时保证听力训练能开；source 如实标 builtin） */
const BUILTIN_MATERIALS: Record<string, { title: string; sentences: ListeningSentence[] }> = {
  ar: {
    title: '内置听力：日常短句',
    sentences: [
      { text: 'أنا طالبٌ في الجامعةِ.', translit: 'anā ṭālibun fī al-jāmiʿati', translationZh: '我是大学的学生。' },
      { text: 'أذهبُ إلى المكتبةِ في الصباحِ.', translit: 'adhhabu ilā al-maktabati fī aṣ-ṣabāḥi', translationZh: '我早上去图书馆。' },
      { text: 'الجوُّ اليومَ جميلٌ.', translit: 'al-jawwu al-yawma jamīlun', translationZh: '今天天气很好。' },
      { text: 'أحبُّ القهوةَ العربيةَ.', translit: 'uḥibbu al-qahwata al-ʿarabiyyata', translationZh: '我喜欢阿拉伯咖啡。' },
      { text: 'أدرسُ اللغةَ العربيةَ كلَّ يومٍ.', translit: 'adrusu al-lughata al-ʿarabiyyata kulla yawmin', translationZh: '我每天学阿拉伯语。' },
      { text: 'شكرًا جزيلًا على مساعدتِكَ.', translit: 'shukran jazīlan ʿalā musāʿadatika', translationZh: '非常感谢你的帮助。' },
    ],
  },
  en: {
    title: 'Built-in Listening: Daily Sentences',
    sentences: [
      { text: 'I study at the university every day.', translit: '/aɪ ˈstʌdi æt ðə ˌjuːnɪˈvɜːsəti ˈevri deɪ/', translationZh: '我每天在大学学习。' },
      { text: 'Could I have a cup of coffee, please?', translit: '/kʊd aɪ hæv ə kʌp əv ˈkɒfi pliːz/', translationZh: '请给我一杯咖啡好吗？' },
      { text: 'The weather is beautiful today.', translit: '/ðə ˈweðər ɪz ˈbjuːtɪfəl təˈdeɪ/', translationZh: '今天天气很好。' },
      { text: 'I would like to visit the library tomorrow.', translit: '/aɪ wʊd laɪk tə ˈvɪzɪt ðə ˈlaɪbrəri təˈmɒrəʊ/', translationZh: '我想明天去图书馆。' },
      { text: 'Thank you very much for your help.', translit: '/θæŋk juː ˈveri mʌtʃ fɔː jɔː help/', translationZh: '非常感谢你的帮助。' },
      { text: 'What time does the lesson start?', translit: '/wɒt taɪm dʌz ðə ˈlesən stɑːt/', translationZh: '课程几点开始？' },
    ],
  },
};

/** 听写归一化：与 languageExam.normalizeAnswerText 同口径（去标音、统一变体字母、去标点、小写） */
export function normalizeDictationText(text: string): string {
  return String(text || '')
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[إأآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[.,，。、؟?!！:：;；"“”'‘’()（）]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function wordsOf(text: string): string[] {
  return normalizeDictationText(text).split(' ').filter(Boolean);
}

function normalizeArabicSpacing(text: string): string {
  return String(text || '')
    .replace(/\u0640/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 校验 AI 生成的听力句子可用：非空、阿拉伯语须含阿文字母且不能整段粘连无空格 */
function validateSentences(raw: any, lang: SupportedStudyLang): ListeningSentence[] {
  if (!Array.isArray(raw)) return [];
  const out: ListeningSentence[] = [];
  for (const s of raw) {
    const text = normalizeArabicSpacing(String(s?.text || ''));
    const translit = String(s?.translit || '').trim();
    const translationZh = String(s?.translationZh || '').trim();
    if (!text || !translationZh) continue;
    if (lang === 'ar') {
      if (!ARABIC_RE.test(text)) continue;
      if (text.length > 12 && !text.includes(' ')) continue;
    }
    out.push({ text, translit, translationZh });
  }
  return out.slice(0, 12);
}

async function safeProfileWrite(fn: () => unknown): Promise<void> {
  try {
    await fn();
  } catch (err) {
    console.warn('[LanguageIntel:listening] profile write failed:', String((err as any)?.message || err).slice(0, 180));
  }
}

function insertMaterial(
  userId: string,
  lang: SupportedStudyLang,
  level: string,
  kind: string,
  title: string,
  sentences: ListeningSentence[],
  source: 'ai' | 'builtin' | 'library'
): ListeningMaterial {
  const material: ListeningMaterial = {
    id: newLangId('lis'),
    lang,
    level,
    kind,
    title,
    sentences,
    source,
    createdAt: nowIso(),
  };
  // 2026-12-11 AI 全开放：游客不写库，只返回材料对象，不 INSERT。
  if (isGuestSubject(userId)) return material;
  const db = getLanguageDb();
  db.prepare(
    `INSERT INTO lang_listening_material (id, user_id, target_lang, level, kind, title, sentences_json, source, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(material.id, userId, lang, level, kind, title, JSON.stringify(sentences), source, material.createdAt);
  return material;
}

/**
 * 把现成句子落成听力材料（图书馆桥 libraryBridge 用，审查 #28）：
 * 句子来自书中原文，没有转写/译文时如实留空，不编造。
 * 返回落库材料（含 id）；无有效句子或未登录返回 null，调用方据此如实标 persisted=false。
 */
export function saveListeningMaterial(input: {
  userId: string;
  lang: string;
  level?: string;
  kind?: string;
  title: string;
  sentences: string[];
  source?: string;
}): ListeningMaterial | null {
  const userId = String(input.userId || '').trim();
  // 2026-12-11 AI 全开放：游客不写库，返回 null（调用方如实标 persisted=false）。
  if (!userId || isGuestSubject(userId)) return null;
  const clean = (Array.isArray(input.sentences) ? input.sentences : [])
    .map((s) => String(s || '').trim())
    .filter((s) => s.length >= 2)
    .slice(0, 50);
  if (!userId || clean.length === 0) return null;
  const lang = normalizeStudyLang(input.lang);
  const level = VALID_LEVELS.has(String(input.level || '').toUpperCase()) ? String(input.level).toUpperCase() : 'A2';
  const kind = String(input.kind || 'sentences').trim().slice(0, 40) || 'sentences';
  const title = String(input.title || '听力材料').trim().slice(0, 200) || '听力材料';
  const sentences: ListeningSentence[] = clean.map((text) => ({ text, translit: '', translationZh: '' }));
  return insertMaterial(userId, lang, level, kind, title, sentences, 'library');
}

/**
 * 生成一份分级听力材料并落库。
 * AI 生成失败时降级内置材料（仅 ar/en 有内置），source 如实标 'builtin'；
 * 其他语言 AI 失败则诚实返回 ai_unavailable，不编造材料。
 */
export async function generateListeningMaterial(
  userId: string,
  lang: string,
  level: string,
  kind: string
): Promise<GenerateListeningOk | AiFail> {
  const targetLang = normalizeStudyLang(lang);
  const cleanLevel = VALID_LEVELS.has(String(level || '').toUpperCase()) ? String(level).toUpperCase() : 'A2';
  const cleanKind = VALID_KINDS.has(String(kind || '')) ? String(kind) : 'sentences';
  if (!userId) return invalidInput('未登录，不能生成听力材料。');

  const meta = getLangMeta(targetLang);
  const sentenceCount = cleanKind === 'words' ? 8 : cleanKind === 'dialogue' ? 8 : 6;
  const systemInstruction = `You are ONE AI, a ${meta.nameEn} (${meta.nameZh}) listening-material creator. Create original graded listening material at ONE internal level ${cleanLevel} (A1 easiest to C1 hardest; internal reference grading, not an official exam). Kind: ${cleanKind}. Create exactly ${sentenceCount} items. For "dialogue", alternate two speakers naturally. For "news"/"academic", use formal register. Keep vocabulary within the level.`;

  const schema = {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING, description: 'Short title in Chinese' },
      sentences: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            text: { type: Type.STRING, description: 'Sentence in target language, standard form, words separated by spaces' },
            translit: { type: Type.STRING, description: 'Romanization: lowercase, ā ī ū; IPA for English' },
            translationZh: { type: Type.STRING, description: 'Chinese translation' },
          },
          required: ['text', 'translit', 'translationZh'],
        },
      },
    },
    required: ['title', 'sentences'],
  };

  const result = await callLanguageAiJson<any>({
    systemInstruction,
    prompt: `Create ${cleanKind} listening material in ${meta.nameEn} at level ${cleanLevel}.`,
    responseSchema: schema,
    timeoutMs: 30000,
    maxTokens: 2000,
  });
  const sentences = validateSentences(result?.sentences, targetLang);

  if (sentences.length >= 3) {
    const material = insertMaterial(userId, targetLang, cleanLevel, cleanKind, String(result.title || '听力材料').trim(), sentences, 'ai');
    // 2026-12-11 AI 全开放：游客材料放内存（供听写评分取用），不写库。
    if (isGuestSubject(userId)) {
      pruneGuestMaterials();
      guestMaterials.set(material.id, { material, createdAt: Date.now() });
    }
    await safeProfileWrite(() =>
      logStudyEvent({ userId, targetLang, kind: 'listening_generate', refId: material.id, summary: `生成听力材料：${material.title}（${cleanLevel}，${sentences.length} 句）` })
    );
    return { ok: true, material };
  }

  // AI 失败降级：内置材料（如实标注来源），保证听力训练能开
  const builtin = BUILTIN_MATERIALS[targetLang];
  if (builtin) {
    const material = insertMaterial(userId, targetLang, cleanLevel, cleanKind, builtin.title, builtin.sentences, 'builtin');
    if (isGuestSubject(userId)) {
      pruneGuestMaterials();
      guestMaterials.set(material.id, { material, createdAt: Date.now() });
    }
    await safeProfileWrite(() =>
      logStudyEvent({ userId, targetLang, kind: 'listening_generate', refId: material.id, summary: `生成听力材料（内置降级）：${material.title}` })
    );
    return { ok: true, material };
  }
  return { ok: false, reason: 'ai_unavailable', messageZh: 'ONE AI 这会儿有点忙，听力材料没生成出来，你再点一次试试。' };
}

/** 读取一份材料（带 user_id 隔离，读不到返回 null） */
export function getMaterial(userId: string, materialId: string): ListeningMaterial | null {
  const db = getLanguageDb();
  const row = db
    .prepare('SELECT * FROM lang_listening_material WHERE id = ? AND user_id = ?')
    .get(materialId, userId) as any;
  if (!row) return null;
  let sentences: ListeningSentence[] = [];
  try {
    sentences = JSON.parse(String(row.sentences_json || '[]'));
  } catch {
    sentences = [];
  }
  return {
    id: String(row.id),
    lang: normalizeStudyLang(String(row.target_lang || 'en')),
    level: String(row.level || ''),
    kind: String(row.kind || ''),
    title: String(row.title || ''),
    sentences: Array.isArray(sentences) ? sentences : [],
    source: row.source === 'builtin' ? 'builtin' : row.source === 'library' ? 'library' : 'ai',
    createdAt: String(row.created_at || ''),
  };
}

/** 材料列表（带 user_id 隔离，可按语言过滤） */
export function listMaterials(userId: string, lang?: string, limit = 30): ListeningMaterial[] {
  const cap = Math.max(1, Math.min(100, Math.round(Number(limit) || 30)));
  const db = getLanguageDb();
  const rows = (
    lang
      ? db
          .prepare('SELECT * FROM lang_listening_material WHERE user_id = ? AND target_lang = ? ORDER BY created_at DESC LIMIT ?')
          .all(userId, normalizeStudyLang(lang), cap)
      : db.prepare('SELECT * FROM lang_listening_material WHERE user_id = ? ORDER BY created_at DESC LIMIT ?').all(userId, cap)
  ) as any[];
  return rows.map((row) => {
    let sentences: ListeningSentence[] = [];
    try {
      sentences = JSON.parse(String(row.sentences_json || '[]'));
    } catch {
      sentences = [];
    }
    return {
      id: String(row.id),
      lang: normalizeStudyLang(String(row.target_lang || 'en')),
      level: String(row.level || ''),
      kind: String(row.kind || ''),
      title: String(row.title || ''),
      sentences: Array.isArray(sentences) ? sentences : [],
      source: row.source === 'builtin' ? ('builtin' as const) : row.source === 'library' ? ('library' as const) : ('ai' as const),
      createdAt: String(row.created_at || ''),
    };
  });
}

/**
 * 听写评分：逐句归一化后做词级命中统计，exact 句满分，缺词/多词逐项列出。
 * 结果写入 lang_listening_session，事件流水 + 听力技能分更新。
 */
export async function scoreDictation(
  userId: string,
  materialId: string,
  answers: string[]
): Promise<ScoreDictationOk | AiFail> {
  if (!userId) return invalidInput('未登录，不能提交听写。');
  // 2026-12-11 AI 全开放：游客材料在内存 Map 里，不在库里。
  const guestEntry = isGuestSubject(userId) ? guestMaterials.get(String(materialId || '')) : undefined;
  const material = guestEntry?.material ?? getMaterial(userId, String(materialId || ''));
  if (!material) return invalidInput('听力材料不存在或不属于当前账号。');
  if (!Array.isArray(answers)) return invalidInput('听写答案格式不正确。');

  const perSentence: DictationSentenceResult[] = material.sentences.map((s, index) => {
    const userAnswer = String(answers[index] ?? '').trim();
    const targetWords = wordsOf(s.text);
    const userWords = wordsOf(userAnswer);
    const userSet = new Set(userWords);
    const targetSet = new Set(targetWords);
    const missingWords = targetWords.filter((w) => !userSet.has(w));
    const extraWords = userWords.filter((w) => !targetSet.has(w));
    const exact = normalizeDictationText(userAnswer) === normalizeDictationText(s.text) && targetWords.length > 0;
    const hits = targetWords.filter((w) => userSet.has(w)).length;
    const score = exact ? 100 : Math.round((hits / Math.max(1, targetWords.length)) * 100);
    return { index, targetText: s.text, userAnswer, exact, score, missingWords, extraWords };
  });

  const score = perSentence.length
    ? Math.round(perSentence.reduce((sum, r) => sum + r.score, 0) / perSentence.length)
    : 0;
  const wrongCount = perSentence.filter((r) => !r.exact).length;
  const allMissing = perSentence.flatMap((r) => r.missingWords);
  const errorsSummaryZh =
    wrongCount === 0
      ? '全部听写正确，继续保持。'
      : `${wrongCount} 句有出入。漏听的词：${Array.from(new Set(allMissing)).slice(0, 12).join('、') || '无'}。建议把出错的句子逐句重听、跟读后再听写一次。`;

  const sessionId = newLangId('dict');
  // 2026-12-11 AI 全开放：游客不写库，只出分、不存听写会话。
  if (!isGuestSubject(userId)) {
    const db = getLanguageDb();
    db.prepare(
      `INSERT INTO lang_listening_session (id, user_id, target_lang, material_id, dictation_json, score, errors_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      sessionId,
      userId,
      material.lang,
      material.id,
      JSON.stringify({ answers: answers.map((a) => String(a ?? '')), perSentence }),
      score,
      JSON.stringify({ wrongCount, missingWords: Array.from(new Set(allMissing)), summaryZh: errorsSummaryZh }),
      nowIso()
    );
  }

  await safeProfileWrite(() =>
    logStudyEvent({
      userId,
      targetLang: material.lang,
      kind: 'listening_dictation',
      refId: sessionId,
      summary: `听写：${material.title}，得分 ${score} 分，${wrongCount} 句有出入`,
    })
  );
  await safeProfileWrite(() => updateSkillScores(userId, material.lang, { listening: score }));

  return { ok: true, sessionId, materialId: material.id, lang: material.lang, score, perSentence, errorsSummaryZh };
}
