/**
 * High-precision, zero-latency spoken language & dialect detector for ONE Live Interpreter.
 *
 * Designed specifically for real-time bidirectional speech translation:
 *  - Distinguishes CJK (Chinese vs Japanese vs Korean), Arabic (with MSA/Levantine/Egyptian/Gulf dialect hints),
 *    Persian, Urdu, Russian/Cyrillic, Thai, Hindi, Hebrew, Greek, Turkish, Vietnamese,
 *    and major European languages (English, French, Spanish, German, Italian, Portuguese, Indonesian/Malay).
 *  - Resolves exact bidirectional translation routing in AUTO mode so a speaker's utterance
 *    always routes to the correct target language and never leaks opposite-channel echoes.
 */

import { normalizeChineseScript } from './chineseScript.ts';

export type ArabicDialectHint = 'ar-MSA' | 'ar-JO' | 'ar-EG' | 'ar-SA';

export interface SpokenLanguageDetection {
  code: string;
  confidence: number;
  dialectHint?: ArabicDialectHint;
}

const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g;
const PERSIAN_SPECIFIC_RE = /[پچژگکی]/g;
const URDU_SPECIFIC_RE = /[ٹڈڑںےھ]/g;
const HAN_RE = /[\u4E00-\u9FFF\u3400-\u4DBF]/g;
const KANA_RE = /[\u3040-\u309F\u30A0-\u30FF]/g;
const HANGUL_RE = /[\uAC00-\uD7AF\u1100-\u11FF]/g;
const CYRILLIC_RE = /[\u0400-\u04FF]/g;
const THAI_RE = /[\u0E00-\u0E7F]/g;
const DEVANAGARI_RE = /[\u0900-\u097F]/g;
const HEBREW_RE = /[\u0590-\u05FF]/g;
const GREEK_RE = /[\u0370-\u03FF]/g;
const LATIN_RE = /[A-Za-zÀ-ÖØ-öø-ÿĀ-ž]/g;

// Common Jordanian / Levantine conversational markers. These are translation
// hints, not a claim that a short utterance can identify a speaker's exact region.
const LEVANTINE_RE = /(شو|بدي|بدنا|بدك|بدهم|هيك|عشان|كمان|يعني|منيح|هسا|هسه|هلق|لسا|قديش|وين|إشي|اشي|مشان|هاظ|هاظا|هذول|هاد|هاي|مش|فيش)/u;
const EGYPTIAN_RE = /(إزيك|عايز|عاوز|كده|علشان|بتاع|دلوقتي|مفيش|إيه|فين|ازاي|أوي)/u;
const GULF_RE = /(وش|شخبارك|أبغى|ودي|زين|الحين|هذولا|ياخي|ترى|عساك|شلونك)/u;

const LATIN_STOPWORDS: Record<string, RegExp> = {
  en: /\b(the|and|is|are|was|were|have|has|had|this|that|with|you|your|from|they|will|would|what|when|where|how|not|for|can|about|there|just|know|think|want|please|thank|hello|okay)\b/gi,
  fr: /\b(le|la|les|des|est|sont|avec|pour|dans|que|qui|pas|vous|nous|je|tu|il|elle|mais|oui|non|bonjour|merci|très|aussi|comme|cette|être|avoir)\b/gi,
  es: /\b(el|la|los|las|una|uno|que|por|para|con|como|pero|más|muy|está|están|hola|gracias|bueno|quiero|puedo|donde|cuando|porque|también|nosotros|ellos)\b/gi,
  de: /\b(der|die|das|und|ist|sind|nicht|mit|für|auf|ein|eine|ich|sie|wir|haben|werden|aber|auch|noch|wie|was|danke|bitte|hallo|oder|wenn|schon)\b/gi,
  it: /\b(il|lo|la|gli|che|non|per|con|sono|come|anche|questo|questa|ciao|grazie|molto|bene|tutto|perché|quando|dove|essere|avere)\b/gi,
  pt: /\b(que|não|com|uma|para|como|mais|muito|está|estão|olá|obrigado|obrigada|você|isso|também|porque|quando|onde|pode|fazer)\b/gi,
  tr: /\b(ve|bir|bu|için|ile|ama|çok|ben|sen|biz|siz|evet|hayır|merhaba|teşekkür|nasıl|neden|nerede|şimdi|değil|var|yok)\b/gi,
  id: /\b(yang|dan|di|ke|dari|ini|itu|untuk|dengan|tidak|bisa|ada|saya|anda|kami|mereka|juga|sudah|akan|terima|kasih|halo)\b/gi,
};

function countMatches(text: string, re: RegExp): number {
  const m = text.match(re);
  return m ? m.length : 0;
}

function baseCode(code: string | undefined | null): string {
  const s = String(code || '').trim().toLowerCase();
  if (!s || s === 'auto' || s === 'detect' || s === 'und') return 'auto';
  return s.split(/[-_]/)[0];
}

export function detectArabicDialectHint(text: string): ArabicDialectHint {
  if (LEVANTINE_RE.test(text)) return 'ar-JO';
  if (EGYPTIAN_RE.test(text)) return 'ar-EG';
  if (GULF_RE.test(text)) return 'ar-SA';
  return 'ar-MSA';
}

/**
 * Detects the dominant spoken language of a transcript snippet using script analysis
 * + Latin-script lexical scoring, optionally biased only on ties toward candidateA/candidateB.
 */
export function detectSpokenLanguage(
  rawText: string,
  candidateA?: string,
  candidateB?: string,
): SpokenLanguageDetection {
  const text = String(rawText || '').trim();
  if (!text) return { code: 'auto', confidence: 0 };

  const ar = countMatches(text, ARABIC_RE);
  const han = countMatches(text, HAN_RE);
  const kana = countMatches(text, KANA_RE);
  const hangul = countMatches(text, HANGUL_RE);
  const cyrillic = countMatches(text, CYRILLIC_RE);
  const thai = countMatches(text, THAI_RE);
  const deva = countMatches(text, DEVANAGARI_RE);
  const hebrew = countMatches(text, HEBREW_RE);
  const greek = countMatches(text, GREEK_RE);
  const latin = countMatches(text, LATIN_RE);

  const totalLetters = ar + han + kana + hangul + cyrillic + thai + deva + hebrew + greek + latin;
  if (totalLetters === 0) return { code: 'auto', confidence: 0 };

  const cA = baseCode(candidateA);
  const cB = baseCode(candidateB);
  const candidates = new Set([cA, cB].filter((c) => c !== 'auto'));

  // Non-Latin scripts have near-100% precision
  if (kana >= 2 || (kana >= 1 && kana + han >= totalLetters * 0.45)) {
    return { code: 'ja', confidence: Math.min(0.99, (kana + han) / totalLetters) };
  }
  if (hangul >= 2 && hangul >= totalLetters * 0.35) {
    return { code: 'ko', confidence: Math.min(0.99, hangul / totalLetters) };
  }
  if (
    (han >= 2 && han >= Math.max(ar, latin, cyrillic) * 0.6) ||
    (han === 1 && totalLetters === 1 && !candidates.has('ja'))
  ) {
    return { code: 'zh', confidence: Math.min(0.99, han / totalLetters) };
  }
  if (ar >= 2 && ar >= Math.max(han, latin, cyrillic) * 0.5) {
    const urduHits = countMatches(text, URDU_SPECIFIC_RE);
    const persianHits = countMatches(text, PERSIAN_SPECIFIC_RE);
    if (urduHits >= 2 || (candidates.has('ur') && !candidates.has('ar') && urduHits >= 1)) {
      return { code: 'ur', confidence: 0.92 };
    }
    if ((persianHits >= 2 && !candidates.has('ar')) || (candidates.has('fa') && !candidates.has('ar'))) {
      return { code: 'fa', confidence: 0.92 };
    }
    return {
      code: 'ar',
      confidence: Math.min(0.99, ar / totalLetters),
      dialectHint: detectArabicDialectHint(text),
    };
  }
  if (cyrillic >= 3 && cyrillic >= totalLetters * 0.45) {
    return { code: 'ru', confidence: Math.min(0.98, cyrillic / totalLetters) };
  }
  if (thai >= 3 && thai >= totalLetters * 0.45) {
    return { code: 'th', confidence: Math.min(0.98, thai / totalLetters) };
  }
  if (deva >= 3 && deva >= totalLetters * 0.45) {
    return { code: 'hi', confidence: Math.min(0.98, deva / totalLetters) };
  }
  if (hebrew >= 3 && hebrew >= totalLetters * 0.45) {
    return { code: 'he', confidence: Math.min(0.98, hebrew / totalLetters) };
  }
  if (greek >= 3 && greek >= totalLetters * 0.45) {
    return { code: 'el', confidence: Math.min(0.98, greek / totalLetters) };
  }

  // Latin-script language disambiguation
  if (latin >= 2) {
    // Vietnamese & Turkish distinctive diacritics
    if (/[ăâđêôơưĂÂĐÊÔƠƯ]|[àáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i.test(text) && /[ăđơưệộờứ]/i.test(text)) {
      return { code: 'vi', confidence: 0.94 };
    }
    if (/[ğşıİçöü]/i.test(text) && /[ğşıİ]/.test(text)) {
      return { code: 'tr', confidence: 0.93 };
    }

    let bestLang = '';
    let bestScore = 0;
    for (const [lang, re] of Object.entries(LATIN_STOPWORDS)) {
      const hits = countMatches(text, re);
      const bonus = candidates.has(lang) ? 0.35 : 0;
      const score = hits + (hits > 0 ? bonus : 0);
      if (score > bestScore) {
        bestScore = score;
        bestLang = lang;
      }
    }
    if (bestLang && bestScore >= 1) {
      return { code: bestLang, confidence: Math.min(0.95, 0.65 + bestScore * 0.08) };
    }

    // Short Latin snippet (e.g. "Hello" or proper noun): prefer Latin-script candidate if one exists
    const latinCandidates = [...candidates].filter((c) =>
      ['en', 'fr', 'es', 'de', 'it', 'pt', 'tr', 'id', 'ms', 'vi', 'nl', 'pl'].includes(c),
    );
    if (latinCandidates.length === 1) {
      return { code: latinCandidates[0], confidence: 0.72 };
    }
    return { code: 'en', confidence: 0.62 };
  }

  return { code: 'auto', confidence: 0 };
}

/**
 * Resolves exact channel ('A' vs 'B'), source language, and target language for an utterance
 * in bidirectional AUTO mode (or locked A/B mode).
 */
export function resolveBidirectionalRoute(opts: {
  text: string;
  langA: string;
  langB: string;
  lockedDir?: 'A' | 'B' | null;
}): {
  dir: 'A' | 'B';
  sourceLanguage: string;
  targetLanguage: string;
  confidence: number;
  dialectHint?: ArabicDialectHint;
} {
  const normA = baseCode(opts.langA) === 'auto' ? 'zh' : baseCode(opts.langA);
  const normB = baseCode(opts.langB) === 'auto' ? 'en' : baseCode(opts.langB);
  const det = detectSpokenLanguage(opts.text, normA, normB);

  if (opts.lockedDir === 'A') {
    const src = det.code !== 'auto' && det.confidence >= 0.7 ? det.code : normA;
    return {
      dir: 'A',
      sourceLanguage: src,
      targetLanguage: normB,
      confidence: det.confidence,
      dialectHint: det.dialectHint,
    };
  }
  if (opts.lockedDir === 'B') {
    const src = det.code !== 'auto' && det.confidence >= 0.7 ? det.code : normB;
    return {
      dir: 'B',
      sourceLanguage: src,
      targetLanguage: normA,
      confidence: det.confidence,
      dialectHint: det.dialectHint,
    };
  }

  // AUTO bidirectional routing: match detected language against pair (A <-> B)
  if (det.code !== 'auto') {
    if (det.code === normB) {
      return {
        dir: 'B',
        sourceLanguage: normB,
        targetLanguage: normA,
        confidence: det.confidence,
        dialectHint: det.dialectHint,
      };
    }
    if (det.code === normA) {
      return {
        dir: 'A',
        sourceLanguage: normA,
        targetLanguage: normB,
        confidence: det.confidence,
        dialectHint: det.dialectHint,
      };
    }
    // Speaker used a third language (e.g. French when pair is Chinese <-> Arabic):
    // Translate into user's own language (normA) and tag the true detected source language!
    return {
      dir: 'B',
      sourceLanguage: det.code,
      targetLanguage: normA,
      confidence: det.confidence,
      dialectHint: det.dialectHint,
    };
  }

  return {
    dir: 'A',
    sourceLanguage: normA,
    targetLanguage: normB,
    confidence: 0,
  };
}

/**
 * In dual-channel AUTO mode, checks whether an output on channel X is actually an
 * opposite-channel echo (i.e. speaker spoke in channel X's target language and channel X
 * echoed back almost the same string instead of translating).
 */
export function isOppositeChannelEcho(
  sourceText: string,
  translatedText: string,
  targetLanguage: string,
): boolean {
  const src = String(sourceText || '').trim();
  const tgt = String(translatedText || '').trim();
  if (!src || !tgt) return false;

  const targetBase = baseCode(targetLanguage);
  if (targetBase === 'auto') return false;

  const srcDet = detectSpokenLanguage(src, targetBase);
  if (srcDet.code !== targetBase || srcDet.confidence < 0.78) {
    return false;
  }

  // Source is strongly in the target language already.
  // Check normalized similarity between source & output to confirm echo.
  const norm = (v: string) =>
    v
      .toLowerCase()
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/[أإآ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي')
      .replace(/[\s.,!?;:，。！？；：、؟،"'«»()[\]{}\-—…]+/gu, '');
  const a = norm(src);
  const b = norm(tgt);
  if (!a || !b) return false;
  if (a === b || a.includes(b) || b.includes(a)) return true;

  // Token overlap check for slightly re-punctuated echoes
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length > b.length ? a : b;
  let shared = 0;
  for (let i = 0; i < shorter.length - 1; i++) {
    if (longer.includes(shorter.slice(i, i + 2))) shared++;
  }
  const ratio = shorter.length > 1 ? shared / (shorter.length - 1) : 0;
  return ratio >= 0.72;
}


function normalizeEchoText(v: string): string {
  return String(v || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\s.,!?;:，。！？；：、؟،"'«»()[\]{}\-—…]+/gu, '');
}

/**
 * Checks whether newly recognized microphone ASR text is actually an acoustic speaker echo
 * of a translation this socket recently spoke aloud (e.g. "day of our lives, We should live it."
 * leaking back into the mic from the loudspeaker).
 */
export function isRecentEmittedTranslationEcho(
  incomingText: string,
  recentOutputs: ReadonlyArray<{ text: string; at: number }>,
  nowMs = Date.now(),
  windowMs = 11_000,
): boolean {
  const inc = normalizeEchoText(incomingText);
  if (inc.length < 5) return false;

  for (let i = recentOutputs.length - 1; i >= 0; i--) {
    const item = recentOutputs[i];
    if (nowMs - item.at > windowMs) continue;
    const out = normalizeEchoText(item.text);
    if (out.length < 5) continue;

    // Exact or substring match (catches tail fragments like "day of our lives we should live it")
    if (out.includes(inc) || (inc.length >= 10 && inc.includes(out))) {
      return true;
    }

    // Character-bigram containment ratio (catches slight ASR mishearings of speaker output)
    const shorter = inc.length <= out.length ? inc : out;
    const longer = inc.length > out.length ? inc : out;
    if (shorter.length >= 6) {
      let hits = 0;
      const total = shorter.length - 1;
      for (let k = 0; k < total; k++) {
        if (longer.includes(shorter.slice(k, k + 2))) hits++;
      }
      if (hits / total >= 0.65) return true;
    }
  }
  return false;
}

/**
 * Cleans common cross-script ASR glitches (such as Gemini Live outputting Japanese hiragana
 * "お" for Chinese "我" or "の" for "的" inside Mandarin speech) and collapses choppy duplicate punctuation.
 */
export function sanitizeAsrScriptArtifacts(rawText: string, sourceLang?: string): string {
  let text = String(rawText || '').trim();
  if (!text) return '';

  const base = baseCode(sourceLang);
  const hanCount = countMatches(text, HAN_RE);
  const kanaCount = countMatches(text, KANA_RE);

  // If spoken language is Chinese (or overwhelmingly Han with 1-3 stray kana glitches)
  if (base === 'zh' || (hanCount >= 3 && kanaCount > 0 && kanaCount <= 3 && hanCount >= kanaCount * 2)) {
    text = text
      .replace(/お(?=[\u4E00-\u9FFF])/g, '我')
      .replace(/(?<=[\u4E00-\u9FFF])の(?=[\u4E00-\u9FFF])/g, '的')
      .replace(/[ぁ-んァ-ヶ]/g, (ch) => (ch === 'お' ? '我' : ch === 'の' ? '的' : ''));
  }

  // Collapse awkward repeated or mid-clause broken punctuation
  text = text
    .replace(/([，。！？；：,.!?])\s*([，。！？；：,.!?])+/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (base !== 'ja' && !(base !== 'zh' && base !== 'yue' && KANA_RE.test(text))) {
    text = normalizeChineseScript(text, sourceLang);
  }

  return text;
}

/**
 * Returns true when two language codes refer to the same explicit base language (e.g. zh-CN and zh).
 */
export function isSameBaseLanguage(a?: string | null, b?: string | null): boolean {
  const ba = baseCode(a);
  const bb = baseCode(b);
  return ba !== 'auto' && bb !== 'auto' && ba === bb;
}

const VIETNAMESE_STRICT_DIACRITICS_RE = /[ăđơưĂĐƠƯằắẳẵặầấẩẫậềếểễệồốổỗộờớởỡợừứửữựảãạẻẽẹỉĩịỏõọủũụỷỹỵ]/u;
const VIETNAMESE_CIRCUMFLEX_RE = /[âêôÂÊÔàáèéìíòóùúỳý]/gu;
const LATIN_PAIR_LANGS = new Set(['en', 'fr', 'es', 'de', 'it', 'pt', 'tr', 'id', 'ms', 'vi', 'nl', 'pl', 'sv', 'no', 'da', 'fi', 'cs', 'ro', 'hu', 'tl']);

/**
 * Detects obvious third-language ASR hallucinations when the user locked an explicit
 * two-language conversation pair (e.g. Chinese <-> English producing Vietnamese "Nhiều hôm").
 */
export function isOutOfPairHallucination(
  rawText: string,
  langA?: string | null,
  langB?: string | null,
): boolean {
  const cA = baseCode(langA);
  const cB = baseCode(langB);
  if (cA === 'auto' || cB === 'auto') return false;
  const pair = new Set([cA, cB]);

  const text = String(rawText || '').trim();
  if (!text) return false;

  const ar = countMatches(text, ARABIC_RE);
  const han = countMatches(text, HAN_RE);
  const kana = countMatches(text, KANA_RE);
  const hangul = countMatches(text, HANGUL_RE);
  const cyrillic = countMatches(text, CYRILLIC_RE);
  const thai = countMatches(text, THAI_RE);
  const deva = countMatches(text, DEVANAGARI_RE);
  const hebrew = countMatches(text, HEBREW_RE);
  const greek = countMatches(text, GREEK_RE);
  const latin = countMatches(text, LATIN_RE);
  const total = ar + han + kana + hangul + cyrillic + thai + deva + hebrew + greek + latin;
  if (total === 0) return false;

  // Vietnamese diacritics hallucination (e.g. "Nhiều hôm" for Chinese "你好") when neither side is Vietnamese
  if (!pair.has('vi') && latin >= 2) {
    const hasStrictVi = VIETNAMESE_STRICT_DIACRITICS_RE.test(text);
    const circumflexCount = countMatches(text, VIETNAMESE_CIRCUMFLEX_RE);
    const wordCount = text.split(/\s+/).filter(Boolean).length;
    if (hasStrictVi || (circumflexCount >= 2 && wordCount <= 5 && !pair.has('fr') && !pair.has('pt') && !pair.has('es') && !pair.has('it'))) {
      return true;
    }
  }

  // Turkish-only letters hallucination when neither side is Turkish
  if (!pair.has('tr') && /[ğşıİ]/u.test(text) && text.length <= 40) return true;

  // Non-Latin foreign script hallucinations (allow single stray kana inside Chinese to be sanitized instead)
  if (!pair.has('ja') && kana >= 2 && kana >= total * 0.35) return true;
  if (!pair.has('ko') && hangul >= 2 && hangul >= total * 0.35) return true;
  if (!pair.has('ar') && !pair.has('fa') && !pair.has('ur') && ar >= 2 && ar >= total * 0.35) return true;
  if (!pair.has('ru') && !pair.has('uk') && !pair.has('bg') && !pair.has('sr') && cyrillic >= 3 && cyrillic >= total * 0.35) return true;
  if (!pair.has('th') && thai >= 2 && thai >= total * 0.35) return true;
  if (!pair.has('hi') && !pair.has('mr') && !pair.has('ne') && deva >= 2 && deva >= total * 0.35) return true;
  if (!pair.has('he') && hebrew >= 2 && hebrew >= total * 0.35) return true;
  if (!pair.has('el') && greek >= 2 && greek >= total * 0.35) return true;

  return false;
}

/**
 * Detects spoken language strictly constrained to the selected explicit language pair when
 * neither side is "auto", preventing random third-language labels (like Vietnamese in a ZH<->EN session).
 */
export function resolveStrictPairSourceLanguage(
  rawText: string,
  langA?: string | null,
  langB?: string | null,
  fallback?: string | null,
): SpokenLanguageDetection {
  const cA = baseCode(langA);
  const cB = baseCode(langB);
  const det = detectSpokenLanguage(rawText, cA, cB);
  if (cA === 'auto' || cB === 'auto') return det;

  const pair = new Set([cA, cB]);
  if (det.code !== 'auto' && pair.has(det.code)) return det;

  // Snap to the matching script inside the locked pair
  const text = String(rawText || '').trim();
  const han = countMatches(text, HAN_RE);
  const latin = countMatches(text, LATIN_RE);
  if (han >= 1 && (pair.has('zh') || pair.has('yue'))) {
    return { code: pair.has('zh') ? 'zh' : 'yue', confidence: 0.85 };
  }
  const latinInPair = [...pair].filter((c) => LATIN_PAIR_LANGS.has(c));
  if (latin >= 2 && latinInPair.length === 1) {
    return { code: latinInPair[0], confidence: 0.78 };
  }

  const fb = baseCode(fallback);
  if (fb !== 'auto' && pair.has(fb)) {
    return { code: fb, confidence: 0.6 };
  }
  return { code: 'auto', confidence: 0 };
}
