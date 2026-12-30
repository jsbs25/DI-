/**
 * ONE 3.0 — Live Arabic Root & Morphology Lab + Cross-Module Learning Bridge
 * Combines:
 *  - Interactive Live Arabic Morphology & Root Analyzer wired to POST /api/uli/analyze/arabic
 *    with instant local fallback, Harakat (تشكيل) toggle, MSA ↔ Jordanian/Levantine parallel
 *    normalization, homograph notes, audio playback, and 1-tap "存入 FSRS 词卡"
 *  - Arabic trilateral root & Form I–X verb conjugation explorer (MSA vs Jordanian/Levantine)
 *  - Personalized daily study plan & explicit cross-module data sharing consent controls
 *  - Live cross-module captured vocabulary inbox hydrated from unifiedCore.getCapturedVocabBuffer()
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  Languages,
  Layers,
  Loader2,
  Mic,
  Search,
  ShieldCheck,
  Volume2,
  X,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { speakExpressively } from '../../utils/expressiveSpeech.ts';
import {
  fetchUnifiedContext,
  getCapturedVocabBuffer,
  oneCoreBus,
  removeCapturedVocabItem,
  updateUnifiedConsent,
  type CapturedVocabEntry,
  type UnifiedConsentSettings,
} from '../../core/unifiedCore.ts';
import type { UliAnalyzeArabicResponse, UliMorphemeItem } from '../../services/uli/client.ts';
import { languageIntelApi, stripArabicHarakat } from './intel/api.ts';
import { addCardToGlobalSrsDeck } from './SmartSrsFlashcards.tsx';

interface RootPatternEntry {
  root: string;
  coreMeaningZh: string;
  coreMeaningEn: string;
  msaForms: Array<{ form: string; arabic: string; translit: string; meaningZh: string; meaningEn: string }>;
  levantine: {
    jordanian: string;
    translit: string;
    exampleAr: string;
    exampleZh: string;
    exampleEn: string;
  };
  conjugationPresent: {
    ana: string;
    anta: string;
    huwa: string;
    nahnu: string;
  };
}

const ARABIC_ROOT_BANK: RootPatternEntry[] = [
  {
    root: 'ك-ت-ب',
    coreMeaningZh: '书写、记录、书籍',
    coreMeaningEn: 'writing, recording, book',
    msaForms: [
      { form: 'I 动词', arabic: 'كَتَبَ / يَكْتُبُ', translit: 'kataba / yaktubu', meaningZh: '写', meaningEn: 'to write' },
      { form: '名词', arabic: 'كِتَاب (ج: كُتُب)', translit: 'kitāb (pl. kutub)', meaningZh: '书', meaningEn: 'book' },
      { form: '场所名词', arabic: 'مَكْتَبَة', translit: 'maktaba', meaningZh: '图书馆 / 书店', meaningEn: 'library / bookstore' },
      { form: 'III 动词', arabic: 'كَاتَبَ', translit: 'kātaba', meaningZh: '通信联络', meaningEn: 'to correspond with' },
    ],
    levantine: {
      jordanian: 'بَكْتُب / عَمْ بَكْتُب',
      translit: 'baktub / ʿam baktub',
      exampleAr: 'هَسَّا عَمْ بَكْتُب المُلَاحَظَات',
      exampleZh: '我现在正在写笔记（约旦口语 هسّا = 现在）',
      exampleEn: 'I am writing the notes right now (Jordanian hassa = now)',
    },
    conjugationPresent: {
      ana: 'أَكْتُبُ (بَكْتُب)',
      anta: 'تَكْتُبُ (بْتِكْتُب)',
      huwa: 'يَكْتُبُ (بِكْتُب)',
      nahnu: 'نَكْتُبُ (مْنِكْتُب)',
    },
  },
  {
    root: 'ع-ل-م',
    coreMeaningZh: '知识、学习、教授',
    coreMeaningEn: 'knowledge, learning, teaching',
    msaForms: [
      { form: 'I 动词', arabic: 'عَلِمَ / يَعْلَمُ', translit: 'ʿalima / yaʿlamu', meaningZh: '知道', meaningEn: 'to know' },
      { form: 'II 动词', arabic: 'عَلَّمَ', translit: 'ʿallama', meaningZh: '教导', meaningEn: 'to teach' },
      { form: 'V 动词', arabic: 'تَعَلَّمَ', translit: 'taʿallama', meaningZh: '学习', meaningEn: 'to learn' },
      { form: '主动分词', arabic: 'مُعَلِّم', translit: 'muʿallim', meaningZh: '老师', meaningEn: 'teacher' },
    ],
    levantine: {
      jordanian: 'بَتْعَلَّم / بَعْرِف',
      translit: 'batʿallam / baʿrif',
      exampleAr: 'عَمْ بَتْعَلَّم عَرَبِي أُرْدُنِي كُلْ يُوم',
      exampleZh: '我每天都在学约旦阿拉伯语',
      exampleEn: 'I am learning Jordanian Arabic every day',
    },
    conjugationPresent: {
      ana: 'أَتَعَلَّمُ (بَتْعَلَّم)',
      anta: 'تَتَعَلَّمُ (بْتِتْعَلَّم)',
      huwa: 'يَتَعَلَّمُ (بِتْعَلَّم)',
      nahnu: 'نَتَعَلَّمُ (مْنِتْعَلَّم)',
    },
  },
  {
    root: 'ق-ر-أ',
    coreMeaningZh: '阅读、朗诵、研读',
    coreMeaningEn: 'reading, reciting, studying',
    msaForms: [
      { form: 'I 动词', arabic: 'قَرَأَ / يَقْرَأُ', translit: 'qaraʾa / yaqraʾu', meaningZh: '读', meaningEn: 'to read' },
      { form: '词根名词', arabic: 'قِرَاءَة', translit: 'qirāʾa', meaningZh: '阅读', meaningEn: 'reading' },
      { form: '主动分词', arabic: 'قَارِئ', translit: 'qāriʾ', meaningZh: '读者', meaningEn: 'reader' },
      { form: 'X 动词', arabic: 'اِسْتَقْرَأَ', translit: 'istaqraʾa', meaningZh: '归纳研究', meaningEn: 'to examine / induce' },
    ],
    levantine: {
      jordanian: 'بَقْرَا / بَئْرَا',
      translit: 'baqra / baʾra',
      exampleAr: 'بَئْرَا كِتَاب جْدِيد بِالمَكْتَبَة',
      exampleZh: '我在图书馆读一本新书（黎凡特城市口音 ق 常读作喉塞音 ʾ）',
      exampleEn: 'I am reading a new book at the library (urban Levantine qaf -> glottal stop)',
    },
    conjugationPresent: {
      ana: 'أَقْرَأُ (بَقْرَا)',
      anta: 'تَقْرَأُ (بْتِقْرَا)',
      huwa: 'يَقْرَأُ (بِقْرَا)',
      nahnu: 'نَقْرَأُ (مْنِقْرَا)',
    },
  },
  {
    root: 'ف-ه-م',
    coreMeaningZh: '理解、领悟、沟通',
    coreMeaningEn: 'understanding, comprehension',
    msaForms: [
      { form: 'I 动词', arabic: 'فَهِمَ / يَفْهَمُ', translit: 'fahima / yafhamu', meaningZh: '明白', meaningEn: 'to understand' },
      { form: 'VI 动词', arabic: 'تَفَاهَمَ', translit: 'tafāhama', meaningZh: '互相理解', meaningEn: 'to reach mutual understanding' },
      { form: '名词', arabic: 'مَفْهُوم', translit: 'mafhūm', meaningZh: '概念 / 清楚的', meaningEn: 'concept / understood' },
    ],
    levantine: {
      jordanian: 'فَاهِم / فَاهْمِة',
      translit: 'fāhim / fāhme',
      exampleAr: 'أَهْلاً، أَنَا فَاهِم عَلَيْك تَمَام',
      exampleZh: '你好，我完全听懂你的意思（黎凡特/约旦常用 فاهم عليك）',
      exampleEn: 'Hello, I understand you completely (Levantine idiom fāhim ʿalēk)',
    },
    conjugationPresent: {
      ana: 'أَفْهَمُ (بَفْهَم)',
      anta: 'تَفْهَمُ (بْتِفْهَم)',
      huwa: 'يَفْهَمُ (بِفْهَم)',
      nahnu: 'نَفْهَمُ (مْنِفْهَم)',
    },
  },
];

const QUICK_ANALYZE_SAMPLES = [
  { labelZh: '约旦口语 · 正在写笔记', labelEn: 'Jordanian · Writing notes', text: 'هَسَّا عَمْ بَكْتُب المُلَاحَظَات بِالمَكْتَبَة' },
  { labelZh: '标准语 · 知识是光', labelEn: 'MSA · Knowledge is light', text: 'المَعْرِفَةُ نُورٌ يُضِيءُ الطَّرِيقَ لِلمُتَعَلِّمِينَ' },
  { labelZh: '黎凡特 · 去大学', labelEn: 'Levantine · Going to university', text: 'مِشْ فَاهِم عَلَيْك، بَدِّي أَرُوح عَالجَامِعَة' },
  { labelZh: '同形异义词 · كتب', labelEn: 'Homograph · كتب', text: 'كَتَبَ الكَاتِبُ كِتَابًا عَنِ الكُتُبِ' },
];

const LOCAL_COLLOQUIAL_MAP: Record<string, { msa: string; glossZh: string; dialect: string; root?: string }> = {
  هسا: { msa: 'الآن', glossZh: '现在', dialect: 'jordanian' },
  عم: { msa: 'جارٍ / حاليًا', glossZh: '正在（进行体标记）', dialect: 'levantine' },
  مش: { msa: 'لَيْسَ / لَا', glossZh: '不 / 不是', dialect: 'levantine' },
  بدي: { msa: 'أُرِيدُ', glossZh: '我想要', dialect: 'levantine', root: 'و-د-د' },
  اروح: { msa: 'أَذْهَبُ', glossZh: '我去', dialect: 'levantine', root: 'ر-و-ح' },
  عالجامعة: { msa: 'إِلَى الجَامِعَةِ', glossZh: '去大学', dialect: 'levantine', root: 'ج-م-ع' },
  بالمكتبة: { msa: 'فِي المَكْتَبَةِ', glossZh: '在图书馆', dialect: 'levantine', root: 'ك-ت-ب' },
  بكتب: { msa: 'أَكْتُبُ', glossZh: '我正在写', dialect: 'levantine', root: 'ك-ت-ب' },
  شو: { msa: 'مَاذَا', glossZh: '什么', dialect: 'levantine' },
  كيفك: { msa: 'كَيْفَ حَالُكَ', glossZh: '你好吗', dialect: 'levantine' },
};

const LOCAL_ROOT_HINTS: Record<
  string,
  {
    root: string;
    wazn: string;
    pos: string;
    g2p: string;
    diacritized: string;
    homographs?: Array<{ diacritized: string; glossZh: string; pos: string }>;
  }
> = {
  كتب: {
    root: 'ك-ت-ب',
    wazn: 'فَعَلَ / فُعُل',
    pos: 'verb/noun',
    g2p: 'kataba / kutub',
    diacritized: 'كَتَبَ',
    homographs: [
      { diacritized: 'كَتَبَ', glossZh: '写（过去式动词）', pos: 'verb' },
      { diacritized: 'كُتُب', glossZh: '书籍（复数名词）', pos: 'noun' },
      { diacritized: 'كُتِبَ', glossZh: '被写下（被动语态）', pos: 'verb' },
    ],
  },
  كاتب: { root: 'ك-ت-ب', wazn: 'فَاعِل', pos: 'noun', g2p: 'kātib', diacritized: 'كَاتِب' },
  كتاب: { root: 'ك-ت-ب', wazn: 'فِعَال', pos: 'noun', g2p: 'kitāb', diacritized: 'كِتَاب' },
  كتابا: { root: 'ك-ت-ب', wazn: 'فِعَالًا', pos: 'noun', g2p: 'kitāban', diacritized: 'كِتَابًا' },
  مكتبة: { root: 'ك-ت-ب', wazn: 'مَفْعَلَة', pos: 'noun', g2p: 'maktaba', diacritized: 'مَكْتَبَة' },
  معرفة: { root: 'ع-ر-ف', wazn: 'مَفْعِلَة', pos: 'noun', g2p: 'maʿrifa', diacritized: 'مَعْرِفَة' },
  متعلمين: { root: 'ع-ل-م', wazn: 'مُتَفَعِّلِين', pos: 'noun', g2p: 'mutaʿallimīn', diacritized: 'مُتَعَلِّمِين' },
  فاهم: { root: 'ف-ه-م', wazn: 'فَاعِل', pos: 'participle', g2p: 'fāhim', diacritized: 'فَاهِم' },
  ملاحظات: { root: 'ل-ح-ظ', wazn: 'مُفَاعَلَات', pos: 'noun', g2p: 'mulāḥaẓāt', diacritized: 'مُلَاحَظَات' },
  جامعة: { root: 'ج-م-ع', wazn: 'فَاعِلَة', pos: 'noun', g2p: 'jāmiʿa', diacritized: 'جَامِعَة' },
  نور: { root: 'ن-و-ر', wazn: 'فُعْل', pos: 'noun', g2p: 'nūr', diacritized: 'نُور' },
  طريق: { root: 'ط-ر-ق', wazn: 'فَعِيل', pos: 'noun', g2p: 'ṭarīq', diacritized: 'طَرِيق' },
  يضيء: { root: 'ض-و-أ', wazn: 'يُفْعِلُ', pos: 'verb', g2p: 'yuḍīʾu', diacritized: 'يُضِيءُ' },
};

function normalizeArToken(token: string): string {
  return stripArabicHarakat(token)
    .replace(/[^\u0600-\u06FF]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي');
}

function buildLocalFallbackAnalysis(text: string): UliAnalyzeArabicResponse {
  const rawTokens = text
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const replacements: UliAnalyzeArabicResponse['msaContrastive']['replacements'] = [];
  const msaTokens: string[] = [];
  const morphology: UliMorphemeItem[] = [];
  const g2p: UliAnalyzeArabicResponse['g2p'] = [];

  for (const surface of rawTokens) {
    const norm = normalizeArToken(surface);
    const colloq = LOCAL_COLLOQUIAL_MAP[norm];
    if (colloq) {
      replacements.push({
        colloquial: surface,
        msa: colloq.msa,
        chineseGloss: colloq.glossZh,
        dialect: colloq.dialect,
      });
      msaTokens.push(colloq.msa);
    } else {
      msaTokens.push(surface);
    }

    const proclitics: string[] = [];
    let stem = norm;
    if (stem.startsWith('بال') && stem.length > 4) {
      proclitics.push('بـ', 'الـ');
      stem = stem.slice(3);
    } else if (stem.startsWith('عال') && stem.length > 4) {
      proclitics.push('عَـ (عَلَى)', 'الـ');
      stem = stem.slice(3);
    } else if (stem.startsWith('ال') && stem.length > 3) {
      proclitics.push('الـ');
      stem = stem.slice(2);
    } else if (stem.startsWith('لل') && stem.length > 4) {
      proclitics.push('لـ', 'الـ');
      stem = stem.slice(2);
    } else if (stem.startsWith('و') && stem.length > 4) {
      proclitics.push('وَ');
      stem = stem.slice(1);
    }

    const hint = LOCAL_ROOT_HINTS[stem] || LOCAL_ROOT_HINTS[norm];
    const guessedConsonants = stem.replace(/[اويىة]/g, '');
    const inferredRoot =
      hint?.root ||
      colloq?.root ||
      (guessedConsonants.length >= 3
        ? `${guessedConsonants[0]}-${guessedConsonants[1]}-${guessedConsonants[2]}`
        : null);
    const patternWazn = hint?.wazn || (proclitics.includes('الـ') ? 'الـ + اِسْم' : null);

    morphology.push({
      surface,
      normalized: norm,
      proclitics,
      stem,
      enclitics: [],
      root: inferredRoot,
      patternWazn,
      pos: hint?.pos || (colloq ? 'dialectal' : 'token'),
      msaEquivalent: colloq?.msa,
      diacritizedHint: hint?.diacritized || surface,
      g2pPhonetic: hint?.g2p || undefined,
      homographCandidates: hint?.homographs,
    });
    g2p.push({
      surface,
      g2p: hint?.g2p || stem,
      root: inferredRoot,
      wazn: patternWazn,
    });
  }

  const hasDialect = replacements.length > 0;
  return {
    ok: true,
    connectivityTierUsed: 'full_offline',
    usir: {
      id: `local-${Date.now()}`,
      sourceText: text,
      sourceLanguage: 'ar',
      detectedDialect: hasDialect ? 'jordanian_levantine' : 'msa',
      dialectConfidence: hasDialect ? 0.86 : 0.8,
      codeSwitchedLanguages: [],
      msaNormalizedText: msaTokens.join(' '),
      negation: {
        hasNegation: /مش|ما|لا|ليس/.test(stripArabicHarakat(text)),
        isDoubleNegation: false,
        effectivePolarity: /مش|ما|لا|ليس/.test(stripArabicHarakat(text)) ? 'negative' : 'affirmative',
        markers: [],
      },
      conditional: { isConditional: false, markers: [] },
      discourseIncomplete: false,
      coreferenceLinks: [],
      arabicMorphology: morphology,
      uncertaintyScore: 0.15,
      uncertaintyMarkers: [],
      complexityScore: Math.min(1, rawTokens.length / 12),
    },
    msaContrastive: {
      originalText: text,
      msaNormalizedText: msaTokens.join(' '),
      changed: hasDialect,
      replacements,
    },
    g2p,
  };
}

function sourceModuleLabel(mod: string, isZh: boolean): string {
  if (mod === 'library') return isZh ? '图书馆' : 'Library';
  if (mod === 'interpreter') return isZh ? '实时翻译' : 'Live Translation';
  if (mod === 'arabic-learning') return isZh ? '语言中心' : 'Language Center';
  return mod;
}

interface UnifiedLanguageBridgePanelProps {
  lang: Language;
  showHarakat?: boolean;
  dueCount: number;
  reviewedToday: number;
  masteredCount: number;
  onStartReview: () => void;
  onStartSpeaking: () => void;
  onOpenLibrary?: () => void;
}

export const UnifiedLanguageBridgePanel: React.FC<UnifiedLanguageBridgePanelProps> = ({
  lang,
  showHarakat = true,
  dueCount,
  reviewedToday,
  masteredCount,
  onStartReview,
  onStartSpeaking,
  onOpenLibrary,
}) => {
  const isZh = lang === 'zh';
  const isAr = lang === 'ar';

  // Live Arabic Morphology & Root Analyzer state
  const [analyzerInput, setAnalyzerInput] = useState(QUICK_ANALYZE_SAMPLES[0].text);
  const [localHarakat, setLocalHarakat] = useState(showHarakat);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<UliAnalyzeArabicResponse | null>(null);
  const [analysisSource, setAnalysisSource] = useState<'server' | 'fallback'>('server');
  const [savedTokens, setSavedTokens] = useState<Record<string, boolean>>({});

  // Root bank & consent & synced vocab state
  const [selectedRootIdx, setSelectedRootIdx] = useState(0);
  const [consent, setConsent] = useState<UnifiedConsentSettings>({
    shareLibraryWithLanguage: true,
    shareTranslationWithLanguage: true,
    shareResearchWithAi: true,
    sharePersonalOsWithAi: false,
    updatedAt: '',
  });
  const [captured, setCaptured] = useState<CapturedVocabEntry[]>(() => getCapturedVocabBuffer());
  const [pushingInboxId, setPushingInboxId] = useState<string | null>(null);
  const [inboxNotice, setInboxNotice] = useState('');
  const [savingConsent, setSavingConsent] = useState(false);

  useEffect(() => {
    setLocalHarakat(showHarakat);
  }, [showHarakat]);

  const formatAr = useCallback(
    (text?: string | null) => {
      if (!text) return '';
      return localHarakat ? text : stripArabicHarakat(text);
    },
    [localHarakat],
  );

  const runArabicAnalysis = useCallback(async (inputText: string) => {
    const clean = inputText.trim();
    if (!clean) return;
    setAnalyzing(true);
    try {
      const res = await fetch('/api/uli/analyze/arabic', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: clean, sourceLanguage: 'ar' }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as UliAnalyzeArabicResponse;
      if (!data?.ok || !data.usir) throw new Error('Invalid ULI response');
      setAnalysis(data);
      setAnalysisSource('server');
    } catch {
      setAnalysis(buildLocalFallbackAnalysis(clean));
      setAnalysisSource('fallback');
    } finally {
      setAnalyzing(false);
    }
  }, []);

  // Run initial live analysis immediately so the Morphology Lab is rich on arrival
  useEffect(() => {
    void runArabicAnalysis(QUICK_ANALYZE_SAMPLES[0].text);
  }, [runArabicAnalysis]);

  useEffect(() => {
    let alive = true;
    fetchUnifiedContext().then((ctx) => {
      if (alive && ctx?.consent) setConsent(ctx.consent);
    });
    const refreshBuffer = () => setCaptured(getCapturedVocabBuffer());
    const unsub = oneCoreBus.on('one:vocab:captured', refreshBuffer);
    window.addEventListener('earthone-srs-updated', refreshBuffer);
    return () => {
      alive = false;
      unsub();
      window.removeEventListener('earthone-srs-updated', refreshBuffer);
    };
  }, []);

  const currentRoot = ARABIC_ROOT_BANK[selectedRootIdx] || ARABIC_ROOT_BANK[0];

  const speakArabic = useCallback((text: string, langCode = 'ar') => {
    if (!text.trim()) return;
    void speakExpressively({
      text,
      lang: langCode,
      locale: langCode === 'ar' ? 'ar-SA' : undefined,
      module: 'language',
      rate: 0.88,
    }).catch(() => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      try {
        window.speechSynthesis.cancel();
        const utt = new SpeechSynthesisUtterance(text);
        utt.lang = langCode === 'ar' ? 'ar-SA' : 'en-US';
        utt.rate = 0.88;
        window.speechSynthesis.speak(utt);
      } catch {}
    });
  }, []);

  const saveMorphemeToFsrs = async (item: UliMorphemeItem, g2pStr?: string) => {
    const key = `${item.surface}-${item.normalized}`;
    const word = item.diacritizedHint || item.surface;
    const defParts = [
      item.msaEquivalent ? (isZh ? `标准语: ${item.msaEquivalent}` : `MSA: ${item.msaEquivalent}`) : '',
      item.root ? (isZh ? `词根 ${item.root}` : `Root ${item.root}`) : '',
      item.patternWazn ? (isZh ? `词型 ${item.patternWazn}` : `Pattern ${item.patternWazn}`) : '',
      item.homographCandidates?.[0] ? item.homographCandidates[0].glossZh : '',
    ].filter(Boolean);
    const definition = defParts.join(' · ') || (isZh ? '阿拉伯语形态词条' : 'Arabic morphology term');

    try {
      await languageIntelApi.saveVocabulary({
        targetLang: 'ar',
        word,
        definition,
        pronunciation: g2pStr || item.g2pPhonetic,
        example: analyzerInput,
      });
    } catch {
      // Guest/offline fallback to local FSRS deck
    }
    addCardToGlobalSrsDeck({
      front: word,
      phonetic: g2pStr || item.g2pPhonetic,
      back: definition,
      example: analyzerInput,
      lang: 'ar',
      source: 'custom',
      bookTitle: isZh ? '阿拉伯语词根形态台' : 'Arabic Morphology Lab',
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('earthone-srs-updated'));
    }
    setSavedTokens((prev) => ({ ...prev, [key]: true }));
  };

  const pushInboxItemToFsrs = async (entry: CapturedVocabEntry) => {
    if (pushingInboxId) return;
    setPushingInboxId(entry.id);
    setInboxNotice('');
    const detectedLang = /[\u0600-\u06FF]/.test(entry.word) ? 'ar' : 'en';
    const def =
      [
        entry.meaning,
        entry.root ? (isZh ? `词根 ${entry.root}` : `Root ${entry.root}`) : '',
        entry.dialect ? entry.dialect : '',
      ]
        .filter(Boolean)
        .join(' · ') || entry.word;

    try {
      await fetch('/api/language-intel/vocabulary/save', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetLang: detectedLang,
          word: entry.word,
          definition: def,
          context: entry.sourceModule,
        }),
      });
    } catch {
      // Safe local fallback below
    }
    addCardToGlobalSrsDeck({
      front: entry.word,
      back: def,
      lang: detectedLang,
      source: entry.sourceModule === 'library' ? 'library' : 'custom',
    });
    const remaining = removeCapturedVocabItem(entry.id);
    setCaptured(remaining);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('earthone-srs-updated'));
    }
    setInboxNotice(isZh ? `「${entry.word}」已加入 FSRS 复习队列。` : `"${entry.word}" added to FSRS review.`);
    setPushingInboxId(null);
  };

  const dismissInboxItem = (id: string) => {
    setCaptured(removeCapturedVocabItem(id));
  };

  const toggleConsent = async (key: 'shareLibraryWithLanguage' | 'shareTranslationWithLanguage') => {
    if (savingConsent) return;
    setSavingConsent(true);
    const nextVal = !consent[key];
    setConsent((prev) => ({ ...prev, [key]: nextVal }));
    const updated = await updateUnifiedConsent({ [key]: nextVal });
    if (updated) setConsent(updated);
    setSavingConsent(false);
  };

  // Personalized daily study plan derived from actual FSRS metrics & captured queue
  const studyPlan = useMemo(() => {
    return [
      {
        id: 'srs',
        title: isZh
          ? dueCount > 0
            ? `完成 ${dueCount} 张间隔复习卡片`
            : '今日间隔复习已清零，可新增 5 张词根卡'
          : dueCount > 0
            ? `Complete ${dueCount} due spaced-repetition cards`
            : 'Due queue clear — add 5 new root cards',
        minutes: dueCount > 0 ? Math.min(25, Math.max(5, Math.ceil(dueCount * 0.6))) : 8,
        done: dueCount === 0 && reviewedToday > 0,
        action: onStartReview,
        actionLabel: isZh ? '去复习' : 'Review',
      },
      {
        id: 'pronunciation',
        title: isZh
          ? '现代标准语与约旦/黎凡特口音 5 分钟 AI 纠音跟读'
          : '5-min MSA vs Jordanian/Levantine AI pronunciation drill',
        minutes: 5,
        done: false,
        action: onStartSpeaking,
        actionLabel: isZh ? '去跟读' : 'Speak',
      },
      {
        id: 'reading',
        title: isZh
          ? captured.length > 0
            ? `巩固来自图书馆/实时翻译的 ${captured.length} 个授权词汇`
            : '在图书馆精读一段原文并点选生词入库'
          : captured.length > 0
            ? `Consolidate ${captured.length} authorized words from Library & Translation`
            : 'Read a passage in Library and capture new terms',
        minutes: 10,
        done: false,
        action: onOpenLibrary || onStartReview,
        actionLabel: isZh ? '去书库' : 'Library',
      },
    ];
  }, [dueCount, reviewedToday, captured.length, isZh, onStartReview, onStartSpeaking, onOpenLibrary]);

  const g2pBySurface = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of analysis?.g2p ?? []) {
      map.set(item.surface, item.g2p);
    }
    return map;
  }, [analysis]);

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="space-y-6">
      {/* Row 0: LIVE ARABIC MORPHOLOGY & ROOT ANALYZER */}
      <section className="rounded-[8px] border border-[var(--hairline)] bg-[var(--bg-elevated)] p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--hairline)] pb-4">
          <div>
            <div className="atelier-mono flex flex-wrap items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--accent-brass)]">
              <span>{isZh ? '实时阿拉伯语形态与词根实验室' : 'Live Arabic Morphology & Root Lab'}</span>
              <span className="rounded-[4px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] px-2 py-0.5 text-[10px] font-medium tracking-normal text-[var(--ink-stone)]">
                {analysisSource === 'server' ? 'ONE-ULI Live' : isZh ? '本地形态引擎' : 'Offline Fallback'}
              </span>
            </div>
            <h2 className="atelier-serif-zh mt-1.5 text-lg font-medium text-[var(--ink-primary)]">
              {isZh ? '三辅音词根 (جذر)、词型 (وزن) 与约旦口语↔标准语平行拆解' : 'Triliteral Root, Pattern (Wazn) & MSA ↔ Levantine Analyzer'}
            </h2>
          </div>

          <button
            type="button"
            onClick={() => setLocalHarakat((v) => !v)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-[4px] border px-3 text-xs font-medium transition cursor-pointer ${
              localHarakat
                ? 'border-[var(--accent-brass)]/50 bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]'
                : 'border-[var(--hairline-strong)] bg-transparent text-[var(--ink-stone)] hover:border-[var(--accent-brass)]/50 hover:text-[var(--ink-primary)]'
            }`}
          >
            <span className="atelier-arabic text-sm leading-none">تشكيل</span>
            <span>{localHarakat ? (isZh ? '显示标音' : 'Harakat On') : isZh ? '隐藏标音' : 'Harakat Off'}</span>
          </button>
        </div>

        {/* Input & Example Chips */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runArabicAnalysis(analyzerInput);
          }}
          className="mt-4 flex flex-col gap-2 sm:flex-row"
        >
          <input
            type="text"
            dir="rtl"
            lang="ar"
            value={analyzerInput}
            onChange={(e) => setAnalyzerInput(e.target.value)}
            placeholder={isZh ? '输入任意阿拉伯语单词或句子（支持 MSA 与约旦/黎凡特口语）…' : 'Type any Arabic word or sentence (MSA or Jordanian/Levantine)…'}
            className="atelier-arabic min-h-[46px] flex-1 rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] px-4 text-lg text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] outline-none focus:border-[var(--accent-brass)]"
          />
          <button
            type="submit"
            disabled={analyzing || !analyzerInput.trim()}
            className="inline-flex min-h-[46px] shrink-0 items-center justify-center gap-2 rounded-[6px] bg-[var(--accent-brass)] px-5 text-xs font-medium text-[var(--i2-on-brand)] transition hover:bg-[var(--accent-brass-hover)] disabled:opacity-50 cursor-pointer"
          >
            {analyzing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            <span>{isZh ? '即时拆解形态' : 'Analyze Morphology'}</span>
          </button>
        </form>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-[var(--ink-archive)]">{isZh ? '一键示例：' : 'Examples:'}</span>
          {QUICK_ANALYZE_SAMPLES.map((sample) => (
            <button
              key={sample.text}
              type="button"
              onClick={() => {
                setAnalyzerInput(sample.text);
                void runArabicAnalysis(sample.text);
              }}
              className="rounded-[4px] border border-[var(--hairline)] bg-[var(--bg-console)] px-2.5 py-1 text-xs text-[var(--ink-stone)] transition hover:border-[var(--accent-brass)] hover:text-[var(--accent-brass)] cursor-pointer"
            >
              {isZh ? sample.labelZh : sample.labelEn}
            </button>
          ))}
        </div>

        {/* Analysis Results */}
        {analysis && (
          <div className="mt-5 space-y-4">
            {/* Dialect + MSA Parallel Normalization Strip */}
            <div className="rounded-[6px] border border-[var(--hairline)] bg-[var(--bg-console)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-[4px] bg-[var(--accent-brass)] px-2 py-0.5 text-[11px] font-medium text-[var(--i2-on-brand)]">
                    {isZh ? '识别语域：' : 'Register: '}
                    {analysis.usir.detectedDialect || 'MSA'}
                  </span>
                  <span className="atelier-mono text-xs text-[var(--ink-stone)] tabular-nums">
                    {isZh
                      ? `置信度 ${Math.round((analysis.usir.dialectConfidence || 0.8) * 100)}%`
                      : `Confidence ${Math.round((analysis.usir.dialectConfidence || 0.8) * 100)}%`}
                  </span>
                  {analysis.usir.negation?.hasNegation && (
                    <span className="rounded-[4px] border border-[var(--accent-brass)]/40 px-2 py-0.5 text-[11px] text-[var(--accent-brass)]">
                      {isZh ? '含否定结构' : 'Negation detected'}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => speakArabic(analysis.msaContrastive.originalText)}
                    className="inline-flex h-8 items-center gap-1 rounded-[4px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--ink-primary)] hover:border-[var(--accent-brass)] cursor-pointer"
                  >
                    <Volume2 className="h-3.5 w-3.5 text-[var(--accent-brass)]" />
                    <span>{isZh ? '朗读原句' : 'Listen Original'}</span>
                  </button>
                  {analysis.msaContrastive.changed && (
                    <button
                      type="button"
                      onClick={() => speakArabic(analysis.msaContrastive.msaNormalizedText)}
                      className="inline-flex h-8 items-center gap-1 rounded-[4px] border border-[var(--accent-brass)]/50 bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--accent-brass)] hover:bg-[var(--accent-brass)] hover:text-[var(--i2-on-brand)] transition cursor-pointer"
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                      <span>{isZh ? '朗读标准语' : 'Listen MSA'}</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded-[6px] border border-[var(--hairline)] bg-[var(--bg-elevated)] p-3">
                  <p className="text-[11px] font-medium text-[var(--ink-stone)]">
                    {isZh ? '输入原文' : 'Original Text'}
                  </p>
                  <p dir="rtl" lang="ar" className="atelier-arabic mt-1 text-xl leading-[2.0] text-[var(--ink-primary)]">
                    {formatAr(analysis.msaContrastive.originalText)}
                  </p>
                </div>
                <div className="rounded-[6px] border border-[var(--hairline)] bg-[var(--bg-elevated)] p-3">
                  <p className="text-[11px] font-medium text-[var(--accent-brass)]">
                    {isZh ? '现代标准语平行转换 (MSA Parallel)' : 'MSA Parallel Normalization'}
                  </p>
                  <p dir="rtl" lang="ar" className="atelier-arabic mt-1 text-xl leading-[2.0] text-[var(--ink-primary)]">
                    {formatAr(analysis.msaContrastive.msaNormalizedText)}
                  </p>
                </div>
              </div>

              {analysis.msaContrastive.replacements.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {analysis.msaContrastive.replacements.map((rep, idx) => (
                    <span
                      key={`${rep.colloquial}-${idx}`}
                      className="inline-flex items-center gap-1.5 rounded-[4px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs"
                    >
                      <bdi dir="rtl" className="atelier-arabic text-sm font-semibold text-[var(--ink-primary)]">
                        {formatAr(rep.colloquial)}
                      </bdi>
                      <span className="text-[var(--ink-archive)]">→</span>
                      <bdi dir="rtl" className="atelier-arabic text-sm font-semibold text-[var(--accent-brass)]">
                        {formatAr(rep.msa)}
                      </bdi>
                      <span className="text-[11px] text-[var(--ink-stone)]">({rep.chineseGloss})</span>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Token-by-Token Morphology Cards */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {analysis.usir.arabicMorphology.map((token, idx) => {
                const tokenKey = `${token.surface}-${token.normalized}`;
                const g2pVal = token.g2pPhonetic || g2pBySurface.get(token.surface);
                const isSaved = Boolean(savedTokens[tokenKey]);
                return (
                  <div
                    key={`${tokenKey}-${idx}`}
                    className="flex flex-col justify-between rounded-[6px] border border-[var(--hairline)] bg-[var(--bg-console)] p-3.5"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div dir="rtl" lang="ar" className="atelier-arabic text-2xl font-semibold leading-[1.85] text-[var(--ink-primary)]">
                            {formatAr(token.diacritizedHint || token.surface)}
                          </div>
                          {g2pVal && (
                            <p className="font-mono text-[11px] text-[var(--accent-brass)]">/{g2pVal}/</p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => speakArabic(token.diacritizedHint || token.surface)}
                          aria-label={isZh ? '朗读单词' : 'Speak token'}
                          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] border border-[var(--hairline)] bg-[var(--bg-elevated)] text-[var(--ink-stone)] hover:border-[var(--accent-brass)] hover:text-[var(--accent-brass)] cursor-pointer"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="mt-2.5 flex flex-wrap gap-1.5 text-[11px]">
                        {token.root && (
                          <span className="rounded-[4px] bg-[var(--accent-brass-soft)] border border-[var(--accent-brass)]/35 px-2 py-0.5 font-medium text-[var(--accent-brass)]">
                            {isZh ? 'جذر 词根: ' : 'Root: '}
                            <bdi dir="rtl">{token.root}</bdi>
                          </span>
                        )}
                        {token.patternWazn && (
                          <span className="rounded-[4px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] px-2 py-0.5 font-medium text-[var(--ink-primary)]">
                            {isZh ? 'وزن 词型: ' : 'Wazn: '}
                            <bdi dir="rtl">{formatAr(token.patternWazn)}</bdi>
                          </span>
                        )}
                        {token.pos && (
                          <span className="rounded-[4px] border border-[var(--hairline)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[var(--ink-stone)]">
                            {token.pos}
                          </span>
                        )}
                      </div>

                      {(token.proclitics.length > 0 || token.enclitics.length > 0) && (
                        <p className="mt-2 text-[11px] text-[var(--ink-stone)]">
                          {isZh ? '词素切分：' : 'Segments: '}
                          {[...token.proclitics, token.stem, ...token.enclitics].filter(Boolean).join(' + ')}
                        </p>
                      )}

                      {token.msaEquivalent && (
                        <p className="mt-1.5 text-xs text-[var(--ink-primary)]">
                          <span className="text-[var(--ink-stone)]">{isZh ? '标准语对应：' : 'MSA: '}</span>
                          <bdi dir="rtl" className="atelier-arabic font-semibold text-[var(--accent-brass)]">
                            {formatAr(token.msaEquivalent)}
                          </bdi>
                        </p>
                      )}

                      {token.homographCandidates && token.homographCandidates.length > 0 && (
                        <div className="mt-2 rounded-[4px] border border-[var(--hairline)] bg-[var(--bg-elevated)] p-2">
                          <p className="text-[10.5px] font-medium text-[var(--ink-archive)]">
                            {isZh ? '同形异义辨析 (Homographs)' : 'Homograph Notes'}
                          </p>
                          <ul className="mt-1 space-y-0.5 text-[11px]">
                            {token.homographCandidates.slice(0, 3).map((hc, hIdx) => (
                              <li key={hIdx} className="flex items-center justify-between gap-2">
                                <bdi dir="rtl" className="atelier-arabic text-sm font-semibold text-[var(--ink-primary)]">
                                  {formatAr(hc.diacritized)}
                                </bdi>
                                <span className="truncate text-[var(--ink-stone)]">{hc.glossZh}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => void saveMorphemeToFsrs(token, g2pVal)}
                      className={`mt-3 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-[4px] border text-xs font-medium transition cursor-pointer ${
                        isSaved
                          ? 'border-[var(--i2-success)] bg-[var(--i2-success)]/12 text-[var(--i2-success)]'
                          : 'border-[var(--hairline-strong)] bg-[var(--bg-elevated)] text-[var(--ink-primary)] hover:border-[var(--accent-brass)] hover:text-[var(--accent-brass)]'
                      }`}
                    >
                      {isSaved ? <Check className="h-3.5 w-3.5" /> : <Layers className="h-3.5 w-3.5" />}
                      <span>{isSaved ? (isZh ? '已存入 FSRS 词卡' : 'Saved to FSRS') : isZh ? '存入 FSRS 词卡' : 'Save to FSRS'}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Row 1: Personalized Daily Plan + Authorized Cross-Module Data Sharing */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="rounded-[8px] border border-[var(--hairline)] bg-[var(--bg-elevated)] p-5 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--hairline)]">
            <div>
              <h2 className="atelier-serif-zh text-base font-medium text-[var(--ink-primary)]">
                {isZh ? '个性化今日学习计划' : isAr ? 'خطة التعلم اليومية' : 'Personalized Daily Study Plan'}
              </h2>
              <p className="text-xs text-[var(--ink-stone)] mt-0.5">
                {isZh
                  ? `待复习 ${dueCount} · 今日已练 ${reviewedToday} · 已掌握 ${masteredCount}`
                  : `Due ${dueCount} · Practiced ${reviewedToday} · Mastered ${masteredCount}`}
              </p>
            </div>
          </div>

          <div className="mt-3 divide-y divide-[var(--hairline)]">
            {studyPlan.map((step) => (
              <div key={step.id} className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-0">
                <div className="flex items-start gap-2.5 min-w-0">
                  <span
                    className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                      step.done
                        ? 'border-[var(--accent-brass)] bg-[var(--accent-brass)] text-[var(--i2-on-brand)]'
                        : 'border-[var(--hairline-strong)] text-transparent'
                    }`}
                  >
                    <Check className="h-3 w-3" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--ink-primary)]">{step.title}</p>
                    <p className="text-[11px] text-[var(--ink-archive)] qi-tabular">
                      {isZh ? `预计 ${step.minutes} 分钟` : `~${step.minutes} min`}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={step.action}
                  className="shrink-0 rounded-[4px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] px-3 py-1.5 text-xs font-medium text-[var(--ink-primary)] hover:border-[var(--accent-brass)] hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
                >
                  {step.actionLabel}
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Authorized Cross-Module Bridge */}
        <div className="rounded-[8px] border border-[var(--hairline)] bg-[var(--bg-elevated)] p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-[var(--ink-primary)]">
              <ShieldCheck className="h-4 w-4 text-[var(--accent-brass)]" />
              <h2 className="atelier-serif-zh text-sm font-medium">
                {isZh ? '跨模块授权数据共享' : isAr ? 'مشاركة بيانات التعلم المصرح بها' : 'Authorized Learning Sync'}
              </h2>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--ink-stone)]">
              {isZh
                ? '仅在您授权后，语言中心才会同步书库生词与实时翻译捕获的词汇。'
                : 'Language Center only syncs vocabulary from Library and Live Translation with your explicit authorization.'}
            </p>

            <div className="mt-4 space-y-2.5">
              <button
                type="button"
                onClick={() => void toggleConsent('shareLibraryWithLanguage')}
                className="flex w-full items-center justify-between rounded-[6px] border border-[var(--hairline)] bg-[var(--bg-console)] px-3 py-2.5 text-left text-xs cursor-pointer"
              >
                <span className="flex items-center gap-2 font-medium text-[var(--ink-primary)]">
                  <BookOpen className="h-3.5 w-3.5 text-[var(--accent-brass)]" />
                  <span>{isZh ? '图书馆查词同步' : 'Library vocabulary sync'}</span>
                </span>
                <span className={`font-medium ${consent.shareLibraryWithLanguage ? 'text-[var(--accent-brass)]' : 'text-[var(--ink-archive)]'}`}>
                  {consent.shareLibraryWithLanguage ? (isZh ? '已开启' : 'On') : (isZh ? '已关闭' : 'Off')}
                </span>
              </button>

              <button
                type="button"
                onClick={() => void toggleConsent('shareTranslationWithLanguage')}
                className="flex w-full items-center justify-between rounded-[6px] border border-[var(--hairline)] bg-[var(--bg-console)] px-3 py-2.5 text-left text-xs cursor-pointer"
              >
                <span className="flex items-center gap-2 font-medium text-[var(--ink-primary)]">
                  <Languages className="h-3.5 w-3.5 text-[var(--accent-brass)]" />
                  <span>{isZh ? '实时翻译生词同步' : 'Live Translation sync'}</span>
                </span>
                <span className={`font-medium ${consent.shareTranslationWithLanguage ? 'text-[var(--accent-brass)]' : 'text-[var(--ink-archive)]'}`}>
                  {consent.shareTranslationWithLanguage ? (isZh ? '已开启' : 'On') : (isZh ? '已关闭' : 'Off')}
                </span>
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onStartSpeaking}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-[4px] bg-[var(--accent-brass)] px-4 text-xs font-medium text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)] transition-colors cursor-pointer"
          >
            <Mic className="h-3.5 w-3.5" />
            <span>{isZh ? '进入 AI 语音纠音训练' : 'Open AI Pronunciation Coach'}</span>
          </button>
        </div>
      </div>

      {/* Row 2: Arabic Trilateral Root, Verb Conjugation & MSA vs Jordanian/Levantine Dialect */}
      <div className="rounded-[8px] border border-[var(--hairline)] bg-[var(--bg-elevated)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--hairline)]">
          <div>
            <h2 className="atelier-serif-zh text-base font-medium text-[var(--ink-primary)]">
              {isZh ? '阿拉伯语三辅音词根、动词变位与口音对照' : isAr ? 'الجذور العربية وتصريف الأفعال واللهجات' : 'Arabic Root, Conjugation & Dialect Matrix'}
            </h2>
            <p className="text-xs text-[var(--ink-stone)] mt-0.5">
              {isZh ? '现代标准阿拉伯语 (MSA) 与约旦 / 黎凡特口音并排精解' : 'Modern Standard Arabic (MSA) alongside Jordanian & Levantine usage'}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ARABIC_ROOT_BANK.map((entry, idx) => (
              <button
                key={entry.root}
                type="button"
                onClick={() => setSelectedRootIdx(idx)}
                className={`min-h-[34px] rounded-[4px] px-3 text-sm font-medium transition-colors cursor-pointer ${
                  selectedRootIdx === idx
                    ? 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)]'
                    : 'border border-[var(--hairline)] bg-[var(--bg-console)] text-[var(--ink-primary)] hover:border-[var(--accent-brass)]'
                }`}
                dir="rtl"
              >
                {entry.root}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* MSA Derived Forms */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="atelier-mono text-[11px] font-medium uppercase tracking-wider text-[var(--ink-archive)]">
                {isZh ? '标准语派生词族 (MSA)' : 'MSA Derived Forms'}
              </span>
              <span className="text-xs text-[var(--accent-brass)] font-medium">
                {isZh ? currentRoot.coreMeaningZh : currentRoot.coreMeaningEn}
              </span>
            </div>
            <div className="divide-y divide-[var(--hairline)] rounded-[6px] border border-[var(--hairline)] bg-[var(--bg-console)]">
              {currentRoot.msaForms.map((f) => (
                <div key={f.arabic} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                  <div className="min-w-0">
                    <div className="text-xs text-[var(--ink-archive)]">{f.form} · {f.translit}</div>
                    <div className="text-xs font-medium text-[var(--ink-primary)] mt-0.5">
                      {isZh ? f.meaningZh : f.meaningEn}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <bdi dir="rtl" className="atelier-arabic text-[20px] leading-[2.0] font-semibold text-[var(--ink-primary)]">
                      {formatAr(f.arabic)}
                    </bdi>
                    <button
                      type="button"
                      onClick={() => speakArabic(f.arabic)}
                      aria-label="Play Arabic pronunciation"
                      className="flex h-8 w-8 items-center justify-center rounded-[4px] text-[var(--ink-stone)] hover:bg-[var(--bg-elevated)] hover:text-[var(--accent-brass)] cursor-pointer"
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Jordanian/Levantine Dialect + Conjugation */}
          <div className="space-y-4">
            <div className="rounded-[6px] border border-[var(--hairline)] bg-[var(--bg-console)] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="atelier-mono text-[11px] font-medium uppercase tracking-wider text-[var(--accent-brass)]">
                  {isZh ? '约旦 / 黎凡特口音对照' : 'Jordanian / Levantine'}
                </span>
                <button
                  type="button"
                  onClick={() => speakArabic(currentRoot.levantine.exampleAr)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--ink-primary)] hover:text-[var(--accent-brass)] cursor-pointer"
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  <span>{isZh ? '朗读例句' : 'Listen'}</span>
                </button>
              </div>
              <div dir="rtl" className="atelier-arabic mt-2 text-[22px] leading-[2.0] font-semibold text-[var(--ink-primary)]">
                {formatAr(currentRoot.levantine.jordanian)}
              </div>
              <div className="text-xs text-[var(--ink-stone)] mt-0.5">{currentRoot.levantine.translit}</div>
              <div dir="rtl" className="atelier-arabic mt-3 pt-3 border-t border-[var(--hairline)] text-[18px] leading-[2.0] font-medium text-[var(--ink-primary)]">
                {formatAr(currentRoot.levantine.exampleAr)}
              </div>
              <div className="mt-1 text-xs text-[var(--ink-stone)]">
                {isZh ? currentRoot.levantine.exampleZh : currentRoot.levantine.exampleEn}
              </div>
            </div>

            <div className="rounded-[6px] border border-[var(--hairline)] bg-[var(--bg-console)] p-4">
              <div className="atelier-mono text-[11px] font-medium uppercase tracking-wider text-[var(--ink-archive)] mb-2.5">
                {isZh ? '现在时动词变位（标准语 / 口语）' : 'Present Conjugation (MSA / Levantine)'}
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                {[
                  { pron: isZh ? '我 (أَنَا)' : 'I (ana)', val: currentRoot.conjugationPresent.ana },
                  { pron: isZh ? '你 (أَنْتَ)' : 'You (anta)', val: currentRoot.conjugationPresent.anta },
                  { pron: isZh ? '他 (هُوَ)' : 'He (huwa)', val: currentRoot.conjugationPresent.huwa },
                  { pron: isZh ? '我们 (نَحْنُ)' : 'We (nahnu)', val: currentRoot.conjugationPresent.nahnu },
                ].map((row) => (
                  <div key={row.pron} className="flex items-center justify-between rounded-[4px] bg-[var(--bg-elevated)] px-2.5 py-2 border border-[var(--hairline)]">
                    <span className="text-[var(--ink-stone)]">{row.pron}</span>
                    <bdi dir="rtl" className="atelier-arabic text-[16px] leading-[1.95] font-semibold text-[var(--ink-primary)]">
                      {formatAr(row.val)}
                    </bdi>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Row 3: Live Synced Cross-Module Vocabulary Inbox */}
      {captured.length > 0 && (
        <div className="rounded-[8px] border border-[var(--hairline)] bg-[var(--bg-elevated)] p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="atelier-serif-zh text-sm font-medium text-[var(--ink-primary)]">
                {isZh ? `跨模块同步生词箱（${captured.length}）` : `Synced Cross-Module Vocab Inbox (${captured.length})`}
              </h3>
              <p className="text-[11px] text-[var(--ink-stone)]">
                {isZh ? '来自阅读图书馆与实时翻译：可一键朗读或推送入 FSRS 间隔复习。' : 'Captured from Library & Live Translation: play audio or push to FSRS.'}
              </p>
            </div>
            {inboxNotice && (
              <span className="rounded-[4px] bg-[var(--i2-success)]/12 px-2.5 py-1 text-xs font-medium text-[var(--i2-success)]">
                {inboxNotice}
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {captured.slice(0, 12).map((item) => {
              const isArabicWord = /[\u0600-\u06FF]/.test(item.word);
              return (
                <div
                  key={item.id}
                  className="flex flex-col justify-between gap-2.5 rounded-[6px] border border-[var(--hairline)] bg-[var(--bg-console)] p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div
                        dir={isArabicWord ? 'rtl' : 'ltr'}
                        className={`${isArabicWord ? 'atelier-arabic text-lg leading-[1.8]' : 'text-sm'} font-semibold text-[var(--ink-primary)] truncate`}
                      >
                        {isArabicWord ? formatAr(item.word) : item.word}
                      </div>
                      {item.meaning && (
                        <div className="mt-0.5 text-xs text-[var(--ink-stone)] line-clamp-2">{item.meaning}</div>
                      )}
                      <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[10.5px]">
                        <span className="rounded-[4px] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[var(--ink-stone)] border border-[var(--hairline)]">
                          {sourceModuleLabel(item.sourceModule, isZh)}
                        </span>
                        {item.root && (
                          <span className="rounded-[4px] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[var(--accent-brass)] border border-[var(--accent-brass)]/30">
                            {item.root}
                          </span>
                        )}
                        {item.dialect && (
                          <span className="rounded-[4px] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[var(--ink-stone)] border border-[var(--hairline)]">
                            {item.dialect}
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => dismissInboxItem(item.id)}
                      aria-label={isZh ? '忽略该词' : 'Dismiss'}
                      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] text-[var(--ink-archive)] hover:bg-[var(--bg-elevated)] hover:text-[var(--ink-primary)] cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5 pt-2 border-t border-[var(--hairline)]">
                    <button
                      type="button"
                      onClick={() => speakArabic(item.word, isArabicWord ? 'ar' : 'en')}
                      className="inline-flex h-7 items-center gap-1 rounded-[4px] border border-[var(--hairline)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium text-[var(--ink-stone)] hover:border-[var(--accent-brass)] hover:text-[var(--accent-brass)] cursor-pointer"
                    >
                      <Volume2 className="h-3 w-3" />
                      <span>{isZh ? '发音' : 'Audio'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={pushingInboxId === item.id}
                      onClick={() => void pushInboxItemToFsrs(item)}
                      className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-[4px] bg-[var(--accent-brass)] px-2.5 text-[11px] font-medium text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)] disabled:opacity-50 cursor-pointer"
                    >
                      {pushingInboxId === item.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Layers className="h-3 w-3" />
                      )}
                      <span>{isZh ? '加入 FSRS 复习' : 'Add to FSRS'}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
