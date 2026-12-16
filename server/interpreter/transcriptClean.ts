/**
 * ONE INTERPRETER — 听力纠错 + 意图理解 + 中文目标只出中文（2026-12-12 追加定版）
 *
 * 用户原话：普通话可能不标准、发音不准、有错别字/口误时，它自己要自动识别、
 * 理解意思、改过来再翻，不要把错的音字面翻成别的东西；翻成中文时只出中文。
 *
 * 三层：
 * 1. 规则层（同步、0 延迟、每句都跑）：常见同音错字、口误重复、标点。
 *    只收录高频且上下文能判定的，宁可不改也不错改。
 * 2. AI 层（免费 One AI 路由池，不走任何付费钥匙）：规则层发现可疑错字、
 *    或文本含同音混淆触发词时，用免费模型按“只纠错、不改写、不扩写”
 *    的指令理解整句意思再纠正；超时 4.5 秒、失败即回原文，不阻塞翻译。
 * 3. 中文目标 enforcement：目标语为中文时，输出只允许简体中文（+数字/
 *    常用符号）；混入的阿拉伯文/拉丁文一律去掉；整段都被翻错语种时，
 *    用免费 AI 路重翻一次（指令只输出简体中文）。
 *
 * 诚实边界：规则层只覆盖高频错字；AI 层受免费模型能力与延迟限制，
 * 重口音、方言词、罕见人名、专业术语仍可能纠不准，报告里如实写清。
 */
import { oneAiRouter } from '../oneAi/router.ts';
import { normalizeChineseScript, toSimplifiedChinese } from './chineseScript.ts';

export interface CleanResult {
  /** 纠正后的原文（供翻译用；原始 ASR 文本不动，另存） */
  text: string;
  /** 是否纠正过 */
  corrected: boolean;
  /** 纠了什么（给日志/调试用，不展示给用户） */
  corrections: string[];
}

const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+/g;
const LATIN_RE = /[A-Za-z]+/g;
const CJK_RE = /[\u4E00-\u9FFF]/;

/** 去掉译文里混入的其他语言文字，并强制转换为规范简体中文。 */
export function sanitizeChineseOutput(text: string): { text: string; removedForeign: boolean } {
  const before = String(text || '');
  let out = before.replace(ARABIC_RE, '').replace(LATIN_RE, () => '');
  out = toSimplifiedChinese(out);
  out = out.replace(/[ \t]{2,}/g, ' ').replace(/\s+([，。！？、；：])/g, '$1').trim();
  return { text: out, removedForeign: out !== before.trim() };
}

/**
 * 目标中文 enforcement：清理后若剩不下什么（整段被翻成别的语言），
 * 标记 needsRetranslate，由调用方用免费 AI 路重翻一次。
 */
export function enforceChineseOnly(text: string): {
  text: string;
  removedForeign: boolean;
  needsRetranslate: boolean;
} {
  const { text: cleaned, removedForeign } = sanitizeChineseOutput(text);
  const origLen = String(text || '').trim().length;
  const needsRetranslate =
    origLen >= 4 && (cleaned.length === 0 || cleaned.length < origLen * 0.3);
  return { text: needsRetranslate ? '' : cleaned, removedForeign, needsRetranslate };
}

/* ---------------- 规则层：中文常见同音/口误 ---------------- */
const ZH_RULES: Array<{ re: RegExp; to: string; note: string }> = [
  { re: /在次/g, to: '再次', note: '在次→再次' },
  { re: /以经/g, to: '已经', note: '以经→已经' },
  { re: /已后/g, to: '以后', note: '已后→以后' },
  { re: /以候/g, to: '以后', note: '以候→以后' },
  { re: /做天/g, to: '昨天', note: '做天→昨天' },
  { re: /名天/g, to: '明天', note: '名天→明天' },
  { re: /他门/g, to: '他们', note: '他门→他们' },
  { re: /我门/g, to: '我们', note: '我门→我们' },
  { re: /你门/g, to: '你们', note: '你门→你们' },
  { re: /跟据/g, to: '根据', note: '跟据→根据' },
  { re: /做业/g, to: '作业', note: '做业→作业' },
  { re: /什么时后/g, to: '什么时候', note: '什么时后→什么时候' },
  { re: /什莫/g, to: '什么', note: '什莫→什么' },
  { re: /这末/g, to: '这么', note: '这末→这么' },
  { re: /(去|来|想|要|准备)意思一下/g, to: '$1试一下', note: '意思一下→试一下（去/来/要后）' },
  { re: /学系(语言|中文|阿拉伯语|英语|阿语)/g, to: '学习$1', note: '学系→学习' },
  { re: /发生/g, to: '发生', note: '' },
  { re: /申情/g, to: '申请', note: '申情→申请' },
  { re: /因该/g, to: '应该', note: '因该→应该' },
  { re: /在吗/g, to: '在吗', note: '' },
  { re: /那摩/g, to: '那么', note: '那摩→那么' },
  { re: /怎末/g, to: '怎么', note: '怎末→怎么' },
  { re: /因位/g, to: '因为', note: '因位→因为' },
  { re: /所依/g, to: '所以', note: '所依→所以' },
  { re: /但事/g, to: '但是', note: '但事→但是' },
  { re: /没关西/g, to: '没关系', note: '没关西→没关系' },
  { re: /对不其/g, to: '对不起', note: '对不其→对不起' },
  { re: /不好以思/g, to: '不好意思', note: '不好以思→不好意思' },
  { re: /麻凡/g, to: '麻烦', note: '麻凡→麻烦' },
  { re: /帮满/g, to: '帮忙', note: '帮满→帮忙' },
  { re: /介少/g, to: '介绍', note: '介少→介绍' },
  { re: /建意/g, to: '建议', note: '建意→建议' },
  { re: /需药/g, to: '需要', note: '需药→需要' },
  { re: /决得/g, to: '觉得', note: '决得→觉得' },
  { re: /觉的/g, to: '觉得', note: '觉的→觉得' },
  { re: /知到/g, to: '知道', note: '知到→知道' },
  { re: /一会而/g, to: '一会儿', note: '一会而→一会儿' },
  { re: /有木有/g, to: '有没有', note: '有木有→有没有' },
];

/* ---------------- 规则层：英文常见同音 ---------------- */
const EN_RULES: Array<{ re: RegExp; to: string; note: string }> = [
  { re: /\btheir (is|are|was|were|will|going|coming|here|there)\b/gi, to: "they're $1", note: "their→they're" },
  { re: /\byour (welcome|right|going|coming|here|wrong|late)\b/gi, to: "you're $1", note: "your→you're" },
  { re: /\bto (much|many|late|early|big|small|fast|slow|hard|easy|tired)\b/gi, to: 'too $1', note: 'to→too' },
  { re: /\bwould of\b/gi, to: 'would have', note: 'would of→would have' },
  { re: /\bcould of\b/gi, to: 'could have', note: 'could of→could have' },
  { re: /\bshould of\b/gi, to: 'should have', note: 'should of→should have' },
  { re: /\bthen I (went|said|did|was|am)\b/gi, to: 'than I $1', note: '' },
];

/* ---------------- 规则层：阿语常见 ASR 归一 ---------------- */
function cleanArabicRules(text: string): { text: string; corrections: string[] } {
  const corrections: string[] = [];
  let out = text;
  const before = out;
  out = out.replace(/ـ/g, ''); // 去掉拉长符
  out = out.replace(/[أإآٱ]/g, 'ا');
  out = out.replace(/ى/g, 'ي');
  if (out !== before) corrections.push('阿语字母归一（أ/إ/آ→ا、ى→ي、去拉长符）');
  return { text: out, corrections };
}

export function cleanTranscriptRules(
  text: string,
  lang: string,
): { text: string; changed: boolean; corrections: string[] } {
  const corrections: string[] = [];
  let out = String(text || '');
  const norm = (lang || 'auto').toLowerCase();

  // 口误重复：同一字连说 3 次以上压成 1 次（我我我→我；但保留哈哈等笑声不压）
  const beforeRepeat = out;
  out = out.replace(/([\u4E00-\u9FFF])\1{2,}/g, (m, ch) => (ch === '哈' || ch === '呵' ? m : ch));
  if (out !== beforeRepeat) corrections.push('去掉口误重复字');

  if (norm.startsWith('zh') || norm.startsWith('yue') || norm === 'auto' || /[\u4E00-\u9FFF]/.test(out)) {
    const simplified = normalizeChineseScript(out, norm);
    if (simplified !== out) {
      out = simplified;
      corrections.push('繁体转简体');
    }
    for (const r of ZH_RULES) {
      if (!r.note) continue;
      if (r.re.test(out)) {
        out = out.replace(r.re, r.to);
        corrections.push(r.note);
      }
    }
  }
  if (norm.startsWith('ar') || norm === 'auto' || /[\u0600-\u06FF]/.test(out)) {
    const ar = cleanArabicRules(out);
    out = ar.text;
    corrections.push(...ar.corrections);
  }
  if (norm.startsWith('en') || norm === 'auto' || /[A-Za-z]{2,}/.test(out)) {
    for (const r of EN_RULES) {
      if (!r.note) continue;
      if (r.re.test(out)) {
        out = out.replace(r.re, r.to);
        corrections.push(r.note);
      }
    }
  }
  return { text: out, changed: out !== text, corrections };
}

/** 是否值得跑 AI 纠错：含高频同音混淆词，或规则层已改过。 */
function needsAiCorrection(text: string, ruleChanged: boolean): boolean {
  if (ruleChanged) return true;
  if (text.length < 5) return false;
  return /(意思|试试|在次|以经|做天|名天|他门|我门|跟据|做业|因该|那摩|怎末|申情|学系|没关西|决得|需药|有木有|什么时后|什莫)/.test(text);
}

/**
 * AI 纠错（免费 One AI 路由池）：只纠正听错的字词/口误，理解整句意思，
 * 不改写、不扩写、不改变原意；输出 JSON。超时 4.5 秒，失败回原文。
 */
export async function correctTranscriptWithAi(
  text: string,
  lang: string,
): Promise<{ text: string; changed: boolean; note: string }> {
  const langName = lang.startsWith('zh') ? '中文' : lang.startsWith('ar') ? '阿拉伯语' : lang.startsWith('en') ? '英语' : '原文语言';
  const prompt =
    `你是一名同声传译的听力纠错员。以下是一句${langName}口语的语音识别结果，说话人普通话可能不标准、发音不准、有口误或错别字。` +
    `请结合上下文和说话人的意思，只纠正听错的字词、口误和错别字，还原他真正想说的话；不要改写、不要扩写、不要改变原意、不要加解释。` +
    `如果本来就没错，原样返回。只输出 JSON：{"corrected":"纠正后的整句","changed":true/false}\n\n识别结果：${text}`;
  try {
    const routed = await Promise.race([
      oneAiRouter.executeUnifiedTurn({
        requestId: `interp_clean_${Date.now().toString(36)}`,
        subjectKey: 'system:interpreter-clean',
        userTier: 'admin',
        prompt,
        messages: [{ role: 'user', content: prompt }],
        mode: 'fast',
        maxTokens: 256,
        reasoningEffort: 'none',
        requiresStructuredOutput: true,
        stream: false,
        preferFastest: true,
      }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 4500)),
    ]);
    if (!routed || !routed.success || !routed.content?.trim()) return { text, changed: false, note: 'AI 纠错未返回' };
    const raw = routed.content.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
    const match = raw.match(/\{[\s\S]*\}/);
    const parsed = JSON.parse(match ? match[0] : raw);
    const rawCorrected = String(parsed?.corrected || '').trim();
    const corrected = normalizeChineseScript(rawCorrected, lang);
    if (!corrected || corrected === text) return { text, changed: false, note: '无需纠正' };
    // 安全阀：纠正后长度不能差太多（防止模型改写扩写）
    if (corrected.length > text.length * 2 + 10 || corrected.length < text.length * 0.4) {
      return { text, changed: false, note: 'AI 纠错结果长度异常，已丢弃' };
    }
    return { text: corrected, changed: true, note: 'AI 按上下文纠正' };
  } catch {
    return { text, changed: false, note: 'AI 纠错失败，回原文' };
  }
}

/**
 * 翻译前纠错总入口：规则层每句都跑；可疑时再跑 AI 层。
 * allowAi=false 时只跑规则层（用于首字延迟敏感的流式字幕路）。
 */
export async function cleanTranscriptForTranslation(
  text: string,
  lang: string,
  opts: { allowAi?: boolean } = {},
): Promise<CleanResult> {
  const rule = cleanTranscriptRules(text, lang);
  const corrections = [...rule.corrections];
  if (opts.allowAi !== false && needsAiCorrection(rule.text, rule.changed)) {
    const ai = await correctTranscriptWithAi(rule.text, lang);
    if (ai.changed) {
      corrections.push(ai.note);
      return { text: ai.text, corrected: true, corrections };
    }
  }
  return { text: rule.text, corrected: rule.changed, corrections };
}

/**
 * 目标中文重翻（免费 AI 路）：仅当免费竞速路把整段翻成别的语言时用，
 * 指令只输出简体中文。
 */
export async function retranslateChineseOnly(
  originalText: string,
  sourceLang: string,
): Promise<string | null> {
  const prompt =
    `把下面这句话翻译成简体中文。只输出简体中文译文，不要输出任何其他语言、不要解释、不要加引号。\n\n${originalText}`;
  try {
    const routed = await Promise.race([
      oneAiRouter.executeUnifiedTurn({
        requestId: `interp_zh_${Date.now().toString(36)}`,
        subjectKey: 'system:interpreter-zh-only',
        userTier: 'admin',
        prompt,
        messages: [{ role: 'user', content: prompt }],
        mode: 'fast',
        maxTokens: 512,
        reasoningEffort: 'none',
        stream: false,
        preferFastest: true,
      }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 6000)),
    ]);
    if (!routed || !routed.success) return null;
    const out = sanitizeChineseOutput(routed.content || '').text.trim();
    return out || null;
  } catch {
    return null;
  }
}

export { CJK_RE };
