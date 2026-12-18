import type { Express, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { runUnifiedAiTurn } from './ai/unifiedAiCore.ts';
import { oneAiRouter } from './oneAi/router.ts';
import { CONFIDENTIALITY_LOCK_PROMPT, scrubStructuredStrings } from './ai/confidentialityLock.ts';
import { normalizeChineseScript } from './interpreter/chineseScript.ts';

function simplifyZhOptional(v?: string): string | undefined {
  if (!v) return v;
  const trimmed = v.trim();
  return trimmed ? normalizeChineseScript(trimmed) : undefined;
}

export function simplifyDictionaryEntry(entry: AuthoritativeDictionaryEntry): AuthoritativeDictionaryEntry {
  return {
    ...entry,
    root: simplifyZhOptional(entry.root),
    etymology: simplifyZhOptional(entry.etymology),
    usageNote: simplifyZhOptional(entry.usageNote),
    contextMeaning: simplifyZhOptional(entry.contextMeaning),
    senses: (entry.senses || []).map((s) => ({
      ...s,
      partOfSpeech: s.partOfSpeech ? normalizeChineseScript(s.partOfSpeech) : s.partOfSpeech,
      guideword: simplifyZhOptional(s.guideword),
      definitionZh: simplifyZhOptional(s.definitionZh),
      examples: (s.examples || []).map((ex) => ({
        en: ex.en ? normalizeChineseScript(ex.en) : ex.en,
        zh: simplifyZhOptional(ex.zh),
      })),
    })),
    collocations: (entry.collocations || []).map((c) => ({
      phrase: c.phrase,
      zh: simplifyZhOptional(c.zh),
    })),
  };
}

export interface DictionaryExample {
  en: string;
  zh?: string;
}

export interface DictionarySense {
  partOfSpeech: string;
  cefr?: string;
  guideword?: string;
  definitionEn: string;
  definitionZh?: string;
  examples: DictionaryExample[];
}

export interface DictionaryCollocation {
  phrase: string;
  zh?: string;
}

export interface AuthoritativeDictionaryEntry {
  word: string;
  lemma: string;
  language: 'en' | 'ar' | 'zh' | 'other';
  cefrLevel?: string;
  ukPhonetic?: string;
  usPhonetic?: string;
  reading?: string;
  ukAudioUrl?: string;
  usAudioUrl?: string;
  audioUrl?: string;
  wordForms: string[];
  root?: string;
  etymology?: string;
  usageNote?: string;
  contextMeaning?: string;
  senses: DictionarySense[];
  collocations: DictionaryCollocation[];
  synonyms: string[];
  antonyms: string[];
  related: string[];
  sources: string[];
  /** true = 快速通道先行结果（AI 中文富集还在后台跑，客户端稍后重取升级） */
  partial?: boolean;
}

interface CacheEntry {
  data: AuthoritativeDictionaryEntry;
  expiresAt: number;
}

/**
 * 词典缓存（2026-11-30 提速轮）：
 * - 内存 Map + 磁盘 JSON 持久化（重启不冷，重复查词近乎 0ms）；
 * - 双键：精确键（词+语境哈希，含语境义）与基础键（仅词，无语境义）；
 *   精确未命中但基础命中 → 立即返回基础条目（partial），后台补语境富集写精确键；
 * - TTL 30 天（词典条目不变），上限 2000 条 LRU。
 */
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_CACHE_ITEMS = 6000;
const dictCache = new Map<string, CacheEntry>();

const DICT_CACHE_FILE = path.resolve(
  process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'),
  'dict-cache.json',
);
let dictCacheLoaded = false;
let dictCacheFlushTimer: ReturnType<typeof setTimeout> | null = null;

function ensureDictCacheLoaded(): void {
  if (dictCacheLoaded) return;
  dictCacheLoaded = true;
  try {
    if (!fs.existsSync(DICT_CACHE_FILE)) return;
    const parsed = JSON.parse(fs.readFileSync(DICT_CACHE_FILE, 'utf-8'));
    const items = Array.isArray(parsed?.items) ? parsed.items : [];
    const now = Date.now();
    for (const item of items) {
      if (item && typeof item.key === 'string' && item.data && Number(item.expiresAt) > now) {
        dictCache.set(item.key, { data: item.data, expiresAt: Number(item.expiresAt) });
      }
    }
  } catch {
    // 缓存文件损坏则忽略，下次写入覆盖
  }
}

function scheduleDictCacheFlush(): void {
  if (dictCacheFlushTimer) return;
  dictCacheFlushTimer = setTimeout(() => {
    dictCacheFlushTimer = null;
    try {
      fs.mkdirSync(path.dirname(DICT_CACHE_FILE), { recursive: true });
      const items = Array.from(dictCache.entries()).map(([key, v]) => ({
        key,
        data: v.data,
        expiresAt: v.expiresAt,
      }));
      fs.writeFileSync(DICT_CACHE_FILE, JSON.stringify({ items }), 'utf-8');
    } catch (err) {
      console.warn('[Dictionary] failed to persist cache:', err);
    }
  }, 2000);
}

function getCached(key: string): AuthoritativeDictionaryEntry | null {
  ensureDictCacheLoaded();
  const hit = dictCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    dictCache.delete(key);
    return null;
  }
  // LRU 刷新
  dictCache.delete(key);
  dictCache.set(key, hit);
  return hit.data;
}

function setCached(key: string, data: AuthoritativeDictionaryEntry) {
  ensureDictCacheLoaded();
  const normalized = simplifyDictionaryEntry(data);
  if (dictCache.has(key)) dictCache.delete(key);
  dictCache.set(key, { data: normalized, expiresAt: Date.now() + CACHE_TTL_MS });
  while (dictCache.size > MAX_CACHE_ITEMS) {
    const firstKey = dictCache.keys().next().value;
    if (!firstKey) break;
    dictCache.delete(firstKey);
  }
  scheduleDictCacheFlush();
}

function contextHash(contextSentence?: string): string {
  if (!contextSentence) return '';
  return crypto.createHash('sha1').update(contextSentence.slice(0, 160)).digest('hex').slice(0, 10);
}

function detectLanguage(word: string): 'en' | 'ar' | 'zh' | 'other' {
  if (/[\u0600-\u06FF]/.test(word)) return 'ar';
  if (/[\u4E00-\u9FFF]/.test(word)) return 'zh';
  if (/^[a-zA-Z][a-zA-Z\s'-]*$/.test(word)) return 'en';
  return 'other';
}

interface FreeDictPayload {
  word?: string;
  phonetic?: string;
  ukPhonetic?: string;
  usPhonetic?: string;
  ukAudioUrl?: string;
  usAudioUrl?: string;
  audioUrl?: string;
  origin?: string;
  senses: DictionarySense[];
  synonyms: string[];
  antonyms: string[];
}

/**
 * Wiktionary 快速通道（2026-12-01 查词提速二轮）：非英文词（主用阿语）在 AI
 * 富集竞速的同时并行查英文维基词典 REST 接口（免费无密钥，实测约 0.6s）。
 * 常见词命中时先给「词性 + 英文基础义」，词卡 1 秒级就有可用内容；
 * 中文详解仍由 AI 后台补齐。生僻/古典词多为 404 快速落空，不拖慢主链路。
 */
/** 阿语冠词剥离（2026-12-01 查词三轮）：维基词典词条多在无冠词形下（طهارة），
 * 带 ال 的点词形（الطهارة）实测 10 个常见词 9 个 404。快道按变体并行查。 */
function arabicWiktionaryVariants(word: string): string[] {
  const bare = word.replace(/[ً-ٰٟـ]/g, '').trim();
  const variants = [word, bare];
  if (bare.startsWith('ال') && bare.length > 3) variants.push(bare.slice(2));
  // Common clitic + definite article prefixes (وال/بال/فال/كال/لل)
  for (const p of ['وال', 'بال', 'فال', 'كال']) {
    if (bare.startsWith(p) && bare.length > p.length + 2) {
      variants.push(bare.slice(p.length));
      variants.push(`ال${bare.slice(p.length)}`);
    }
  }
  if (bare.startsWith('لل') && bare.length > 4) {
    variants.push(bare.slice(2));
    variants.push(`ال${bare.slice(2)}`);
  }
  for (const p of ['و', 'ف', 'ب', 'ل', 'ك']) {
    if (bare.startsWith(p) && bare.length > 4) {
      variants.push(bare.slice(1));
    }
  }
  return Array.from(new Set(variants.filter(Boolean))).slice(0, 5);
}

async function fetchWiktionaryBasic(
  word: string,
  lang: 'ar' | 'zh' | 'other',
): Promise<DictionarySense[] | null> {
  if (lang === 'zh') return null; // zh.wiktionary REST 实测 501，不用
  const variants = lang === 'ar' ? arabicWiktionaryVariants(word) : [word];
  // 变体并行查（各自 2s 超时；沙箱实测单查 1.3–2.3s，旧 1.2s 超时连命中都常被掐）
  const attempts = variants.map((v) => fetchWiktionaryVariant(v, lang).catch(() => null));
  const results = await Promise.all(attempts);
  for (const r of results) {
    if (r && r.length > 0) return r;
  }
  return null;
}

async function fetchWiktionaryVariant(
  word: string,
  lang: 'ar' | 'zh' | 'other',
): Promise<DictionarySense[] | null> {
  try {
    const res = await fetch(
      `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word)}`,
      {
        signal: AbortSignal.timeout(2000),
        headers: { 'User-Agent': 'ONE-Dictionary/1.0 (www.xn--dqry4os3s3gb.com)' },
      },
    );
    if (!res.ok) return null;
    const json: any = await res.json().catch(() => null);
    // 实测结构：标准阿拉伯语在 `ar` 键，方言在 `other`（含 Algerian Arabic 等）
    const groups: any[] = [
      ...(lang === 'ar' && Array.isArray(json?.ar) ? json.ar : []),
      ...(Array.isArray(json?.other) ? json.other : []),
    ];
    const senses: DictionarySense[] = [];
    for (const g of groups) {
      const langName = String(g?.language || '');
      // 阿语词只收阿拉伯语系条目，避免同形异语（如波斯语/乌尔都语）误义
      if (lang === 'ar' && !/arabic/i.test(langName)) continue;
      const pos = String(g?.partOfSpeech || 'term');
      const defs: any[] = Array.isArray(g?.definitions) ? g.definitions : [];
      for (const d of defs.slice(0, 3)) {
        const raw = String(d?.definition || '')
          .replace(/<[^>]+>/g, '')
          .replace(/&nbsp;/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (raw) senses.push({ partOfSpeech: pos, definitionEn: raw.slice(0, 300), examples: [] });
        if (senses.length >= 6) break;
      }
      if (senses.length >= 6) break;
    }
    if (senses.length === 0) return null;
    // 实质义优先于「verbal noun of / plural of」等形态说明
    const isFormGloss = (s: DictionarySense) =>
      /^(verbal noun|plural|singular|feminine|masculine|dual|active participle|passive participle) of /i.test(
        s.definitionEn,
      );
    senses.sort((a, b) => Number(isFormGloss(a)) - Number(isFormGloss(b)));
    return senses.slice(0, 3);
  } catch {
    return null;
  }
}

async function fetchFreeDictionaryEn(word: string): Promise<FreeDictPayload | null> {
  try {
    const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`, {
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return null;
    const json = await res.json();
    if (!Array.isArray(json) || !json[0]) return null;

    const entry = json[0];
    const phonetics: any[] = Array.isArray(entry.phonetics) ? entry.phonetics : [];
    let ukPhonetic = '';
    let usPhonetic = '';
    let ukAudioUrl = '';
    let usAudioUrl = '';
    let firstPhonetic = typeof entry.phonetic === 'string' ? entry.phonetic : '';
    let firstAudio = '';

    for (const p of phonetics) {
      const text = typeof p?.text === 'string' ? p.text.trim() : '';
      const audio = typeof p?.audio === 'string' ? p.audio.trim() : '';
      if (text && !firstPhonetic) firstPhonetic = text;
      if (audio && !firstAudio) firstAudio = audio;
      const lowerAudio = audio.toLowerCase();
      if (lowerAudio.includes('-uk.') || lowerAudio.includes('_uk') || lowerAudio.includes('/uk')) {
        if (audio && !ukAudioUrl) ukAudioUrl = audio;
        if (text && !ukPhonetic) ukPhonetic = text;
      } else if (lowerAudio.includes('-us.') || lowerAudio.includes('_us') || lowerAudio.includes('/us')) {
        if (audio && !usAudioUrl) usAudioUrl = audio;
        if (text && !usPhonetic) usPhonetic = text;
      }
    }

    const senses: DictionarySense[] = [];
    const synSet = new Set<string>();
    const antSet = new Set<string>();

    if (Array.isArray(entry.meanings)) {
      for (const m of entry.meanings.slice(0, 5)) {
        const pos = String(m.partOfSpeech || 'term');
        if (Array.isArray(m.synonyms)) m.synonyms.forEach((s: any) => s && synSet.add(String(s)));
        if (Array.isArray(m.antonyms)) m.antonyms.forEach((a: any) => a && antSet.add(String(a)));
        const defs = Array.isArray(m.definitions) ? m.definitions.slice(0, 3) : [];
        for (const d of defs) {
          if (Array.isArray(d.synonyms)) d.synonyms.forEach((s: any) => s && synSet.add(String(s)));
          if (Array.isArray(d.antonyms)) d.antonyms.forEach((a: any) => a && antSet.add(String(a)));
          if (d?.definition) {
            senses.push({
              partOfSpeech: pos,
              definitionEn: String(d.definition),
              examples: d.example ? [{ en: String(d.example) }] : [],
            });
          }
        }
      }
    }

    return {
      word: String(entry.word || word),
      phonetic: firstPhonetic || undefined,
      ukPhonetic: ukPhonetic || firstPhonetic || undefined,
      usPhonetic: usPhonetic || firstPhonetic || undefined,
      ukAudioUrl: ukAudioUrl || undefined,
      usAudioUrl: usAudioUrl || undefined,
      audioUrl: usAudioUrl || ukAudioUrl || firstAudio || undefined,
      origin: typeof entry.origin === 'string' ? entry.origin : undefined,
      senses: senses.slice(0, 6),
      synonyms: Array.from(synSet).slice(0, 8),
      antonyms: Array.from(antSet).slice(0, 6),
    };
  } catch {
    return null;
  }
}

async function fetchDatamuseRelated(word: string): Promise<string[]> {
  try {
    const res = await fetch(`https://api.datamuse.com/words?ml=${encodeURIComponent(word)}&max=10`, {
      signal: AbortSignal.timeout(1400),
    });
    if (!res.ok) return [];
    const json = await res.json();
    if (!Array.isArray(json)) return [];
    return json
      .map((item: any) => String(item?.word || '').trim())
      .filter((w: string) => w && w.toLowerCase() !== word.toLowerCase())
      .slice(0, 8);
  } catch {
    return [];
  }
}

async function fetchAiCambridgeEnrichment(
  word: string,
  detectedLang: 'en' | 'ar' | 'zh' | 'other',
  contextSentence?: string
): Promise<Partial<AuthoritativeDictionaryEntry> | null> {
  const systemInstruction = (
    detectedLang === 'en'
      ? `你是剑桥词典（Cambridge Dictionary）与牛津高阶英汉双解标准词典编纂引擎。请对输入的英文词条返回严格 JSON（不要加 markdown 代码块，不要解释），格式如下：
{
  "lemma": "原形",
  "cefrLevel": "A1/A2/B1/B2/C1/C2 之一",
  "ukPhonetic": "/英式IPA/",
  "usPhonetic": "/美式IPA/",
  "wordForms": ["复数/过去式/分词/派生词，最多4个"],
  "senses": [
    {
      "partOfSpeech": "noun/verb/adjective/adverb/idiom",
      "cefr": "B2",
      "guideword": "2-4字核心语义标签",
      "definitionEn": "concise Cambridge learner English definition",
      "definitionZh": "精准地道中文释义",
      "examples": [{"en": "Natural idiomatic example sentence.", "zh": "对应中文翻译。"}]
    }
  ],
  "collocations": [{"phrase": "high-frequency collocation", "zh": "中文含义"}],
  "synonyms": ["synonym1", "synonym2"],
  "antonyms": ["antonym1"],
  "usageNote": "一句精炼的用法辨析、语域或语法提醒（中文）",
  "etymology": "简明词根词源（中文，25字内）",
  "contextMeaning": "若提供上下文，说明该词在语境中的确切含义，否则留空"
}
要求：senses 返回 2-4 条最核心义项，每条附 1-2 个自然双语例句；collocations 返回 3-5 个高频搭配；synonyms/antonyms 只给确有把握的，没有合适的反义词就给空数组，不要硬凑。所有中文内容必须严格使用简体中文（禁止繁体字）。`
      : `你是权威多语双解词典引擎（精通阿拉伯语古典与现代标准语、英语、汉语）。请对输入词条返回严格 JSON（不要加 markdown 代码块）：
{
  "lemma": "词典原形（阿语附完整标音）",
  "reading": "完整发音（阿语须带完整标音 Tashkeel + 拉丁转写；汉语给拼音；其他给 IPA）",
  "root": "词根与词型（如阿语三母词根 ك-ت-ب · 词型 فَعَلَ）或留空",
  "wordForms": ["常见词形变化/复数/变位，最多4个"],
  "senses": [
    {
      "partOfSpeech": "词性",
      "guideword": "核心义项标签",
      "definitionEn": "concise English gloss",
      "definitionZh": "精准简体中文释义",
      "examples": [{"en": "原语自然例句", "zh": "简体中文翻译"}]
    }
  ],
  "collocations": [{"phrase": "常见搭配", "zh": "简体中文释义"}],
  "synonyms": ["近义词"],
  "antonyms": ["反义词"],
  "usageNote": "用法、格位与语法要点（简体中文）",
  "etymology": "词源简注（简体中文）",
  "contextMeaning": "若提供上下文，说明在此语境下的确切含义（简体中文）"
}
要求：senses 最多 3 条核心义项，每条 1 个例句；collocations 最多 4 个；synonyms 最多 6 个、antonyms 最多 4 个，没有合适的反义词就给空数组，不要硬凑。所有中文内容必须严格使用简体中文（禁止繁体字）。`
  ) + '\n' + CONFIDENTIALITY_LOCK_PROMPT;

  const prompt = [
    `查询词条：${word}`,
    contextSentence ? `语境句子：${contextSentence.slice(0, 320)}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const result = await runUnifiedAiTurn({
      systemInstruction,
      prompt,
      speed: 'fast',
      mode: 'library-fast',
      // 2026-12-01 查词三轮：阿语全量 JSON（3 义项+例句+搭配）在 500 token 下易截断
      // → JSON 解析失败整单作废。抬到 900（英文 850）给完整输出留足空间。
      maxTokens: detectedLang === 'en' ? 850 : 900,
      temperature: 0.2,
    });
    const raw = (result.content || '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return null;
    const parsed = JSON.parse(match[0]);
    if (!parsed || typeof parsed !== 'object') return null;
    // 保密锁（2026-12-01）：词条 JSON 字段交付前深层清洗
    return scrubStructuredStrings(parsed) as Partial<AuthoritativeDictionaryEntry>;
  } catch {
    return null;
  }
}

/**
 * 一阶段速查（2026-12-01 查词三轮）：只出词卡第一屏要的字段（中文核心义+近反义词
 * +词根+标音+语境义），输出短、生成快。两条免费车道竞速，先拿到可解析 JSON 的赢：
 *  1) Gemini 车道（runUnifiedAiTurn library-fast）；
 *  2) Kilo 免密钥车道（实测 2026-12-01：nemotron-3.5-super-vl:free 关推理后
 *     1.7s 出合法 JSON；不关推理时 500 token 全烧在思考上、正文为空——这是此前
 *     路由兜底整段失效的实证根因）。费用防线：只调 :free 模型，付费调用恒为 0。
 * 全量富集（fetchAiCambridgeEnrichment）随后在后台覆盖缓存，词卡无感升级。
 */
interface SlimDictionaryResult {
  lemma?: string;
  reading?: string;
  root?: string;
  partOfSpeech?: string;
  meaningZh?: string;
  meaningEn?: string;
  contextMeaning?: string;
  usage?: string;
  example?: string;
  synonyms?: string[];
  antonyms?: string[];
  wordForms?: string[];
}

const SLIM_SYSTEM_INSTRUCTION = `你是权威多语双解词典引擎（精通阿拉伯语古典与现代标准语、英语、汉语）。所有中文必须严格使用简体中文，只返回严格 JSON（不要 markdown 代码块）：{"lemma":"词典原形","reading":"完整发音（阿语带完整标音Tashkeel+拉丁转写；英语给IPA音标；汉语给拼音）","root":"词根/词源（如阿语三母词根 ك-ت-ب 或英语词根，无则留空）","partOfSpeech":"词性","meaningZh":"精准核心简体中文释义（1-2个最常用义项，分号隔开）","meaningEn":"concise English gloss","contextMeaning":"结合原句语境的确切含义（简体中文一句，无语境留空）","usage":"1条高频搭配或语法用法提示（简短简体中文）","example":"1句简短自然例句及简体中文翻译","synonyms":["近义词，最多4个"],"antonyms":["反义词，最多3个，无则空数组"],"wordForms":["常见词形变化/复数/变位，最多3个"]}` + '\n' + CONFIDENTIALITY_LOCK_PROMPT;

function parseSlimDictionaryJson(raw: string): SlimDictionaryResult | null {
  const cleaned = (raw || '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const parsed = JSON.parse(match[0]);
      if (parsed && typeof parsed === 'object' && (parsed.meaningZh || parsed.meaningEn)) {
        return scrubStructuredStrings(parsed) as SlimDictionaryResult;
      }
    } catch {}
  }
  // JSON 破损兜底：正则抠中文义，至少让词卡有中文可看
  const zh = cleaned.match(/"meaningZh"\s*:\s*"([^"]{1,200})"/)?.[1];
  if (zh) return { meaningZh: zh };
  return null;
}

async function fetchSlimViaKilo(
  word: string,
  contextSentence: string | undefined,
  signal: AbortSignal,
): Promise<SlimDictionaryResult | null> {
  const models = ['nvidia/nemotron-3.5-super-vl:free', 'baidu/ernie-5.5-flash-preview:free'];
  const prompt = [
    `查询词条：${word}`,
    contextSentence ? `语境句子：${contextSentence.slice(0, 320)}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  // 两模型并行竞速（单模型 429/尖峰时不串行干等；均为 :free 免费模型）
  const lane = async (model: string): Promise<SlimDictionaryResult | null> => {
    try {
      const res = await fetch('https://api.kilo.ai/api/gateway/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.any([signal, AbortSignal.timeout(7000)]),
        body: JSON.stringify({
          model,
          max_tokens: 600,
          temperature: 0.2,
          reasoning: { effort: 'none' },
          include_reasoning: false,
          messages: [
            { role: 'system', content: SLIM_SYSTEM_INSTRUCTION },
            { role: 'user', content: prompt },
          ],
        }),
      });
      if (!res.ok) return null;
      const json: any = await res.json().catch(() => null);
      const text = String(json?.choices?.[0]?.message?.content || '');
      return parseSlimDictionaryJson(text);
    } catch {
      return null;
    }
  };
  const lanes = models.map((m) => lane(m));
  return Promise.race([
    lanes[0].then((r) => r ?? lanes[1]),
    lanes[1].then((r) => r ?? lanes[0]),
  ]);
}

async function fetchSlimViaFastRouter(
  prompt: string,
  systemInstruction: string,
  maxTokens: number,
  signal: AbortSignal,
): Promise<string | null> {
  const providers: Array<'groq' | 'cerebras'> = [];
  if (oneAiRouter.hasUsableProvider('groq')) providers.push('groq');
  if (oneAiRouter.hasUsableProvider('cerebras')) providers.push('cerebras');
  if (providers.length === 0) return null;
  const runProvider = async (providerId: 'groq' | 'cerebras'): Promise<string | null> => {
    try {
      const r = await oneAiRouter.executeUnifiedTurn({
        requestId: `dict_${providerId}_${Date.now().toString(36)}`,
        userId: null,
        subjectKey: 'system:dictionary-fast',
        userTier: 'free',
        prompt,
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: prompt },
        ],
        mode: 'library-fast',
        preferGeminiFirst: false,
        preferFastest: true,
        preferProviderId: providerId,
        maxTokens,
        reasoningEffort: 'none',
        temperature: 0.15,
        stream: false,
        signal,
      });
      return r.success && r.content.trim() ? r.content.trim() : null;
    } catch {
      return null;
    }
  };
  if (providers.length === 1) return runProvider(providers[0]);
  const [p0, p1] = providers.map(runProvider);
  return Promise.race([p0.then((r) => r ?? p1), p1.then((r) => r ?? p0)]);
}

async function fetchSlimDictionaryEntry(
  word: string,
  contextSentence?: string,
): Promise<SlimDictionaryResult | null> {
  const controller = new AbortController();
  const prompt = [
    `查询词条：${word}`,
    contextSentence ? `语境句子：${contextSentence.slice(0, 320)}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const geminiLane = (async (): Promise<SlimDictionaryResult | null> => {
    try {
      const result = await runUnifiedAiTurn({
        systemInstruction: SLIM_SYSTEM_INSTRUCTION,
        prompt,
        speed: 'fast',
        mode: 'library-fast',
        responseMimeType: 'application/json',
        maxTokens: 600,
        temperature: 0.15,
        signal: controller.signal,
      });
      return parseSlimDictionaryJson(result.content || '');
    } catch {
      return null;
    }
  })();
  const fastRouterLane = fetchSlimViaFastRouter(prompt, SLIM_SYSTEM_INSTRUCTION, 600, controller.signal)
    .then((raw) => (raw ? parseSlimDictionaryJson(raw) : null))
    .catch(() => null);
  const kiloLane = fetchSlimViaKilo(word, contextSentence, controller.signal).catch(() => null);
  try {
    const winner = await new Promise<SlimDictionaryResult | null>((resolve) => {
      let remaining = 3;
      for (const lane of [fastRouterLane, geminiLane, kiloLane]) {
        void lane.then((r) => {
          if (r) resolve(r);
          else if (--remaining === 0) resolve(null);
        });
      }
    });
    return winner;
  } finally {
    controller.abort();
  }
}

function buildEntryFromSlim(
  normalizedWord: string,
  detectedLang: 'en' | 'ar' | 'zh' | 'other',
  slim: SlimDictionaryResult,
): AuthoritativeDictionaryEntry {
  const exampleRaw = typeof slim.example === 'string' ? slim.example.trim() : '';
  const examples: DictionaryExample[] = exampleRaw ? [{ en: exampleRaw }] : [];
  const senses: DictionarySense[] = slim.meaningZh || slim.meaningEn
    ? [
        {
          partOfSpeech: String(slim.partOfSpeech || '词条'),
          definitionEn: String(slim.meaningEn || ''),
          definitionZh: slim.meaningZh ? String(slim.meaningZh) : undefined,
          examples,
        },
      ]
    : [];
  return {
    word: normalizedWord,
    lemma: slim.lemma?.trim() ? slim.lemma.trim() : normalizedWord,
    language: detectedLang,
    reading: slim.reading?.trim() || '',
    root: slim.root?.trim() || undefined,
    usageNote: slim.usage?.trim() || undefined,
    wordForms: Array.isArray(slim.wordForms) ? slim.wordForms.map(String).filter(Boolean).slice(0, 4) : [],
    contextMeaning: slim.contextMeaning?.trim() || undefined,
    senses,
    collocations: [],
    synonyms: Array.isArray(slim.synonyms) ? slim.synonyms.map(String).filter(Boolean).slice(0, 6) : [],
    antonyms: Array.isArray(slim.antonyms) ? slim.antonyms.map(String).filter(Boolean).slice(0, 4) : [],
    related: [],
    sources: ['ONE Lexicon · 极速精解'],
    partial: true,
  };
}

/** 英文条目合并：免费词典（音标/音频/英英释义/近反义）+ AI 富集（中文释义/搭配/语境义） */
function buildEnglishEntry(
  normalizedWord: string,
  freeDict: FreeDictPayload | null,
  aiRich: Partial<AuthoritativeDictionaryEntry> | null,
  related: string[],
  sources: string[] = [],
): AuthoritativeDictionaryEntry {
  const aiSenses: DictionarySense[] = Array.isArray(aiRich?.senses)
    ? aiRich.senses
        .filter((s: any) => s && (s.definitionZh || s.definitionEn))
        .slice(0, 5)
        .map((s: any) => ({
          partOfSpeech: String(s.partOfSpeech || 'term'),
          cefr: typeof s.cefr === 'string' ? s.cefr : undefined,
          guideword: typeof s.guideword === 'string' ? s.guideword : undefined,
          definitionEn: String(s.definitionEn || ''),
          definitionZh: typeof s.definitionZh === 'string' ? s.definitionZh : undefined,
          examples: Array.isArray(s.examples)
            ? s.examples
                .filter((ex: any) => ex && ex.en)
                .slice(0, 2)
                .map((ex: any) => ({ en: String(ex.en), zh: typeof ex.zh === 'string' ? ex.zh : undefined }))
            : [],
        }))
    : [];

  const mergedSenses: DictionarySense[] =
    aiSenses.length > 0
      ? aiSenses
      : (freeDict?.senses || []).map((s) => ({
          ...s,
          definitionZh: s.definitionZh || undefined,
        }));

  // AI 富集在场时以 AI 的近反义词为准（freeDict/Wiktionary 原始数据有噪声，如 beautiful→bloody）；
  // AI 缺席（快速通道）才用 freeDict 的。
  const aiSyn = Array.isArray(aiRich?.synonyms) ? aiRich.synonyms.map(String).filter(Boolean) : [];
  const aiAnt = Array.isArray(aiRich?.antonyms) ? aiRich.antonyms.map(String).filter(Boolean) : [];
  const synSet = new Set<string>(aiSyn.length > 0 ? aiSyn : (freeDict?.synonyms || []));
  const antSet = new Set<string>(aiAnt.length > 0 ? aiAnt : (freeDict?.antonyms || []));

  const ukPhonetic = freeDict?.ukPhonetic || (typeof aiRich?.ukPhonetic === 'string' ? aiRich.ukPhonetic : undefined) || freeDict?.phonetic;
  const usPhonetic = freeDict?.usPhonetic || (typeof aiRich?.usPhonetic === 'string' ? aiRich.usPhonetic : undefined) || freeDict?.phonetic;

  const entry: AuthoritativeDictionaryEntry = {
    word: freeDict?.word || normalizedWord,
    lemma: typeof aiRich?.lemma === 'string' && aiRich.lemma.trim() ? aiRich.lemma.trim() : freeDict?.word || normalizedWord,
    language: 'en',
    cefrLevel: typeof aiRich?.cefrLevel === 'string' ? aiRich.cefrLevel.trim().toUpperCase() : undefined,
    ukPhonetic,
    usPhonetic,
    reading: usPhonetic || ukPhonetic || '',
    ukAudioUrl: freeDict?.ukAudioUrl,
    usAudioUrl: freeDict?.usAudioUrl,
    audioUrl: freeDict?.audioUrl,
    wordForms: Array.isArray(aiRich?.wordForms) ? aiRich.wordForms.map(String).filter(Boolean).slice(0, 5) : [],
    etymology: (typeof aiRich?.etymology === 'string' && aiRich.etymology.trim()) || freeDict?.origin || undefined,
    usageNote: typeof aiRich?.usageNote === 'string' && aiRich.usageNote.trim() ? aiRich.usageNote.trim() : undefined,
    contextMeaning: typeof aiRich?.contextMeaning === 'string' && aiRich.contextMeaning.trim() ? aiRich.contextMeaning.trim() : undefined,
    senses: mergedSenses,
    collocations: Array.isArray(aiRich?.collocations)
      ? aiRich.collocations
          .filter((c: any) => c && c.phrase)
          .slice(0, 6)
          .map((c: any) => ({ phrase: String(c.phrase), zh: typeof c.zh === 'string' ? c.zh : undefined }))
      : [],
    synonyms: Array.from(synSet).filter(Boolean).slice(0, 8),
    antonyms: Array.from(antSet).filter(Boolean).slice(0, 6),
    related: related.slice(0, 8),
    sources: sources.length ? sources : ['EARTH ONE Lexicon'],
  };

return entry;
}


/** 非英文条目组装（AI 富集结果 → 标准条目） */
function buildMultilingualEntry(
  normalizedWord: string,
  detectedLang: 'en' | 'ar' | 'zh' | 'other',
  aiRich: Partial<AuthoritativeDictionaryEntry> | null,
  sources: string[] = [],
): AuthoritativeDictionaryEntry {
  const entry: AuthoritativeDictionaryEntry = {
    word: normalizedWord,
    lemma: typeof aiRich?.lemma === 'string' && aiRich.lemma.trim() ? aiRich.lemma.trim() : normalizedWord,
    language: detectedLang,
    reading: typeof aiRich?.reading === 'string' ? aiRich.reading.trim() : '',
    root: typeof aiRich?.root === 'string' && aiRich.root.trim() ? aiRich.root.trim() : undefined,
    wordForms: Array.isArray(aiRich?.wordForms) ? aiRich.wordForms.map(String).filter(Boolean).slice(0, 5) : [],
    etymology: typeof aiRich?.etymology === 'string' && aiRich.etymology.trim() ? aiRich.etymology.trim() : undefined,
    usageNote: typeof aiRich?.usageNote === 'string' && aiRich.usageNote.trim() ? aiRich.usageNote.trim() : undefined,
    contextMeaning: typeof aiRich?.contextMeaning === 'string' && aiRich.contextMeaning.trim() ? aiRich.contextMeaning.trim() : undefined,
    senses: Array.isArray(aiRich?.senses)
      ? aiRich.senses
          .filter((s: any) => s && (s.definitionZh || s.definitionEn))
          .slice(0, 5)
          .map((s: any) => ({
            partOfSpeech: String(s.partOfSpeech || '词条'),
            guideword: typeof s.guideword === 'string' ? s.guideword : undefined,
            definitionEn: String(s.definitionEn || ''),
            definitionZh: typeof s.definitionZh === 'string' ? s.definitionZh : undefined,
            examples: Array.isArray(s.examples)
              ? s.examples
                  .filter((ex: any) => ex && ex.en)
                  .slice(0, 2)
                  .map((ex: any) => ({ en: String(ex.en), zh: typeof ex.zh === 'string' ? ex.zh : undefined }))
              : [],
          }))
      : [],
    collocations: Array.isArray(aiRich?.collocations)
      ? aiRich.collocations
          .filter((c: any) => c && c.phrase)
          .slice(0, 6)
          .map((c: any) => ({ phrase: String(c.phrase), zh: typeof c.zh === 'string' ? c.zh : undefined }))
      : [],
    synonyms: Array.isArray(aiRich?.synonyms) ? aiRich.synonyms.map(String).filter(Boolean).slice(0, 8) : [],
    antonyms: Array.isArray(aiRich?.antonyms) ? aiRich.antonyms.map(String).filter(Boolean).slice(0, 6) : [],
    related: [],
    sources: sources.length ? sources : ['ONE Lexicon'],
  };
  return entry;
}

/** 后台富集防重：同一精确键同时只跑一份 */
const enrichInFlight = new Set<string>();

/**
 * AI 富集竞速预算（2026-12-01 全站审查；二轮 2.8s→1.8s）：点词查词硬指标
 * 3 秒内先出结果。2.8s 预算 + 网络往返（安曼→法国约 0.7s）已超 3s，
 * 故压到 1.8s。超过预算即先返回 partial 条目（词卡立即弹出来），AI 继续在
 * 后台跑完写缓存，客户端重取时升级为完整条目。此前非英文词无竞速，整段等
 * AI 生成（免费模型 idle 15s / hard 30s + 路由切换），是「点词等十几秒」的主因。
 */
const AI_ENRICH_BUDGET_MS = 1800;
function raceAiBudget<T>(p: Promise<T>, budgetMs: number = AI_ENRICH_BUDGET_MS): Promise<T | null> {
  return Promise.race([
    p,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), budgetMs)),
  ]);
}

/** 基础条目命中后后台补语境富集：跑一次完整查询（绕过缓存直查），结果写精确键。 */
async function enrichDictionaryInBackground(
  normalizedWord: string,
  detectedLang: 'en' | 'ar' | 'zh' | 'other',
  contextSentence: string | undefined,
  exactKey: string,
  baseKey: string,
): Promise<void> {
  if (enrichInFlight.has(exactKey)) return;
  enrichInFlight.add(exactKey);
  try {
    if (detectedLang === 'en') {
      const [freeDict, aiRich, related] = await Promise.all([
        fetchFreeDictionaryEn(normalizedWord),
        fetchAiCambridgeEnrichment(normalizedWord, 'en', contextSentence),
        fetchDatamuseRelated(normalizedWord),
      ]);
      if (!aiRich) return;
      const full = buildEnglishEntry(normalizedWord, freeDict, aiRich, related);
      if (full.senses.length > 0) {
        setCached(exactKey, full);
        setCached(baseKey, { ...full, contextMeaning: undefined });
      }
      return;
    }
    const aiRich = await fetchAiCambridgeEnrichment(normalizedWord, detectedLang, contextSentence);
    if (!aiRich) return;
    const entry = buildMultilingualEntry(normalizedWord, detectedLang, aiRich);
    if (entry.senses.length > 0) {
      setCached(exactKey, entry);
      setCached(baseKey, { ...entry, contextMeaning: undefined });
    }
  } catch {
  } finally {
    enrichInFlight.delete(exactKey);
  }
}

/**
 * 阿语缓存键归一化（2026-12-01 提速二轮）：去符号（تشكيل/ٰ/ـ）、أإآٱ→ا、ى→ي。
 * 带符号书与无符号书里同一个词此前是两个缓存键、首查各付一次 AI 延迟；
 * 归一后命中同一条目（词卡内容相同，语境仍由 ctxHash 区分）。不剥 ال（防误伤词根）。
 */
function normalizeArabicForKey(word: string): string {
  return word
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .trim();
}

async function lookupAuthoritativeDictionaryInner(
  rawWord: string,
  contextSentence?: string
): Promise<AuthoritativeDictionaryEntry> {
  const cleaned = rawWord.trim().slice(0, 80);
  const detectedLang = detectLanguage(cleaned);
  const normalizedWord = detectedLang === 'en' ? cleaned.toLowerCase().replace(/[^a-z\s'-]/g, '').trim() : cleaned;
  const keyWord = detectedLang === 'ar' ? normalizeArabicForKey(normalizedWord) : normalizedWord.toLowerCase();
  const ctxHash = contextHash(contextSentence);
  const exactKey = `${detectedLang}:${keyWord}:${ctxHash}`;
  const baseKey = `${detectedLang}:${keyWord}:`;

  const exactHit = getCached(exactKey);
  if (exactHit) return exactHit;
  const baseHit = ctxHash ? getCached(baseKey) : null;
  if (baseHit && baseHit.senses.length > 0) {
    // 基础条目命中：立即返回（0ms），后台补语境富集写精确键，客户端稍后重取升级
    void enrichDictionaryInBackground(normalizedWord, detectedLang, contextSentence, exactKey, baseKey);
    return { ...baseHit, contextMeaning: undefined, partial: true };
  }

  // 阿语形态二级缓存命中（剥离冠词/连词前缀后命中基础词条 -> 0ms 瞬出，后台补原形精解）
  if (detectedLang === 'ar') {
    for (const variant of arabicWiktionaryVariants(normalizedWord).slice(1)) {
      const vKey = `ar:${normalizeArabicForKey(variant)}:`;
      const vHit = getCached(vKey);
      if (vHit && vHit.senses.length > 0) {
        void enrichDictionaryInBackground(normalizedWord, detectedLang, contextSentence, exactKey, baseKey);
        return {
          ...vHit,
          word: normalizedWord,
          contextMeaning: undefined,
          partial: true,
        };
      }
    }
  }

  const sources: string[] = [];

  if (detectedLang === 'en') {
    // 英文三车道并行极速通道：免费词典(音标/音频) ∥ Slim 极速中文释义 ∥ Cambridge 全量双解；
    // 0.6–1.2s 内即可同时返回音标 + 真人发音 + 精准中文释义 + 语境义，全量例句/搭配后台无缝升级。
    const startedAt = Date.now();
    const slimPromise = fetchSlimDictionaryEntry(normalizedWord, contextSentence);
    const aiPromise = fetchAiCambridgeEnrichment(normalizedWord, 'en', contextSentence);
    const relatedPromise = fetchDatamuseRelated(normalizedWord);
    const freeDictPromise = fetchFreeDictionaryEn(normalizedWord);
    // Phonetics/audio are enrichment, not a prerequisite for the first definition.
    // Give that slower external lane only a short head start; it continues in background.
    const freeDict = await Promise.race([
      freeDictPromise,
      new Promise<FreeDictPayload | null>((resolve) => setTimeout(() => resolve(null), 120)),
    ]);

    const budgetLeft = Math.max(250, Math.min(1150 - (Date.now() - startedAt), 650));
    let aiRich: Partial<AuthoritativeDictionaryEntry> | null = null;
    let slimRich: SlimDictionaryResult | null = null;
    let related: string[] = [];

    const firstFast = await Promise.race([
      aiPromise.then((a) => ({ kind: 'full' as const, a })),
      slimPromise.then((s) => ({ kind: 'slim' as const, s })),
      new Promise<{ kind: 'timeout' }>((resolve) => setTimeout(() => resolve({ kind: 'timeout' }), budgetLeft)),
    ]);

    if (firstFast.kind === 'full' && firstFast.a) {
      aiRich = firstFast.a;
      related = await Promise.race([
        relatedPromise,
        new Promise<string[]>((resolve) => setTimeout(() => resolve([]), 220)),
      ]);
    } else if (firstFast.kind === 'slim' && firstFast.s) {
      slimRich = firstFast.s;
    }

    const scheduleEnBgFinish = () => {
      if (enrichInFlight.has(exactKey)) return;
      enrichInFlight.add(exactKey);
      void (async () => {
        try {
          const [freeDictDone, aiDone, relatedDone] = await Promise.all([freeDictPromise, aiPromise, relatedPromise]);
          const mergedFree = freeDictDone || freeDict;
          if (!aiDone) return;
          const full = buildEnglishEntry(normalizedWord, mergedFree, aiDone, relatedDone, [
            ...(mergedFree ? ['Oxford/Wiktionary Phonetics'] : []),
            ...(relatedDone.length > 0 ? ['Datamuse Lexicon'] : []),
            'Cambridge Bilingual Standard',
          ]);
          if (full.senses.length > 0) {
            setCached(exactKey, full);
            setCached(baseKey, { ...full, contextMeaning: undefined });
          }
        } catch {
        } finally {
          enrichInFlight.delete(exactKey);
        }
      })();
    };

    if (!aiRich && !slimRich && !freeDict) {
      // 免费词典无结果：等 slim 或 ai（上限 1.6s）
      const racedFallback = await Promise.race([
        slimPromise.then((s) => ({ kind: 'slim' as const, s })),
        aiPromise.then((a) => ({ kind: 'full' as const, a })),
        new Promise<{ kind: 'timeout' }>((resolve) => setTimeout(() => resolve({ kind: 'timeout' }), 1600)),
      ]);
      if (racedFallback.kind === 'full' && racedFallback.a) aiRich = racedFallback.a;
      else if (racedFallback.kind === 'slim' && racedFallback.s) slimRich = racedFallback.s;
    }

    if (freeDict) sources.push('Oxford/Wiktionary Phonetics');
    if (related.length > 0) sources.push('Datamuse Lexicon');
    if (aiRich) sources.push('Cambridge Bilingual Standard');
    else if (slimRich) sources.push('ONE Lexicon · 极速精解');

    // 若 slim 抢先到达，将其融入 aiRich 兼容结构与 freeDict 合并（音标/音频 + 中文核心义一步到位）
    const effectiveRich: Partial<AuthoritativeDictionaryEntry> | null =
      aiRich ||
      (slimRich
        ? {
            lemma: slimRich.lemma,
            ukPhonetic: freeDict?.ukPhonetic || slimRich.reading,
            usPhonetic: freeDict?.usPhonetic || slimRich.reading,
            etymology: slimRich.root,
            usageNote: slimRich.usage,
            contextMeaning: slimRich.contextMeaning,
            wordForms: slimRich.wordForms || [],
            synonyms: slimRich.synonyms || [],
            antonyms: slimRich.antonyms || [],
            senses:
              slimRich.meaningZh || slimRich.meaningEn
                ? [
                    {
                      partOfSpeech: slimRich.partOfSpeech || freeDict?.senses?.[0]?.partOfSpeech || 'term',
                      definitionEn: slimRich.meaningEn || freeDict?.senses?.[0]?.definitionEn || '',
                      definitionZh: slimRich.meaningZh,
                      examples: slimRich.example ? [{ en: slimRich.example }] : freeDict?.senses?.[0]?.examples || [],
                    },
                    ...(freeDict?.senses || []).slice(1, 3),
                  ]
                : undefined,
          }
        : null);

    const entry = buildEnglishEntry(normalizedWord, freeDict, effectiveRich, related, sources);
    if (!aiRich) {
      entry.partial = true;
      scheduleEnBgFinish();
    }
    if (entry.senses.length > 0 && !entry.partial) {
      setCached(exactKey, entry);
      setCached(baseKey, { ...entry, contextMeaning: undefined });
    } else if (entry.senses.length > 0 && entry.partial) {
      setCached(baseKey, { ...entry, contextMeaning: undefined });
    }
    return entry;
  }

  // Non-English (Arabic, Chinese, etc.)：
  // 极速三车道竞速：Slim 双车道（Gemini ∥ Kilo）+ 全量富集 + Wiktionary 并行；
  // 1.5s 硬预算出第一屏中文精解，全量在后台补全并写盘，二次点击 0ms 瞬开。
  const slimPromise = fetchSlimDictionaryEntry(normalizedWord, contextSentence);
  const aiPromise = fetchAiCambridgeEnrichment(normalizedWord, detectedLang, contextSentence);
  const wikiPromise = fetchWiktionaryBasic(normalizedWord, detectedLang);

  const scheduleBackgroundFinish = () => {
    if (enrichInFlight.has(exactKey)) return;
    enrichInFlight.add(exactKey);

    // Wiktionary remains useful even when it misses the first-response budget:
    // cache it later as a basic entry without delaying the current response.
    void wikiPromise.then((wikiSenses) => {
      if (!wikiSenses?.length) return;
      const cachedBase = getCached(baseKey);
      if (cachedBase && !cachedBase.partial) return;
      const wikiEntry = buildMultilingualEntry(normalizedWord, detectedLang, null, ['Wiktionary']);
      wikiEntry.senses = wikiSenses;
      wikiEntry.sources = ['Wiktionary'];
      wikiEntry.partial = true;
      setCached(baseKey, { ...wikiEntry, contextMeaning: undefined });
    }).catch(() => {});

    void (async () => {
      try {
        const slimDone = await slimPromise.catch(() => null);
        if (slimDone) {
          const slimEntry = buildEntryFromSlim(normalizedWord, detectedLang, slimDone);
          if (slimEntry.senses.length > 0 && !getCached(exactKey)) {
            setCached(baseKey, { ...slimEntry, contextMeaning: undefined });
          }
        }
        const aiDone = await aiPromise.catch(() => null);
        if (!aiDone) return;
        const full = buildMultilingualEntry(normalizedWord, detectedLang, aiDone, ['ONE Multilingual Lexicon']);
        if (full.senses.length > 0) {
          setCached(exactKey, full);
          setCached(baseKey, { ...full, contextMeaning: undefined });
        }
      } catch {
      } finally {
        enrichInFlight.delete(exactKey);
      }
    })();
  };

  const wikiFastLane = wikiPromise.then((wikiSenses) =>
    wikiSenses?.length
      ? { kind: 'wiki' as const, wikiSenses }
      : new Promise<never>(() => {}),
  );
  const raced = await Promise.race([
    slimPromise.then((s) => s ? { kind: 'slim' as const, slim: s } : new Promise<never>(() => {})),
    aiPromise.then((a) => a ? { kind: 'full' as const, aiRich: a } : new Promise<never>(() => {})),
    wikiFastLane,
    new Promise<{ kind: 'timeout' }>((resolve) => setTimeout(() => resolve({ kind: 'timeout' }), 850)),
  ]);
  if (raced.kind === 'slim' && raced.slim) {
    const slimEntry = buildEntryFromSlim(normalizedWord, detectedLang, raced.slim);
    if (slimEntry.senses.length > 0) {
      setCached(baseKey, { ...slimEntry, contextMeaning: undefined });
      scheduleBackgroundFinish();
      return slimEntry;
    }
  }
  if (raced.kind === 'full' && raced.aiRich) {
    const full = buildMultilingualEntry(normalizedWord, detectedLang, raced.aiRich, ['ONE Multilingual Lexicon']);
    if (full.senses.length > 0) {
      setCached(exactKey, full);
      setCached(baseKey, { ...full, contextMeaning: undefined });
      return full;
    }
  }

  if (raced.kind === 'wiki') {
    const wikiEntry = buildMultilingualEntry(normalizedWord, detectedLang, null, ['Wiktionary']);
    wikiEntry.senses = raced.wikiSenses;
    wikiEntry.sources = ['Wiktionary'];
    wikiEntry.partial = true;
    setCached(baseKey, { ...wikiEntry, contextMeaning: undefined });
    scheduleBackgroundFinish();
    return wikiEntry;
  }

  const entry = buildMultilingualEntry(normalizedWord, detectedLang, null, sources);
  entry.partial = true;
  scheduleBackgroundFinish();
  return entry;
}

export function registerAuthoritativeDictionaryRoutes(app: Express) {
  const handleLookup = async (req: Request, res: Response) => {
    const rawWord =
      typeof req.query.word === 'string'
        ? req.query.word
        : typeof req.body?.word === 'string'
        ? req.body.word
        : '';
    const contextSentence =
      typeof req.query.context === 'string'
        ? req.query.context
        : typeof req.body?.contextSentence === 'string'
        ? req.body.contextSentence
        : undefined;

    if (!rawWord.trim()) {
      return res.status(400).json({ success: false, error: '请输入需要查询的词条 / Word is required' });
    }

    try {
      const entry = await lookupAuthoritativeDictionary(rawWord, contextSentence);
      return res.json({ success: true, entry });
    } catch (err: any) {
      return res.status(503).json({
        success: false,
        error: err?.message || '词典服务暂时不可用，请稍后重试。',
      });
    }
  };

  app.get('/api/dictionary/lookup', handleLookup);
  app.post('/api/dictionary/lookup', handleLookup);

  app.get('/api/dictionary/suggest', async (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q || q.length < 1 || !/^[a-zA-Z'-]+$/.test(q)) {
      return res.json({ success: true, suggestions: [] });
    }
    try {
      const r = await fetch(`https://api.datamuse.com/sug?s=${encodeURIComponent(q)}&max=8`, {
        signal: AbortSignal.timeout(2500),
      });
      if (!r.ok) return res.json({ success: true, suggestions: [] });
      const data = await r.json();
      const suggestions = Array.isArray(data)
        ? data.map((item: any) => String(item?.word || '')).filter(Boolean).slice(0, 8)
        : [];
      return res.json({ success: true, suggestions });
    } catch {
      return res.json({ success: true, suggestions: [] });
    }
  });
}

/**
 * 查词在途去重（2026-12-01 提速二轮）：同词+同语境的并发请求（连点/预取/多端）
 * 共用同一次查询，不再各付一份免费词典往返与 AI 调用；完成后即删，不影响磁盘缓存。
 */
const lookupInFlight = new Map<string, Promise<AuthoritativeDictionaryEntry>>();

export function lookupAuthoritativeDictionary(
  rawWord: string,
  contextSentence?: string
): Promise<AuthoritativeDictionaryEntry> {
  const key = `${rawWord.trim().toLowerCase()}|${contextHash(contextSentence)}`;
  const existing = lookupInFlight.get(key);
  if (existing) return existing;
  const pending = lookupAuthoritativeDictionaryInner(rawWord, contextSentence)
    .then((entry) => simplifyDictionaryEntry(entry))
    .finally(() => {
      lookupInFlight.delete(key);
    });
  lookupInFlight.set(key, pending);
  return pending;
}

const BATCH_SYSTEM_INSTRUCTION =
  `你是多语权威词典批量引擎（精通阿拉伯语古典与现代标准语、英语、汉语）。所有中文必须严格使用简体中文。请对输入词列表返回严格 JSON 数组（不要 markdown 代码块），每项结构：{"word":"原词(与输入完全一致)","lemma":"原形","reading":"发音（阿语完整标音Tashkeel+拉丁转写；英语IPA；汉语拼音）","root":"词根(如 ك-ت-ب)或留空","partOfSpeech":"词性","meaningZh":"精准简体中文释义","meaningEn":"concise English gloss","usage":"1条高频搭配(简短简体中文)","synonyms":["近义词最多3个"]}` +
  '\n' +
  CONFIDENTIALITY_LOCK_PROMPT;

/**
 * 整页高频/生词单次批量预热：
 * 1) 命中内存/磁盘缓存的词 0ms 立即返回；
 * 2) 未命中词最多 10 个打包成 1 次并发竞速 AI 调用（Gemini fast ∥ Kilo free），
 *    结果全部写入 dictCache + 磁盘缓存，用户点词直接 0ms 秒开！
 */
export async function lookupBatchWordsFast(
  rawWords: string[],
  bookTitle?: string,
): Promise<Record<string, AuthoritativeDictionaryEntry>> {
  const uniqueClean = Array.from(
    new Set(
      rawWords
        .map((w) => String(w || '').trim().slice(0, 64))
        .filter((w) => w.length >= 2),
    ),
  ).slice(0, 12);

  const out: Record<string, AuthoritativeDictionaryEntry> = {};
  const missing: Array<{ raw: string; normalized: string; lang: 'en' | 'ar' | 'zh' | 'other'; baseKey: string }> = [];

  for (const raw of uniqueClean) {
    const lang = detectLanguage(raw);
    const normalized = lang === 'en' ? raw.toLowerCase().replace(/[^a-z\s'-]/g, '').trim() : raw;
    if (!normalized) continue;
    const keyWord = lang === 'ar' ? normalizeArabicForKey(normalized) : normalized.toLowerCase();
    const baseKey = `${lang}:${keyWord}:`;
    const hit = getCached(baseKey);
    if (hit && hit.senses.length > 0) {
      out[raw] = hit;
    } else {
      missing.push({ raw, normalized, lang, baseKey });
    }
  }

  if (missing.length === 0) return out;

  const batchSlice = missing.slice(0, 10);
  const prompt = [
    bookTitle ? `书籍背景：《${String(bookTitle).slice(0, 80)}》` : '',
    `请依次解释以下 ${batchSlice.length} 个词条（严格按 JSON 数组输出，顺序与词条对应）：`,
    batchSlice.map((m, idx) => `${idx + 1}. ${m.raw}`).join('\n'),
  ]
    .filter(Boolean)
    .join('\n');

  const controller = new AbortController();
  const parseBatch = (text: string): any[] | null => {
    const cleaned = (text || '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
    const match = cleaned.match(/\[[\s\S]*\]/);
    if (!match) return null;
    try {
      const arr = JSON.parse(match[0]);
      return Array.isArray(arr) ? arr : null;
    } catch {
      return null;
    }
  };

  const geminiLane = (async () => {
    try {
      const r = await runUnifiedAiTurn({
        systemInstruction: BATCH_SYSTEM_INSTRUCTION,
        prompt,
        speed: 'fast',
        mode: 'library-fast',
        responseMimeType: 'application/json',
        maxTokens: 1600,
        temperature: 0.15,
        signal: controller.signal,
      });
      return parseBatch(r.content || '');
    } catch {
      return null;
    }
  })();

  const fastRouterLane = fetchSlimViaFastRouter(prompt, BATCH_SYSTEM_INSTRUCTION, 1600, controller.signal)
    .then((raw) => (raw ? parseBatch(raw) : null))
    .catch(() => null);

  const kiloLane = (async () => {
    try {
      const res = await fetch('https://api.kilo.ai/api/gateway/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(7500)]),
        body: JSON.stringify({
          model: 'nvidia/nemotron-3.5-super-vl:free',
          max_tokens: 1500,
          temperature: 0.2,
          reasoning: { effort: 'none' },
          include_reasoning: false,
          messages: [
            { role: 'system', content: BATCH_SYSTEM_INSTRUCTION },
            { role: 'user', content: prompt },
          ],
        }),
      });
      if (!res.ok) return null;
      const json: any = await res.json().catch(() => null);
      return parseBatch(String(json?.choices?.[0]?.message?.content || ''));
    } catch {
      return null;
    }
  })();

  let items: any[] | null = null;
  try {
    items = await new Promise<any[] | null>((resolve) => {
      let remaining = 3;
      const timer = setTimeout(() => resolve(null), 6800);
      for (const lane of [fastRouterLane, geminiLane, kiloLane]) {
        void lane.then((r) => {
          if (r && r.length > 0) {
            clearTimeout(timer);
            resolve(r);
          } else if (--remaining === 0) {
            clearTimeout(timer);
            resolve(null);
          }
        });
      }
    });
  } finally {
    controller.abort();
  }

  if (Array.isArray(items)) {
    const byNorm = new Map(
      batchSlice.map((m) => [
        m.lang === 'ar' ? normalizeArabicForKey(m.normalized) : m.normalized.toLowerCase(),
        m,
      ]),
    );
    items.forEach((rawItem, idx) => {
      if (!rawItem || typeof rawItem !== 'object') return;
      const item = scrubStructuredStrings(rawItem) as any;
      const itemWord = String(item.word || '').trim();
      const lookupKey = itemWord
        ? detectLanguage(itemWord) === 'ar'
          ? normalizeArabicForKey(itemWord)
          : itemWord.toLowerCase()
        : '';
      const target = (lookupKey && byNorm.get(lookupKey)) || batchSlice[idx];
      if (!target) return;
      const entry = buildEntryFromSlim(target.normalized, target.lang, {
        lemma: item.lemma,
        reading: item.reading,
        root: item.root,
        partOfSpeech: item.partOfSpeech,
        meaningZh: item.meaningZh,
        meaningEn: item.meaningEn,
        usage: item.usage,
        synonyms: Array.isArray(item.synonyms) ? item.synonyms : [],
      });
      if (entry.senses.length > 0) {
        // Keep partial=true so full context/examples still upgrade seamlessly when user taps in a specific sentence
        setCached(target.baseKey, { ...entry, contextMeaning: undefined });
        out[target.raw] = entry;
      }
    });
  }

  return out;
}

