// ONE LIBRARY INTELLIGENCE —— 阅读选区 AI 工具条 + AI 侧边抽屉（按需出现）
// 接入说明：将来实现方式（二选一）：
//   A) 在 AppleBookReader.tsx / EpubReader.tsx 的选区事件（selectionchange / epubjs selected）中，
//      把选中文本与定位传给本组件，渲染在阅读器顶层（position: fixed）；
//   B) 由阅读器通过 props.selection 注入，本组件只负责工具条与抽屉 UI。
// 本组件不常驻占屏：无选区时不渲染工具条；点「解释/提问」才打开抽屉，关闭即消失，不打扰阅读。
// 引用纪律：只展示服务端返回的 Citation（书名/章节/页码/原文摘录）；无依据时原样显示服务端诚实提示。
// 声音：朗读走现有谷歌声音链路（expressiveSpeech.speakExpressively），由上层经 onSpeak 注入，本组件不自带 TTS。
// RTL：选中文本与引用摘录若为阿拉伯语，自动 dir=rtl + Naskh 字体行高 1.9。

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bookmark, BookOpenCheck, HelpCircle, Languages, Layers, Loader2, MessageCircleQuestion, NotebookPen, Pause, Play, Send, Sparkles, Volume2, X } from 'lucide-react';
import {
  ARABIC_TEXT_CLASS,
  errorMessage,
  formatCitationLine,
  isRtlText,
  libraryIntelApi,
  readingEngineApi,
  readingEngineEnabled,
  type ArabicAnalysis,
  type AskAnswer,
  type Citation,
  type ExplainMode,
  type TranslateResult,
} from './api.ts';
import { isWordSelection, splitSentences } from '../../../utils/sentenceSplit.ts';
import { cleanAiText } from '../../../utils/cleanAiText.ts';

export interface SelectionInfo {
  text: string;
  docId: string;
  chapterId?: string;
  /** 阅读器定位（CFI / 章节索引 / 字符偏移等），原样回传服务端保存批注 */
  locator?: Record<string, unknown>;
}

export interface SelectionAiBarProps {
  selection: SelectionInfo | null;
  /** 选区在视口中的坐标（用于浮动工具条定位）；缺省时工具条固定在底部居中 */
  anchor?: { x: number; y: number } | null;
  onClose?: () => void;
  /** 朗读回调：上层注入现有谷歌声音链路 speakExpressively */
  onSpeak?: (text: string) => void;
  /** 逐句朗读回调（ONE READING ENGINE §3H）：返回 Promise 以便逐句排队；不注入时逐句播放退化为 onSpeak */
  speakText?: (text: string, opts?: { rate?: number }) => Promise<boolean>;
  /** 用户语言（讲解/翻译目标语言，缺省 zh） */
  userLang?: string;
  /** 高亮回调：阅读器侧已有高亮体系时可注入；不注入则走 library-intel 批注接口 */
  onHighlight?: (selection: SelectionInfo, color: string) => void;
  /** Round 1B：点引用卡跳回原文位置（阅读器侧实现滚动定位）；不注入时引用卡不可点 */
  onCitationJump?: (citation: Citation) => void;
  theme?: 'light' | 'dark';
}

const HIGHLIGHT_COLORS = [
  { id: 'yellow', label: '琥珀黄', dot: '#F7C948' },
  { id: 'green', label: '青苔绿', dot: '#7FA372' },
  { id: 'blue', label: '湖蓝', dot: '#7A9BB5' },
  { id: 'pink', label: '蔷薇粉', dot: '#E39BB4' },
  { id: 'purple', label: '鸢尾紫', dot: '#A08BB5' },
];

function CitationCard({ citation, onJump }: { citation: Citation; onJump?: (citation: Citation) => void }) {
  const rtl = isRtlText(citation.quote);
  const body = (
    <>
      <figcaption className="flex items-center justify-between gap-2 text-[11px] font-medium text-[var(--i2-brand)] dark:text-[#C6CCD5]">
        <span>{formatCitationLine(citation)}</span>
        {onJump && <span className="shrink-0 text-[var(--i2-text-tertiary)]">跳到原文 →</span>}
      </figcaption>
      <blockquote
        dir={rtl ? 'rtl' : 'ltr'}
        className={`mt-1.5 text-[13px] leading-relaxed text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-secondary)] ${rtl ? ARABIC_TEXT_CLASS : ''}`}
      >
        「{citation.quote}」
      </blockquote>
    </>
  );
  if (!onJump) {
    return <figure className="i2-card-grouped rounded-xl p-3">{body}</figure>;
  }
  return (
    <figure className="i2-card-grouped rounded-xl">
      <button
        type="button"
        onClick={() => onJump(citation)}
        className="block w-full cursor-pointer p-3 text-left transition hover:bg-[var(--i2-fill)]/40"
        aria-label={`跳到原文：${formatCitationLine(citation)}`}
      >
        {body}
      </button>
    </figure>
  );
}

const EXPLAIN_MODES: Array<{ id: ExplainMode; label: string }> = [
  { id: 'simple', label: '通俗' },
  { id: 'detailed', label: '详细' },
  { id: 'concept', label: '概念' },
  { id: 'historical', label: '历史' },
  { id: 'cultural', label: '文化' },
  { id: 'academic', label: '学术' },
  { id: 'examples', label: '举例' },
  { id: 'summary', label: '摘要' },
];

type DrawerMode = 'explain' | 'ask' | 'translate' | 'arabic' | 'summary';

export const SelectionAiBar: React.FC<SelectionAiBarProps> = ({ selection, anchor, onClose, onSpeak, speakText, userLang = 'zh', onHighlight, onCitationJump, theme = 'light' }) => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [mode, setMode] = useState<DrawerMode>('explain');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<AskAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState('');
  const [colorOpen, setColorOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number>(0);

  /* ---- ONE READING ENGINE（开关关时以下状态不生效，界面与现行一致） ---- */
  const [reEnabled, setReEnabled] = useState(false);
  const [explainMode, setExplainMode] = useState<ExplainMode>('simple');
  const [translateResult, setTranslateResult] = useState<TranslateResult | null>(null);
  const [arabicResult, setArabicResult] = useState<ArabicAnalysis | null>(null);
  const [ttsSentences, setTtsSentences] = useState<string[]>([]);
  const [ttsIndex, setTtsIndex] = useState(-1);
  const [ttsPlaying, setTtsPlaying] = useState(false);
  const [ttsRate, setTtsRate] = useState(1);
  const ttsStopRef = useRef(false);

  useEffect(() => {
    let alive = true;
    void readingEngineEnabled().then((on) => {
      if (alive) setReEnabled(on);
    });
    return () => {
      alive = false;
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  // 选区消失时收起工具条与子面板（抽屉保持打开，方便读完回答）
  useEffect(() => {
    if (!selection) {
      setNoteOpen(false);
      setColorOpen(false);
    }
  }, [selection]);

  const runExplain = useCallback(
    async (modeOverride?: ExplainMode) => {
      if (!selection) return;
      setMode('explain');
      setDrawerOpen(true);
      setBusy(true);
      setError(null);
      setAnswer(null);
      setTranslateResult(null);
      setArabicResult(null);
      try {
        if (reEnabled) {
          const res = await readingEngineApi.explain(selection.docId, selection.text, {
            mode: modeOverride ?? explainMode,
            position: { chapterId: selection.chapterId, locator: selection.locator },
            lang: userLang,
          });
          setAnswer(res);
        } else {
          const res = await libraryIntelApi.explainSelection(selection.docId, selection.text, {
            chapterId: selection.chapterId,
            locator: selection.locator,
          });
          setAnswer(res);
        }
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setBusy(false);
      }
    },
    [selection, reEnabled, explainMode, userLang],
  );

  const runTranslate = useCallback(async () => {
    if (!selection) return;
    setMode('translate');
    setDrawerOpen(true);
    setBusy(true);
    setError(null);
    setAnswer(null);
    setArabicResult(null);
    try {
      const res = await readingEngineApi.translate(selection.text, {
        docId: selection.docId,
        targetLang: userLang,
        compare: true,
        lang: userLang,
      });
      setTranslateResult(res);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }, [selection, userLang]);

  const runArabic = useCallback(async () => {
    if (!selection) return;
    setMode('arabic');
    setDrawerOpen(true);
    setBusy(true);
    setError(null);
    setAnswer(null);
    setTranslateResult(null);
    try {
      const res = await readingEngineApi.arabicAnalyze(selection.text, {
        docId: selection.docId,
        lang: userLang,
      });
      setArabicResult(res);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }, [selection, userLang]);

  const runSummary = useCallback(async () => {
    if (!selection) return;
    setMode('summary');
    setDrawerOpen(true);
    setBusy(true);
    setError(null);
    setAnswer(null);
    setTranslateResult(null);
    setArabicResult(null);
    try {
      const res = await readingEngineApi.summarize(selection.docId, {
        scope: 'paragraph',
        selection: selection.text,
        chapterId: selection.chapterId,
        lang: userLang,
      });
      setAnswer(res);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }, [selection, userLang]);

  const saveAnswerAsKnowledge = useCallback(async () => {
    if (!selection || !answer?.answer) return;
    try {
      await readingEngineApi.saveKnowledge({
        sourceType: 'ai_explanation',
        title: selection.text.slice(0, 60),
        body: answer.answer,
        docId: selection.docId,
        chapterId: selection.chapterId,
        quote: selection.text.slice(0, 2000),
        lang: userLang,
      });
      showToast('已存入阅读知识（AI 讲解，未确认；可在知识页确认）。');
    } catch (err) {
      showToast(errorMessage(err));
    }
  }, [selection, answer, userLang, showToast]);

  /* 逐句朗读：把文本切句后依次播放，高亮当前句，可暂停/续播/调速 */
  const playSentences = useCallback(
    async (text: string) => {
      const sentences = splitSentences(text);
      if (sentences.length === 0) return;
      setTtsSentences(sentences);
      ttsStopRef.current = false;
      setTtsPlaying(true);
      for (let i = 0; i < sentences.length; i += 1) {
        if (ttsStopRef.current) break;
        setTtsIndex(i);
        if (speakText) {
          await speakText(sentences[i], { rate: ttsRate });
        } else if (onSpeak) {
          onSpeak(sentences[i]);
          // 无 Promise 链路时按字数估时等待，避免句子叠播
          await new Promise((r) => window.setTimeout(r, Math.min(12000, 900 + sentences[i].length * 160)));
        }
      }
      setTtsPlaying(false);
      setTtsIndex(-1);
    },
    [speakText, onSpeak, ttsRate],
  );

  const stopSentences = useCallback(() => {
    ttsStopRef.current = true;
    setTtsPlaying(false);
    setTtsIndex(-1);
  }, []);

  const runAsk = useCallback(async () => {
    if (!selection || !question.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await libraryIntelApi.askBook(selection.docId, question.trim(), {
        selection: selection.text,
        chapterId: selection.chapterId,
      });
      setAnswer(res);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }, [selection, question]);

  const saveHighlight = useCallback(
    async (color: string) => {
      if (!selection) return;
      setColorOpen(false);
      if (onHighlight) {
        onHighlight(selection, color);
        showToast('已高亮。');
        return;
      }
      try {
        await libraryIntelApi.createAnnotation(selection.docId, {
          quote: selection.text,
          color,
          chapterId: selection.chapterId,
          locator: selection.locator,
        });
        showToast('已高亮并保存。');
      } catch (err) {
        showToast(errorMessage(err));
      }
    },
    [selection, onHighlight, showToast],
  );

  const saveNote = useCallback(async () => {
    if (!selection) return;
    try {
      await libraryIntelApi.createAnnotation(selection.docId, {
        quote: selection.text,
        note: note.trim(),
        color: 'yellow',
        chapterId: selection.chapterId,
        locator: selection.locator,
      });
      setNote('');
      setNoteOpen(false);
      showToast('笔记已保存。');
    } catch (err) {
      showToast(errorMessage(err));
    }
  }, [selection, note, showToast]);

  const makeCard = useCallback(async () => {
    if (!selection) return;
    try {
      await libraryIntelApi.makeCards(selection.docId, { selection: selection.text, count: 1 });
      showToast('已做成复习卡片，可在学习页复习。');
    } catch (err) {
      showToast(errorMessage(err));
    }
  }, [selection, showToast]);

  const barStyle: React.CSSProperties = anchor
    ? {
        position: 'fixed',
        left: Math.max(8, Math.min(window.innerWidth - 320, anchor.x - 150)),
        top: Math.max(8, anchor.y - 56),
        zIndex: 60,
      }
    : { position: 'fixed', left: '50%', transform: 'translateX(-50%)', bottom: 'calc(env(safe-area-inset-bottom) + 84px)', zIndex: 60 };

  const chrome =
    theme === 'dark'
      ? 'border-[rgba(255,255,255,0.14)] bg-[rgba(28,24,18,0.92)] text-[#F5F3EE]'
      : 'i2-glass-strong text-[var(--i2-text)]';

  const selRtl = selection ? isRtlText(selection.text) : false;

  return (
    <>
      {/* 选区工具条：仅在有选区时出现 */}
      {selection && (
        <div style={barStyle} className={`flex max-w-[96vw] flex-wrap items-center justify-center gap-0.5 rounded-full border p-1 shadow-[var(--i2-shadow-md)] backdrop-blur-md ${chrome}`} role="toolbar" aria-label="选区工具">
          {reEnabled && isWordSelection(selection.text) ? (
            <>
              {/* 选词菜单（§4）：翻译 / 讲解 / 发音 / 词典 / 保存 */}
              <button type="button" onClick={() => void runTranslate()} className="flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[12px] font-medium transition hover:bg-[var(--i2-brand-soft)] hover:text-[var(--i2-brand)] dark:hover:bg-[var(--i2-brand)]/10">
                <Languages className="h-3.5 w-3.5" /> 翻译
              </button>
              <button type="button" onClick={() => void runExplain()} className="flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[12px] font-medium transition hover:bg-[var(--i2-brand-soft)] hover:text-[var(--i2-brand)] dark:hover:bg-[var(--i2-brand)]/10">
                <Sparkles className="h-3.5 w-3.5" /> 讲解
              </button>
              <button type="button" onClick={() => onSpeak?.(selection.text)} className="flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[12px] font-medium transition hover:bg-[var(--i2-brand-soft)] hover:text-[var(--i2-brand)] dark:hover:bg-[var(--i2-brand)]/10">
                <Volume2 className="h-3.5 w-3.5" /> 发音
              </button>
              <button type="button" onClick={() => void runTranslate()} className="flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[12px] font-medium transition hover:bg-[var(--i2-brand-soft)] hover:text-[var(--i2-brand)] dark:hover:bg-[var(--i2-brand)]/10">
                <BookOpenCheck className="h-3.5 w-3.5" /> 词典
              </button>
              <button type="button" onClick={() => void saveHighlight('yellow')} className="flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[12px] font-medium transition hover:bg-[var(--i2-brand-soft)] hover:text-[var(--i2-brand)] dark:hover:bg-[var(--i2-brand)]/10">
                <Bookmark className="h-3.5 w-3.5" /> 保存
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={() => void runExplain()} className="flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[12px] font-medium transition hover:bg-[var(--i2-brand-soft)] hover:text-[var(--i2-brand)] dark:hover:bg-[var(--i2-brand)]/10">
                <Sparkles className="h-3.5 w-3.5" /> {reEnabled ? '讲解' : '解释'}
              </button>
              {reEnabled && (
                <>
                  <button type="button" onClick={() => void runTranslate()} className="flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[12px] font-medium transition hover:bg-[var(--i2-brand-soft)] hover:text-[var(--i2-brand)] dark:hover:bg-[var(--i2-brand)]/10">
                    <Languages className="h-3.5 w-3.5" /> 翻译
                  </button>
                  <button
                    type="button"
                    onClick={() => (isRtlText(selection.text) ? void runArabic() : void runExplain('concept'))}
                    className="flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[12px] font-medium transition hover:bg-[var(--i2-brand-soft)] hover:text-[var(--i2-brand)] dark:hover:bg-[var(--i2-brand)]/10"
                  >
                    <BookOpenCheck className="h-3.5 w-3.5" /> 分析
                  </button>
                  <button type="button" onClick={() => void runSummary()} className="flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[12px] font-medium transition hover:bg-[var(--i2-brand-soft)] hover:text-[var(--i2-brand)] dark:hover:bg-[var(--i2-brand)]/10">
                    <Layers className="h-3.5 w-3.5" /> 摘要
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  setMode('ask');
                  setDrawerOpen(true);
                }}
                className="flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[12px] font-medium transition hover:bg-[var(--i2-brand-soft)] hover:text-[var(--i2-brand)] dark:hover:bg-[var(--i2-brand)]/10"
              >
                <MessageCircleQuestion className="h-3.5 w-3.5" /> {reEnabled ? '问 ONE' : '提问'}
              </button>
            </>
          )}
          <div className="relative">
            <button type="button" onClick={() => setColorOpen((v) => !v)} className="flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[12px] font-medium transition hover:bg-[var(--i2-brand-soft)] hover:text-[var(--i2-brand)] dark:hover:bg-[var(--i2-brand)]/10" aria-expanded={colorOpen}>
              <Bookmark className="h-3.5 w-3.5" /> 高亮
            </button>
            {colorOpen && (
              <div className={`absolute bottom-full left-1/2 mb-2 flex -translate-x-1/2 gap-1.5 rounded-full border p-1.5 shadow-lg ${chrome}`}>
                {HIGHLIGHT_COLORS.map((c) => (
                  <button key={c.id} type="button" aria-label={c.label} onClick={() => void saveHighlight(c.id)} className="h-6 w-6 rounded-full border border-black/10 transition hover:scale-110" style={{ background: c.dot }} />
                ))}
              </div>
            )}
          </div>
          <button type="button" onClick={() => setNoteOpen((v) => !v)} className="flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[12px] font-medium transition hover:bg-[var(--i2-brand-soft)] hover:text-[var(--i2-brand)] dark:hover:bg-[var(--i2-brand)]/10" aria-expanded={noteOpen}>
            <NotebookPen className="h-3.5 w-3.5" /> 笔记
          </button>
          <button type="button" onClick={() => void makeCard()} className="flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[12px] font-medium transition hover:bg-[var(--i2-brand-soft)] hover:text-[var(--i2-brand)] dark:hover:bg-[var(--i2-brand)]/10">
            <Layers className="h-3.5 w-3.5" /> 卡片
          </button>
          <button type="button" onClick={onClose} aria-label="关闭工具条" className="rounded-full p-1.5 text-[var(--i2-text-tertiary)] transition hover:text-[var(--i2-text-secondary)]">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 笔记输入：紧贴工具条上方的小卡片 */}
      {selection && noteOpen && (
        <div className={`fixed bottom-[calc(env(safe-area-inset-bottom)+140px)] left-1/2 z-[61] w-[min(92vw,420px)] -translate-x-1/2 rounded-2xl border p-3 shadow-xl backdrop-blur-md ${chrome}`}>
          <p dir={selRtl ? 'rtl' : 'ltr'} className={`line-clamp-2 text-[12px] text-[var(--i2-text-tertiary)] dark:text-[var(--i2-text-tertiary)] ${selRtl ? ARABIC_TEXT_CLASS : ''}`}>
            「{selection.text}」
          </p>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="写下你的笔记…"
            rows={3}
            className="mt-2 w-full resize-none rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] px-3 py-2 text-[14px] outline-none focus:border-[var(--i2-brand)]/50 dark:border-[var(--i2-border)]"
          />
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" onClick={() => setNoteOpen(false)} className="rounded-full px-3 py-1.5 text-[13px] text-[var(--i2-text-tertiary)]">
              取消
            </button>
            <button type="button" onClick={() => void saveNote()} className="rounded-full bg-[var(--i2-brand)] px-4 py-1.5 text-[13px] font-medium text-[var(--i2-on-brand)]">
              保存笔记
            </button>
          </div>
        </div>
      )}

      {/* AI 侧边抽屉：按需出现，移动端为底部抽屉 */}
      {drawerOpen && (
        <div className="fixed inset-0 z-[70]" role="dialog" aria-label="AI 伴读">
          <button type="button" aria-label="关闭" onClick={() => setDrawerOpen(false)} className="absolute inset-0 bg-[rgba(33,29,23,0.32)] backdrop-blur-[2px]" />
          <aside
            className={`absolute bottom-0 left-0 right-0 max-h-[82vh] overflow-y-auto overscroll-contain rounded-t-3xl border-t p-4 pb-[calc(env(safe-area-inset-bottom)+16px)] shadow-2xl sm:left-auto sm:top-0 sm:h-full sm:max-h-none sm:w-[400px] sm:rounded-none sm:border-l sm:border-t-0 ${chrome}`}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-[15px] font-semibold">
                <HelpCircle className="h-4 w-4 text-[var(--i2-brand)]" />{' '}
                {mode === 'explain'
                  ? '解释这段'
                  : mode === 'translate'
                    ? '翻译'
                    : mode === 'arabic'
                      ? '阿拉伯语分析'
                      : mode === 'summary'
                        ? '摘要'
                        : '向这本书提问'}
              </h3>
              <button type="button" onClick={() => setDrawerOpen(false)} aria-label="关闭抽屉" className="rounded-full p-1.5 text-[var(--i2-text-tertiary)] hover:text-[var(--i2-text-secondary)]">
                <X className="h-4 w-4" />
              </button>
            </div>

            {selection && (
              <blockquote
                dir={selRtl ? 'rtl' : 'ltr'}
                className={`mb-3 line-clamp-4 rounded-xl bg-[var(--i2-surface-grouped)] p-3 text-[13px] leading-relaxed text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-tertiary)] ${selRtl ? ARABIC_TEXT_CLASS : ''}`}
              >
                「{selection.text}」
              </blockquote>
            )}

            {reEnabled && mode === 'explain' && (
              <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="讲解方式">
                {EXPLAIN_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setExplainMode(m.id);
                      void runExplain(m.id);
                    }}
                    className={`rounded-full px-3 py-1 text-[12px] font-medium transition ${
                      explainMode === m.id
                        ? 'bg-[var(--i2-brand)] text-[var(--i2-on-brand)]'
                        : 'bg-[var(--i2-fill)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-brand)]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            )}

            {mode === 'ask' && (
              <div className="mb-3 flex gap-2">
                <input
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void runAsk()}
                  placeholder="针对这段或这本书提问…"
                  className="flex-1 rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] px-4 py-2 text-[14px] outline-none focus:border-[var(--i2-brand)]/50 dark:border-[var(--i2-border)]"
                />
                <button type="button" onClick={() => void runAsk()} disabled={busy || !question.trim()} className="flex items-center gap-1 rounded-full bg-[var(--i2-brand)] px-4 py-2 text-[13px] font-medium text-[var(--i2-on-brand)] disabled:opacity-40">
                  <Send className="h-3.5 w-3.5" /> 问
                </button>
              </div>
            )}

            {busy && (
              <p className="flex items-center gap-2 py-6 text-[13px] text-[var(--i2-text-tertiary)]">
                <Loader2 className="h-4 w-4 animate-spin" /> 正在查书中原文…
              </p>
            )}
            {error && <p className="rounded-xl border border-[var(--i2-warning)]/30 bg-[rgba(176,122,46,0.08)] px-3 py-2 text-[13px] text-[var(--i2-warning)] dark:border-[var(--i2-warning)]/30 dark:bg-[rgba(176,122,46,0.08)]0/10 dark:text-[var(--i2-warning)]">{error}</p>}

            {translateResult && !busy && (
              <div>
                <p dir={isRtlText(translateResult.translation) ? 'rtl' : 'ltr'} className={`whitespace-pre-wrap text-[14px] leading-relaxed ${isRtlText(translateResult.translation) ? ARABIC_TEXT_CLASS : ''}`}>
                  {cleanAiText(translateResult.translation)}
                </p>
                {translateResult.alternative && (
                  <div className="mt-3 rounded-xl bg-[var(--i2-surface-grouped)] p-3">
                    <p className="mb-1 text-[11px] font-medium text-[var(--i2-text-tertiary)]">备选译文</p>
                    <p dir={isRtlText(translateResult.alternative) ? 'rtl' : 'ltr'} className={`whitespace-pre-wrap text-[13px] leading-relaxed ${isRtlText(translateResult.alternative) ? ARABIC_TEXT_CLASS : ''}`}>
                      {cleanAiText(translateResult.alternative)}
                    </p>
                  </div>
                )}
                {translateResult.idioms.length > 0 && (
                  <div className="mt-3">
                    <h4 className="mb-2 text-[12px] font-medium text-[var(--i2-text-tertiary)]">习语解释</h4>
                    <ul className="space-y-1.5">
                      {translateResult.idioms.map((it, i) => (
                        <li key={i} className="text-[13px] leading-relaxed">
                          <span className="font-medium">{it.phrase}</span>：{it.explanation}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <p className="mt-3 text-[11px] text-[var(--i2-text-tertiary)]">{translateResult.notice}</p>
              </div>
            )}

            {arabicResult && !busy && (
              <div>
                <p className="mb-2 text-[12px] text-[var(--i2-text-tertiary)]">
                  语域：{arabicResult.register === 'classical' ? '古典阿拉伯语' : arabicResult.register === 'mixed' ? '古典/现代混合' : '现代标准阿拉伯语'}
                </p>
                {arabicResult.words.length > 0 && (
                  <ul className="space-y-2">
                    {arabicResult.words.map((w, i) => (
                      <li key={i} className="rounded-xl bg-[var(--i2-surface-grouped)] p-3 text-[13px] leading-relaxed">
                        <span dir="rtl" className={`text-[15px] font-semibold ${ARABIC_TEXT_CLASS}`}>{w.word}</span>
                        {w.meaning && <span> · {w.meaning}</span>}
                        {w.root && <div>词根：<span dir="rtl" className={ARABIC_TEXT_CLASS}>{w.root}</span></div>}
                        {w.morphology && <div>词法：{w.morphology}</div>}
                        {w.conjugation && <div>变位：{w.conjugation}</div>}
                        {w.nounForm && <div>名词形式：{w.nounForm}</div>}
                      </li>
                    ))}
                  </ul>
                )}
                {arabicResult.irab && (
                  <div className="mt-3">
                    <h4 className="mb-1 text-[12px] font-medium text-[var(--i2-text-tertiary)]">إعراب</h4>
                    <p className="whitespace-pre-wrap text-[13px] leading-relaxed">{cleanAiText(arabicResult.irab)}</p>
                  </div>
                )}
                {arabicResult.sentenceStructure && (
                  <div className="mt-3">
                    <h4 className="mb-1 text-[12px] font-medium text-[var(--i2-text-tertiary)]">句子结构</h4>
                    <p className="whitespace-pre-wrap text-[13px] leading-relaxed">{cleanAiText(arabicResult.sentenceStructure)}</p>
                  </div>
                )}
                {arabicResult.examples.length > 0 && (
                  <div className="mt-3">
                    <h4 className="mb-1 text-[12px] font-medium text-[var(--i2-text-tertiary)]">例句（AI 所造）</h4>
                    {arabicResult.examples.map((e, i) => (
                      <p key={i} className="mb-1 text-[13px] leading-relaxed">
                        <span dir="rtl" className={ARABIC_TEXT_CLASS}>{e.ar}</span> — {e.translation}
                      </p>
                    ))}
                  </div>
                )}
                <p className="mt-3 text-[11px] text-[var(--i2-text-tertiary)]">{arabicResult.notice}</p>
              </div>
            )}

            {answer && !busy && (
              <div>
                {answer.noEvidence || !answer.grounded ? (
                  <div className="rounded-xl border border-[var(--i2-warning)]/30 bg-[rgba(176,122,46,0.08)] px-3 py-3 text-[13px] leading-relaxed text-[var(--i2-warning)] dark:border-[var(--i2-warning)]/30 dark:bg-[rgba(176,122,46,0.08)]0/10 dark:text-[var(--i2-warning)]">
                    {cleanAiText(answer.answer || '') || '书中未找到相关依据，无法基于原文回答。'}
                  </div>
                ) : (
                  <>
                    <p dir={isRtlText(answer.answer) ? 'rtl' : 'ltr'} className={`whitespace-pre-wrap text-[14px] leading-relaxed ${isRtlText(answer.answer) ? ARABIC_TEXT_CLASS : ''}`}>
                      {cleanAiText(answer.answer)}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {onSpeak && (
                        <button type="button" onClick={() => onSpeak(answer.answer)} className="flex items-center gap-1 rounded-full bg-[var(--i2-fill)] px-3 py-1.5 text-[12px] font-medium text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-secondary)]">
                          <Volume2 className="h-3.5 w-3.5" /> 朗读
                        </button>
                      )}
                      {reEnabled && (speakText || onSpeak) && (
                        <button
                          type="button"
                          onClick={() => (ttsPlaying ? stopSentences() : void playSentences(answer.answer))}
                          className="flex items-center gap-1 rounded-full bg-[var(--i2-fill)] px-3 py-1.5 text-[12px] font-medium text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-secondary)]"
                        >
                          {ttsPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />} 逐句朗读
                        </button>
                      )}
                      {reEnabled && (
                        <button type="button" onClick={() => void saveAnswerAsKnowledge()} className="flex items-center gap-1 rounded-full bg-[var(--i2-fill)] px-3 py-1.5 text-[12px] font-medium text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-secondary)]">
                          <NotebookPen className="h-3.5 w-3.5" /> 存为笔记
                        </button>
                      )}
                    </div>
                    {reEnabled && ttsSentences.length > 0 && (
                      <div className="mt-3 rounded-xl bg-[var(--i2-surface-grouped)] p-3">
                        <div className="mb-2 flex items-center gap-2 text-[12px] text-[var(--i2-text-tertiary)]">
                          <span>语速</span>
                          {[0.8, 1, 1.25].map((r) => (
                            <button
                              key={r}
                              type="button"
                              onClick={() => setTtsRate(r)}
                              className={`rounded-full px-2 py-0.5 ${ttsRate === r ? 'bg-[var(--i2-brand)] text-[var(--i2-on-brand)]' : 'bg-[var(--i2-fill)]'}`}
                            >
                              {r}×
                            </button>
                          ))}
                        </div>
                        <p dir={isRtlText(ttsSentences.join('')) ? 'rtl' : 'ltr'} className={`text-[13px] leading-relaxed ${isRtlText(ttsSentences.join('')) ? ARABIC_TEXT_CLASS : ''}`}>
                          {ttsSentences.map((s, i) => (
                            <span key={i} className={i === ttsIndex ? 'rounded bg-[var(--i2-brand-soft)] px-0.5 font-medium' : ''}>
                              {s}
                            </span>
                          ))}
                        </p>
                      </div>
                    )}
                  </>
                )}
                {typeof answer.citationCoverage === 'number' && (
                  <p className="mt-3 text-[11px] text-[var(--i2-text-tertiary)]">
                    引用覆盖率 {Math.round(answer.citationCoverage * 100)}%
                    {typeof answer.verifiedQuotes === 'number' && answer.verifiedQuotes > 0
                      ? ` · 引文已逐字核验 ${answer.verifiedQuotes} 处`
                      : ''}
                    {typeof answer.droppedQuotes === 'number' && answer.droppedQuotes > 0
                      ? ` · 已剔除无法核验引文 ${answer.droppedQuotes} 处`
                      : ''}
                  </p>
                )}
                {answer.citations.length > 0 && (
                  <div className="mt-4">
                    <h4 className="mb-2 text-[12px] font-medium text-[var(--i2-text-tertiary)] dark:text-[var(--i2-text-tertiary)]">依据原文</h4>
                    <div className="space-y-2">
                      {answer.citations.map((c, i) => (
                        <CitationCard key={`${c.chunkId ?? c.docId}-${i}`} citation={c} onJump={onCitationJump} />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </aside>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-[calc(env(safe-area-inset-bottom)+24px)] left-1/2 z-[80] -translate-x-1/2 rounded-full bg-[var(--i2-text)] px-4 py-2 text-[13px] text-[var(--i2-bg)] shadow-lg" role="status">
          {toast}
        </div>
      )}
    </>
  );
};

export default SelectionAiBar;
