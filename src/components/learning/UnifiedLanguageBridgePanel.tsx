/**
 * ONE 3.0 — Language Center Unified Root/Dialect Studio & Cross-Module Learning Bridge
 * Combines:
 *  - Arabic trilateral root & Form I–X verb conjugation explorer (MSA vs Jordanian/Levantine)
 *  - Personalized daily study plan computed from real FSRS due counts & authorized captures
 *  - Explicit user-authorized data sharing consent controls with Library & Real-Time Translation
 */

import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, Check, Languages, Mic, ShieldCheck, Volume2 } from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { speakExpressively } from '../../utils/expressiveSpeech.ts';
import {
  fetchUnifiedContext,
  oneCoreBus,
  updateUnifiedConsent,
  type UnifiedConsentSettings,
} from '../../core/unifiedCore.ts';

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

interface CapturedVocabItem {
  word: string;
  meaning?: string;
  dialect?: string;
  sourceModule: string;
  capturedAt: string;
}

const CAPTURED_STORAGE_KEY = 'one-v3-captured-vocab';

function readCapturedVocab(): CapturedVocabItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CAPTURED_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

interface UnifiedLanguageBridgePanelProps {
  lang: Language;
  dueCount: number;
  reviewedToday: number;
  masteredCount: number;
  onStartReview: () => void;
  onStartSpeaking: () => void;
  onOpenLibrary?: () => void;
}

export const UnifiedLanguageBridgePanel: React.FC<UnifiedLanguageBridgePanelProps> = ({
  lang,
  dueCount,
  reviewedToday,
  masteredCount,
  onStartReview,
  onStartSpeaking,
  onOpenLibrary,
}) => {
  const isZh = lang === 'zh';
  const isAr = lang === 'ar';
  const [selectedRootIdx, setSelectedRootIdx] = useState(0);
  const [consent, setConsent] = useState<UnifiedConsentSettings>({
    shareLibraryWithLanguage: true,
    shareTranslationWithLanguage: true,
    shareResearchWithAi: true,
    sharePersonalOsWithAi: false,
    updatedAt: '',
  });
  const [captured, setCaptured] = useState<CapturedVocabItem[]>(readCapturedVocab);
  const [savingConsent, setSavingConsent] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchUnifiedContext().then((ctx) => {
      if (alive && ctx?.consent) setConsent(ctx.consent);
    });
    const unsub = oneCoreBus.on('one:vocab:captured', (ev) => {
      setCaptured((prev) => {
        const next: CapturedVocabItem[] = [
          {
            word: ev.word,
            meaning: ev.meaning,
            dialect: ev.dialect,
            sourceModule: ev.sourceModule,
            capturedAt: new Date().toISOString(),
          },
          ...prev.filter((p) => p.word !== ev.word),
        ].slice(0, 40);
        try {
          window.localStorage.setItem(CAPTURED_STORAGE_KEY, JSON.stringify(next));
        } catch {}
        return next;
      });
    });
    return () => {
      alive = false;
      unsub();
    };
  }, []);

  const currentRoot = ARABIC_ROOT_BANK[selectedRootIdx] || ARABIC_ROOT_BANK[0];

  const speakArabic = (text: string) => {
    void speakExpressively({
      text,
      lang: 'ar',
      locale: 'ar-SA',
      module: 'language',
      rate: 0.88,
    }).catch(() => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      try {
        window.speechSynthesis.cancel();
        const utt = new SpeechSynthesisUtterance(text);
        utt.lang = 'ar-SA';
        utt.rate = 0.88;
        window.speechSynthesis.speak(utt);
      } catch {}
    });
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
    const steps = [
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
    return steps;
  }, [dueCount, reviewedToday, captured.length, isZh, onStartReview, onStartSpeaking, onOpenLibrary]);

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="space-y-6">
      {/* Row 1: Personalized Daily Plan + Authorized Cross-Module Data Sharing */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="qi-card p-5 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--qi-border)]">
            <div>
              <h2 className="text-base font-semibold text-[var(--qi-ink)]">
                {isZh ? '个性化今日学习计划' : isAr ? 'خطة التعلم اليومية' : 'Personalized Daily Study Plan'}
              </h2>
              <p className="text-xs text-[var(--qi-ink-muted)] mt-0.5">
                {isZh
                  ? `待复习 ${dueCount} · 今日已练 ${reviewedToday} · 已掌握 ${masteredCount}`
                  : `Due ${dueCount} · Practiced ${reviewedToday} · Mastered ${masteredCount}`}
              </p>
            </div>
          </div>

          <div className="mt-3 divide-y divide-[var(--qi-border)]">
            {studyPlan.map((step) => (
              <div key={step.id} className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-0">
                <div className="flex items-start gap-2.5 min-w-0">
                  <span
                    className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                      step.done
                        ? 'border-[var(--qi-bronze)] bg-[var(--qi-bronze)] text-white'
                        : 'border-[var(--qi-border-strong)] text-transparent'
                    }`}
                  >
                    <Check className="h-3 w-3" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--qi-ink)]">{step.title}</p>
                    <p className="text-[11px] text-[var(--qi-ink-muted)] qi-tabular">
                      {isZh ? `预计 ${step.minutes} 分钟` : `~${step.minutes} min`}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={step.action}
                  className="shrink-0 rounded-lg border border-[var(--qi-border-strong)] bg-[var(--qi-surface-warm)] px-3 py-1.5 text-xs font-medium text-[var(--qi-ink)] hover:border-[var(--qi-bronze)] hover:text-[var(--qi-bronze)] transition-colors cursor-pointer"
                >
                  {step.actionLabel}
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Authorized Cross-Module Bridge */}
        <div className="qi-card p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-[var(--qi-ink)]">
              <ShieldCheck className="h-4 w-4 text-[var(--qi-bronze)]" />
              <h2 className="text-sm font-semibold">
                {isZh ? '跨模块授权数据共享' : isAr ? 'مشاركة بيانات التعلم المصرح بها' : 'Authorized Learning Sync'}
              </h2>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--qi-ink-muted)]">
              {isZh
                ? '仅在您授权后，语言中心才会同步书库生词与实时翻译捕获的词汇。'
                : 'Language Center only syncs vocabulary from Library and Live Translation with your explicit authorization.'}
            </p>

            <div className="mt-4 space-y-2.5">
              <button
                type="button"
                onClick={() => void toggleConsent('shareLibraryWithLanguage')}
                className="flex w-full items-center justify-between rounded-lg border border-[var(--qi-border)] bg-[var(--qi-surface-warm)] px-3 py-2.5 text-left text-xs cursor-pointer"
              >
                <span className="flex items-center gap-2 font-medium text-[var(--qi-ink)]">
                  <BookOpen className="h-3.5 w-3.5 text-[var(--qi-bronze)]" />
                  <span>{isZh ? '图书馆查词同步' : 'Library vocabulary sync'}</span>
                </span>
                <span className={`font-medium ${consent.shareLibraryWithLanguage ? 'text-[var(--qi-bronze)]' : 'text-[var(--qi-ink-subtle)]'}`}>
                  {consent.shareLibraryWithLanguage ? (isZh ? '已开启' : 'On') : (isZh ? '已关闭' : 'Off')}
                </span>
              </button>

              <button
                type="button"
                onClick={() => void toggleConsent('shareTranslationWithLanguage')}
                className="flex w-full items-center justify-between rounded-lg border border-[var(--qi-border)] bg-[var(--qi-surface-warm)] px-3 py-2.5 text-left text-xs cursor-pointer"
              >
                <span className="flex items-center gap-2 font-medium text-[var(--qi-ink)]">
                  <Languages className="h-3.5 w-3.5 text-[var(--qi-bronze)]" />
                  <span>{isZh ? '实时翻译生词同步' : 'Live Translation sync'}</span>
                </span>
                <span className={`font-medium ${consent.shareTranslationWithLanguage ? 'text-[var(--qi-bronze)]' : 'text-[var(--qi-ink-subtle)]'}`}>
                  {consent.shareTranslationWithLanguage ? (isZh ? '已开启' : 'On') : (isZh ? '已关闭' : 'Off')}
                </span>
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onStartSpeaking}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[var(--qi-bronze)] px-4 text-xs font-medium text-white hover:bg-[var(--qi-bronze-hover)] transition-colors cursor-pointer"
          >
            <Mic className="h-3.5 w-3.5" />
            <span>{isZh ? '进入 AI 语音纠音训练' : 'Open AI Pronunciation Coach'}</span>
          </button>
        </div>
      </div>

      {/* Row 2: Arabic Trilateral Root, Verb Conjugation & MSA vs Jordanian/Levantine Dialect */}
      <div className="qi-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--qi-border)]">
          <div>
            <h2 className="text-base font-semibold text-[var(--qi-ink)]">
              {isZh ? '阿拉伯语三辅音词根、动词变位与口音对照' : isAr ? 'الجذور العربية وتصريف الأفعال واللهجات' : 'Arabic Root, Conjugation & Dialect Matrix'}
            </h2>
            <p className="text-xs text-[var(--qi-ink-muted)] mt-0.5">
              {isZh ? '现代标准阿拉伯语 (MSA) 与约旦 / 黎凡特口音并排精解' : 'Modern Standard Arabic (MSA) alongside Jordanian & Levantine usage'}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ARABIC_ROOT_BANK.map((entry, idx) => (
              <button
                key={entry.root}
                type="button"
                onClick={() => setSelectedRootIdx(idx)}
                className={`min-h-[36px] rounded-lg px-3 text-sm font-semibold transition-colors cursor-pointer ${
                  selectedRootIdx === idx
                    ? 'bg-[var(--qi-ink)] text-[var(--qi-surface)]'
                    : 'border border-[var(--qi-border)] bg-[var(--qi-surface-warm)] text-[var(--qi-ink)] hover:border-[var(--qi-bronze)]'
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
              <span className="text-xs font-semibold uppercase tracking-wider text-[var(--qi-ink-muted)]">
                {isZh ? '标准语派生词族 (MSA)' : 'MSA Derived Forms'}
              </span>
              <span className="text-xs text-[var(--qi-bronze)] font-medium">
                {isZh ? currentRoot.coreMeaningZh : currentRoot.coreMeaningEn}
              </span>
            </div>
            <div className="divide-y divide-[var(--qi-border)] rounded-lg border border-[var(--qi-border)] bg-[var(--qi-surface-warm)]">
              {currentRoot.msaForms.map((f) => (
                <div key={f.arabic} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                  <div className="min-w-0">
                    <div className="text-xs text-[var(--qi-ink-muted)]">{f.form} · {f.translit}</div>
                    <div className="text-xs font-medium text-[var(--qi-ink)] mt-0.5">
                      {isZh ? f.meaningZh : f.meaningEn}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <bdi dir="rtl" className="atelier-arabic text-[20px] leading-[2.0] font-semibold text-[var(--ink-primary)]">
                      {f.arabic}
                    </bdi>
                    <button
                      type="button"
                      onClick={() => speakArabic(f.arabic)}
                      aria-label="Play Arabic pronunciation"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--qi-ink-muted)] hover:bg-[var(--qi-surface)] hover:text-[var(--qi-bronze)] cursor-pointer"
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
            <div className="rounded-lg border border-[var(--qi-border)] bg-[var(--qi-surface-warm)] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-[var(--qi-bronze)]">
                  {isZh ? '约旦 / 黎凡特口音对照' : 'Jordanian / Levantine'}
                </span>
                <button
                  type="button"
                  onClick={() => speakArabic(currentRoot.levantine.exampleAr)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--qi-ink)] hover:text-[var(--qi-bronze)] cursor-pointer"
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  <span>{isZh ? '朗读例句' : 'Listen'}</span>
                </button>
              </div>
              <div dir="rtl" className="atelier-arabic mt-2 text-[22px] leading-[2.0] font-semibold text-[var(--ink-primary)]">
                {currentRoot.levantine.jordanian}
              </div>
              <div className="text-xs text-[var(--qi-ink-muted)] mt-0.5">{currentRoot.levantine.translit}</div>
              <div dir="rtl" className="atelier-arabic mt-3 pt-3 border-t border-[var(--qi-border)] text-[18px] leading-[2.0] font-medium text-[var(--ink-primary)]">
                {currentRoot.levantine.exampleAr}
              </div>
              <div className="mt-1 text-xs text-[var(--qi-ink-muted)]">
                {isZh ? currentRoot.levantine.exampleZh : currentRoot.levantine.exampleEn}
              </div>
            </div>

            <div className="rounded-lg border border-[var(--qi-border)] bg-[var(--qi-surface-warm)] p-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--qi-ink-muted)] mb-2.5">
                {isZh ? '现在时动词变位（标准语 / 口语）' : 'Present Conjugation (MSA / Levantine)'}
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                {[
                  { pron: isZh ? '我 (أَنَا)' : 'I (ana)', val: currentRoot.conjugationPresent.ana },
                  { pron: isZh ? '你 (أَنْتَ)' : 'You (anta)', val: currentRoot.conjugationPresent.anta },
                  { pron: isZh ? '他 (هُوَ)' : 'He (huwa)', val: currentRoot.conjugationPresent.huwa },
                  { pron: isZh ? '我们 (نَحْنُ)' : 'We (nahnu)', val: currentRoot.conjugationPresent.nahnu },
                ].map((row) => (
                  <div key={row.pron} className="flex items-center justify-between rounded-md bg-[var(--qi-surface)] px-2.5 py-2 border border-[var(--qi-border)]">
                    <span className="text-[var(--qi-ink-muted)]">{row.pron}</span>
                    <bdi dir="rtl" className="atelier-arabic text-[16px] leading-[1.95] font-semibold text-[var(--ink-primary)]">{row.val}</bdi>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Row 3: Recently Captured Words from Library & Live Translation */}
      {captured.length > 0 && (
        <div className="qi-card p-5">
          <h3 className="text-sm font-semibold text-[var(--qi-ink)] mb-3">
            {isZh ? '跨模块同步词汇（书库 / 实时翻译）' : 'Synced Cross-Module Vocabulary'}
          </h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {captured.slice(0, 9).map((item) => (
              <div
                key={`${item.word}-${item.capturedAt}`}
                className="flex items-center justify-between gap-2 rounded-lg border border-[var(--qi-border)] bg-[var(--qi-surface-warm)] px-3 py-2.5"
              >
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[var(--qi-ink)] truncate">{item.word}</div>
                  {item.meaning && (
                    <div className="text-xs text-[var(--qi-ink-muted)] truncate">{item.meaning}</div>
                  )}
                </div>
                <span className="shrink-0 text-[10.5px] text-[var(--qi-ink-subtle)]">
                  {item.sourceModule}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
