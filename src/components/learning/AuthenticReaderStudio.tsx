import React, { useEffect, useMemo, useState } from 'react';
import { BookmarkPlus, BookOpen, Plus, Sparkles, Trash2, Volume2 } from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { speakExpressively } from '../../utils/expressiveSpeech.ts';
import { oneToast } from '../ui/interactions.tsx';
import { addCardToGlobalSrsDeck } from './SmartSrsFlashcards.tsx';
import { carryPhraseToAi } from '../../services/oneStudyBridge.ts';
import {
  applyTashkeelMode,
  lookupArabicRootOffline,
  normalizeArabicLookup,
  type TashkeelMode,
} from './arabicMorphology.ts';
import { languageIntelApi } from './intel/api.ts';

interface ImportedPassage {
  id: string;
  title: string;
  targetLang: 'ar' | 'en';
  text: string;
  savedAt: string;
}

const STORAGE_KEY = 'earth_one_authentic_passages_v1';

const STARTER_PASSAGES: ImportedPassage[] = [
  {
    id: 'starter_ar_reading',
    title: 'القراءة وبناء المعرفة',
    targetLang: 'ar',
    text: 'القِرَاءَةُ غِذَاءُ العَقْلِ وَمِفْتَاحُ العَالَمِ الوَاسِعِ. كُلَّمَا قَرَأَ الطَّالِبُ كِتَابًا جَدِيدًا، فَهِمَ العِلْمَ بِوُضُوحٍ أَكْثَرَ. فِي المَكْتَبَةِ يَعْمَلُ الكَاتِبُ وَالمُعَلِّمُ مَعًا لِتَقْدِيمِ مَعْلُومَةٍ دَقِيقَةٍ وَمَفْهُومَةٍ.',
    savedAt: '2026-12-18',
  },
  {
    id: 'starter_en_reading',
    title: 'How Deliberate Reading Builds Fluency',
    targetLang: 'en',
    text: 'Consistent reading in context constructs lasting vocabulary far faster than isolated drills. When you inspect unfamiliar words inside a real passage, your perspective shifts from memorizing rules to recognizing natural structure.',
    savedAt: '2026-12-18',
  },
];

function loadPassages(): ImportedPassage[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return STARTER_PASSAGES;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : STARTER_PASSAGES;
  } catch {
    return STARTER_PASSAGES;
  }
}

export interface AuthenticReaderStudioProps {
  lang: Language;
  targetLang: 'ar' | 'en';
  onSavedToSrs?: () => void;
}

export const AuthenticReaderStudio: React.FC<AuthenticReaderStudioProps> = ({
  lang,
  targetLang,
  onSavedToSrs,
}) => {
  const isZh = lang === 'zh';
  const [passages, setPassages] = useState<ImportedPassage[]>(() => loadPassages());
  const filteredPassages = useMemo(
    () => passages.filter((p) => p.targetLang === targetLang),
    [passages, targetLang]
  );
  const [activeId, setActiveId] = useState<string>('');
  const activePassage = useMemo(
    () => filteredPassages.find((p) => p.id === activeId) || filteredPassages[0] || STARTER_PASSAGES.find((p) => p.targetLang === targetLang)!,
    [filteredPassages, activeId, targetLang]
  );

  const [tashkeelMode, setTashkeelMode] = useState<TashkeelMode>('full');
  const [selectedToken, setSelectedToken] = useState<string>('');
  const [savedTokens, setSavedTokens] = useState<Set<string>>(() => new Set());
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupNote, setLookupNote] = useState('');

  // Import panel
  const [importOpen, setImportOpen] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftText, setDraftText] = useState('');

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(passages));
    } catch {}
  }, [passages]);

  useEffect(() => {
    setSelectedToken('');
    setLookupNote('');
  }, [activePassage?.id, targetLang]);

  const projectedText = useMemo(() => {
    if (targetLang === 'ar') return applyTashkeelMode(activePassage.text, tashkeelMode);
    return activePassage.text;
  }, [activePassage.text, targetLang, tashkeelMode]);

  const tokens = useMemo(() => projectedText.split(/(\s+)/), [projectedText]);
  const offlineRoot = useMemo(
    () => (targetLang === 'ar' && selectedToken ? lookupArabicRootOffline(selectedToken) : null),
    [selectedToken, targetLang]
  );

  const handleTapToken = async (rawToken: string) => {
    const cleaned = rawToken.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').trim();
    if (!cleaned) return;
    setSelectedToken(cleaned);
    setLookupNote('');
    setLookupLoading(true);
    try {
      const res = await fetch(`/api/dictionary/lookup?word=${encodeURIComponent(normalizeArabicLookup(cleaned) || cleaned)}&lang=${targetLang}`);
      if (res.ok) {
        const data = await res.json();
        const def =
          data?.entry?.definitions?.[0]?.meaningZh ||
          data?.entry?.definitions?.[0]?.definition ||
          data?.meaningZh ||
          data?.translation ||
          '';
        if (def) setLookupNote(String(def).slice(0, 180));
      }
    } catch {
      // Offline root lookup remains available immediately
    } finally {
      setLookupLoading(false);
    }
  };

  const handleSaveWord = async () => {
    if (!selectedToken) return;
    const cleanWord = targetLang === 'ar' ? (normalizeArabicLookup(selectedToken) || selectedToken) : selectedToken;
    const meaning =
      lookupNote ||
      (offlineRoot ? `${offlineRoot.derivative.meaningZh}（词根 ${offlineRoot.root.root}）` : '') ||
      (isZh ? '精读生词（可点击请 AI 补充精讲）' : 'Saved from Authentic Reader');

    addCardToGlobalSrsDeck({
      front: selectedToken,
      phonetic: offlineRoot?.derivative.translit,
      back: meaning,
      example: activePassage.text.slice(0, 140),
      lang: targetLang,
      source: 'custom',
      bookTitle: activePassage.title,
    });

    // Best-effort sync to server FSRS queue if logged in
    languageIntelApi.saveVocabulary({ targetLang, word: cleanWord }).catch(() => {});

    setSavedTokens((prev) => new Set(prev).add(normalizeArabicLookup(selectedToken) || selectedToken.toLowerCase()));
    onSavedToSrs?.();
    oneToast(isZh ? '已加入 FSRS 今日复习队列' : 'Saved to FSRS review queue');
  };

  const handleImport = () => {
    const body = draftText.trim();
    if (!body) return;
    const entry: ImportedPassage = {
      id: `imp_${Date.now()}`,
      title: draftTitle.trim() || (isZh ? `导入素材 ${new Date().toLocaleDateString()}` : `Imported ${new Date().toLocaleDateString()}`),
      targetLang,
      text: body.slice(0, 6000),
      savedAt: new Date().toISOString().slice(0, 10),
    };
    setPassages((prev) => [entry, ...prev]);
    setActiveId(entry.id);
    setDraftTitle('');
    setDraftText('');
    setImportOpen(false);
    oneToast(isZh ? '已导入并生成可点词精读视图' : 'Passage imported');
  };

  const handleDelete = (id: string) => {
    if (STARTER_PASSAGES.some((s) => s.id === id)) return;
    setPassages((prev) => prev.filter((p) => p.id !== id));
    if (activeId === id) setActiveId('');
  };

  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
      {/* Left 65% Interactive Reading Stage */}
      <div className="lg:col-span-8 pa-surface rounded-xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-one-border)] px-5 py-3.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[11px] text-[color:var(--color-one-text-dim)]">
              <span>{targetLang === 'ar' ? (isZh ? '阿拉伯语真实精读' : 'Arabic Authentic Reader') : (isZh ? '英语真实精读' : 'English Authentic Reader')}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{activePassage.savedAt}</span>
            </div>
            <h2 className="mt-0.5 truncate text-base font-semibold text-[color:var(--color-one-text)]">
              {activePassage.title}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {targetLang === 'ar' && (
              <div className="flex items-center border border-[var(--color-one-border)] rounded-lg p-0.5 text-[11px]">
                {([
                  { id: 'full' as const, zh: '全标音', en: 'Full' },
                  { id: 'partial' as const, zh: '关键提示', en: 'Partial' },
                  { id: 'none' as const, zh: '无标音', en: 'Native' },
                ]).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setTashkeelMode(opt.id)}
                    className={`min-h-[30px] px-2.5 rounded-md transition cursor-pointer whitespace-nowrap ${
                      tashkeelMode === opt.id
                        ? 'bg-[var(--i2-brand)] text-[var(--i2-on-brand)] font-medium'
                        : 'text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)]'
                    }`}
                  >
                    {isZh ? opt.zh : opt.en}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => void speakExpressively({ text: activePassage.text, lang: targetLang === 'ar' ? 'ar-SA' : 'en-US', module: 'language', emotion: 'warm_tutor' })}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--color-one-border)] px-3 text-xs font-medium text-[color:var(--color-one-text)] hover:border-[var(--i2-brand)] cursor-pointer whitespace-nowrap"
            >
              <Volume2 className="h-3.5 w-3.5" />
              <span>{isZh ? '朗读全文' : 'Listen'}</span>
            </button>

            <button
              type="button"
              onClick={() => setImportOpen((v) => !v)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--color-one-border)] px-3 text-xs font-medium text-[color:var(--color-one-text)] hover:border-[var(--i2-brand)] cursor-pointer whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{isZh ? '导入文章/书摘' : 'Import Text'}</span>
            </button>
          </div>
        </div>

        {importOpen && (
          <div className="border-b border-[var(--color-one-border)] bg-[var(--color-one-surface)]/50 p-4 space-y-2.5">
            <input
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              placeholder={isZh ? '素材标题（如：BBC 播客节选 / 馆藏章节）' : 'Passage title'}
              className="w-full rounded-lg border border-[var(--color-one-border)] bg-transparent px-3 py-2 text-xs text-[color:var(--color-one-text)]"
            />
            <textarea
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              rows={4}
              dir={targetLang === 'ar' ? 'rtl' : 'ltr'}
              placeholder={isZh ? '粘贴任意新闻、演讲字幕、对话或电子书段落，导入后可逐词点击查释义与词根…' : 'Paste any article, subtitle transcript, or book excerpt…'}
              className="w-full rounded-lg border border-[var(--color-one-border)] bg-transparent px-3 py-2 text-sm leading-relaxed text-[color:var(--color-one-text)]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="min-h-[36px] rounded-lg border border-[var(--color-one-border)] px-3 text-xs cursor-pointer"
              >
                {isZh ? '取消' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={handleImport}
                className="min-h-[36px] rounded-lg bg-[var(--i2-brand)] px-4 text-xs font-medium text-[var(--i2-on-brand)] cursor-pointer"
              >
                {isZh ? '导入精读' : 'Save & Read'}
              </button>
            </div>
          </div>
        )}

        {/* Interactive Word-Tap Reading Canvas */}
        <div
          dir={targetLang === 'ar' ? 'rtl' : 'ltr'}
          className={`px-6 py-7 ${
            targetLang === 'ar'
              ? 'text-[23px] leading-[2.25]'
              : 'text-[17px] leading-[1.9]'
          } text-[color:var(--color-one-text)]`}
          style={targetLang === 'ar' ? { fontFamily: "'Amiri', 'Noto Naskh Arabic', serif" } : undefined}
        >
          {tokens.map((tok, i) => {
            if (/^\s+$/.test(tok)) return <React.Fragment key={i}>{tok}</React.Fragment>;
            const cleaned = tok.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').trim();
            const normKey = normalizeArabicLookup(cleaned) || cleaned.toLowerCase();
            const isSelected = Boolean(cleaned && selectedToken === cleaned);
            const isSaved = Boolean(normKey && savedTokens.has(normKey));
            return (
              <button
                key={i}
                type="button"
                onClick={() => void handleTapToken(tok)}
                className={`inline rounded px-0.5 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[var(--i2-brand)]/20 text-[color:var(--color-one-text)] underline decoration-[var(--i2-brand)] decoration-2 underline-offset-4'
                    : isSaved
                      ? 'underline decoration-emerald-600/70 decoration-dotted underline-offset-4 hover:bg-[var(--color-one-surface)]'
                      : 'hover:bg-[var(--color-one-surface)]'
                }`}
              >
                {tok}
              </button>
            );
          })}
        </div>

        {/* Passage switcher footer */}
        <div className="border-t border-[var(--color-one-border)] px-5 py-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="text-[color:var(--color-one-text-dim)]">{isZh ? '我的素材' : 'Library'}:</span>
            {filteredPassages.map((p) => (
              <div key={p.id} className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setActiveId(p.id)}
                  className={`underline-offset-4 cursor-pointer ${
                    activePassage.id === p.id
                      ? 'font-semibold text-[color:var(--color-one-text)] underline'
                      : 'text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)]'
                  }`}
                >
                  {p.title}
                </button>
                {!STARTER_PASSAGES.some((s) => s.id === p.id) && (
                  <button
                    type="button"
                    onClick={() => handleDelete(p.id)}
                    aria-label={isZh ? '删除素材' : 'Delete passage'}
                    className="text-[color:var(--color-one-text-dim)] hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Right 35% Tap-Word Inspector & Root Card */}
      <div className="lg:col-span-4 pa-surface rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-[var(--color-one-border)] pb-3">
          <div className="text-xs font-semibold text-[color:var(--color-one-text)]">
            {isZh ? '点词析义与词根卡' : 'Word & Root Inspector'}
          </div>
          <BookOpen className="h-4 w-4 text-[color:var(--color-one-text-dim)]" />
        </div>

        {!selectedToken ? (
          <p className="text-xs leading-relaxed text-[color:var(--color-one-text-muted)]">
            {isZh
              ? '点击左侧任意单词即可查看释义、听示范朗读、自动匹配阿语三字母词根，并一键加入今日 FSRS 记忆队列。'
              : 'Tap any word in the passage to hear pronunciation, inspect root morphology, and save directly to FSRS review.'}
          </p>
        ) : (
          <div className="space-y-4">
            <div>
              <div
                dir={targetLang === 'ar' ? 'rtl' : 'ltr'}
                className="text-2xl font-semibold text-[color:var(--color-one-text)]"
                style={targetLang === 'ar' ? { fontFamily: "'Amiri', 'Noto Naskh Arabic', serif" } : undefined}
              >
                {selectedToken}
              </div>
              {offlineRoot && (
                <div className="mt-1 text-xs text-[color:var(--color-one-text-muted)]">
                  {offlineRoot.derivative.translit} · {isZh ? offlineRoot.derivative.posZh : offlineRoot.derivative.posEn} · {offlineRoot.derivative.pattern}
                </div>
              )}
            </div>

            {offlineRoot && (
              <div className="border-t border-[var(--color-one-border)] pt-3 space-y-1.5 text-xs">
                <div className="text-[11px] text-[color:var(--color-one-text-dim)]">
                  {isZh ? '匹配三字母词根' : 'Matched Triliteral Root'}
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <span dir="rtl" className="text-lg font-semibold text-[color:var(--i2-brand)]">
                    {offlineRoot.root.root}
                  </span>
                  <span className="text-[color:var(--color-one-text-muted)]">
                    {isZh ? offlineRoot.root.coreMeaningZh : offlineRoot.root.coreMeaningEn}
                  </span>
                </div>
                <div className="text-[color:var(--color-one-text)]">
                  {isZh ? offlineRoot.derivative.meaningZh : offlineRoot.derivative.meaningEn}
                </div>
                <div dir="rtl" className="pt-1 text-sm text-[color:var(--color-one-text-muted)]">
                  {applyTashkeelMode(offlineRoot.derivative.exampleAr, tashkeelMode)}
                </div>
                <div className="text-[11px] text-[color:var(--color-one-text-dim)]">
                  {offlineRoot.derivative.exampleZh}
                </div>
              </div>
            )}

            <div className="border-t border-[var(--color-one-border)] pt-3 text-xs">
              <div className="text-[11px] text-[color:var(--color-one-text-dim)]">
                {isZh ? '词典释义' : 'Dictionary Gloss'}
              </div>
              <p className="mt-1 leading-relaxed text-[color:var(--color-one-text)]">
                {lookupLoading
                  ? (isZh ? '正在查询词典…' : 'Looking up…')
                  : lookupNote || (offlineRoot ? (isZh ? offlineRoot.derivative.meaningZh : offlineRoot.derivative.meaningEn) : (isZh ? '离线暂无释义，可一键存入卡片或请 ONE AI 精讲语境用法。' : 'No offline gloss found; save to flashcards or ask ONE AI.'))}
              </p>
            </div>

            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                onClick={() => void speakExpressively({ text: selectedToken, lang: targetLang === 'ar' ? 'ar-SA' : 'en-US', module: 'language', emotion: 'warm_tutor' })}
                className="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--color-one-border)] text-xs font-medium text-[color:var(--color-one-text)] hover:border-[var(--i2-brand)] cursor-pointer"
              >
                <Volume2 className="h-3.5 w-3.5" />
                <span>{isZh ? '听单词发音' : 'Hear Word'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSaveWord()}
                className="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--i2-brand)] text-xs font-medium text-[var(--i2-on-brand)] hover:bg-[var(--i2-brand-hover)] cursor-pointer"
              >
                <BookmarkPlus className="h-3.5 w-3.5" />
                <span>{isZh ? '加入今日 FSRS 复习' : 'Add to FSRS Queue'}</span>
              </button>
              <button
                type="button"
                onClick={() => carryPhraseToAi({
                  origin: 'language',
                  sourceText: selectedToken,
                  translatedText: lookupNote || offlineRoot?.derivative.meaningZh || '',
                  sourceLanguage: targetLang,
                  targetLanguage: 'zh',
                  prompt: isZh
                    ? `请帮我拆解「${selectedToken}」在下面语境中的精准含义、语法角色、${targetLang === 'ar' ? '词根变位与常见方言说法' : '常见搭配与地道替换'}：\n${activePassage.text.slice(0, 260)}`
                    : `Explain "${selectedToken}" in context with grammar, ${targetLang === 'ar' ? 'root morphology and spoken dialect equivalent' : 'collocations and natural alternatives'}:\n${activePassage.text.slice(0, 260)}`,
                  isZh,
                })}
                className="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--color-one-border)] text-xs font-medium text-[color:var(--color-one-text)] hover:border-[var(--i2-brand)] cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
                <span>{isZh ? '请 ONE AI 深度精讲' : 'Deep Explain with ONE AI'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
