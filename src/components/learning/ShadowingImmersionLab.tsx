import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { speakExpressively, stopExpressiveSpeech } from '../../utils/expressiveSpeech.ts';
import {
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Headphones,
  Loader2,
  Mic,
  MicOff,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Volume2,
  X,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { addCardToGlobalSrsDeck } from './SmartSrsFlashcards.tsx';

interface ShadowSentence {
  id: string;
  text: string;
  phonetic?: string;
  zh: string;
  clozeWord: string;
}

interface ShadowPassage {
  id: string;
  langCode: 'en-US' | 'ar-SA';
  langShort: 'en' | 'ar';
  level: string;
  category: string;
  title: string;
  subtitle: string;
  sentences: ShadowSentence[];
}

const SHADOW_PASSAGES: ShadowPassage[] = [
  {
    id: 'en_deep_focus',
    langCode: 'en-US',
    langShort: 'en',
    level: 'CEFR B2–C1',
    category: '演讲精听',
    title: 'The Architecture of Deep Focus',
    subtitle: '关于深度专注与心流节奏的学术演讲节选 · 适合影子跟读与连读训练',
    sentences: [
      {
        id: 's1',
        text: 'Clarity rarely arrives in the middle of constant distraction.',
        phonetic: '/ˈklær.ə.ti ˈreə.li əˈraɪvz ɪn ðə ˈmɪd.əl əv ˈkɒn.stənt dɪˈstræk.ʃən/',
        zh: '清晰的洞察很少降临在持续不断的分心之中。',
        clozeWord: 'distraction',
      },
      {
        id: 's2',
        text: 'When we protect an unbroken hour of quiet study, complex ideas begin to connect naturally.',
        phonetic: '/wen wi prəˈtekt ən ʌnˈbrəʊ.kən ˈaʊər əv ˈkwaɪ.ət ˈstʌd.i/',
        zh: '当我们守护一整段不被打断的静心研习时光，复杂的思想便会自然相连。',
        clozeWord: 'unbroken',
      },
      {
        id: 's3',
        text: 'Mastery is built through deliberate repetition rather than hurried consumption.',
        phonetic: '/ˈmɑː.stər.i ɪz bɪlt θruː dɪˈlɪb.ər.ət ˌrep.ɪˈtɪʃ.ən/',
        zh: '真正的精通建立在刻意重复之上，而非匆忙的浅尝辄止。',
        clozeWord: 'deliberate',
      },
      {
        id: 's4',
        text: 'Every language opens a new window onto how humanity remembers, reasons, and imagines.',
        phonetic: '/ˈev.ri ˈlæŋ.ɡwɪdʒ ˈəʊ.pənz ə njuː ˈwɪn.dəʊ/',
        zh: '每一种语言都为我们打开一扇新窗，看见人类如何记忆、思考与想象。',
        clozeWord: 'humanity',
      },
    ],
  },
  {
    id: 'en_global_collab',
    langCode: 'en-US',
    langShort: 'en',
    level: 'CEFR B1–B2',
    category: '职场与沟通',
    title: 'Clear & Diplomatic Communication',
    subtitle: '高阶跨文化沟通与精准表达 · 训练语调重音与地道停顿',
    sentences: [
      {
        id: 'c1',
        text: 'Thank you for walking us through the key milestones so clearly.',
        phonetic: '/θæŋk juː fɔː ˈwɔː.kɪŋ ʌs θruː ðə kiː ˈmaɪl.stəʊnz/',
        zh: '感谢你如此清晰地为我们梳理了关键里程碑。',
        clozeWord: 'milestones',
      },
      {
        id: 'c2',
        text: 'Before we finalize the schedule, could we align on the top two priorities?',
        phonetic: '/bɪˈfɔː wi ˈfaɪ.nəl.aɪz ðə ˈʃed.juːl/',
        zh: '在最终确定日程之前，我们能否先就前两项核心优先级达成一致？',
        clozeWord: 'priorities',
      },
      {
        id: 'c3',
        text: 'I appreciate your perspective, and I would love to explore a practical middle ground.',
        phonetic: '/aɪ əˈpriː.ʃi.eɪt jɔː pəˈspek.tɪv/',
        zh: '我很欣赏你的视角，也很乐意共同探索一个务实的平衡方案。',
        clozeWord: 'perspective',
      },
      {
        id: 'c4',
        text: 'Let us follow up with a concise summary so everyone stays on the same page.',
        phonetic: '/let ʌs ˈfɒl.əʊ ʌp wɪð ə kənˈsaɪs ˈsʌm.ər.i/',
        zh: '我们随后附上一份简明纪要，确保所有人的步调保持一致。',
        clozeWord: 'concise',
      },
    ],
  },
  {
    id: 'ar_classical_wisdom',
    langCode: 'ar-SA',
    langShort: 'ar',
    level: 'MSA 标准语',
    category: '阿语精听跟读',
    title: 'طَرِيقُ المَعْرِفَةِ وَالحِكْمَةِ',
    subtitle: '现代标准阿拉伯语全标音精听 · 训练准确长短元音与流利朗读',
    sentences: [
      {
        id: 'a1',
        text: 'القِرَاءَةُ غِذَاءُ العَقْلِ وَمِفْتَاحُ العَالَمِ الوَاسِعِ.',
        phonetic: 'al-qirāʾatu ghidhāʾu l-ʿaqli wa-miftāḥu l-ʿālami l-wāsiʿ.',
        zh: '阅读是心智的食粮，也是通往广阔世界的钥匙。',
        clozeWord: 'القِرَاءَةُ',
      },
      {
        id: 'a2',
        text: 'كُلُّ يَوْمٍ جَدِيدٍ هُوَ فُرْصَةٌ لِتَعَلُّمِ كَلِمَةٍ جَدِيدَةٍ.',
        phonetic: 'kullu yawmin jadīdin huwa furṣatun li-taʿallumi kalimatin jadīda.',
        zh: '每一个崭新的日子，都是学习一个新词汇的契机。',
        clozeWord: 'فُرْصَةٌ',
      },
      {
        id: 'a3',
        text: 'الصَّبْرُ وَالاسْتِمْرَارُ يَصْنَعَانِ الإِتْقَانَ الحَقِيقِيَّ.',
        phonetic: 'aṣ-ṣabru wa-l-istimrāru yaṣnaʿāni l-itqāna l-ḥaqīqī.',
        zh: '耐心与持之以恒，铸就真正的炉火纯青。',
        clozeWord: 'الصَّبْرُ',
      },
      {
        id: 'a4',
        text: 'نَتَوَاصَلُ بِاللُّغَةِ لِنَبْنِيَ جُسُوراً مِنَ الفَهْمِ وَالاحْتِرَامِ.',
        phonetic: 'natawāṣalu bi-l-lughati li-nabniya jusūran mina l-fahmi wa-l-iḥtirām.',
        zh: '我们以语言相连，架起理解与尊重的桥梁。',
        clozeWord: 'جُسُوراً',
      },
    ],
  },
];

function normalizeTokenForMatch(word: string): string {
  return word
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '') // strip Arabic diacritics for fair comparison
    .replace(/[.,!?;:"'()\[\]—–-]/g, '')
    .trim();
}

export const ShadowingImmersionLab: React.FC<{ lang: Language }> = ({ lang }) => {
  const isZh = lang === 'zh';
  const [passageId, setPassageId] = useState<string>(SHADOW_PASSAGES[0].id);
  const [practiceMode, setPracticeMode] = useState<'shadow' | 'dictation' | 'study'>('shadow');
  const [playbackRate, setPlaybackRate] = useState<number>(0.95);
  const [loopSentence, setLoopSentence] = useState<boolean>(false);
  const [showTranslation, setShowTranslation] = useState<boolean>(true);
  const [showPhonetics, setShowPhonetics] = useState<boolean>(true);
  const [activeSentenceIdx, setActiveSentenceIdx] = useState<number>(0);
  const [playingAll, setPlayingAll] = useState<boolean>(false);
  const [speakingIdx, setSpeakingIdx] = useState<number | null>(null);

  // Dictation cloze answers state
  const [clozeInputs, setClozeInputs] = useState<Record<string, string>>({});
  const [clozeRevealed, setClozeRevealed] = useState<Record<string, boolean>>({});

  // Live SpeechRecognition shadowing feedback
  const [recording, setRecording] = useState(false);
  const [spokenTranscript, setSpokenTranscript] = useState('');
  const [speechUnsupported, setSpeechUnsupported] = useState(false);
  // 录完一句但没识别到任何内容：诚实提示「没听清」，不假评测、不无声无息
  const [heardNothing, setHeardNothing] = useState(false);
  const recognitionRef = useRef<any>(null);

  // Tap-any-word lookup popover
  const [lookupState, setLookupState] = useState<{
    word: string;
    loading: boolean;
    meaning: string;
    reading?: string;
    saved: boolean;
  } | null>(null);

  const passage = useMemo(
    () => SHADOW_PASSAGES.find((p) => p.id === passageId) || SHADOW_PASSAGES[0],
    [passageId]
  );
  const activeSentence = passage.sentences[activeSentenceIdx] || passage.sentences[0];
  const loopRef = useRef(loopSentence);
  loopRef.current = loopSentence;

  const stopAudio = useCallback(() => {
    setPlayingAll(false);
    setSpeakingIdx(null);
    stopExpressiveSpeech();
  }, []);

  useEffect(() => {
    stopAudio();
    setActiveSentenceIdx(0);
    setSpokenTranscript('');
    setLookupState(null);
  }, [passageId, stopAudio]);

  useEffect(() => () => stopAudio(), [stopAudio]);

  const speakSentenceAt = useCallback(
    (index: number, continueSequence: boolean) => {
      const target = passage.sentences[index];
      if (!target) {
        setPlayingAll(false);
        setSpeakingIdx(null);
        return;
      }
      setActiveSentenceIdx(index);
      setSpeakingIdx(index);

      void speakExpressively({
        text: target.text,
        lang: passage.langShort || passage.langCode,
        module: 'language',
        emotion: 'warm_tutor',
        rate: playbackRate,
        onEnd: () => {
          if (loopRef.current && !continueSequence) {
            window.setTimeout(() => speakSentenceAt(index, false), 550);
            return;
          }
          if (continueSequence && index + 1 < passage.sentences.length) {
            window.setTimeout(() => speakSentenceAt(index + 1, true), 450);
            return;
          }
          setPlayingAll(false);
          setSpeakingIdx(null);
        },
        onError: () => {
          setPlayingAll(false);
          setSpeakingIdx(null);
        },
      });
    },
    [passage, playbackRate]
  );

  const togglePlayAll = () => {
    if (playingAll) {
      stopAudio();
    } else {
      setPlayingAll(true);
      speakSentenceAt(activeSentenceIdx, true);
    }
  };

  const toggleShadowRecording = () => {
    if (recording) {
      try {
        recognitionRef.current?.stop();
      } catch {}
      setRecording(false);
      return;
    }
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      setSpeechUnsupported(true);
      return;
    }
    stopAudio();
    setSpeechUnsupported(false);
    setHeardNothing(false);
    setSpokenTranscript('');
    const rec = new SpeechRec();
    rec.lang = passage.langCode;
    rec.interimResults = true;
    rec.continuous = false;
    let heardText = '';
    rec.onresult = (event: any) => {
      const text = Array.from(event.results || [])
        .map((r: any) => r[0]?.transcript || '')
        .join(' ')
        .trim();
      heardText = text;
      setSpokenTranscript(text);
    };
    rec.onend = () => {
      setRecording(false);
      if (!heardText.trim()) setHeardNothing(true);
    };
    rec.onerror = () => {
      setRecording(false);
      if (!heardText.trim()) setHeardNothing(true);
    };
    recognitionRef.current = rec;
    setRecording(true);
    try {
      rec.start();
    } catch {
      setRecording(false);
    }
  };

  // Compute word-by-word shadowing accuracy against the active sentence
  const shadowEvaluation = useMemo(() => {
    if (!spokenTranscript.trim() || !activeSentence) return null;
    const expectedWords = activeSentence.text.split(/\s+/).filter(Boolean);
    const spokenSet = new Set(
      spokenTranscript
        .split(/\s+/)
        .map(normalizeTokenForMatch)
        .filter(Boolean)
    );
    let hits = 0;
    const tokens = expectedWords.map((raw) => {
      const norm = normalizeTokenForMatch(raw);
      const matched = Boolean(norm && spokenSet.has(norm));
      if (matched) hits += 1;
      return { raw, matched };
    });
    const score = Math.round((hits / Math.max(1, expectedWords.length)) * 100);
    return { tokens, score, hits, total: expectedWords.length };
  }, [spokenTranscript, activeSentence]);

  const handleTapWord = async (rawWord: string, sentenceContext: string) => {
    const cleaned = rawWord.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').trim();
    if (!cleaned) return;
    setLookupState({ word: cleaned, loading: true, meaning: '', saved: false });
    try {
      const res = await fetch('/api/library/ai/lookup-word', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          word: cleaned,
          context: sentenceContext,
          targetLang: isZh ? 'zh' : 'en',
        }),
      });
      const data = await res.json();
      const entry = data?.entry || data;
      const meaning =
        entry?.meaning ||
        entry?.contextMeaning ||
        (isZh ? '点击右侧「加入记忆卡」即可收藏复习' : 'Add this word to your SRS flashcards');
      setLookupState({
        word: entry?.word || cleaned,
        loading: false,
        meaning,
        reading: entry?.reading || entry?.phonetic || undefined,
        saved: false,
      });
    } catch {
      setLookupState({
        word: cleaned,
        loading: false,
        meaning: isZh ? '离线模式下可点击发音并直接收藏至记忆卡片复习。' : 'Save this word to your SRS deck for review.',
        saved: false,
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Passage Picker */}
      <div className="flex flex-col gap-4 border-b border-[var(--color-one-border)] pb-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs text-[color:var(--color-one-text-dim)]">
            <span>{isZh ? '精听 · 影子跟读 · 听写填空' : 'Listening · Shadowing · Cloze Dictation'}</span>
            <span aria-hidden="true">·</span>
            <span>{passage.level}</span>
          </div>
          <h2 className="mt-1 text-xl font-semibold tracking-tight text-[color:var(--color-one-text)]">
            {isZh ? '精听跟读实验室' : 'Shadowing & Listening Lab'}
          </h2>
        </div>

        {/* Passage Selector Strip */}
        <div className="flex flex-wrap items-center gap-2">
          {SHADOW_PASSAGES.map((p) => {
            const active = p.id === passage.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setPassageId(p.id)}
                className={`min-h-[38px] rounded-xl border px-3.5 text-xs font-medium transition cursor-pointer whitespace-nowrap ${
                  active
                    ? 'border-sky-500 bg-sky-600 text-white'
                    : 'border-[var(--color-one-border)] bg-[var(--color-one-surface)] text-[color:var(--color-one-text)] hover:border-sky-400/50'
                }`}
              >
                {p.category} · {p.langShort.toUpperCase()}
              </button>
            );
          })}
        </div>
      </div>

      {/* Audio Transport & Mode Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={togglePlayAll}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-sky-600 px-4 text-xs font-semibold text-white transition hover:bg-sky-500 cursor-pointer whitespace-nowrap"
          >
            {playingAll ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            <span>{playingAll ? (isZh ? '暂停连播' : 'Pause') : isZh ? '整篇精听' : 'Play All'}</span>
          </button>

          {/* Variable Speed Picker */}
          <div className="inline-flex items-center rounded-xl border border-[var(--color-one-border)] p-0.5 text-[11px] tabular-nums">
            {[0.75, 0.95, 1.1, 1.25].map((rate) => (
              <button
                key={rate}
                type="button"
                onClick={() => setPlaybackRate(rate)}
                className={`rounded-lg px-2 py-1 font-medium transition cursor-pointer ${
                  playbackRate === rate
                    ? 'bg-sky-500/18 text-sky-600 dark:text-sky-300'
                    : 'text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)]'
                }`}
              >
                {rate}x
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setLoopSentence((v) => !v)}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition cursor-pointer whitespace-nowrap ${
              loopSentence
                ? 'border-sky-500 bg-sky-500/14 text-sky-600 dark:text-sky-300'
                : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)]'
            }`}
            title={isZh ? '单句 A-B 无限循环精听' : 'Loop active sentence'}
          >
            <Repeat className="h-3.5 w-3.5" />
            <span>{isZh ? '单句循环' : 'Loop'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowTranslation((v) => !v)}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--color-one-border)] px-3 text-xs font-medium text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)] cursor-pointer whitespace-nowrap"
          >
            {showTranslation ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            <span>{isZh ? '译文' : 'Trans'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowPhonetics((v) => !v)}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--color-one-border)] px-3 text-xs font-medium text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)] cursor-pointer whitespace-nowrap"
          >
            <Headphones className="h-3.5 w-3.5" />
            <span>{isZh ? '音标' : 'IPA'}</span>
          </button>
        </div>

        {/* 3 Practice Modes */}
        <div className="inline-flex items-center rounded-xl border border-[var(--color-one-border)] p-0.5 text-xs">
          {([
            { id: 'shadow' as const, label: isZh ? '影子跟读' : 'Shadowing' },
            { id: 'dictation' as const, label: isZh ? '听写填空' : 'Dictation' },
            { id: 'study' as const, label: isZh ? '点词精读' : 'Tap Lookup' },
          ]).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setPracticeMode(m.id)}
              className={`rounded-lg px-3 py-1.5 font-medium transition cursor-pointer whitespace-nowrap ${
                practiceMode === m.id
                  ? 'bg-sky-600 text-white'
                  : 'text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)]'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main Split Stage: Interactive Script + Active Shadowing Evaluator */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        {/* Left: Sentence-by-Sentence Interactive Script */}
        <div className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-5 sm:p-6 space-y-4">
          <div className="border-b border-[var(--color-one-border)] pb-3">
            <h3
              dir={passage.langShort === 'ar' ? 'rtl' : 'ltr'}
              className="text-lg font-semibold text-[color:var(--color-one-text)]"
            >
              {passage.title}
            </h3>
            <p className="mt-0.5 text-xs text-[color:var(--color-one-text-muted)]">
              {passage.subtitle}
            </p>
          </div>

          <div className="space-y-3">
            {passage.sentences.map((s, idx) => {
              const isSelected = idx === activeSentenceIdx;
              const isPlayingThis = speakingIdx === idx;
              const userInput = clozeInputs[s.id] || '';
              const isCorrect =
                normalizeTokenForMatch(userInput) === normalizeTokenForMatch(s.clozeWord);
              const tokens = s.text.split(/(\s+)/);

              return (
                <div
                  key={s.id}
                  onClick={() => setActiveSentenceIdx(idx)}
                  className={`rounded-xl border p-4 transition cursor-pointer ${
                    isSelected
                      ? 'border-sky-500/70 bg-sky-500/6'
                      : 'border-[var(--color-one-border)] hover:border-[var(--color-one-border-strong)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1 min-w-0 space-y-1.5">
                      {practiceMode === 'dictation' ? (
                        <div
                          dir={passage.langShort === 'ar' ? 'rtl' : 'ltr'}
                          className="text-base leading-8 text-[color:var(--color-one-text)] flex flex-wrap items-center gap-x-1.5 gap-y-1"
                        >
                          {s.text.split(' ').map((word, wIdx) => {
                            if (normalizeTokenForMatch(word) === normalizeTokenForMatch(s.clozeWord)) {
                              return (
                                <span key={wIdx} className="inline-flex items-center gap-1">
                                  <input
                                    type="text"
                                    value={clozeRevealed[s.id] ? s.clozeWord : userInput}
                                    onClick={(e) => e.stopPropagation()}
                                    onChange={(e) =>
                                      setClozeInputs((prev) => ({ ...prev, [s.id]: e.target.value }))
                                    }
                                    placeholder={isZh ? '听写填空' : 'type word'}
                                    className={`w-32 rounded-lg border px-2 py-0.5 text-sm font-medium outline-none bg-transparent ${
                                      isCorrect || clozeRevealed[s.id]
                                        ? 'border-emerald-500 text-emerald-600 dark:text-emerald-400'
                                        : 'border-sky-400/70 text-[color:var(--color-one-text)]'
                                    }`}
                                  />
                                  {isCorrect && <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />}
                                </span>
                              );
                            }
                            return <span key={wIdx}>{word}</span>;
                          })}
                          {!isCorrect && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setClozeRevealed((prev) => ({ ...prev, [s.id]: !prev[s.id] }));
                              }}
                              className="ml-2 text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                            >
                              {clozeRevealed[s.id] ? (isZh ? '隐藏提示' : 'Hide') : isZh ? '看答案' : 'Reveal'}
                            </button>
                          )}
                        </div>
                      ) : (
                        <p
                          dir={passage.langShort === 'ar' ? 'rtl' : 'ltr'}
                          lang={passage.langShort}
                          style={
                            passage.langShort === 'ar'
                              ? { fontFamily: '"Amiri", "Scheherazade New", "Noto Naskh Arabic", serif' }
                              : undefined
                          }
                          className={`${
                            passage.langShort === 'ar' ? 'text-2xl leading-[2.1]' : 'text-base leading-7'
                          } text-[color:var(--color-one-text)]`}
                        >
                          {tokens.map((tok, tIdx) => {
                            if (/^\s+$/.test(tok)) return <React.Fragment key={tIdx}>{tok}</React.Fragment>;
                            return (
                              <span
                                key={tIdx}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setActiveSentenceIdx(idx);
                                  void handleTapWord(tok, s.text);
                                }}
                                className="rounded px-0.5 transition-colors hover:bg-sky-500/18 cursor-pointer"
                              >
                                {tok}
                              </span>
                            );
                          })}
                        </p>
                      )}

                      {showPhonetics && s.phonetic && (
                        <div className="font-mono text-[11.5px] text-sky-600/85 dark:text-sky-400/85">
                          {s.phonetic}
                        </div>
                      )}

                      {showTranslation && (
                        <p className="text-xs leading-relaxed text-[color:var(--color-one-text-muted)]">
                          {s.zh}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isPlayingThis) stopAudio();
                        else speakSentenceAt(idx, false);
                      }}
                      aria-label={isZh ? '朗读此句' : 'Play sentence'}
                      className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition cursor-pointer ${
                        isPlayingThis
                          ? 'border-sky-500 bg-sky-600 text-white'
                          : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] hover:border-sky-400/60 hover:text-[color:var(--color-one-text)]'
                      }`}
                    >
                      {isPlayingThis ? <Pause className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Shadowing Speaking Evaluator + Tap-Word Dictionary Companion */}
        <aside className="space-y-4">
          {/* Instant Shadowing Recorder & Match Feedback */}
          <div className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[color:var(--color-one-text)]">
                {isZh ? '实时跟读测评' : 'Live Shadowing Check'}
              </h3>
              <span className="text-[11px] tabular-nums text-[color:var(--color-one-text-dim)]">
                {isZh ? `第 ${activeSentenceIdx + 1} / ${passage.sentences.length} 句` : `#${activeSentenceIdx + 1}/${passage.sentences.length}`}
              </span>
            </div>

            <p
              dir={passage.langShort === 'ar' ? 'rtl' : 'ltr'}
              className="rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/50 p-3 text-sm leading-relaxed text-[color:var(--color-one-text)]"
            >
              {activeSentence?.text}
            </p>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => speakSentenceAt(activeSentenceIdx, false)}
                className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--color-one-border)] text-xs font-medium text-[color:var(--color-one-text)] hover:border-sky-400/60 cursor-pointer"
              >
                <Volume2 className="h-3.5 w-3.5 text-sky-500" />
                <span>{isZh ? '听示范' : 'Model'}</span>
              </button>
              <button
                type="button"
                onClick={toggleShadowRecording}
                className={`inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold text-white transition cursor-pointer ${
                  recording ? 'bg-rose-600 hover:bg-rose-500' : 'bg-sky-600 hover:bg-sky-500'
                }`}
              >
                {recording ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                <span>{recording ? (isZh ? '停止跟读' : 'Stop') : isZh ? '开口跟读' : 'Speak Now'}</span>
              </button>
            </div>

            {speechUnsupported && (
              <p className="text-xs text-amber-600 dark:text-amber-400">
                {isZh
                  ? '当前浏览器不支持实时语音识别，可使用「听示范」与「单句循环」进行无障碍影子跟读。'
                  : 'Speech recognition is unavailable in this browser; use Model + Loop for shadowing.'}
              </p>
            )}

            {heardNothing && !recording && !spokenTranscript && (
              <p className="text-xs leading-relaxed text-amber-600 dark:text-amber-400">
                {isZh
                  ? '没听清你刚才说的，这次不算分。靠近一点、声音大一点，再点「开口跟读」说一次吧。'
                  : "I couldn't hear that clearly, so no score this time. Move closer and try again."}
              </p>
            )}

            {spokenTranscript && shadowEvaluation && (
              <div className="space-y-2.5 border-t border-[var(--color-one-border)] pt-3">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs text-[color:var(--color-one-text-muted)]">
                    {isZh ? '词汇匹配度' : 'Word Match'}
                  </span>
                  <span className="text-lg font-semibold tabular-nums text-sky-600 dark:text-sky-400">
                    {shadowEvaluation.score}% ({shadowEvaluation.hits}/{shadowEvaluation.total})
                  </span>
                </div>
                <div
                  dir={passage.langShort === 'ar' ? 'rtl' : 'ltr'}
                  className="flex flex-wrap gap-1.5 text-xs leading-relaxed"
                >
                  {shadowEvaluation.tokens.map((tok, i) => (
                    <span
                      key={i}
                      className={`rounded px-1.5 py-0.5 ${
                        tok.matched
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {tok.raw}
                    </span>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setSpokenTranscript('')}
                  className="inline-flex items-center gap-1 text-[11px] text-[color:var(--color-one-text-dim)] hover:text-[color:var(--color-one-text)] cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>{isZh ? '清空重读' : 'Clear'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Instant Tap-Word Lookup & Add to SRS Card */}
          <div className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[color:var(--color-one-text)]">
                {isZh ? '即点即查 · 一键制卡' : 'Instant Word Lookup'}
              </h3>
              {lookupState && (
                <button
                  type="button"
                  onClick={() => setLookupState(null)}
                  className="p-0.5 opacity-60 hover:opacity-100 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {!lookupState ? (
              <p className="text-xs leading-relaxed text-[color:var(--color-one-text-muted)]">
                {isZh
                  ? '轻点左侧精听文本中的任意单词，立即查看语境释义与音标，并一键存入「记忆卡片」科学复习。'
                  : 'Tap any word in the transcript to inspect its meaning and add it directly to your SRS flashcards.'}
              </p>
            ) : lookupState.loading ? (
              <div className="flex items-center gap-2 py-3 text-xs text-[color:var(--color-one-text-muted)]">
                <Loader2 className="h-4 w-4 animate-spin text-sky-500" />
                <span>{isZh ? `正在解析 “${lookupState.word}”…` : `Looking up "${lookupState.word}"…`}</span>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span dir="auto" className="text-base font-semibold text-[color:var(--color-one-text)]">
                    {lookupState.word}
                  </span>
                  {lookupState.reading && (
                    <span className="font-mono text-xs text-sky-600 dark:text-sky-400">
                      {lookupState.reading}
                    </span>
                  )}
                </div>
                <p className="text-xs leading-relaxed text-[color:var(--color-one-text-muted)]">
                  {lookupState.meaning}
                </p>
                <button
                  type="button"
                  disabled={lookupState.saved}
                  onClick={() => {
                    addCardToGlobalSrsDeck({
                      front: lookupState.word,
                      phonetic: lookupState.reading,
                      back: lookupState.meaning,
                      example: activeSentence?.text,
                      lang: passage.langShort,
                      source: 'custom',
                    });
                    setLookupState((prev) => (prev ? { ...prev, saved: true } : null));
                  }}
                  className={`inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-xl border text-xs font-medium transition cursor-pointer ${
                    lookupState.saved
                      ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                      : 'border-sky-500/50 bg-sky-500/10 text-sky-700 dark:text-sky-300 hover:bg-sky-500/18'
                  }`}
                >
                  {lookupState.saved ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                  <span>{lookupState.saved ? (isZh ? '已加入记忆卡片' : 'Added to Flashcards') : isZh ? '加入记忆卡片' : 'Add to Flashcards'}</span>
                </button>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};

export default ShadowingImmersionLab;
