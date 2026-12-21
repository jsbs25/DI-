/**
 * ONE-ULI Language Auto-Detection & Code-Switching Analyzer
 *
 * Detects primary language, secondary code-switched scripts/languages
 * (e.g. Arabic + Chinese or Arabic + English university lectures), and confidence.
 */
import type { UliLanguageCode } from '../types.ts';

export interface LanguageDetectionResult {
  primaryLanguage: UliLanguageCode;
  confidence: number;
  codeSwitchedLanguages: UliLanguageCode[];
  scriptCounts: {
    arabic: number;
    cjk: number;
    latin: number;
    cyrillic: number;
    kana: number;
    hangul: number;
  };
}

export function detectLanguageAndCodeSwitch(
  text: string,
  hint?: UliLanguageCode,
): LanguageDetectionResult {
  const raw = String(text || '').trim();
  const arabic = (raw.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g) || []).length;
  const cjk = (raw.match(/[\u3400-\u4DBF\u4E00-\u9FFF]/g) || []).length;
  const kana = (raw.match(/[\u3040-\u30FF]/g) || []).length;
  const hangul = (raw.match(/[\uAC00-\uD7AF]/g) || []).length;
  const cyrillic = (raw.match(/[\u0400-\u04FF]/g) || []).length;
  const latin = (raw.match(/[A-Za-z]/g) || []).length;

  const scriptCounts = { arabic, cjk, latin, cyrillic, kana, hangul };
  const total = arabic + cjk + kana + hangul + cyrillic + latin;

  if (total === 0) {
    const fallback = hint && hint !== 'auto' ? hint : 'auto';
    return {
      primaryLanguage: fallback,
      confidence: fallback === 'auto' ? 0 : 0.4,
      codeSwitchedLanguages: [],
      scriptCounts,
    };
  }

  const candidates: Array<{ lang: UliLanguageCode; weight: number }> = [];
  if (arabic > 0) candidates.push({ lang: 'ar', weight: arabic * 1.15 });
  if (kana > 0) candidates.push({ lang: 'ja', weight: kana * 1.8 + cjk * 0.8 });
  else if (cjk > 0) candidates.push({ lang: 'zh', weight: cjk * 1.6 });
  if (hangul > 0) candidates.push({ lang: 'ko', weight: hangul * 1.6 });
  if (cyrillic > 0) candidates.push({ lang: 'ru', weight: cyrillic * 1.1 });
  if (latin > 0) {
    const latinLang: UliLanguageCode =
      hint && ['en', 'fr', 'es', 'de', 'tr'].includes(hint.split('-')[0])
        ? hint.split('-')[0]
        : 'en';
    candidates.push({ lang: latinLang, weight: latin });
  }

  candidates.sort((a, b) => b.weight - a.weight);
  const top = candidates[0];
  const sumWeight = candidates.reduce((acc, c) => acc + c.weight, 0);
  const primaryShare = sumWeight > 0 ? top.weight / sumWeight : 0;

  const codeSwitched: UliLanguageCode[] = [];
  if (arabic >= 2) codeSwitched.push('ar');
  if (kana >= 2) codeSwitched.push('ja');
  else if (cjk >= 2) codeSwitched.push('zh');
  if (latin >= 3) codeSwitched.push(top.lang === 'en' ? 'en' : 'en');
  if (cyrillic >= 3) codeSwitched.push('ru');
  if (hangul >= 2) codeSwitched.push('ko');

  const uniqueSwitched = Array.from(new Set(codeSwitched));

  return {
    primaryLanguage: top.lang,
    confidence: Number(Math.min(0.99, Math.max(0.5, primaryShare)).toFixed(3)),
    codeSwitchedLanguages: uniqueSwitched.length >= 2 ? uniqueSwitched : [],
    scriptCounts,
  };
}
