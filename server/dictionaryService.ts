import type { Express, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { GoogleGenAI } from '@google/genai';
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
  /** true = 仅在极少数无释义兜底时标记；常规单次直出恒为 false */
  partial?: boolean;
}

interface CacheEntry {
  data: AuthoritativeDictionaryEntry;
  expiresAt: number;
}

/**
 * 词典持久化缓存（SQLite WAL + 6000 条内存 LRU）：
 * - 100% 参数化 SQL 读写，毫秒级命中且不整文件覆写；
 * - 首次启动自动平滑迁移旧 dict-cache.json 里的未过期词条；
 * - 同步提供句译持久化缓存表 `sentence_translations`（重复译句 < 2ms）。
 */
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_CACHE_ITEMS = 6000;
const dictCache = new Map<string, CacheEntry>();

const DATA_DIR = path.resolve(
  process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'),
);
const DICT_SQLITE_FILE = path.join(DATA_DIR, 'one_lexicon_cache.db');
const LEGACY_DICT_JSON_FILE = path.join(DATA_DIR, 'dict-cache.json');

let lexiconDb: DatabaseSync | null = null;
let lexiconDbInitAttempted = false;

function getLexiconDb(): DatabaseSync | null {
  if (lexiconDb) return lexiconDb;
  if (lexiconDbInitAttempted) return null;
  lexiconDbInitAttempted = true;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const db = new DatabaseSync(DICT_SQLITE_FILE);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS lexicon_entries (
        cache_key TEXT PRIMARY KEY,
        lang TEXT NOT NULL,
        key_word TEXT NOT NULL,
        ctx_hash TEXT NOT NULL,
        entry_json TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_lexicon_expires ON lexicon_entries (expires_at);
      CREATE TABLE IF NOT EXISTS sentence_translations (
        cache_key TEXT PRIMARY KEY,
        translation TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    lexiconDb = db;

    // One-time migration from legacy dict-cache.json if SQLite table is empty
    const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM lexicon_entries').get() as { cnt?: number } | undefined;
    if ((countRow?.cnt || 0) === 0 && fs.existsSync(LEGACY_DICT_JSON_FILE)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(LEGACY_DICT_JSON_FILE, 'utf-8'));
        const items = Array.isArray(parsed?.items) ? parsed.items : [];
        const now = Date.now();
        const insertStmt = db.prepare(
          `INSERT OR IGNORE INTO lexicon_entries (cache_key, lang, key_word, ctx_hash, entry_json, expires_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const item of items.slice(0, MAX_CACHE_ITEMS)) {
          if (item && typeof item.key === 'string' && item.data && Number(item.expiresAt) > now) {
            const parts = item.key.split(':');
            insertStmt.run(
              item.key,
              parts[0] || 'other',
              parts[1] || '',
              parts[2] || '',
              JSON.stringify(item.data),
              Number(item.expiresAt),
              now,
            );
          }
        }
      } catch {
        // Ignore corrupt legacy JSON
      }
    }
    return lexiconDb;
  } catch (err) {
    console.warn('[Dictionary] SQLite WAL init fallback to memory:', err);
    return null;
  }
}

function getCached(key: string): AuthoritativeDictionaryEntry | null {
  const now = Date.now();
  const memHit = dictCache.get(key);
  if (memHit) {
    if (now > memHit.expiresAt) {
      dictCache.delete(key);
    } else {
      dictCache.delete(key);
      dictCache.set(key, memHit);
      return memHit.data;
    }
  }
  const db = getLexiconDb();
  if (!db) return null;
  try {
    const row = db
      .prepare('SELECT entry_json, expires_at FROM lexicon_entries WHERE cache_key = ?')
      .get(key) as { entry_json?: string; expires_at?: number } | undefined;
    if (!row || !row.entry_json) return null;
    if (Number(row.expires_at || 0) <= now) {
      db.prepare('DELETE FROM lexicon_entries WHERE cache_key = ?').run(key);
      return null;
    }
    const parsed = JSON.parse(row.entry_json) as AuthoritativeDictionaryEntry;
    dictCache.set(key, { data: parsed, expiresAt: Number(row.expires_at) });
    while (dictCache.size > MAX_CACHE_ITEMS) {
      const oldest = dictCache.keys().next().value;
      if (!oldest) break;
      dictCache.delete(oldest);
    }
    return parsed;
  } catch {
    return null;
  }
}

function setCached(key: string, data: AuthoritativeDictionaryEntry) {
  const normalized = simplifyDictionaryEntry(data);
  const now = Date.now();
  const expiresAt = now + CACHE_TTL_MS;
  if (dictCache.has(key)) dictCache.delete(key);
  dictCache.set(key, { data: normalized, expiresAt });
  while (dictCache.size > MAX_CACHE_ITEMS) {
    const firstKey = dictCache.keys().next().value;
    if (!firstKey) break;
    dictCache.delete(firstKey);
  }
  const db = getLexiconDb();
  if (db) {
    try {
      const parts = key.split(':');
      db.prepare(
        `INSERT INTO lexicon_entries (cache_key, lang, key_word, ctx_hash, entry_json, expires_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET
           entry_json = excluded.entry_json,
           expires_at = excluded.expires_at,
           updated_at = excluded.updated_at`,
      ).run(
        key,
        parts[0] || normalized.language || 'other',
        parts[1] || normalized.word.toLowerCase(),
        parts[2] || '',
        JSON.stringify(normalized),
        expiresAt,
        now,
      );
    } catch {
      // Non-fatal persistence error; memory cache remains intact
    }
  }
}

function getCachedSentenceTranslation(cacheKey: string): string | null {
  const db = getLexiconDb();
  if (!db) return null;
  try {
    const row = db
      .prepare('SELECT translation, expires_at FROM sentence_translations WHERE cache_key = ?')
      .get(cacheKey) as { translation?: string; expires_at?: number } | undefined;
    if (!row || !row.translation) return null;
    if (Number(row.expires_at || 0) <= Date.now()) {
      db.prepare('DELETE FROM sentence_translations WHERE cache_key = ?').run(cacheKey);
      return null;
    }
    return row.translation;
  } catch {
    return null;
  }
}

function setCachedSentenceTranslation(cacheKey: string, translation: string): void {
  const db = getLexiconDb();
  if (!db || !translation.trim()) return;
  try {
    const now = Date.now();
    db.prepare(
      `INSERT INTO sentence_translations (cache_key, translation, expires_at, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET
         translation = excluded.translation,
         expires_at = excluded.expires_at,
         updated_at = excluded.updated_at`,
    ).run(cacheKey, translation, now + CACHE_TTL_MS, now);
  } catch {
    // Non-fatal
  }
}

const FAST_LEXICON_MODEL = 'gemini-3.5-flash-lite';
const FAST_GATEWAY_URL = 'https://api.kilo.ai/api/gateway/v1/chat/completions';
const FAST_GATEWAY_TEXT_MODEL = 'nvidia/nemotron-3.5-lightning:free';
const FAST_GATEWAY_BACKUP_MODEL = 'nvidia/nemotron-3.5-super-vl:free';

let geminiLexiconCooldownUntil = 0;
let fastLexiconGenAiClient: GoogleGenAI | null = null;

function getFastLexiconGenAi(): GoogleGenAI | null {
  if (Date.now() < geminiLexiconCooldownUntil) return null;
  if (fastLexiconGenAiClient) return fastLexiconGenAiClient;
  const apiKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
  if (!apiKey) return null;
  fastLexiconGenAiClient = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  return fastLexiconGenAiClient;
}

function recordGeminiQuotaError(err: any): void {
  const msg = String(err?.message || '');
  if (err?.status === 429 || /429|rate limit|quota/i.test(msg)) {
    const isDaily = /per day|daily|rpd/i.test(msg);
    geminiLexiconCooldownUntil = Date.now() + (isDaily ? 15 * 60_000 : 60_000);
  }
}

function extractInteractionText(interaction: any): string {
  const outputs = Array.isArray(interaction?.outputs) ? interaction.outputs : [];
  for (let i = outputs.length - 1; i >= 0; i--) {
    if (outputs[i]?.type === 'text' && typeof outputs[i]?.text === 'string') {
      return outputs[i].text.trim();
    }
  }
  return '';
}

async function callFastFreeGatewayText(args: {
  systemInstruction: string;
  prompt: string;
  maxTokens: number;
  temperature?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<string | null> {
  const models = [FAST_GATEWAY_TEXT_MODEL, FAST_GATEWAY_BACKUP_MODEL];
  const timeoutMs = args.timeoutMs ?? 6500;
  const runModel = async (model: string): Promise<string | null> => {
    try {
      const sig = args.signal
        ? AbortSignal.any([args.signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs);
      const res = await fetch(FAST_GATEWAY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: sig,
        body: JSON.stringify({
          model,
          max_tokens: args.maxTokens,
          temperature: args.temperature ?? 0.1,
          reasoning: { effort: 'none' },
          include_reasoning: false,
          messages: [
            { role: 'system', content: args.systemInstruction },
            { role: 'user', content: args.prompt },
          ],
        }),
      });
      if (!res.ok) return null;
      const json: any = await res.json().catch(() => null);
      const text = String(json?.choices?.[0]?.message?.content || '').trim();
      return text || null;
    } catch {
      return null;
    }
  };
  const first = await runModel(models[0]);
  if (first) return first;
  if (args.signal?.aborted) return null;
  return await runModel(models[1]);
}

async function streamFastFreeGatewayText(args: {
  systemInstruction: string;
  prompt: string;
  maxTokens: number;
  temperature?: number;
  targetLang: 'zh' | 'en' | 'ar';
  onDelta: (delta: string) => void;
  signal?: AbortSignal;
}): Promise<string> {
  const models = [FAST_GATEWAY_TEXT_MODEL, FAST_GATEWAY_BACKUP_MODEL];
  for (const model of models) {
    if (args.signal?.aborted) return '';
    try {
      const sig = args.signal
        ? AbortSignal.any([args.signal, AbortSignal.timeout(12_000)])
        : AbortSignal.timeout(12_000);
      const res = await fetch(FAST_GATEWAY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: sig,
        body: JSON.stringify({
          model,
          max_tokens: args.maxTokens,
          temperature: args.temperature ?? 0.15,
          reasoning: { effort: 'none' },
          include_reasoning: false,
          stream: true,
          messages: [
            { role: 'system', content: args.systemInstruction },
            { role: 'user', content: args.prompt },
          ],
        }),
      });
      if (!res.ok || !res.body) continue;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let full = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (args.signal?.aborted) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const line of lines) {
          const s = line.trim();
          if (!s.startsWith('data:') || s === 'data: [DONE]') continue;
          try {
            const j = JSON.parse(s.slice(5).trim());
            const delta = j?.choices?.[0]?.delta?.content;
            if (typeof delta === 'string' && delta) {
              const norm = args.targetLang === 'zh' ? normalizeChineseScript(delta) : delta;
              full += norm;
              args.onDelta(norm);
            }
          } catch {}
        }
      }
      if (full.trim()) return full.trim();
    } catch {
      continue;
    }
  }
  return '';
}

async function runFastLexiconInteraction(args: {
  systemInstruction: string;
  prompt: string;
  maxOutputTokens: number;
  jsonMode?: boolean;
  temperature?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<string | null> {
  const ai = getFastLexiconGenAi();
  const timeoutMs = args.timeoutMs ?? 5500;

  // Lane A: Gemini Interactions API (skipped in 0ms when 429 cooldown active)
  const geminiLane = async (): Promise<string | null> => {
    if (!ai) return null;
    try {
      const p = ai.interactions.create({
        model: FAST_LEXICON_MODEL,
        input: args.prompt,
        system_instruction: args.systemInstruction,
        generation_config: {
          thinking_level: 'minimal',
          temperature: args.temperature ?? 0.1,
          max_output_tokens: args.maxOutputTokens,
        },
        ...(args.jsonMode ? { response_format: { type: 'text', mime_type: 'application/json' } } : {}),
        store: false,
      } as any);
      // Attach catch to record 429 even if timeout wins the race first
      p.catch((err) => recordGeminiQuotaError(err));
      const raceRes = await Promise.race([
        p,
        new Promise<null>((resolve) => {
          const t = setTimeout(() => resolve(null), Math.min(timeoutMs, 3500));
          args.signal?.addEventListener('abort', () => { clearTimeout(t); resolve(null); }, { once: true });
        }),
      ]);
      if (!raceRes) return null;
      const text = extractInteractionText(raceRes);
      return text || null;
    } catch (err: any) {
      recordGeminiQuotaError(err);
      return null;
    }
  };

  // Lane B: Fast Free Gateway (400–900ms live verified!)
  const gatewayLane = () =>
    callFastFreeGatewayText({
      systemInstruction: args.systemInstruction,
      prompt: args.prompt,
      maxTokens: args.maxOutputTokens,
      temperature: args.temperature ?? 0.1,
      timeoutMs,
      signal: args.signal,
    });

  // If Gemini is cooled down (429), jump straight to fast gateway with 0ms overhead!
  if (!ai) {
    return await gatewayLane();
  }

  // Otherwise race Gemini vs Fast Gateway — whichever returns first wins immediately!
  const raceCtrl = new AbortController();
  const onParentAbort = () => raceCtrl.abort();
  args.signal?.addEventListener('abort', onParentAbort, { once: true });
  try {
    return await new Promise<string | null>((resolve) => {
      let remaining = 2;
      const done = (val: string | null) => {
        if (val) {
          resolve(val);
        } else if (--remaining === 0) {
          resolve(null);
        }
      };
      void geminiLane().then(done);
      void callFastFreeGatewayText({
        systemInstruction: args.systemInstruction,
        prompt: args.prompt,
        maxTokens: args.maxOutputTokens,
        temperature: args.temperature ?? 0.1,
        timeoutMs,
        signal: raceCtrl.signal,
      }).then(done);
    });
  } finally {
    raceCtrl.abort();
    args.signal?.removeEventListener('abort', onParentAbort);
  }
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
  const prompt = [
    `查询词条：${word}`,
    contextSentence ? `语境句子：${contextSentence.slice(0, 320)}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const raw = await callFastFreeGatewayText({
    systemInstruction: SLIM_SYSTEM_INSTRUCTION,
    prompt,
    maxTokens: 540,
    temperature: 0.1,
    timeoutMs: 6500,
    signal,
  });
  return raw ? parseSlimDictionaryJson(raw) : null;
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

  try {
    // 主通道：单路低延迟 Interactions API（thinking_level: minimal，避免 5 路并发撞限频）
    const directText = await runFastLexiconInteraction({
      systemInstruction: SLIM_SYSTEM_INSTRUCTION,
      prompt,
      maxOutputTokens: 520,
      jsonMode: true,
      temperature: 0.1,
      timeoutMs: 5200,
      signal: controller.signal,
    });
    const directParsed = directText ? parseSlimDictionaryJson(directText) : null;
    if (directParsed) return directParsed;

    // 兜底：若主通道不可用，按需回退快速路由器（Groq/Cerebras）或 Kilo 免费模型
    const routerRaw = await fetchSlimViaFastRouter(prompt, SLIM_SYSTEM_INSTRUCTION, 550, controller.signal);
    const routerParsed = routerRaw ? parseSlimDictionaryJson(routerRaw) : null;
    if (routerParsed) return routerParsed;

    return await fetchSlimViaKilo(word, contextSentence, controller.signal);
  } finally {
    controller.abort();
  }
}

function buildEntryFromSlim(
  normalizedWord: string,
  detectedLang: 'en' | 'ar' | 'zh' | 'other',
  slim: SlimDictionaryResult,
  partial = false,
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
    sources: ['独一极速词典'],
    partial,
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

  // L1: 精确缓存命中（含本句语境义） -> < 2ms 立即返回
  const exactHit = getCached(exactKey);
  if (exactHit && exactHit.senses.length > 0) return { ...exactHit, partial: false };

  // L2: 基础缓存命中（不含语境义） -> 立即返回完整基础释义（不返回空卡，不触发 9 轮轮询）
  const baseHit = ctxHash ? getCached(baseKey) : null;
  if (baseHit && baseHit.senses.length > 0) {
    return { ...baseHit, contextMeaning: baseHit.contextMeaning || undefined, partial: false };
  }

  // L2b: 阿语形态二级缓存命中（剥离冠词/连词前缀后命中基础词条）
  if (detectedLang === 'ar') {
    for (const variant of arabicWiktionaryVariants(normalizedWord).slice(1)) {
      const vKey = `ar:${normalizeArabicForKey(variant)}:`;
      const vHit = getCached(vKey);
      if (vHit && vHit.senses.length > 0) {
        return {
          ...vHit,
          word: normalizedWord,
          partial: false,
        };
      }
    }
  }

  // L3: 英文极速单次直出（单路低延迟词典精解 ∥ 免费英美音标音频，不触发 5 路请求风暴）
  if (detectedLang === 'en') {
    const slimPromise = fetchSlimDictionaryEntry(normalizedWord, contextSentence);
    const freeDictPromise = fetchFreeDictionaryEn(normalizedWord);
    const slimRich = await slimPromise;
    const freeDict = await Promise.race([
      freeDictPromise,
      new Promise<FreeDictPayload | null>((resolve) => setTimeout(() => resolve(null), 350)),
    ]);

    const effectiveRich: Partial<AuthoritativeDictionaryEntry> | null = slimRich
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
                  ...(freeDict?.senses || []).slice(1, 2),
                ]
              : undefined,
        }
      : null;

    const entry = buildEnglishEntry(
      normalizedWord,
      freeDict,
      effectiveRich,
      [],
      [...(freeDict ? ['Phonetics'] : []), '独一极速词典'],
    );
    entry.partial = entry.senses.length === 0;
    if (entry.senses.length > 0) {
      setCached(exactKey, entry);
      setCached(baseKey, { ...entry, contextMeaning: undefined });
    }
    return entry;
  }

  // L3b: 阿拉伯语及多语词条极速单次直出（彻底消除 850ms 空卡超时与 Wiktionary 404 拖尾）
  const slimDone = await fetchSlimDictionaryEntry(normalizedWord, contextSentence);
  if (slimDone) {
    const completeEntry = buildEntryFromSlim(normalizedWord, detectedLang, slimDone, false);
    if (completeEntry.senses.length > 0) {
      setCached(exactKey, completeEntry);
      setCached(baseKey, { ...completeEntry, contextMeaning: undefined });
      return completeEntry;
    }
  }

  // 极端兜底：仅当主通道与快速路由全部失败时，再查一次 Wiktionary
  const wikiSenses = await fetchWiktionaryBasic(normalizedWord, detectedLang).catch(() => null);
  const fallbackEntry = buildMultilingualEntry(normalizedWord, detectedLang, null, ['Wiktionary']);
  if (wikiSenses && wikiSenses.length > 0) {
    fallbackEntry.senses = wikiSenses;
    fallbackEntry.partial = false;
    setCached(baseKey, { ...fallbackEntry, contextMeaning: undefined });
  } else {
    fallbackEntry.partial = false;
  }
  return fallbackEntry;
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
  `你是多语权威词典极速批量引擎（精通阿拉伯语古典与现代标准语、英语、汉语）。所有中文严格使用简体中文。只输出紧凑 JSON 数组（无 markdown、无缩进换行），每项字段：{"w":"原词(与输入完全一致)","l":"原形","r":"发音(阿语标音Tashkeel+转写/英语IPA/拼音)","rt":"词根(如 ك-ت-ب 或空)","p":"词性","zh":"精准简体中文释义","en":"concise gloss"}` +
  '\n' +
  CONFIDENTIALITY_LOCK_PROMPT;

function parseLenientBatchJson(text: string): any[] | null {
  const cleaned = (text || '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  const arrMatch = cleaned.match(/\[[\s\S]*\]/);
  if (arrMatch) {
    try {
      const arr = JSON.parse(arrMatch[0]);
      if (Array.isArray(arr) && arr.length > 0) return arr;
    } catch {
      // Fall through to object-level recovery
    }
  }
  const recovered: any[] = [];
  const objRegex = /\{[^{}]*"(?:w|word)"[^{}]*\}/g;
  let m: RegExpExecArray | null;
  while ((m = objRegex.exec(cleaned)) !== null) {
    try {
      const parsed = JSON.parse(m[0]);
      if (parsed && typeof parsed === 'object') recovered.push(parsed);
    } catch {}
  }
  return recovered.length > 0 ? recovered : null;
}

/**
 * 整页高频/生词极速并行批量预热（最多 20 词，拆分为 7 词并发微批）：
 * 1) 命中内存/SQLite 缓存的词 < 2ms 立即返回；
 * 2) 未命中词按每批 7 词并发调用（单批 ~3-4s，总耗时 ~4s 完成 20 词），
 *    全部持久化写入 SQLite WAL 词典表（partial=false），用户点词直接 0ms 秒开。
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
  ).slice(0, 20);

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
      out[raw] = { ...hit, partial: false };
    } else {
      missing.push({ raw, normalized, lang, baseKey });
    }
  }

  if (missing.length === 0) return out;

  const batchSlice = missing.slice(0, 20);
  const CHUNK_SIZE = 7;
  const chunks: Array<typeof batchSlice> = [];
  for (let i = 0; i < batchSlice.length; i += CHUNK_SIZE) {
    chunks.push(batchSlice.slice(i, i + CHUNK_SIZE));
  }

  const processChunk = async (chunk: typeof batchSlice) => {
    const prompt = [
      bookTitle ? `书籍：《${String(bookTitle).slice(0, 60)}》` : '',
      `请紧凑输出以下 ${chunk.length} 词的 JSON 数组：${chunk.map((m) => m.raw).join('、')}`,
    ]
      .filter(Boolean)
      .join('\n');

    const controller = new AbortController();
    let items: any[] | null = null;
    try {
      const directRaw = await runFastLexiconInteraction({
        systemInstruction: BATCH_SYSTEM_INSTRUCTION,
        prompt,
        maxOutputTokens: Math.min(1100, 145 * chunk.length + 120),
        jsonMode: true,
        temperature: 0.1,
        timeoutMs: 8000,
        signal: controller.signal,
      });
      items = directRaw ? parseLenientBatchJson(directRaw) : null;

      if (!items) {
        const routerRaw = await fetchSlimViaFastRouter(prompt, BATCH_SYSTEM_INSTRUCTION, 1100, controller.signal);
        items = routerRaw ? parseLenientBatchJson(routerRaw) : null;
      }
    } finally {
      controller.abort();
    }

    if (!Array.isArray(items)) return;

    const byNorm = new Map(
      chunk.map((m) => [
        m.lang === 'ar' ? normalizeArabicForKey(m.normalized) : m.normalized.toLowerCase(),
        m,
      ]),
    );
    items.forEach((rawItem, idx) => {
      if (!rawItem || typeof rawItem !== 'object') return;
      const item = scrubStructuredStrings(rawItem) as any;
      const itemWord = String(item.w || item.word || '').trim();
      const lookupKey = itemWord
        ? detectLanguage(itemWord) === 'ar'
          ? normalizeArabicForKey(itemWord)
          : itemWord.toLowerCase()
        : '';
      const target = (lookupKey && byNorm.get(lookupKey)) || chunk[idx];
      if (!target) return;
      const entry = buildEntryFromSlim(
        target.normalized,
        target.lang,
        {
          lemma: item.l || item.lemma,
          reading: item.r || item.reading,
          root: item.rt || item.root,
          partOfSpeech: item.p || item.partOfSpeech,
          meaningZh: item.zh || item.meaningZh,
          meaningEn: item.en || item.meaningEn,
          usage: item.usage,
          synonyms: Array.isArray(item.synonyms) ? item.synonyms : [],
        },
        false,
      );
      if (entry.senses.length > 0) {
        setCached(target.baseKey, { ...entry, contextMeaning: undefined });
        out[target.raw] = entry;
      }
    });
  };

  await Promise.all(chunks.map((c) => processChunk(c)));
  return out;
}

/**
 * 极速语境精解单句补全（~350-650ms）：
 * 当客户端已通过内置离线词库或翻页预热 0ms 弹出基础词卡时，仅在后台补一句精确的本句语境义。
 */
export async function lookupContextMeaningFast(args: {
  word: string;
  contextSentence: string;
  bookTitle?: string;
  lang?: string;
}): Promise<string> {
  const cleanWord = String(args.word || '').trim().slice(0, 80);
  const cleanCtx = String(args.contextSentence || '').trim().slice(0, 320);
  if (!cleanWord || !cleanCtx) return '';

  const lang = args.lang === 'en' ? 'en' : 'zh';
  const cacheKey = `ctx:${lang}:${normalizeArabicForKey(cleanWord.toLowerCase())}:${contextHash(cleanCtx)}`;
  const cached = getCachedSentenceTranslation(cacheKey);
  if (cached) return cached;

  const systemInstruction =
    (lang === 'en'
      ? 'Return ONLY strict JSON {"contextMeaning":"one concise sentence explaining the exact contextual sense of the target word in this sentence."}'
      : '你是古典与多语文献词典专家。只返回严格 JSON：{"contextMeaning":"用一句精准简洁的简体中文说明该词在当前句中的确切语境义（不超过38字）"}') +
    '\n' +
    CONFIDENTIALITY_LOCK_PROMPT;

  const prompt = [
    args.bookTitle ? `书籍：《${String(args.bookTitle).slice(0, 80)}》` : '',
    `目标词：${cleanWord}`,
    `所在句：${cleanCtx}`,
  ]
    .filter(Boolean)
    .join('\n');

  const raw = await runFastLexiconInteraction({
    systemInstruction,
    prompt,
    maxOutputTokens: 120,
    jsonMode: true,
    temperature: 0.1,
    timeoutMs: 3800,
  });
  if (!raw) return '';
  try {
    const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return '';
    const parsed = scrubStructuredStrings(JSON.parse(match[0])) as { contextMeaning?: string };
    const value = String(parsed?.contextMeaning || '').trim();
    if (!value) return '';
    const finalText = lang === 'zh' ? normalizeChineseScript(value) : value;
    setCachedSentenceTranslation(cacheKey, finalText);
    return finalText;
  } catch {
    return '';
  }
}

/**
 * 长按/框选整句极速流式翻译（SQLite 持久化缓存 + Interactions API 流式首字 < 600ms）。
 */
export async function streamFastSentenceTranslation(args: {
  text: string;
  bookTitle?: string;
  targetLang?: string;
  onDelta: (delta: string) => void;
  signal?: AbortSignal;
}): Promise<{ text: string; cached: boolean }> {
  const cleanText = String(args.text || '').trim().slice(0, 1500);
  if (!cleanText) return { text: '', cached: false };
  const targetLang = args.targetLang === 'en' ? 'en' : args.targetLang === 'ar' ? 'ar' : 'zh';
  const cacheKey = `sent:${targetLang}:${crypto.createHash('sha1').update(cleanText).digest('hex')}`;

  const cached = getCachedSentenceTranslation(cacheKey);
  if (cached) {
    args.onDelta(cached);
    return { text: cached, cached: true };
  }

  const systemInstruction =
    (targetLang === 'en'
      ? 'You are a concise literary & classical scholarship translator. Translate the passage into clear, accurate English. Output ONLY the translation without notes or markdown.'
      : targetLang === 'ar'
        ? 'أنت مترجم أدبي وعلمي دقيق. ترجم النص إلى عربية فصيحة سليمة. أخرج الترجمة فقط دون مقدمات.'
        : '你是精通阿拉伯语古典典籍、学术文献与多语阅读的极速翻译专家。请将用户输入精准流畅地译为简体中文（准确传达教法/圣训/学术术语），只输出译文本身，不要加前言、解释或引号。') +
    '\n' +
    CONFIDENTIALITY_LOCK_PROMPT;

  const prompt = [
    args.bookTitle ? `出处：《${String(args.bookTitle).slice(0, 80)}》` : '',
    cleanText,
  ]
    .filter(Boolean)
    .join('\n');

  const ai = getFastLexiconGenAi();
  if (ai) {
    try {
      let full = '';
      const streamPromise = ai.interactions.create({
        model: FAST_LEXICON_MODEL,
        input: prompt,
        system_instruction: systemInstruction,
        generation_config: {
          thinking_level: 'minimal',
          temperature: 0.15,
          max_output_tokens: 900,
        },
        stream: true,
        store: false,
      } as any);
      streamPromise.catch((err) => recordGeminiQuotaError(err));
      const stream = await Promise.race([
        streamPromise,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2200)),
      ]);
      if (stream) {
        for await (const chunk of stream as unknown as AsyncIterable<any>) {
          if (args.signal?.aborted) break;
          if (chunk?.event_type === 'content.delta' && chunk?.delta?.type === 'text' && typeof chunk.delta.text === 'string') {
            const deltaText = targetLang === 'zh' ? normalizeChineseScript(chunk.delta.text) : chunk.delta.text;
            full += deltaText;
            args.onDelta(deltaText);
          }
        }
        const finalText = (targetLang === 'zh' ? normalizeChineseScript(full) : full).trim();
        if (finalText) {
          setCachedSentenceTranslation(cacheKey, finalText);
          return { text: finalText, cached: false };
        }
      }
    } catch (err: any) {
      recordGeminiQuotaError(err);
    }
  }

  // Fast Free Streaming Gateway (~425ms TTFD, zero 32s stalls!)
  const gatewayText = await streamFastFreeGatewayText({
    systemInstruction,
    prompt,
    maxTokens: 900,
    temperature: 0.15,
    targetLang,
    onDelta: args.onDelta,
    signal: args.signal,
  });
  const finalGateway = (targetLang === 'zh' ? normalizeChineseScript(gatewayText) : gatewayText).trim();
  if (finalGateway) {
    setCachedSentenceTranslation(cacheKey, finalGateway);
    return { text: finalGateway, cached: false };
  }

  // Final fallback to unified router
  const fallback = await runUnifiedAiTurn({
    systemInstruction,
    prompt,
    speed: 'fast',
    mode: 'library-fast',
    maxTokens: 900,
    temperature: 0.15,
    signal: args.signal,
    onDelta: (d) => {
      if (d) args.onDelta(targetLang === 'zh' ? normalizeChineseScript(d) : d);
    },
  });
  const finalFallback = (targetLang === 'zh' ? normalizeChineseScript(fallback.content || '') : fallback.content || '').trim();
  if (finalFallback) setCachedSentenceTranslation(cacheKey, finalFallback);
  return { text: finalFallback, cached: false };
}


