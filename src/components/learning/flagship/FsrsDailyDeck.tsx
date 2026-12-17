import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Check,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Volume2,
} from 'lucide-react';
import type { Language } from '../../../types/index.ts';
import { speakExpressively } from '../../../utils/expressiveSpeech.ts';
import {
  flagshipApi,
  type FlagshipLang,
  type FsrsGrade,
  type FsrsVocabCard,
} from '../flagshipApi.ts';

interface FsrsDailyDeckProps {
  lang: Language;
  studyLang: FlagshipLang;
  dueCards: FsrsVocabCard[];
  allCards: FsrsVocabCard[];
  librarySyncedCount: number;
  onCardsUpdated: () => void;
  onContinueNextStep?: () => void;
  onPracticePhonetics?: (sentence: string) => void;
}

const SOURCE_LABEL: Record<FsrsVocabCard['sourceType'], string> = {
  library: '图书馆原著摘词',
  morphology: '词根精析入库',
  graded: 'i+1 精读生词',
  acoustic: '口语易错生词',
  manual: '手动收录',
};

export const FsrsDailyDeck: React.FC<FsrsDailyDeckProps> = ({
  lang,
  studyLang,
  dueCards,
  allCards,
  librarySyncedCount,
  onCardsUpdated,
  onContinueNextStep,
  onPracticePhonetics,
}) => {
  const isZh = lang === 'zh';
  const [revealed, setRevealed] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [gradeBusy, setGradeBusy] = useState(false);
  const [lastIntervalMsg, setLastIntervalMsg] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [showAllBank, setShowAllBank] = useState(false);

  const [newWord, setNewWord] = useState('');
  const [newMeaning, setNewMeaning] = useState('');
  const [newContext, setNewContext] = useState('');

  const activeCard = dueCards[0] || null;

  useEffect(() => {
    setRevealed(false);
  }, [activeCard?.id]);

  const handleSyncLibrary = async () => {
    setSyncBusy(true);
    setSyncNotice(null);
    try {
      const res = await flagshipApi.syncLibraryVocab();
      setSyncNotice(
        res.added > 0
          ? isZh
            ? `已从数字图书馆同步 ${res.added} 张新原著词卡，当前共关联 ${res.librarySyncedCount} 张`
            : `Synced ${res.added} new cards from Digital Library (${res.librarySyncedCount} linked)`
          : isZh
            ? `图书馆生词已处于最新状态（已关联 ${res.librarySyncedCount} 张原著词卡）`
            : `Library vocabulary already up to date (${res.librarySyncedCount} linked)`
      );
      onCardsUpdated();
    } catch (err: any) {
      setSyncNotice(err?.message || (isZh ? '图书馆同步失败' : 'Library sync failed'));
    } finally {
      setSyncBusy(false);
    }
  };

  const handleGrade = async (grade: FsrsGrade) => {
    if (!activeCard || gradeBusy) return;
    setGradeBusy(true);
    try {
      const res = await flagshipApi.reviewFsrsCard(activeCard.id, grade);
      setLastIntervalMsg(
        isZh
          ? `「${activeCard.word}」已由 FSRS-5 重新排期：下次复习 ${res.nextLabel}`
          : `"${activeCard.word}" scheduled by FSRS-5 for ${res.nextLabel}`
      );
      setRevealed(false);
      onCardsUpdated();
    } catch (err: any) {
      setLastIntervalMsg(err?.message || 'Review failed');
    } finally {
      setGradeBusy(false);
    }
  };

  const handleSpeak = (text: string, cardLang: FlagshipLang) => {
    void speakExpressively({
      text,
      lang: cardLang === 'ar' ? 'ar' : cardLang === 'zh' ? 'zh' : 'en',
      locale: cardLang === 'ar' ? 'ar-SA' : cardLang === 'zh' ? 'zh-CN' : 'en-US',
      module: 'language',
    });
  };

  const handleAddCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWord.trim()) return;
    try {
      await flagshipApi.addFsrsCard({
        lang: studyLang,
        word: newWord.trim(),
        vocalizedText: newWord.trim(),
        meaning: newMeaning.trim(),
        contextSentence: newContext.trim(),
        sourceType: 'manual',
      });
      setNewWord('');
      setNewMeaning('');
      setNewContext('');
      setShowAddForm(false);
      onCardsUpdated();
    } catch {}
  };

  const handleDeleteCard = async (id: string) => {
    try {
      await flagshipApi.deleteFsrsCard(id);
      onCardsUpdated();
    } catch {}
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E6E4DF] dark:border-white/15 pb-4">
        <div>
          <p className="text-xs text-[#736C62] dark:text-[#A39E93] font-tabular">
            {isZh ? 'STEP 01 / FSRS 5.0 抗遗忘队列 · 图书馆生词闭环' : 'STEP 01 / FSRS 5.0 MEMORY ENGINE · LIBRARY SYNC'}
          </p>
          <h2 className="mt-1 text-xl font-semibold text-[#1C1917] dark:text-[#EAEAEA]">
            {isZh ? '今日到期记忆唤起' : "Today's FSRS-5 Recall Deck"}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSyncLibrary}
            disabled={syncBusy}
            className="inline-flex min-h-[44px] items-center gap-2 border border-[#E6E4DF] dark:border-white/15 bg-white dark:bg-[#171719] px-4 py-2 text-xs font-medium text-[#1C1917] dark:text-[#EAEAEA] hover:border-[#FF4F00] transition-colors cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncBusy ? 'animate-spin' : ''}`} />
            <span>{isZh ? `同步图书馆生词 (${librarySyncedCount})` : `Sync Library (${librarySyncedCount})`}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex min-h-[44px] items-center gap-2 border border-[#E6E4DF] dark:border-white/15 bg-[#F3EFE7] dark:bg-[#171719] px-4 py-2 text-xs font-medium text-[#1C1917] dark:text-[#EAEAEA] hover:border-[#1C1917] dark:hover:border-white/40 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{isZh ? '录入生词' : 'Add Card'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAllBank((v) => !v)}
            className="inline-flex min-h-[44px] items-center gap-2 border border-[#E6E4DF] dark:border-white/15 px-4 py-2 text-xs font-medium text-[#736C62] dark:text-[#A39E93] hover:text-[#1C1917] dark:hover:text-[#EAEAEA] transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>{showAllBank ? (isZh ? '返回复习卡片' : 'Back to Review') : isZh ? `词库总览 (${allCards.length})` : `All Cards (${allCards.length})`}</span>
          </button>
        </div>
      </div>

      {(syncNotice || lastIntervalMsg) && (
        <div className="border border-[#E6E4DF] dark:border-white/15 bg-white dark:bg-[#171719] px-4 py-3 text-xs text-[#1C1917] dark:text-[#EAEAEA] font-tabular">
          {lastIntervalMsg || syncNotice}
        </div>
      )}

      {showAddForm && (
        <form
          onSubmit={handleAddCard}
          className="grid gap-3 border border-[#E6E4DF] dark:border-white/15 bg-white dark:bg-[#171719] p-5 sm:grid-cols-3"
        >
          <input
            type="text"
            value={newWord}
            onChange={(e) => setNewWord(e.target.value)}
            placeholder={isZh ? '目标词条（如 الْبَلَاغَة）' : 'Target word'}
            className="min-h-[44px] border border-[#E6E4DF] dark:border-white/15 bg-[#FBF9F5] dark:bg-[#0F0F10] px-3 text-sm text-[#1C1917] dark:text-[#EAEAEA] focus:outline-none focus:border-[#FF4F00]"
            required
          />
          <input
            type="text"
            value={newMeaning}
            onChange={(e) => setNewMeaning(e.target.value)}
            placeholder={isZh ? '中文释义 / 发音要点' : 'Meaning'}
            className="min-h-[44px] border border-[#E6E4DF] dark:border-white/15 bg-[#FBF9F5] dark:bg-[#0F0F10] px-3 text-sm text-[#1C1917] dark:text-[#EAEAEA] focus:outline-none focus:border-[#FF4F00]"
          />
          <div className="flex gap-2">
            <input
              type="text"
              value={newContext}
              onChange={(e) => setNewContext(e.target.value)}
              placeholder={isZh ? '原书例句（可选）' : 'Context sentence (optional)'}
              className="min-h-[44px] flex-1 border border-[#E6E4DF] dark:border-white/15 bg-[#FBF9F5] dark:bg-[#0F0F10] px-3 text-sm text-[#1C1917] dark:text-[#EAEAEA] focus:outline-none focus:border-[#FF4F00]"
            />
            <button
              type="submit"
              className="min-h-[44px] bg-[#FF4F00] px-5 text-xs font-semibold text-white hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap"
            >
              {isZh ? '加入队列' : 'Save'}
            </button>
          </div>
        </form>
      )}

      {showAllBank ? (
        <div className="border border-[#E6E4DF] dark:border-white/15 bg-white dark:bg-[#171719]">
          <div className="grid grid-cols-[1.3fr_1.4fr_0.9fr_0.8fr_auto] gap-3 border-b border-[#E6E4DF] dark:border-white/15 px-4 py-3 text-[11px] font-medium text-[#736C62] dark:text-[#A39E93]">
            <span>{isZh ? '词条与标音' : 'Word'}</span>
            <span>{isZh ? '释义 / 词根' : 'Meaning & Root'}</span>
            <span>{isZh ? '来源' : 'Source'}</span>
            <span className="font-tabular">{isZh ? '记忆保持率' : 'Retention'}</span>
            <span>{isZh ? '操作' : 'Action'}</span>
          </div>
          {allCards.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-[#736C62] dark:text-[#A39E93]">
              {isZh ? '当前语种暂无记忆卡片，点击上方同步图书馆生词或从词根分析页面添加。' : 'No cards for this language yet.'}
            </div>
          ) : (
            <div className="divide-y divide-[#E6E4DF] dark:divide-white/10">
              {allCards.map((c) => (
                <div
                  key={c.id}
                  className="grid grid-cols-1 gap-2 px-4 py-3 text-sm sm:grid-cols-[1.3fr_1.4fr_0.9fr_0.8fr_auto] sm:items-center"
                >
                  <div>
                    <div
                      dir={c.lang === 'ar' ? 'rtl' : 'ltr'}
                      lang={c.lang}
                      className={`text-base font-semibold text-[#1C1917] dark:text-[#EAEAEA] ${c.lang === 'ar' ? 'font-calligraphy text-xl text-left' : ''}`}
                    >
                      {c.vocalizedText || c.word}
                    </div>
                    {c.pronunciation && (
                      <div className="text-xs text-[#736C62] dark:text-[#A39E93] font-tabular">{c.pronunciation}</div>
                    )}
                  </div>
                  <div className="text-xs text-[#1C1917] dark:text-[#EAEAEA]">
                    <div>{c.meaning || '—'}</div>
                    {c.root && (
                      <div className="mt-0.5 text-[#736C62] dark:text-[#A39E93]">
                        {isZh ? '词根' : 'Root'}: {c.root} {c.pattern ? `· ${c.pattern}` : ''}
                      </div>
                    )}
                  </div>
                  <div className="text-xs text-[#736C62] dark:text-[#A39E93]">
                    {c.sourceBookTitle || SOURCE_LABEL[c.sourceType]}
                  </div>
                  <div className="text-xs font-tabular text-[#1C1917] dark:text-[#EAEAEA]">
                    {Math.round(c.retrievability * 100)}% · {c.fsrs.reps} {isZh ? '次' : 'reps'}
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleSpeak(c.vocalizedText || c.word, c.lang)}
                      className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center text-[#736C62] hover:text-[#FF4F00] cursor-pointer"
                      aria-label="Pronounce word"
                    >
                      <Volume2 className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteCard(c.id)}
                      className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center text-[#736C62] hover:text-[#DC2626] cursor-pointer"
                      aria-label="Delete card"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : activeCard ? (
        <div className="grid gap-6 lg:grid-cols-[1.45fr_0.55fr]">
          <div className="flex flex-col justify-between border border-[#E6E4DF] dark:border-white/15 bg-white dark:bg-[#171719] p-6 sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6E4DF] dark:border-white/10 pb-3 text-xs text-[#736C62] dark:text-[#A39E93]">
              <div className="flex items-center gap-2">
                <span>{SOURCE_LABEL[activeCard.sourceType]}</span>
                {activeCard.sourceBookTitle && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 text-[#1C1917] dark:text-[#EAEAEA]">
                      <BookOpen className="h-3.5 w-3.5 text-[#FF4F00]" />
                      {activeCard.sourceBookTitle}
                    </span>
                  </>
                )}
              </div>
              <span className="font-tabular">
                {isZh ? `待复习余量 ${dueCards.length} · 保持率 ${Math.round(activeCard.retrievability * 100)}%` : `${dueCards.length} due · ${Math.round(activeCard.retrievability * 100)}% R`}
              </span>
            </div>

            <div className="my-8 text-center">
              <div
                dir={activeCard.lang === 'ar' ? 'rtl' : 'ltr'}
                lang={activeCard.lang}
                className={
                  activeCard.lang === 'ar'
                    ? 'font-calligraphy text-5xl sm:text-6xl leading-relaxed text-[#1C1917] dark:text-[#EAEAEA]'
                    : 'text-4xl sm:text-5xl font-semibold tracking-tight text-[#1C1917] dark:text-[#EAEAEA]'
                }
              >
                {activeCard.vocalizedText || activeCard.word}
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => handleSpeak(activeCard.vocalizedText || activeCard.word, activeCard.lang)}
                  className="inline-flex min-h-[44px] items-center gap-2 border border-[#E6E4DF] dark:border-white/15 px-4 py-2 text-xs font-medium text-[#1C1917] dark:text-[#EAEAEA] hover:border-[#FF4F00] cursor-pointer whitespace-nowrap"
                >
                  <Volume2 className="h-4 w-4 text-[#FF4F00]" />
                  <span>{isZh ? '听原生示范读音' : 'Listen'}</span>
                </button>
                {activeCard.contextSentence && onPracticePhonetics && (
                  <button
                    type="button"
                    onClick={() => onPracticePhonetics(activeCard.contextSentence)}
                    className="inline-flex min-h-[44px] items-center gap-2 border border-[#E6E4DF] dark:border-white/15 px-4 py-2 text-xs font-medium text-[#736C62] dark:text-[#A39E93] hover:text-[#1C1917] dark:hover:text-[#EAEAEA] cursor-pointer whitespace-nowrap"
                  >
                    <span>{isZh ? '带入声学实验室跟读此句' : 'Practice sentence in Acoustic Lab'}</span>
                  </button>
                )}
              </div>

              {!revealed ? (
                <div className="mt-8">
                  <button
                    type="button"
                    onClick={() => setRevealed(true)}
                    className="min-h-[46px] bg-[#1C1917] dark:bg-[#EAEAEA] px-8 py-2.5 text-sm font-semibold text-white dark:text-[#0F0F10] hover:bg-[#FF4F00] dark:hover:bg-[#FF4F00] dark:hover:text-white transition-colors cursor-pointer"
                  >
                    {isZh ? '显示词根与释义答案' : 'Reveal Answer'}
                  </button>
                </div>
              ) : (
                <div className="mt-8 space-y-5 border-t border-[#E6E4DF] dark:border-white/15 pt-6 text-left">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <div className="text-[11px] text-[#736C62] dark:text-[#A39E93]">{isZh ? '释义与注音' : 'Meaning & Transliteration'}</div>
                      <div className="mt-1 text-base font-medium text-[#1C1917] dark:text-[#EAEAEA]">{activeCard.meaning || '—'}</div>
                      {activeCard.pronunciation && (
                        <div className="mt-0.5 text-xs text-[#736C62] dark:text-[#A39E93] font-tabular">{activeCard.pronunciation}</div>
                      )}
                    </div>
                    <div>
                      <div className="text-[11px] text-[#736C62] dark:text-[#A39E93]">{isZh ? '词根与词形模式' : 'Root & Morphological Pattern'}</div>
                      <div className="mt-1 text-sm font-medium text-[#1C1917] dark:text-[#EAEAEA]">
                        {activeCard.root ? `${activeCard.root}` : '—'}
                        {activeCard.pattern ? ` · ${activeCard.pattern}` : ''}
                      </div>
                    </div>
                  </div>

                  {activeCard.contextSentence && (
                    <div className="border-t border-[#E6E4DF] dark:border-white/10 pt-4">
                      <div className="text-[11px] text-[#736C62] dark:text-[#A39E93]">{isZh ? '原书 / 真实语境例句' : 'Context Sentence'}</div>
                      <p
                        dir={activeCard.lang === 'ar' ? 'rtl' : 'ltr'}
                        lang={activeCard.lang}
                        className={`mt-1.5 text-base leading-relaxed text-[#1C1917] dark:text-[#EAEAEA] ${activeCard.lang === 'ar' ? 'font-calligraphy text-xl' : ''}`}
                      >
                        {activeCard.contextSentence}
                      </p>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2 pt-2 sm:grid-cols-4">
                    {(
                      [
                        { grade: 'again' as FsrsGrade, labelZh: '重来', labelEn: 'Again', subTone: 'text-[#DC2626]' },
                        { grade: 'hard' as FsrsGrade, labelZh: '较难', labelEn: 'Hard', subTone: 'text-[#D97706]' },
                        { grade: 'good' as FsrsGrade, labelZh: '记住', labelEn: 'Good', subTone: 'text-[#0284C7]' },
                        { grade: 'easy' as FsrsGrade, labelZh: '轻松', labelEn: 'Easy', subTone: 'text-[#059669]' },
                      ] as const
                    ).map((btn) => (
                      <button
                        key={btn.grade}
                        type="button"
                        disabled={gradeBusy}
                        onClick={() => handleGrade(btn.grade)}
                        className="flex min-h-[54px] flex-col items-center justify-center border border-[#E6E4DF] dark:border-white/15 bg-[#FBF9F5] dark:bg-[#0F0F10] px-3 py-2 hover:border-[#FF4F00] transition-colors cursor-pointer"
                      >
                        <span className={`text-xs font-semibold ${btn.subTone}`}>
                          {isZh ? btn.labelZh : btn.labelEn}
                        </span>
                        <span className="mt-0.5 text-[11px] font-tabular text-[#736C62] dark:text-[#A39E93]">
                          {activeCard.preview[btn.grade]?.label || '—'}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-col justify-between gap-4 border border-[#E6E4DF] dark:border-white/15 bg-[#F3EFE7]/50 dark:bg-[#171719] p-5">
            <div className="space-y-4">
              <div className="text-xs font-medium text-[#736C62] dark:text-[#A39E93]">
                {isZh ? 'FSRS 5.0 参数读数' : 'FSRS 5.0 Parameters'}
              </div>
              <div className="grid grid-cols-2 gap-3 border-t border-[#E6E4DF] dark:border-white/10 pt-3">
                <div>
                  <div className="text-[11px] text-[#736C62] dark:text-[#A39E93]">{isZh ? '记忆稳定性 S' : 'Stability'}</div>
                  <div className="mt-0.5 text-lg font-semibold font-tabular text-[#1C1917] dark:text-[#EAEAEA]">
                    {activeCard.fsrs.stability.toFixed(1)}d
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#736C62] dark:text-[#A39E93]">{isZh ? '词条难度 D' : 'Difficulty'}</div>
                  <div className="mt-0.5 text-lg font-semibold font-tabular text-[#1C1917] dark:text-[#EAEAEA]">
                    {activeCard.fsrs.difficulty.toFixed(1)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#736C62] dark:text-[#A39E93]">{isZh ? '累计复习' : 'Repetitions'}</div>
                  <div className="mt-0.5 text-lg font-semibold font-tabular text-[#1C1917] dark:text-[#EAEAEA]">
                    {activeCard.fsrs.reps}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#736C62] dark:text-[#A39E93]">{isZh ? '遗忘重学' : 'Lapses'}</div>
                  <div className="mt-0.5 text-lg font-semibold font-tabular text-[#1C1917] dark:text-[#EAEAEA]">
                    {activeCard.fsrs.lapses}
                  </div>
                </div>
              </div>
            </div>

            {onContinueNextStep && (
              <button
                type="button"
                onClick={onContinueNextStep}
                className="min-h-[44px] w-full border border-[#1C1917] dark:border-white/30 px-4 py-2.5 text-xs font-semibold text-[#1C1917] dark:text-[#EAEAEA] hover:bg-[#1C1917] hover:text-white dark:hover:bg-[#EAEAEA] dark:hover:text-[#0F0F10] transition-colors cursor-pointer"
              >
                {isZh ? '进入 Step 02 · 声学波形跟读 →' : 'Proceed to Step 02 · Acoustic Lab →'}
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="border border-[#E6E4DF] dark:border-white/15 bg-white dark:bg-[#171719] px-6 py-12 text-center">
          <div className="mx-auto mb-3 inline-flex h-11 w-11 items-center justify-center border border-[#E6E4DF] dark:border-white/15 text-[#059669]">
            <Check className="h-5 w-5" />
          </div>
          <h3 className="text-lg font-semibold text-[#1C1917] dark:text-[#EAEAEA]">
            {isZh ? '今日到期 FSRS 记忆卡片已全部巩固' : 'All due FSRS-5 cards complete for today'}
          </h3>
          <p className="mx-auto mt-2 max-w-md text-xs leading-5 text-[#736C62] dark:text-[#A39E93]">
            {isZh
              ? '你可以同步在数字图书馆阅读时划选的生词，或进入 Step 02 进行声学波形与母语跟读对比。'
              : 'Sync words saved while reading in the Digital Library, or move to Step 02 for aligned shadowing.'}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={handleSyncLibrary}
              className="inline-flex min-h-[44px] items-center gap-2 border border-[#E6E4DF] dark:border-white/15 px-4 py-2 text-xs font-medium text-[#1C1917] dark:text-[#EAEAEA] hover:border-[#FF4F00] cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{isZh ? '同步图书馆原著生词' : 'Sync Library Vocabulary'}</span>
            </button>
            {onContinueNextStep && (
              <button
                type="button"
                onClick={onContinueNextStep}
                className="min-h-[44px] bg-[#FF4F00] px-6 py-2 text-xs font-semibold text-white hover:opacity-90 cursor-pointer"
              >
                {isZh ? '继续 Step 02 · 原声声学实验室 →' : 'Continue to Step 02 →'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
