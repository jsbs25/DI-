/**
 * ONE 语言基础 · languageBasics.ts（2026-11-30 Boss 下达）
 *
 * 每种语言一个「语言基础」入口：字母/发音（前端内置数据、点读出声）+
 * 从零到中期的基础课程路径（字母→发音→基础词→基础句→日常对话）。
 * 课程内容由 ONE AI 生成（免费额度），生成后落盘缓存复用，不重复烧额度。
 *
 * 先落地阿拉伯语与英语两门（站内现成语言）；其他语言只给入口占位说明，
 * 不编造课程。结构可扩展：往 BASICS_CATALOG 里加语言条目即可。
 *
 * 铁律：只用免费额度（callLanguageAiJson：Gemini 免费层→ONE AI 路由免费池）；
 * 生成失败诚实返回 null，由路由回明确错误，绝不用编造内容冒充；
 * 阿拉伯语规范（MSA/词距/转写）由 aiJson 的 ARABIC_STANDARD_RULES 统一注入。
 */
import fs from 'node:fs';
import path from 'node:path';
import { Type } from '@google/genai';
import { callLanguageAiJson } from './languageIntel/aiJson.ts';

export interface BasicsUnitDef {
  id: string;
  titleZh: string;
  kind: 'letters' | 'phonics' | 'words' | 'sentences' | 'dialogue';
  /** true = 前端内置数据渲染（字母表），不走 AI 生成 */
  builtIn?: boolean;
  /** 给生成器的主题说明（builtIn 时不需要） */
  topicZh?: string;
}

export interface BasicsItem {
  targetText: string;
  vocalizedText: string;
  romanization: string;
  translationZh: string;
  noteZh: string;
}

export interface BasicsUnitContent {
  unitId: string;
  lang: string;
  titleZh: string;
  introZh: string;
  items: BasicsItem[];
  generatedAt: string;
  cacheHit?: boolean;
}

export const BASICS_SUPPORTED_LANGS = ['ar', 'en'] as const;

export const BASICS_CATALOG: Record<string, BasicsUnitDef[]> = {
  ar: [
    { id: 'ar-letters', titleZh: '字母与发音', kind: 'letters', builtIn: true },
    {
      id: 'ar-vowels',
      titleZh: '元音与拼读',
      kind: 'phonics',
      topicZh: '阿拉伯语短元音（法塔哈、达玛、凯斯拉）、静音符与叠音符的读法，以及从单音节到双音节的拼读练习',
    },
    {
      id: 'ar-words-1',
      titleZh: '基础词（一）高频日常词',
      kind: 'words',
      topicZh: '阿拉伯语最高频的日常基础词：问候、代词、水、书、家、学校、朋友、谢谢、是/不是、今天/明天等',
    },
    {
      id: 'ar-sentences-1',
      titleZh: '基础句：问候与自我介绍',
      kind: 'sentences',
      topicZh: '阿拉伯语最基础的整句：打招呼、问名字、说我是……、我来自……、很高兴认识你、再见',
    },
    {
      id: 'ar-dialogue-1',
      titleZh: '日常对话：初次见面',
      kind: 'dialogue',
      topicZh: '阿拉伯语初次见面寒暄的短对话句：你好吗、我很好、你从哪里来、你是学生吗、我们一起学习吧',
    },
    {
      id: 'ar-words-2',
      titleZh: '基础词（二）家庭、时间与数字',
      kind: 'words',
      topicZh: '阿拉伯语家庭成员（父亲、母亲、兄弟、姐妹）、时间（早上、晚上、现在）和数字 1–10 的基础词',
    },
    {
      id: 'ar-sentences-2',
      titleZh: '基础句：提问与回答',
      kind: 'sentences',
      topicZh: '阿拉伯语基础疑问句：这是什么、你去哪里、多少钱、你喜欢什么、为什么、我不知道、请再说一遍',
    },
    {
      id: 'ar-dialogue-2',
      titleZh: '日常对话：购物与问路',
      kind: 'dialogue',
      topicZh: '阿拉伯语购物与问路的日常对话句：我要这个、多少钱、太贵了、谢谢、请问……在哪里、一直走、向左转',
    },
  ],
  en: [
    { id: 'en-letters', titleZh: '字母与发音', kind: 'letters', builtIn: true },
    {
      id: 'en-phonics',
      titleZh: '拼读基础',
      kind: 'phonics',
      topicZh: '英语自然拼读入门：常见字母组合发音（sh、ch、th、ee、oo 等）与简单单词拼读练习',
    },
    {
      id: 'en-words-1',
      titleZh: '基础词（一）高频日常词',
      kind: 'words',
      topicZh: '英语最高频的日常基础词：hello、thanks、water、book、home、school、friend、yes/no、today/tomorrow 等',
    },
    {
      id: 'en-sentences-1',
      titleZh: '基础句：问候与自我介绍',
      kind: 'sentences',
      topicZh: '英语最基础的整句：打招呼、问名字、说我是……、我来自……、很高兴认识你、再见',
    },
    {
      id: 'en-dialogue-1',
      titleZh: '日常对话：初次见面',
      kind: 'dialogue',
      topicZh: '英语初次见面寒暄的短对话句：你好吗、我很好、你从哪里来、你是学生吗、我们一起学习吧',
    },
    {
      id: 'en-words-2',
      titleZh: '基础词（二）家庭、时间与数字',
      kind: 'words',
      topicZh: '英语家庭成员（father、mother、brother、sister）、时间（morning、night、now）和数字 1–10 的基础词',
    },
    {
      id: 'en-sentences-2',
      titleZh: '基础句：提问与回答',
      kind: 'sentences',
      topicZh: '英语基础疑问句：这是什么、你去哪里、多少钱、你喜欢什么、为什么、我不知道、请再说一遍',
    },
    {
      id: 'en-dialogue-2',
      titleZh: '日常对话：购物与问路',
      kind: 'dialogue',
      topicZh: '英语购物与问路的日常对话句：我要这个、多少钱、太贵了、谢谢、请问……在哪里、一直走、向左转',
    },
  ],
};

export function getBasicsCatalog(lang: string): { lang: string; available: boolean; units: BasicsUnitDef[] } {
  const code = String(lang || 'ar').toLowerCase().slice(0, 2);
  const units = BASICS_CATALOG[code];
  if (!units) return { lang: code, available: false, units: [] };
  return { lang: code, available: true, units };
}

export function findBasicsUnit(lang: string, unitId: string): BasicsUnitDef | null {
  const { units } = getBasicsCatalog(lang);
  return units.find((u) => u.id === unitId) || null;
}

/* ---------------- 缓存（内存 + 落盘 JSON，生成一次长期复用） ---------------- */

// v2（2026-12-01 发音修复）：旧缓存可能含无 تشكيل 的阿语条目，换文件名强制按新提示词+校验重新生成
const CACHE_FILE_NAME = 'language-basics-cache-v2.json';
const memoryCache = new Map<string, BasicsUnitContent>();
let diskCacheLoaded = false;

function cacheFilePath(): string {
  const dir = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'));
  return path.join(dir, CACHE_FILE_NAME);
}

function loadDiskCache(): void {
  if (diskCacheLoaded) return;
  diskCacheLoaded = true;
  try {
    const raw = fs.readFileSync(cacheFilePath(), 'utf-8');
    const parsed = JSON.parse(raw) as Record<string, BasicsUnitContent>;
    for (const [key, value] of Object.entries(parsed)) {
      if (value && Array.isArray(value.items) && value.items.length > 0) {
        memoryCache.set(key, value);
      }
    }
  } catch {
    // 缓存文件不存在/损坏：从空缓存开始，不报错
  }
}

function persistDiskCache(): void {
  try {
    const file = cacheFilePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const payload = Object.fromEntries(memoryCache.entries());
    fs.writeFileSync(file, JSON.stringify(payload, null, 2), 'utf-8');
  } catch (err) {
    console.warn('[LanguageBasics] cache persist failed:', String((err as Error)?.message || err).slice(0, 180));
  }
}

/** 测试用：清空内存缓存并允许重读磁盘（生产代码不要调用）。 */
export function __resetBasicsCacheForTest(): void {
  memoryCache.clear();
  diskCacheLoaded = false;
}

/* ---------------- AI 生成 ---------------- */

export type BasicsGenerator = (params: {
  lang: string;
  unit: BasicsUnitDef;
}) => Promise<{ introZh: string; items: BasicsItem[] } | null>;

const LANG_NAME: Record<string, { en: string; zh: string }> = {
  ar: { en: 'Modern Standard Arabic', zh: '阿拉伯语' },
  en: { en: 'English', zh: '英语' },
};

const UNIT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    introZh: { type: Type.STRING },
    items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          targetText: { type: Type.STRING },
          vocalizedText: { type: Type.STRING },
          romanization: { type: Type.STRING },
          translationZh: { type: Type.STRING },
          noteZh: { type: Type.STRING },
        },
        required: ['targetText', 'vocalizedText', 'romanization', 'translationZh', 'noteZh'],
      },
    },
  },
  required: ['introZh', 'items'],
};

async function defaultBasicsGenerator(params: {
  lang: string;
  unit: BasicsUnitDef;
}): Promise<{ introZh: string; items: BasicsItem[] } | null> {
  const meta = LANG_NAME[params.lang] || LANG_NAME.ar;
  const systemInstruction = `You are ONE AI, a patient ${meta.en} (${meta.zh}) basics teacher building a zero-to-intermediate foundation lesson for a Chinese learner. Keep everything simple, standard and correct; each item must be short enough to read aloud in one breath.`;
  const prompt = `Lesson topic: ${params.unit.topicZh || params.unit.titleZh}.
Produce ONE foundation lesson:
- introZh: 1–2 short Chinese sentences telling the learner what this lesson teaches.
- items: EXACTLY 10 learning items in teaching order (easiest first). Each item:
  - targetText: the word/phrase/sentence in ${meta.en} standard script (Arabic: NO vowel marks here).
  - vocalizedText: same text WITH full harakat vowel marks for Arabic; for English repeat targetText.
    Arabic vocalizedText is MANDATORY and must carry a vowel mark (fatha/damma/kasra/sukun/shadda) on EVERY letter that takes one — learners hear this text read aloud, so missing marks make the pronunciation wrong. Never output bare unvocalized Arabic in vocalizedText.
  - romanization: clear pronunciation guide (Arabic: lowercase, macrons ā ī ū, ʿ/ʾ; English: simple phonetic respelling).
  - translationZh: natural Chinese meaning.
  - noteZh: ONE short Chinese usage note (≤20 chars), or empty string if none needed.
Plain text only, zero Markdown or emojis.`;
  const out = await callLanguageAiJson<{ introZh: string; items: BasicsItem[] }>({
    systemInstruction,
    prompt,
    responseSchema: UNIT_SCHEMA,
    maxTokens: 1800,
    timeoutMs: 30_000,
  });
  if (!out) return null;
  return { introZh: String(out.introZh || '').trim(), items: normalizeBasicsItems(out.items, params.lang) };
}

const TASHKEEL_RE = /[\u064B-\u0652\u0670]/;

export function normalizeBasicsItems(raw: unknown, lang?: string): BasicsItem[] {
  if (!Array.isArray(raw)) return [];
  const isArabic = String(lang || '').toLowerCase().startsWith('ar');
  return raw
    .map((item: any) => ({
      targetText: String(item?.targetText || '').trim(),
      vocalizedText: String(item?.vocalizedText || item?.targetText || '').trim(),
      romanization: String(item?.romanization || '').trim(),
      translationZh: String(item?.translationZh || '').trim(),
      noteZh: String(item?.noteZh || '').trim(),
    }))
    .filter((item) => item.targetText && item.translationZh)
    // 阿语发音铁律（2026-12-01 用户反馈发音不对）：vocalizedText 无 تشكيل 的条目
    // 读出来必然猜错元音，直接丢弃，宁可少几条也不教错发音
    .filter((item) => !isArabic || TASHKEEL_RE.test(item.vocalizedText))
    .slice(0, 12);
}

/**
 * 取一节语言基础课：先查缓存（内存→磁盘），未命中才调 AI 生成并落盘。
 * builtIn 单元（字母表）由前端内置数据渲染，这里返回 null 并由路由标注。
 * 生成失败返回 null（诚实降级，不编造）。
 */
export async function getBasicsUnit(
  lang: string,
  unitId: string,
  generator: BasicsGenerator = defaultBasicsGenerator
): Promise<BasicsUnitContent | null> {
  const code = String(lang || 'ar').toLowerCase().slice(0, 2);
  const unit = findBasicsUnit(code, unitId);
  if (!unit || unit.builtIn) return null;

  loadDiskCache();
  const key = `${code}:${unitId}`;
  const cached = memoryCache.get(key);
  if (cached) return { ...cached, cacheHit: true };

  const generated = await generator({ lang: code, unit });
  if (!generated || generated.items.length < 5) return null;

  const content: BasicsUnitContent = {
    unitId,
    lang: code,
    titleZh: unit.titleZh,
    introZh: generated.introZh,
    items: generated.items,
    generatedAt: new Date().toISOString(),
  };
  memoryCache.set(key, content);
  persistDiskCache();
  return { ...content, cacheHit: false };
}
