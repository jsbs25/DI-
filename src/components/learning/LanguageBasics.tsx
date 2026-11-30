import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Loader2, Volume2 } from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { speakExpressively } from '../../utils/expressiveSpeech.ts';
import { ARABIC_LETTERS, type ArabicLetter } from './arabicLearning.ts';

/**
 * 语言基础（2026-11-30 Boss 下达）：每种语言一个入口。
 * 字母/发音内置数据点读出声（谷歌声音）；基础课（基础词→基础句→日常对话）
 * 由 ONE AI 生成、服务端落盘缓存复用。先落地阿拉伯语与英语；
 * 其他语言只给占位说明，不编造课程。
 */

interface BasicsUnitDef {
  id: string;
  titleZh: string;
  kind: 'letters' | 'phonics' | 'words' | 'sentences' | 'dialogue';
  builtIn?: boolean;
}

interface BasicsItem {
  targetText: string;
  vocalizedText: string;
  romanization: string;
  translationZh: string;
  noteZh: string;
}

interface BasicsUnitContent {
  unitId: string;
  lang: string;
  titleZh: string;
  introZh: string;
  items: BasicsItem[];
}

const BASICS_LANGS: Array<{ code: string; nameZh: string; nativeName: string; available: boolean }> = [
  { code: 'ar', nameZh: '阿拉伯语', nativeName: 'العربية', available: true },
  { code: 'en', nameZh: '英语', nativeName: 'English', available: true },
  { code: 'fr', nameZh: '法语', nativeName: 'Français', available: false },
  { code: 'es', nameZh: '西班牙语', nativeName: 'Español', available: false },
  { code: 'ja', nameZh: '日语', nativeName: '日本語', available: false },
  { code: 'ko', nameZh: '韩语', nativeName: '한국어', available: false },
  { code: 'ru', nameZh: '俄语', nativeName: 'Русский', available: false },
  { code: 'de', nameZh: '德语', nativeName: 'Deutsch', available: false },
  { code: 'it', nameZh: '意大利语', nativeName: 'Italiano', available: false },
  { code: 'zh', nameZh: '中文', nativeName: '中文', available: false },
];

const ENGLISH_LETTERS: Array<{ letter: string; name: string; soundZh: string; example: string; exampleZh: string }> = [
  { letter: 'A', name: 'ay', soundZh: '读「诶」；短音像 cat 里的 a', example: 'apple', exampleZh: '苹果' },
  { letter: 'B', name: 'bee', soundZh: '双唇音 b，像「巴」的声母', example: 'book', exampleZh: '书' },
  { letter: 'C', name: 'cee', soundZh: '多读 k 音，像「卡」的声母', example: 'cat', exampleZh: '猫' },
  { letter: 'D', name: 'dee', soundZh: '清晰的 d 音', example: 'dog', exampleZh: '狗' },
  { letter: 'E', name: 'ee', soundZh: '读「衣」；短音像 bed 里的 e', example: 'egg', exampleZh: '鸡蛋' },
  { letter: 'F', name: 'ef', soundZh: '清辅音 f，像「风」的声母', example: 'fish', exampleZh: '鱼' },
  { letter: 'G', name: 'gee', soundZh: '多读 g 音，像「哥」的声母', example: 'go', exampleZh: '去' },
  { letter: 'H', name: 'aitch', soundZh: '轻柔的 h 气音', example: 'house', exampleZh: '房子' },
  { letter: 'I', name: 'eye', soundZh: '读「爱」；短音像 sit 里的 i', example: 'ink', exampleZh: '墨水' },
  { letter: 'J', name: 'jay', soundZh: '像「鸡」的声母再浊一点', example: 'jump', exampleZh: '跳' },
  { letter: 'K', name: 'kay', soundZh: '清辅音 k，像「卡」的声母', example: 'key', exampleZh: '钥匙' },
  { letter: 'L', name: 'el', soundZh: '舌尖 l，像「来」的声母', example: 'lamp', exampleZh: '灯' },
  { letter: 'M', name: 'em', soundZh: '双唇鼻音 m，像「妈」的声母', example: 'moon', exampleZh: '月亮' },
  { letter: 'N', name: 'en', soundZh: '舌尖鼻音 n，像「你」的声母', example: 'name', exampleZh: '名字' },
  { letter: 'O', name: 'oh', soundZh: '读「欧」；短音像 hot 里的 o', example: 'orange', exampleZh: '橙子' },
  { letter: 'P', name: 'pee', soundZh: '清辅音 p，像「怕」的声母', example: 'pen', exampleZh: '笔' },
  { letter: 'Q', name: 'cue', soundZh: '常和 u 一起读 kw', example: 'quick', exampleZh: '快的' },
  { letter: 'R', name: 'ar', soundZh: '卷舌的 r 音', example: 'red', exampleZh: '红色的' },
  { letter: 'S', name: 'ess', soundZh: '清辅音 s，像「丝」的声母', example: 'sun', exampleZh: '太阳' },
  { letter: 'T', name: 'tee', soundZh: '清辅音 t，像「他」的声母', example: 'tea', exampleZh: '茶' },
  { letter: 'U', name: 'you', soundZh: '读「优」；短音像 cup 里的 u', example: 'umbrella', exampleZh: '雨伞' },
  { letter: 'V', name: 'vee', soundZh: '上齿咬下唇的浊音 v', example: 'voice', exampleZh: '声音' },
  { letter: 'W', name: 'double-you', soundZh: '圆唇的 w 音', example: 'water', exampleZh: '水' },
  { letter: 'X', name: 'ex', soundZh: '多读 ks 连音', example: 'box', exampleZh: '盒子' },
  { letter: 'Y', name: 'why', soundZh: '辅音 y，像「衣」的开头', example: 'yes', exampleZh: '是的' },
  { letter: 'Z', name: 'zee', soundZh: '浊音 z，像「字」的声母', example: 'zoo', exampleZh: '动物园' },
];

const ARABIC_FONT = { fontFamily: "'Noto Naskh Arabic', 'Amiri', serif" } as const;

export const LanguageBasics: React.FC<{ lang: Language }> = ({ lang }) => {
  const isZh = lang === 'zh';
  const [targetLang, setTargetLang] = useState<string>('ar');
  const [units, setUnits] = useState<BasicsUnitDef[]>([]);
  const [catalogError, setCatalogError] = useState<string>('');
  const [openUnitId, setOpenUnitId] = useState<string | null>(null);
  const [unitContent, setUnitContent] = useState<BasicsUnitContent | null>(null);
  const [unitLoading, setUnitLoading] = useState<boolean>(false);
  const [unitError, setUnitError] = useState<string>('');
  const [selectedLetterId, setSelectedLetterId] = useState<string>(ARABIC_LETTERS[0].id);
  const [selectedEnLetter, setSelectedEnLetter] = useState<string>('A');

  const targetMeta = BASICS_LANGS.find((l) => l.code === targetLang) || BASICS_LANGS[0];

  const speak = useCallback(
    (text: string) => {
      void speakExpressively({
        text,
        lang: targetLang,
        module: 'language',
        emotion: 'warm_tutor',
      });
    },
    [targetLang]
  );

  useEffect(() => {
    let alive = true;
    setUnits([]);
    setCatalogError('');
    setOpenUnitId(null);
    setUnitContent(null);
    setUnitError('');
    if (!targetMeta.available) return;
    fetch(`/api/learning/basics/catalog?lang=${encodeURIComponent(targetLang)}`)
      .then((res) => res.json())
      .then((data) => {
        if (!alive) return;
        if (data?.success && Array.isArray(data.units)) {
          setUnits(data.units);
        } else {
          setCatalogError(isZh ? '课程目录暂时打不开，请稍后再试。' : 'Course list unavailable.');
        }
      })
      .catch(() => {
        if (alive) setCatalogError(isZh ? '课程目录暂时打不开，请稍后再试。' : 'Course list unavailable.');
      });
    return () => {
      alive = false;
    };
  }, [isZh, targetLang, targetMeta.available]);

  const openUnit = useCallback(
    async (unit: BasicsUnitDef) => {
      setOpenUnitId(unit.id);
      setUnitError('');
      if (unit.builtIn) {
        setUnitContent(null);
        return;
      }
      setUnitLoading(true);
      setUnitContent(null);
      try {
        const res = await fetch('/api/learning/basics/unit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lang: targetLang, unitId: unit.id }),
        });
        const data = await res.json();
        if (data?.success && data.unit) {
          setUnitContent(data.unit as BasicsUnitContent);
        } else {
          setUnitError(data?.error || (isZh ? '课程生成暂时繁忙，请稍后再试。' : 'Course generation busy.'));
        }
      } catch {
        setUnitError(isZh ? '网络波动，请稍后再试。' : 'Network issue.');
      } finally {
        setUnitLoading(false);
      }
    },
    [isZh, targetLang]
  );

  const openUnitDef = units.find((u) => u.id === openUnitId) || null;
  const selectedLetter: ArabicLetter =
    ARABIC_LETTERS.find((letter) => letter.id === selectedLetterId) || ARABIC_LETTERS[0];
  const selectedEn = ENGLISH_LETTERS.find((l) => l.letter === selectedEnLetter) || ENGLISH_LETTERS[0];

  return (
    <div className="flex flex-col gap-5">
      {/* 语言选择 */}
      <div className="flex flex-wrap items-center gap-1.5">
        {BASICS_LANGS.map((item) => {
          const active = item.code === targetLang;
          return (
            <button
              key={item.code}
              type="button"
              onClick={() => setTargetLang(item.code)}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition cursor-pointer whitespace-nowrap ${
                active
                  ? 'border-[var(--i2-brand)] bg-[var(--i2-brand-soft)] text-[color:var(--color-one-text)]'
                  : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] hover:border-[var(--color-one-border-strong)] hover:text-[color:var(--color-one-text)]'
              }`}
            >
              <span>{item.nameZh}</span>
              <span className="opacity-70">{item.nativeName}</span>
              {!item.available && <span className="opacity-60">{isZh ? '准备中' : 'Soon'}</span>}
            </button>
          );
        })}
      </div>

      {!targetMeta.available ? (
        <div className="i2-card p-6 text-sm leading-[1.9] text-[color:var(--color-one-text-muted)]">
          {isZh
            ? `${targetMeta.nameZh}的基础课还在准备中，先去「世界语言实时对话」练吧。`
            : `${targetMeta.nativeName} basics are coming soon — try live conversation meanwhile.`}
        </div>
      ) : openUnitDef ? (
        <div className="flex flex-col gap-4">
          <button
            type="button"
            onClick={() => {
              setOpenUnitId(null);
              setUnitContent(null);
              setUnitError('');
            }}
            className="inline-flex items-center gap-1.5 self-start text-sm font-medium text-[color:var(--color-one-text-muted)] transition hover:text-[color:var(--color-one-text)] cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{isZh ? '返回课程' : 'Back'}</span>
          </button>
          <h3 className="text-base font-semibold text-[color:var(--color-one-text)]">{openUnitDef.titleZh}</h3>

          {openUnitDef.builtIn && targetLang === 'ar' && (
            <div className="grid gap-5 lg:grid-cols-[0.95fr_1.05fr]">
              <section className="i2-card p-5 sm:p-6">
                <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
                  {ARABIC_LETTERS.map((letter) => {
                    const active = selectedLetterId === letter.id;
                    return (
                      <button
                        key={letter.id}
                        type="button"
                        onClick={() => setSelectedLetterId(letter.id)}
                        aria-label={`${letter.id} ${letter.nameLatin}`}
                        aria-pressed={active}
                        className={`flex aspect-square flex-col items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                          active
                            ? 'border-[var(--i2-border-strong)] bg-[var(--i2-brand-soft)] text-[var(--i2-brand)]'
                            : 'border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/50 text-[color:var(--color-one-text)] hover:border-[var(--color-one-border-strong)]'
                        }`}
                      >
                        <span dir="rtl" lang="ar" style={ARABIC_FONT} className="text-3xl leading-none">
                          {letter.id}
                        </span>
                        <span className="mt-1 text-[10px] text-[color:var(--color-one-text-dim)]">{letter.nameLatin}</span>
                      </button>
                    );
                  })}
                </div>
              </section>
              <section className="i2-card p-5 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-4">
                    <span dir="rtl" lang="ar" style={ARABIC_FONT} className="text-6xl leading-none text-[color:var(--color-one-text)]">
                      {selectedLetter.id}
                    </span>
                    <div>
                      <p dir="rtl" lang="ar" style={ARABIC_FONT} className="text-xl font-semibold text-[color:var(--color-one-text)]">
                        {selectedLetter.nameArabic}
                      </p>
                      <p className="mt-0.5 text-xs text-[color:var(--color-one-text-dim)]">{selectedLetter.nameLatin}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => speak(selectedLetter.nameArabic)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--color-one-border)] px-3 py-1.5 text-xs font-medium text-[color:var(--color-one-text)] transition hover:bg-[var(--color-one-surface-soft)] cursor-pointer"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    <span>{isZh ? '听发音' : 'Listen'}</span>
                  </button>
                </div>
                <p className="mt-4 text-sm leading-6 text-[color:var(--color-one-text-muted)]">
                  {isZh ? selectedLetter.soundZh : selectedLetter.soundEn}
                </p>
                <div className="mt-4 grid grid-cols-4 gap-2">
                  {(
                    [
                      [isZh ? '独立' : 'Isolated', selectedLetter.forms.isolated],
                      [isZh ? '词首' : 'Initial', selectedLetter.forms.initial],
                      [isZh ? '词中' : 'Medial', selectedLetter.forms.medial],
                      [isZh ? '词尾' : 'Final', selectedLetter.forms.final],
                    ] as const
                  ).map(([label, form]) => (
                    <div key={label} className="rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/60 p-2.5 text-center">
                      <span className="block text-[10px] text-[color:var(--color-one-text-dim)]">{label}</span>
                      <span dir="rtl" lang="ar" style={ARABIC_FONT} className="mt-1.5 block text-2xl text-[color:var(--color-one-text)]">
                        {form}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="mt-4 flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-lg border border-[var(--i2-separator)] bg-[var(--i2-fill-secondary)] p-3.5">
                  <span dir="rtl" lang="ar" style={ARABIC_FONT} className="text-2xl text-[var(--i2-brand)]">
                    {selectedLetter.exampleArabic}
                  </span>
                  <span className="text-xs text-[color:var(--color-one-text-dim)]">{selectedLetter.exampleLatin}</span>
                  <span className="text-sm text-[color:var(--color-one-text)]">
                    {isZh ? selectedLetter.meaningZh : selectedLetter.meaningEn}
                  </span>
                  <button
                    type="button"
                    onClick={() => speak(selectedLetter.exampleArabic)}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--color-one-border)] px-2 py-0.5 text-[11px] text-[color:var(--color-one-text)] hover:bg-[var(--color-one-surface-elevated)] cursor-pointer"
                  >
                    <Volume2 className="h-3 w-3" />
                    <span>{isZh ? '读例词' : 'Read'}</span>
                  </button>
                </div>
              </section>
            </div>
          )}

          {openUnitDef.builtIn && targetLang === 'en' && (
            <div className="grid gap-5 lg:grid-cols-[0.95fr_1.05fr]">
              <section className="i2-card p-5 sm:p-6">
                <div className="grid grid-cols-5 gap-2 sm:grid-cols-7">
                  {ENGLISH_LETTERS.map((item) => {
                    const active = selectedEnLetter === item.letter;
                    return (
                      <button
                        key={item.letter}
                        type="button"
                        onClick={() => setSelectedEnLetter(item.letter)}
                        aria-pressed={active}
                        className={`flex aspect-square flex-col items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                          active
                            ? 'border-[var(--i2-border-strong)] bg-[var(--i2-brand-soft)] text-[var(--i2-brand)]'
                            : 'border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/50 text-[color:var(--color-one-text)] hover:border-[var(--color-one-border-strong)]'
                        }`}
                      >
                        <span className="text-2xl font-semibold leading-none">{item.letter}</span>
                        <span className="mt-1 text-[10px] text-[color:var(--color-one-text-dim)]">{item.name}</span>
                      </button>
                    );
                  })}
                </div>
              </section>
              <section className="i2-card p-5 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-4">
                    <span className="text-6xl font-semibold leading-none text-[color:var(--color-one-text)]">{selectedEn.letter}</span>
                    <div>
                      <p className="text-xl font-semibold text-[color:var(--color-one-text)]">{selectedEn.name}</p>
                      <p className="mt-0.5 text-xs text-[color:var(--color-one-text-dim)]">{selectedEn.soundZh}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => speak(selectedEn.name)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--color-one-border)] px-3 py-1.5 text-xs font-medium text-[color:var(--color-one-text)] transition hover:bg-[var(--color-one-surface-soft)] cursor-pointer"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    <span>{isZh ? '听发音' : 'Listen'}</span>
                  </button>
                </div>
                <div className="mt-4 flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-lg border border-[var(--i2-separator)] bg-[var(--i2-fill-secondary)] p-3.5">
                  <span className="text-2xl font-medium text-[var(--i2-brand)]">{selectedEn.example}</span>
                  <span className="text-sm text-[color:var(--color-one-text)]">{selectedEn.exampleZh}</span>
                  <button
                    type="button"
                    onClick={() => speak(selectedEn.example)}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--color-one-border)] px-2 py-0.5 text-[11px] text-[color:var(--color-one-text)] hover:bg-[var(--color-one-surface-elevated)] cursor-pointer"
                  >
                    <Volume2 className="h-3 w-3" />
                    <span>{isZh ? '读例词' : 'Read'}</span>
                  </button>
                </div>
              </section>
            </div>
          )}

          {!openUnitDef.builtIn && unitLoading && (
            <div className="i2-card flex items-center gap-2 p-6 text-sm text-[color:var(--color-one-text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>{isZh ? '正在生成这节课…' : 'Generating this lesson...'}</span>
            </div>
          )}

          {!openUnitDef.builtIn && unitError && (
            <div className="i2-card flex items-center justify-between gap-3 p-6 text-sm text-[color:var(--color-one-text)]">
              <span>{unitError}</span>
              <button
                type="button"
                onClick={() => void openUnit(openUnitDef)}
                className="shrink-0 rounded-xl border border-[var(--color-one-border)] px-3.5 py-2 text-xs font-medium transition hover:bg-[var(--color-one-surface-soft)] cursor-pointer"
              >
                {isZh ? '重试' : 'Retry'}
              </button>
            </div>
          )}

          {!openUnitDef.builtIn && unitContent && (
            <section className="i2-card p-5 sm:p-6">
              {unitContent.introZh && (
                <p className="mb-4 text-sm leading-6 text-[color:var(--color-one-text-muted)]">{unitContent.introZh}</p>
              )}
              <div className="flex flex-col divide-y divide-[var(--color-one-border)]">
                {unitContent.items.map((item, idx) => (
                  <div key={`${item.targetText}_${idx}`} className="flex items-start justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <div
                        dir="auto"
                        className="text-lg leading-[1.9] text-[color:var(--color-one-text)]"
                        style={/[\u0600-\u06FF]/.test(item.vocalizedText || item.targetText) ? ARABIC_FONT : undefined}
                      >
                        {item.vocalizedText || item.targetText}
                      </div>
                      {item.romanization && (
                        <div className="mt-0.5 text-xs text-[var(--i2-brand)]">{item.romanization}</div>
                      )}
                      <div className="mt-0.5 text-sm text-[color:var(--color-one-text-muted)]">{item.translationZh}</div>
                      {item.noteZh && (
                        <div className="mt-0.5 text-xs text-[color:var(--color-one-text-dim)]">{item.noteZh}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => speak(item.vocalizedText || item.targetText)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[var(--color-one-border)] px-2.5 py-1.5 text-xs font-medium text-[color:var(--color-one-text)] transition hover:bg-[var(--color-one-surface-soft)] cursor-pointer"
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                      <span>{isZh ? '听读' : 'Listen'}</span>
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {catalogError && <p className="text-sm text-[var(--i2-warning)]">{catalogError}</p>}
          {units.length === 0 && !catalogError && (
            <div className="flex items-center gap-2 text-sm text-[color:var(--color-one-text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>{isZh ? '加载中…' : 'Loading...'}</span>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            {units.map((unit, idx) => (
              <button
                key={unit.id}
                type="button"
                onClick={() => void openUnit(unit)}
                className="i2-card flex items-center gap-3 p-4 text-left transition hover:border-[var(--i2-brand)] cursor-pointer"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--i2-border-strong)] bg-[var(--i2-brand-soft)] text-sm font-semibold tabular-nums text-[var(--i2-brand)]">
                  {idx + 1}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-[color:var(--color-one-text)]">{unit.titleZh}</span>
                  <span className="mt-0.5 block text-xs text-[color:var(--color-one-text-dim)]">
                    {unit.builtIn
                      ? isZh
                        ? '点读出声'
                        : 'Tap to hear'
                      : isZh
                        ? 'AI 基础课'
                        : 'AI lesson'}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
