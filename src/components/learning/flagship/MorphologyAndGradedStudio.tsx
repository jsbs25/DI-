import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Check,
  Eye,
  EyeOff,
  Headphones,
  Layers,
  Mic,
  Pause,
  Play,
  Plus,
  Sparkles,
  Volume2,
} from 'lucide-react';
import type { Language } from '../../../types/index.ts';
import { speakExpressively } from '../../../utils/expressiveSpeech.ts';
import {
  flagshipApi,
  type CefrLevel,
  type FlagshipLang,
  type LibraryBookForStudy,
  type MorphologyAnalysisResult,
  type MorphologyTokenAnalysis,
} from '../flagshipApi.ts';
import { base64WavToUint8Array } from '../yinPitchTracker.ts';

interface MorphologyAndGradedStudioProps {
  lang: Language;
  studyLang: FlagshipLang;
  cefrLevel: CefrLevel;
  libraryBooks: LibraryBookForStudy[];
  onCardAdded: () => void;
  onPracticeSentence?: (sentence: string) => void;
  onContinueNextStep?: () => void;
}

type StudioSubMode = 'morphology' | 'graded';

const CEFR_LEVELS: CefrLevel[] = ['A1', 'A2', 'B1', 'B2', 'C1'];

const DEFAULT_PASSAGES: Record<FlagshipLang, string> = {
  ar: 'اَلْعِلْمُ نُورٌ يَهْدِي الْإِنْسَانَ إِلَى الْحَقِيقَةِ وَيَرْفَعُهُ دَرَجَاتٍ فِي الْمَعْرِفَةِ وَالْحِكْمَةِ.',
  en: 'Clarity in speaking grows naturally when vocabulary, rhythm, and deliberate listening reinforce each other.',
  zh: '语言能力的本质，在于高频真实语境中的精准输入与可即时纠错的声音输出。',
  es: 'La elocuencia nace cuando la precisión del vocabulario se une al ritmo natural de la conversación.',
  fr: 'La maîtrise d’une langue exige une écoute attentive, un vocabulaire vivant et une articulation nette.',
  ja: '語彙の正確な定着と自然なイントネーションの反復が、実践的な会話力を育てます。',
};

export const MorphologyAndGradedStudio: React.FC<MorphologyAndGradedStudioProps> = ({
  lang,
  studyLang,
  cefrLevel,
  libraryBooks,
  onCardAdded,
  onPracticeSentence,
  onContinueNextStep,
}) => {
  const isZh = lang === 'zh';
  const [subMode, setSubMode] = useState<StudioSubMode>('morphology');

  const [selectedBookId, setSelectedBookId] = useState<string>(libraryBooks[0]?.id || '');
  const [selectedChapterId, setSelectedChapterId] = useState<string>(
    libraryBooks[0]?.chapters?.[0]?.id || ''
  );

  const [inputText, setInputText] = useState<string>(DEFAULT_PASSAGES[studyLang] || DEFAULT_PASSAGES.ar);
  const [showTashkeel, setShowTashkeel] = useState(true);

  const [morphLoading, setMorphLoading] = useState(false);
  const [morphResult, setMorphResult] = useState<MorphologyAnalysisResult | null>(null);
  const [selectedTokenIdx, setSelectedTokenIdx] = useState<number>(0);
  const [morphError, setMorphError] = useState<string | null>(null);
  const [addedWords, setAddedWords] = useState<Record<string, boolean>>({});

  const [targetLevel, setTargetLevel] = useState<CefrLevel>(cefrLevel);
  const [withPodcast, setWithPodcast] = useState<boolean>(true);
  const [gradedLoading, setGradedLoading] = useState(false);
  const [gradedError, setGradedError] = useState<string | null>(null);
  const [gradedData, setGradedData] = useState<
    Awaited<ReturnType<typeof flagshipApi.generateGradedInput>> | null
  >(null);
  const [showTranslation, setShowTranslation] = useState(true);
  const [podcastPlaying, setPodcastPlaying] = useState(false);
  const podcastAudioRef = React.useRef<HTMLAudioElement | null>(null);
  const podcastUrlRef = React.useRef<string | null>(null);

  useEffect(() => {
    setTargetLevel(cefrLevel);
  }, [cefrLevel]);

  useEffect(() => {
    setInputText(DEFAULT_PASSAGES[studyLang] || DEFAULT_PASSAGES.ar);
    setMorphResult(null);
    setGradedData(null);
  }, [studyLang]);

  useEffect(() => {
    if (!selectedBookId && libraryBooks.length > 0) {
      setSelectedBookId(libraryBooks[0].id);
      setSelectedChapterId(libraryBooks[0].chapters?.[0]?.id || '');
    }
  }, [libraryBooks, selectedBookId]);

  useEffect(() => {
    return () => {
      if (podcastAudioRef.current) {
        podcastAudioRef.current.pause();
        podcastAudioRef.current = null;
      }
      if (podcastUrlRef.current) {
        URL.revokeObjectURL(podcastUrlRef.current);
        podcastUrlRef.current = null;
      }
    };
  }, []);

  const selectedBook = libraryBooks.find((b) => b.id === selectedBookId) || null;
  const selectedChapter =
    selectedBook?.chapters?.find((c) => c.id === selectedChapterId) ||
    selectedBook?.chapters?.[0] ||
    null;

  const handleLoadChapter = () => {
    if (selectedChapter?.excerpt) {
      setInputText(selectedChapter.excerpt);
      setMorphResult(null);
    }
  };

  const handleAnalyzeMorphology = async () => {
    if (!inputText.trim() || morphLoading) return;
    setMorphLoading(true);
    setMorphError(null);
    try {
      const res = await flagshipApi.analyzeMorphology(inputText.trim(), studyLang);
      setMorphResult(res.analysis);
      setSelectedTokenIdx(0);
    } catch (err: any) {
      setMorphError(err?.message || (isZh ? '语法词根分析失败' : 'Morphology analysis failed'));
    } finally {
      setMorphLoading(false);
    }
  };

  const handleGenerateGraded = async () => {
    if (gradedLoading) return;
    setGradedLoading(true);
    setGradedError(null);
    if (podcastAudioRef.current) {
      podcastAudioRef.current.pause();
      setPodcastPlaying(false);
    }
    try {
      const res = await flagshipApi.generateGradedInput({
        lang: studyLang,
        targetLevel,
        text: inputText.trim() || undefined,
        bookId: selectedBook?.id,
        chapterId: selectedChapter?.id,
        generatePodcast: withPodcast,
      });
      setGradedData(res);
      if (res.podcastAudioBase64) {
        if (podcastUrlRef.current) URL.revokeObjectURL(podcastUrlRef.current);
        const bytes = base64WavToUint8Array(res.podcastAudioBase64);
        const blob = new Blob([bytes], { type: res.podcastMimeType || 'audio/wav' });
        const url = URL.createObjectURL(blob);
        podcastUrlRef.current = url;
        const audio = new Audio(url);
        audio.onended = () => setPodcastPlaying(false);
        podcastAudioRef.current = audio;
      } else {
        podcastAudioRef.current = null;
      }
    } catch (err: any) {
      setGradedError(err?.message || (isZh ? 'i+1 分级生成失败' : 'Graded generation failed'));
    } finally {
      setGradedLoading(false);
    }
  };

  const togglePodcastPlay = () => {
    const audio = podcastAudioRef.current;
    if (!audio) return;
    if (podcastPlaying) {
      audio.pause();
      setPodcastPlaying(false);
    } else {
      audio.play().catch(() => setPodcastPlaying(false));
      setPodcastPlaying(true);
    }
  };

  const addTokenToFsrs = async (token: MorphologyTokenAnalysis) => {
    try {
      await flagshipApi.addFsrsCard({
        lang: studyLang,
        word: token.unvocalized || token.token,
        vocalizedText: token.vocalized || token.token,
        root: token.root !== '—' ? token.root : '',
        pattern: token.pattern !== '—' ? token.pattern : '',
        meaning: isZh ? token.meaningZh || token.meaningEn : token.meaningEn || token.meaningZh,
        pronunciation: token.transliteration,
        contextSentence: morphResult?.vocalizedText || inputText,
        sourceType: 'morphology',
        sourceBookId: selectedBook?.id || '',
        sourceBookTitle: selectedBook?.title || '',
      });
      setAddedWords((prev) => ({ ...prev, [token.token]: true }));
      onCardAdded();
    } catch {}
  };

  const addGradedVocabToFsrs = async (v: {
    word: string;
    vocalizedText: string;
    root: string;
    pattern: string;
    pronunciation: string;
    meaningZh: string;
    contextSentence: string;
  }) => {
    try {
      await flagshipApi.addFsrsCard({
        lang: studyLang,
        word: v.word,
        vocalizedText: v.vocalizedText || v.word,
        root: v.root,
        pattern: v.pattern,
        meaning: v.meaningZh,
        pronunciation: v.pronunciation,
        contextSentence: v.contextSentence,
        sourceType: 'graded',
        sourceBookId: gradedData?.bookId || selectedBook?.id || '',
        sourceBookTitle: gradedData?.bookTitle || selectedBook?.title || '',
      });
      setAddedWords((prev) => ({ ...prev, [v.word]: true }));
      onCardAdded();
    } catch {}
  };

  const speakText = (text: string) => {
    void speakExpressively({
      text,
      lang: studyLang === 'ar' ? 'ar' : studyLang === 'zh' ? 'zh' : 'en',
      locale: studyLang === 'ar' ? 'ar-SA' : studyLang === 'zh' ? 'zh-CN' : 'en-US',
      module: 'language',
    });
  };

  const activeToken: MorphologyTokenAnalysis | null =
    morphResult?.tokens?.[selectedTokenIdx] || morphResult?.tokens?.[0] || null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E6E4DF] dark:border-white/15 pb-4">
        <div>
          <p className="text-xs text-[#736C62] dark:text-[#A39E93] font-tabular">
            {isZh
              ? 'STEP 03 / 阿语词根与自动标音 · CEFR i+1 图书馆原著分级精读'
              : 'STEP 03 / MORPHOLOGY ENGINE · CEFR i+1 GRADED INPUT'}
          </p>
          <h2 className="mt-1 text-xl font-semibold text-[#1C1917] dark:text-[#EAEAEA]">
            {isZh ? '词根语法精析 & i+1 分级输入实验室' : 'Root Morphology & i+1 Graded Input'}
          </h2>
        </div>

        <div className="flex items-center border border-[#E6E4DF] dark:border-white/15 bg-white dark:bg-[#171719]">
          <button
            type="button"
            onClick={() => setSubMode('morphology')}
            className={`min-h-[44px] inline-flex items-center gap-2 px-4 py-2 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
              subMode === 'morphology'
                ? 'bg-[#1C1917] text-white dark:bg-[#EAEAEA] dark:text-[#0F0F10]'
                : 'text-[#736C62] dark:text-[#A39E93] hover:text-[#1C1917] dark:hover:text-[#EAEAEA]'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>{isZh ? '词根 · 自动标音 · 语法剖析' : 'Root · Tashkeel · Syntax'}</span>
          </button>
          <button
            type="button"
            onClick={() => setSubMode('graded')}
            className={`min-h-[44px] inline-flex items-center gap-2 px-4 py-2 text-xs font-medium border-l border-[#E6E4DF] dark:border-white/15 cursor-pointer transition-colors whitespace-nowrap ${
              subMode === 'graded'
                ? 'bg-[#1C1917] text-white dark:bg-[#EAEAEA] dark:text-[#0F0F10]'
                : 'text-[#736C62] dark:text-[#A39E93] hover:text-[#1C1917] dark:hover:text-[#EAEAEA]'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{isZh ? 'i+1 图书馆分级精读 & 双人播客' : 'i+1 Graded Input & Podcast'}</span>
          </button>
        </div>
      </div>

      <div className="border border-[#E6E4DF] dark:border-white/15 bg-white dark:bg-[#171719] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-medium text-[#736C62] dark:text-[#A39E93]">
            <BookOpen className="h-4 w-4 text-[#FF4F00]" />
            <span>
              {isZh
                ? '从数字图书馆抽取原典段落，或直接粘贴任意文本进行分析/分级'
                : 'Pull excerpt from Digital Library or paste any passage'}
            </span>
          </div>

          {libraryBooks.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedBookId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedBookId(id);
                  const b = libraryBooks.find((x) => x.id === id);
                  setSelectedChapterId(b?.chapters?.[0]?.id || '');
                }}
                aria-label="Select library book"
                className="min-h-[40px] border border-[#E6E4DF] dark:border-white/15 bg-[#FBF9F5] dark:bg-[#0F0F10] px-3 text-xs text-[#1C1917] dark:text-[#EAEAEA] focus:outline-none focus:border-[#FF4F00]"
              >
                {libraryBooks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title}
                  </option>
                ))}
              </select>

              {selectedBook && selectedBook.chapters.length > 0 && (
                <select
                  value={selectedChapterId}
                  onChange={(e) => setSelectedChapterId(e.target.value)}
                  aria-label="Select library chapter"
                  className="min-h-[40px] border border-[#E6E4DF] dark:border-white/15 bg-[#FBF9F5] dark:bg-[#0F0F10] px-3 text-xs text-[#1C1917] dark:text-[#EAEAEA] focus:outline-none focus:border-[#FF4F00]"
                >
                  {selectedBook.chapters.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.title}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                onClick={handleLoadChapter}
                disabled={!selectedChapter?.excerpt}
                className="min-h-[40px] border border-[#E6E4DF] dark:border-white/15 px-3 text-xs font-medium text-[#1C1917] dark:text-[#EAEAEA] hover:border-[#FF4F00] cursor-pointer disabled:opacity-40 whitespace-nowrap"
              >
                {isZh ? '载入此章原文' : 'Load Excerpt'}
              </button>
            </div>
          )}
        </div>

        <textarea
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          dir={studyLang === 'ar' ? 'rtl' : 'ltr'}
          lang={studyLang}
          rows={3}
          placeholder={
            isZh
              ? '输入或粘贴要分析的阿语（可不带标音）或其他语种句子/段落...'
              : 'Paste Arabic (with or without Tashkeel) or target-language passage...'
          }
          className={`w-full border border-[#E6E4DF] dark:border-white/15 bg-[#FBF9F5] dark:bg-[#0F0F10] p-3.5 text-[#1C1917] dark:text-[#EAEAEA] focus:outline-none focus:border-[#FF4F00] ${
            studyLang === 'ar' ? 'font-calligraphy text-2xl leading-relaxed' : 'text-sm leading-relaxed'
          }`}
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => speakText(inputText)}
              className="inline-flex min-h-[44px] items-center gap-1.5 border border-[#E6E4DF] dark:border-white/15 px-3.5 py-2 text-xs font-medium text-[#1C1917] dark:text-[#EAEAEA] hover:border-[#FF4F00] cursor-pointer whitespace-nowrap"
            >
              <Volume2 className="h-3.5 w-3.5 text-[#FF4F00]" />
              <span>{isZh ? '朗读原文' : 'Read Aloud'}</span>
            </button>

            {onPracticeSentence && inputText.trim() && (
              <button
                type="button"
                onClick={() => onPracticeSentence(inputText.trim())}
                className="inline-flex min-h-[44px] items-center gap-1.5 border border-[#E6E4DF] dark:border-white/15 px-3.5 py-2 text-xs font-medium text-[#736C62] dark:text-[#A39E93] hover:text-[#1C1917] dark:hover:text-[#EAEAEA] cursor-pointer whitespace-nowrap"
              >
                <Mic className="h-3.5 w-3.5" />
                <span>{isZh ? '送入 Step 02 声学实验室' : 'Send to Acoustic Lab'}</span>
              </button>
            )}
          </div>

          {subMode === 'morphology' ? (
            <button
              type="button"
              onClick={handleAnalyzeMorphology}
              disabled={morphLoading || !inputText.trim()}
              className="inline-flex min-h-[44px] items-center gap-2 bg-[#FF4F00] px-6 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Layers className="h-4 w-4" />
              <span>
                {morphLoading
                  ? isZh
                    ? '正在剖析词根与句法...'
                    : 'Analyzing...'
                  : isZh
                    ? '运行自动标音与词根语法剖析'
                    : 'Analyze Roots & Syntax'}
              </span>
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center border border-[#E6E4DF] dark:border-white/15">
                {CEFR_LEVELS.map((lv) => (
                  <button
                    key={lv}
                    type="button"
                    onClick={() => setTargetLevel(lv)}
                    className={`min-h-[44px] px-3 text-xs font-semibold font-tabular cursor-pointer transition-colors ${
                      targetLevel === lv
                        ? 'bg-[#FF4F00] text-white'
                        : 'bg-[#FBF9F5] dark:bg-[#0F0F10] text-[#736C62] dark:text-[#A39E93] hover:text-[#1C1917] dark:hover:text-[#EAEAEA]'
                    }`}
                  >
                    {lv}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setWithPodcast((v) => !v)}
                className={`min-h-[44px] inline-flex items-center gap-1.5 border px-3 text-xs font-medium cursor-pointer whitespace-nowrap ${
                  withPodcast
                    ? 'border-[#0284C7] text-[#0284C7] bg-[#0284C7]/5'
                    : 'border-[#E6E4DF] dark:border-white/15 text-[#736C62] dark:text-[#A39E93]'
                }`}
              >
                <Headphones className="h-3.5 w-3.5" />
                <span>{isZh ? '附带双人播客音频' : 'Dual Podcast WAV'}</span>
              </button>

              <button
                type="button"
                onClick={handleGenerateGraded}
                disabled={gradedLoading}
                className="inline-flex min-h-[44px] items-center gap-2 bg-[#FF4F00] px-6 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="h-4 w-4" />
                <span>
                  {gradedLoading
                    ? isZh
                      ? '正在重构 i+1 精读文本...'
                      : 'Adapting...'
                    : isZh
                      ? `生成 ${targetLevel} 级 i+1 精读`
                      : `Adapt to ${targetLevel}`}
                </span>
              </button>
            </div>
          )}
        </div>
      </div>

      {subMode === 'morphology' && (
        <div className="space-y-5">
          {morphError && (
            <div className="border border-[#DC2626] bg-[#DC2626]/5 px-4 py-3 text-xs text-[#DC2626]">
              {morphError}
            </div>
          )}

          {morphResult ? (
            <div className="grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
              <div className="space-y-4">
                <div className="border border-[#E6E4DF] dark:border-white/15 bg-white dark:bg-[#171719] p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6E4DF] dark:border-white/10 pb-3">
                    <div className="text-xs font-medium text-[#736C62] dark:text-[#A39E93]">
                      {isZh ? '点击任意词元查看词根 / 词形 / 句法角色' : 'Click any token to inspect root & syntax'}
                    </div>
                    {studyLang === 'ar' && (
                      <button
                        type="button"
                        onClick={() => setShowTashkeel((v) => !v)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 border border-[#E6E4DF] dark:border-white/15 px-3 text-xs font-medium text-[#1C1917] dark:text-[#EAEAEA] hover:border-[#FF4F00] cursor-pointer"
                      >
                        {showTashkeel ? <Eye className="h-3.5 w-3.5 text-[#FF4F00]" /> : <EyeOff className="h-3.5 w-3.5" />}
                        <span>
                          {showTashkeel
                            ? isZh
                              ? '当前：全音符标音 التشكيل'
                              : 'Tashkeel: ON'
                            : isZh
                              ? '当前：无音符裸文盲读'
                              : 'Unvocalized Mode'}
                        </span>
                      </button>
                    )}
                  </div>

                  <div dir={studyLang === 'ar' ? 'rtl' : 'ltr'} lang={studyLang} className="mt-4 flex flex-wrap gap-2">
                    {morphResult.tokens.map((tok, idx) => {
                      const active = selectedTokenIdx === idx;
                      const display =
                        studyLang === 'ar' && !showTashkeel ? tok.unvocalized : tok.vocalized || tok.token;
                      return (
                        <button
                          key={`${tok.token}_${idx}`}
                          type="button"
                          onClick={() => setSelectedTokenIdx(idx)}
                          className={`min-h-[48px] border px-3 py-2 text-left transition-colors cursor-pointer ${
                            active
                              ? 'border-[#FF4F00] bg-[#FF4F00]/8 text-[#1C1917] dark:text-[#EAEAEA]'
                              : 'border-[#E6E4DF] dark:border-white/15 bg-[#FBF9F5] dark:bg-[#0F0F10] text-[#1C1917] dark:text-[#EAEAEA] hover:border-[#1C1917] dark:hover:border-white/40'
                          }`}
                        >
                          <div className={studyLang === 'ar' ? 'font-calligraphy text-2xl leading-snug' : 'text-base font-medium'}>
                            {display}
                          </div>
                          {tok.root && tok.root !== '—' && (
                            <div className="mt-0.5 text-[10px] font-tabular text-[#736C62] dark:text-[#A39E93]">
                              {tok.root}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="border border-[#E6E4DF] dark:border-white/15 bg-white dark:bg-[#171719] p-5 space-y-3">
                  <div className="text-xs font-medium text-[#736C62] dark:text-[#A39E93]">
                    {isZh ? '整句句法结构与语法精要 (الإعراب والتراكيب)' : 'Sentence Grammar & Syntax Summary'}
                  </div>
                  <p className="text-sm leading-relaxed text-[#1C1917] dark:text-[#EAEAEA]">
                    {morphResult.grammarSummaryZh}
                  </p>
                  <div className="border-t border-[#E6E4DF] dark:border-white/10 pt-3 text-xs leading-relaxed text-[#736C62] dark:text-[#A39E93]">
                    {morphResult.syntaxStructureZh}
                  </div>
                </div>
              </div>

              <div className="border border-[#E6E4DF] dark:border-white/15 bg-white dark:bg-[#171719] p-5 flex flex-col justify-between">
                {activeToken ? (
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-3 border-b border-[#E6E4DF] dark:border-white/10 pb-4">
                      <div>
                        <div className="text-[11px] text-[#736C62] dark:text-[#A39E93]">
                          {activeToken.pos} · {activeToken.transliteration || '—'}
                        </div>
                        <div
                          dir={studyLang === 'ar' ? 'rtl' : 'ltr'}
                          lang={studyLang}
                          className={`mt-1 text-[#1C1917] dark:text-[#EAEAEA] ${
                            studyLang === 'ar' ? 'font-calligraphy text-4xl leading-snug text-left' : 'text-2xl font-semibold'
                          }`}
                        >
                          {activeToken.vocalized || activeToken.token}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => speakText(activeToken.vocalized || activeToken.token)}
                        className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center border border-[#E6E4DF] dark:border-white/15 text-[#1C1917] dark:text-[#EAEAEA] hover:border-[#FF4F00] cursor-pointer"
                        aria-label="Pronounce token"
                      >
                        <Volume2 className="h-4 w-4 text-[#FF4F00]" />
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-3 border-b border-[#E6E4DF] dark:border-white/10 pb-4">
                      <div>
                        <div className="text-[11px] text-[#736C62] dark:text-[#A39E93]">
                          {isZh ? '三辅音词根 (الجذر)' : 'Root (الجذر)'}
                        </div>
                        <div dir={studyLang === 'ar' ? 'rtl' : 'ltr'} className="mt-1 text-base font-semibold text-[#1C1917] dark:text-[#EAEAEA]">
                          {activeToken.root || '—'}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[#736C62] dark:text-[#A39E93]">
                          {isZh ? '词形模版 (الوزن)' : 'Morphological Pattern'}
                        </div>
                        <div dir={studyLang === 'ar' ? 'rtl' : 'ltr'} className="mt-1 text-base font-semibold text-[#1C1917] dark:text-[#EAEAEA]">
                          {activeToken.pattern || '—'}
                        </div>
                      </div>
                    </div>

                    <div>
                      <div className="text-[11px] text-[#736C62] dark:text-[#A39E93]">
                        {isZh ? '句法格位与功能 (الإعراب)' : 'Syntactic Role'}
                      </div>
                      <div className="mt-1 text-sm text-[#1C1917] dark:text-[#EAEAEA]">{activeToken.syntaxRole}</div>
                    </div>

                    <div>
                      <div className="text-[11px] text-[#736C62] dark:text-[#A39E93]">
                        {isZh ? '中英双语释义' : 'Meaning'}
                      </div>
                      <div className="mt-1 text-sm font-medium text-[#1C1917] dark:text-[#EAEAEA]">
                        {activeToken.meaningZh}
                        {activeToken.meaningEn ? ` · ${activeToken.meaningEn}` : ''}
                      </div>
                    </div>

                    {activeToken.collocations && activeToken.collocations.length > 0 && (
                      <div>
                        <div className="text-[11px] text-[#736C62] dark:text-[#A39E93]">
                          {isZh ? '典型搭配 (Collocations)' : 'Collocations'}
                        </div>
                        <div className="mt-1.5 space-y-1">
                          {activeToken.collocations.map((col, i) => (
                            <div
                              key={i}
                              dir={studyLang === 'ar' ? 'rtl' : 'ltr'}
                              className="border border-[#E6E4DF] dark:border-white/10 bg-[#FBF9F5] dark:bg-[#0F0F10] px-2.5 py-1.5 text-xs text-[#1C1917] dark:text-[#EAEAEA]"
                            >
                              {col}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {activeToken.dialectNote && (
                      <div className="border-t border-[#E6E4DF] dark:border-white/10 pt-3 text-xs text-[#736C62] dark:text-[#A39E93]">
                        <span className="font-medium text-[#1C1917] dark:text-[#EAEAEA]">
                          {isZh ? '标准语 vs 方言差异：' : 'MSA vs Dialect: '}
                        </span>
                        {activeToken.dialectNote}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => addTokenToFsrs(activeToken)}
                      className="min-h-[44px] w-full inline-flex items-center justify-center gap-2 border border-[#1C1917] dark:border-white/30 px-4 py-2 text-xs font-semibold text-[#1C1917] dark:text-[#EAEAEA] hover:border-[#FF4F00] hover:text-[#FF4F00] cursor-pointer transition-colors"
                    >
                      {addedWords[activeToken.token] ? (
                        <>
                          <Check className="h-4 w-4 text-[#059669]" />
                          <span>{isZh ? '已加入 FSRS 5.0 记忆队列' : 'Saved to FSRS-5 Deck'}</span>
                        </>
                      ) : (
                        <>
                          <Plus className="h-4 w-4" />
                          <span>{isZh ? '携词根与例句加入 FSRS-5' : 'Add Root Card to FSRS-5'}</span>
                        </>
                      )}
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="border border-[#E6E4DF] dark:border-white/15 bg-[#F3EFE7]/40 dark:bg-[#171719] px-6 py-10 text-center text-xs text-[#736C62] dark:text-[#A39E93]">
              {isZh
                ? '点击上方「运行自动标音与词根语法剖析」，将自动完成阿拉伯语全音符标音、三辅音词根拆解、格位分析并支持单点收入 FSRS 记忆库。'
                : 'Click "Analyze Roots & Syntax" above to generate full Tashkeel, triconsonantal roots, syntactic roles, and FSRS-5 flashcard extraction.'}
            </div>
          )}
        </div>
      )}

      {subMode === 'graded' && (
        <div className="space-y-5">
          {gradedError && (
            <div className="border border-[#DC2626] bg-[#DC2626]/5 px-4 py-3 text-xs text-[#DC2626]">
              {gradedError}
            </div>
          )}

          {gradedData ? (
            <div className="grid gap-6 lg:grid-cols-[1.25fr_0.75fr]">
              <div className="space-y-4">
                <div className="border border-[#E6E4DF] dark:border-white/15 bg-white dark:bg-[#171719] p-5 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6E4DF] dark:border-white/10 pb-3">
                    <div className="flex items-center gap-3 text-xs font-tabular">
                      <span className="font-semibold text-[#FF4F00]">CEFR {gradedData.targetLevel}</span>
                      <span className="text-[#736C62] dark:text-[#A39E93]">
                        {isZh
                          ? `已知词汇覆盖率 ${gradedData.graded.knownCoveragePct}% (Krashen i+1)`
                          : `${gradedData.graded.knownCoveragePct}% known coverage`}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {studyLang === 'ar' && (
                        <button
                          type="button"
                          onClick={() => setShowTashkeel((v) => !v)}
                          className="min-h-[38px] border border-[#E6E4DF] dark:border-white/15 px-3 text-xs text-[#1C1917] dark:text-[#EAEAEA] hover:border-[#FF4F00] cursor-pointer"
                        >
                          {showTashkeel ? (isZh ? '隐藏标音' : 'Hide Tashkeel') : isZh ? '显示标音' : 'Show Tashkeel'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setShowTranslation((v) => !v)}
                        className="min-h-[38px] border border-[#E6E4DF] dark:border-white/15 px-3 text-xs text-[#736C62] dark:text-[#A39E93] hover:text-[#1C1917] dark:hover:text-[#EAEAEA] cursor-pointer"
                      >
                        {showTranslation ? (isZh ? '隐藏中文对照' : 'Hide Translation') : isZh ? '显示中文对照' : 'Show Translation'}
                      </button>
                    </div>
                  </div>

                  <p
                    dir={studyLang === 'ar' ? 'rtl' : 'ltr'}
                    lang={studyLang}
                    className={
                      studyLang === 'ar'
                        ? 'font-calligraphy text-2xl sm:text-3xl leading-[2] text-[#1C1917] dark:text-[#EAEAEA]'
                        : 'text-base leading-relaxed text-[#1C1917] dark:text-[#EAEAEA]'
                    }
                  >
                    {studyLang === 'ar' && !showTashkeel
                      ? gradedData.graded.unvocalizedText
                      : gradedData.graded.adaptedText}
                  </p>

                  {showTranslation && gradedData.graded.translationZh && (
                    <div className="border-t border-[#E6E4DF] dark:border-white/10 pt-3 text-sm leading-relaxed text-[#736C62] dark:text-[#A39E93]">
                      {gradedData.graded.translationZh}
                    </div>
                  )}

                  {gradedData.graded.iPlusOneNotesZh && (
                    <div className="border-t border-[#E6E4DF] dark:border-white/10 pt-3 text-xs text-[#736C62] dark:text-[#A39E93]">
                      {gradedData.graded.iPlusOneNotesZh}
                    </div>
                  )}
                </div>

                {gradedData.graded.podcastDialogue && gradedData.graded.podcastDialogue.length > 0 && (
                  <div className="border border-[#E6E4DF] dark:border-white/15 bg-white dark:bg-[#171719] p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6E4DF] dark:border-white/10 pb-3">
                      <div className="flex items-center gap-2 text-xs font-medium text-[#1C1917] dark:text-[#EAEAEA]">
                        <Headphones className="h-4 w-4 text-[#0284C7]" />
                        <span>
                          {isZh
                            ? '双人母语对谈精听播客 (24kHz WAV)'
                            : 'Dual-Speaker i+1 Podcast (24kHz WAV)'}
                        </span>
                      </div>

                      {podcastAudioRef.current ? (
                        <button
                          type="button"
                          onClick={togglePodcastPlay}
                          className="inline-flex min-h-[40px] items-center gap-2 bg-[#0284C7] px-4 text-xs font-semibold text-white hover:opacity-90 cursor-pointer"
                        >
                          {podcastPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                          <span>{podcastPlaying ? (isZh ? '暂停播客' : 'Pause') : isZh ? '播放原声对谈' : 'Play Podcast'}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            speakText(gradedData.graded.podcastDialogue.map((d) => d.text).join(' '))
                          }
                          className="inline-flex min-h-[40px] items-center gap-2 border border-[#E6E4DF] dark:border-white/15 px-3 text-xs text-[#1C1917] dark:text-[#EAEAEA] hover:border-[#FF4F00] cursor-pointer"
                        >
                          <Volume2 className="h-3.5 w-3.5 text-[#FF4F00]" />
                          <span>{isZh ? '设备语音朗读对谈' : 'Speak Dialogue'}</span>
                        </button>
                      )}
                    </div>

                    <div className="space-y-2">
                      {gradedData.graded.podcastDialogue.map((line, idx) => (
                        <div
                          key={idx}
                          className="flex flex-col gap-1 border-b border-[#E6E4DF] dark:border-white/10 pb-2 last:border-b-0 last:pb-0"
                        >
                          <span className="text-[11px] font-semibold font-tabular text-[#736C62] dark:text-[#A39E93]">
                            {line.speaker === 'Host' ? (isZh ? '主持人 Host' : 'Host') : isZh ? '嘉宾 Guest' : 'Guest'}
                          </span>
                          <p
                            dir={studyLang === 'ar' ? 'rtl' : 'ltr'}
                            lang={studyLang}
                            className={
                              studyLang === 'ar'
                                ? 'font-calligraphy text-xl leading-relaxed text-[#1C1917] dark:text-[#EAEAEA]'
                                : 'text-sm text-[#1C1917] dark:text-[#EAEAEA]'
                            }
                          >
                            {line.text}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="border border-[#E6E4DF] dark:border-white/15 bg-white dark:bg-[#171719] p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-[#E6E4DF] dark:border-white/10 pb-3">
                  <div>
                    <div className="text-xs font-medium text-[#1C1917] dark:text-[#EAEAEA]">
                      {isZh ? '本段 i+1 新增生词闭环' : 'Extracted i+1 Vocabulary'}
                    </div>
                    <div className="text-[11px] text-[#736C62] dark:text-[#A39E93]">
                      {isZh ? '点击一键加入 FSRS 5.0 记忆排期' : 'One-click ingest to FSRS-5'}
                    </div>
                  </div>
                </div>

                {gradedData.graded.newVocabulary.length === 0 ? (
                  <div className="py-6 text-xs text-[#736C62] dark:text-[#A39E93]">
                    {isZh ? '当前改编段落未包含超纲新词。' : 'No new vocabulary extracted.'}
                  </div>
                ) : (
                  <div className="divide-y divide-[#E6E4DF] dark:divide-white/10">
                    {gradedData.graded.newVocabulary.map((v, idx) => (
                      <div key={`${v.word}_${idx}`} className="py-3 first:pt-0 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div
                              dir={studyLang === 'ar' ? 'rtl' : 'ltr'}
                              lang={studyLang}
                              className={
                                studyLang === 'ar'
                                  ? 'font-calligraphy text-2xl text-left text-[#1C1917] dark:text-[#EAEAEA]'
                                  : 'text-base font-semibold text-[#1C1917] dark:text-[#EAEAEA]'
                              }
                            >
                              {v.vocalizedText || v.word}
                            </div>
                            <div className="text-[11px] text-[#736C62] dark:text-[#A39E93] font-tabular">
                              {v.pronunciation} {v.root ? `· ${v.root}` : ''} {v.pattern ? `· ${v.pattern}` : ''}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => addGradedVocabToFsrs(v)}
                            className="min-h-[38px] inline-flex items-center gap-1 border border-[#E6E4DF] dark:border-white/15 px-3 text-xs font-medium text-[#1C1917] dark:text-[#EAEAEA] hover:border-[#FF4F00] cursor-pointer whitespace-nowrap"
                          >
                            {addedWords[v.word] ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-[#059669]" />
                                <span>{isZh ? '已入库' : 'Saved'}</span>
                              </>
                            ) : (
                              <>
                                <Plus className="h-3.5 w-3.5 text-[#FF4F00]" />
                                <span>FSRS</span>
                              </>
                            )}
                          </button>
                        </div>
                        <div className="text-xs font-medium text-[#1C1917] dark:text-[#EAEAEA]">{v.meaningZh}</div>
                        {v.contextSentence && (
                          <div dir={studyLang === 'ar' ? 'rtl' : 'ltr'} className="text-xs text-[#736C62] dark:text-[#A39E93]">
                            {v.contextSentence}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {onContinueNextStep && (
                  <button
                    type="button"
                    onClick={onContinueNextStep}
                    className="min-h-[44px] w-full border border-[#1C1917] dark:border-white/30 px-4 py-2 text-xs font-semibold text-[#1C1917] dark:text-[#EAEAEA] hover:bg-[#1C1917] hover:text-white dark:hover:bg-[#EAEAEA] dark:hover:text-[#0F0F10] transition-colors cursor-pointer"
                  >
                    {isZh ? '进入 Step 04 · 实战对话导师 →' : 'Proceed to Step 04 · Live Tutor →'}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="border border-[#E6E4DF] dark:border-white/15 bg-[#F3EFE7]/40 dark:bg-[#171719] px-6 py-10 text-center text-xs text-[#736C62] dark:text-[#A39E93]">
              {isZh
                ? '选择你的目标 CEFR 等级（A1–C1）与数字图书馆章节，一键将原著改写为 90% 已知率的最佳 Krashen i+1 分级输入，并同步生成双人精听播客。'
                : 'Select your target CEFR level (A1–C1) and a Digital Library chapter to generate an optimal 90%-known i+1 passage and dual-speaker audio podcast.'}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
