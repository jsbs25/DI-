import React, { useState } from 'react';
import { BookmarkPlus, Volume2 } from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { speakExpressively } from '../../utils/expressiveSpeech.ts';
import { oneToast } from '../ui/interactions.tsx';
import { addCardToGlobalSrsDeck } from './SmartSrsFlashcards.tsx';
import {
  ARABIC_ROOT_FAMILIES,
  ENGLISH_ROOT_GROUPS,
  MSA_DIALECT_PAIRS,
  applyTashkeelMode,
  type TashkeelMode,
} from './arabicMorphology.ts';

export interface RootMorphologyStudioProps {
  lang: Language;
  targetLang: 'ar' | 'en';
  onSavedToSrs?: () => void;
}

export const RootMorphologyStudio: React.FC<RootMorphologyStudioProps> = ({
  lang,
  targetLang,
  onSavedToSrs,
}) => {
  const isZh = lang === 'zh';
  const [selectedArRootId, setSelectedArRootId] = useState(ARABIC_ROOT_FAMILIES[0].id);
  const [selectedEnRootId, setSelectedEnRootId] = useState(ENGLISH_ROOT_GROUPS[0].id);
  const [tashkeelMode, setTashkeelMode] = useState<TashkeelMode>('full');
  const [subView, setSubView] = useState<'roots' | 'dialects'>('roots');

  if (targetLang === 'en') {
    const activeEn = ENGLISH_ROOT_GROUPS.find((r) => r.id === selectedEnRootId) || ENGLISH_ROOT_GROUPS[0];
    return (
      <div className="space-y-5">
        <div className="pa-surface rounded-xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-one-border)] pb-3.5">
            <div>
              <div className="text-[11px] text-[color:var(--color-one-text-dim)]">
                {isZh ? '英语词源家族 · 成串记忆' : 'English Etymology Families'}
              </div>
              <h2 className="mt-0.5 text-base font-semibold text-[color:var(--color-one-text)]">
                {isZh ? '核心词根族谱' : 'Core Root Families'}
              </h2>
            </div>
            <div className="flex flex-wrap gap-2">
              {ENGLISH_ROOT_GROUPS.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setSelectedEnRootId(g.id)}
                  className={`min-h-[36px] rounded-lg border px-3 text-xs font-mono cursor-pointer ${
                    activeEn.id === g.id
                      ? 'border-[var(--i2-brand)] bg-[var(--i2-brand)] text-[var(--i2-on-brand)]'
                      : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)]'
                  }`}
                >
                  {g.root}
                </button>
              ))}
            </div>
          </div>

          <div className="pt-4 text-xs text-[color:var(--color-one-text-muted)]">
            {activeEn.origin} · {isZh ? activeEn.meaningZh : activeEn.meaningEn}
          </div>

          <div className="mt-4 divide-y divide-[var(--color-one-border)]">
            {activeEn.words.map((w) => (
              <div key={w.word} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3.5">
                <div className="min-w-0">
                  <div className="flex items-baseline gap-2.5">
                    <span className="text-base font-semibold text-[color:var(--color-one-text)]">{w.word}</span>
                    <span className="font-mono text-xs text-[color:var(--color-one-text-dim)]">{w.phonetic}</span>
                    <span className="text-xs text-[color:var(--color-one-text-muted)]">{w.meaningZh}</span>
                  </div>
                  <p className="mt-1 text-xs text-[color:var(--color-one-text-dim)]">{w.example}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void speakExpressively({ text: w.word, lang: 'en-US', module: 'language', emotion: 'warm_tutor' })}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--color-one-border)] px-2.5 text-xs cursor-pointer"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    <span>{isZh ? '发音' : 'Play'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      addCardToGlobalSrsDeck({
                        front: w.word,
                        phonetic: w.phonetic,
                        back: `${w.meaningZh}（词根 ${activeEn.root}）`,
                        example: w.example,
                        lang: 'en',
                        source: 'custom',
                      });
                      onSavedToSrs?.();
                      oneToast(isZh ? `已加入 FSRS：${w.word}` : `Saved ${w.word}`);
                    }}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--color-one-border)] px-2.5 text-xs hover:border-[var(--i2-brand)] cursor-pointer"
                  >
                    <BookmarkPlus className="h-3.5 w-3.5" />
                    <span>{isZh ? '入卡' : 'Save'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const activeRoot = ARABIC_ROOT_FAMILIES.find((r) => r.id === selectedArRootId) || ARABIC_ROOT_FAMILIES[0];

  return (
    <div className="space-y-5">
      {/* Sub-mode switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-one-border)] pb-3">
        <div className="flex items-center gap-5 text-xs">
          <button
            type="button"
            onClick={() => setSubView('roots')}
            className={`min-h-[36px] border-b-2 pb-1 cursor-pointer ${
              subView === 'roots'
                ? 'border-[var(--i2-brand)] font-semibold text-[color:var(--color-one-text)]'
                : 'border-transparent text-[color:var(--color-one-text-muted)]'
            }`}
          >
            {isZh ? '三字母词根族谱与动词变位' : 'Triliteral Roots & Conjugation'}
          </button>
          <button
            type="button"
            onClick={() => setSubView('dialects')}
            className={`min-h-[36px] border-b-2 pb-1 cursor-pointer ${
              subView === 'dialects'
                ? 'border-[var(--i2-brand)] font-semibold text-[color:var(--color-one-text)]'
                : 'border-transparent text-[color:var(--color-one-text-muted)]'
            }`}
          >
            {isZh ? '标准语 MSA ↔ 埃及 / 黎凡特口语' : 'MSA ↔ Egyptian / Levantine'}
          </button>
        </div>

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
              className={`min-h-[28px] px-2.5 rounded-md cursor-pointer ${
                tashkeelMode === opt.id
                  ? 'bg-[var(--i2-brand)] text-[var(--i2-on-brand)] font-medium'
                  : 'text-[color:var(--color-one-text-muted)]'
              }`}
            >
              {isZh ? opt.zh : opt.en}
            </button>
          ))}
        </div>
      </div>

      {subView === 'roots' ? (
        <div className="space-y-5">
          {/* Root Selector */}
          <div className="flex flex-wrap gap-2">
            {ARABIC_ROOT_FAMILIES.map((fam) => (
              <button
                key={fam.id}
                type="button"
                onClick={() => setSelectedArRootId(fam.id)}
                className={`flex min-h-[44px] items-center gap-2 rounded-xl border px-3.5 text-xs transition cursor-pointer ${
                  activeRoot.id === fam.id
                    ? 'border-[var(--i2-brand)] bg-[var(--i2-brand)]/10 text-[color:var(--color-one-text)]'
                    : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)]'
                }`}
              >
                <span dir="rtl" className="text-base font-semibold" style={{ fontFamily: "'Amiri', serif" }}>
                  {fam.root}
                </span>
                <span>·</span>
                <span>{isZh ? fam.coreMeaningZh.split('、')[0] : fam.coreMeaningEn}</span>
              </button>
            ))}
          </div>

          {/* Derivatives Grid */}
          <div className="pa-surface rounded-xl">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--color-one-border)] px-5 py-3.5">
              <div className="flex items-baseline gap-3">
                <span dir="rtl" className="text-2xl font-semibold text-[var(--i2-brand)]" style={{ fontFamily: "'Amiri', serif" }}>
                  {activeRoot.root}
                </span>
                <span className="text-xs text-[color:var(--color-one-text-muted)]">
                  {isZh ? activeRoot.coreMeaningZh : activeRoot.coreMeaningEn}
                </span>
              </div>
              <span className="font-mono text-xs tabular-nums text-[color:var(--color-one-text-dim)]">
                {activeRoot.derivatives.length} {isZh ? '个高频派生词' : 'derived forms'}
              </span>
            </div>

            <div className="divide-y divide-[var(--color-one-border)]">
              {activeRoot.derivatives.map((d) => (
                <div key={d.translit} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-3.5">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <span dir="rtl" className="text-xl font-semibold text-[color:var(--color-one-text)]" style={{ fontFamily: "'Amiri', 'Noto Naskh Arabic', serif" }}>
                        {applyTashkeelMode(d.word, tashkeelMode)}
                      </span>
                      <span className="font-mono text-xs text-[color:var(--color-one-text-dim)]">{d.translit}</span>
                      <span className="text-xs text-[color:var(--color-one-text-muted)]">
                        {isZh ? d.posZh : d.posEn} · {d.pattern}
                      </span>
                      <span className="text-xs font-medium text-[color:var(--color-one-text)]">
                        {isZh ? d.meaningZh : d.meaningEn}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-baseline gap-x-3 text-xs text-[color:var(--color-one-text-dim)]">
                      <span dir="rtl" className="text-[15px]" style={{ fontFamily: "'Amiri', serif" }}>
                        {applyTashkeelMode(d.exampleAr, tashkeelMode)}
                      </span>
                      <span>{d.exampleZh}</span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void speakExpressively({ text: d.word, lang: 'ar-SA', module: 'language', emotion: 'warm_tutor' })}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--color-one-border)] px-2.5 text-xs cursor-pointer"
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                      <span>{isZh ? '读音' : 'Play'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        addCardToGlobalSrsDeck({
                          front: d.word,
                          phonetic: `${d.translit} · 词根 ${activeRoot.root}`,
                          back: `${d.meaningZh}（${d.pattern}）`,
                          example: `${d.exampleAr} — ${d.exampleZh}`,
                          lang: 'ar',
                          source: 'custom',
                        });
                        onSavedToSrs?.();
                        oneToast(isZh ? `已加入 FSRS：${d.unvocalized}` : `Saved ${d.unvocalized}`);
                      }}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--color-one-border)] px-2.5 text-xs hover:border-[var(--i2-brand)] cursor-pointer"
                    >
                      <BookmarkPlus className="h-3.5 w-3.5" />
                      <span>{isZh ? '入卡' : 'Save'}</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Conjugation Matrix */}
          <div className="pa-surface rounded-xl overflow-x-auto">
            <div className="border-b border-[var(--color-one-border)] px-5 py-3 text-xs font-semibold">
              {isZh ? `动词高频变位表（过去式 / 现在式） · ${activeRoot.root}` : `Verb Conjugation · ${activeRoot.root}`}
            </div>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--color-one-border)] text-left text-[11px] text-[color:var(--color-one-text-dim)]">
                  <th className="px-5 py-2.5 font-normal">{isZh ? '人称' : 'Pronoun'}</th>
                  <th className="px-5 py-2.5 font-normal">{isZh ? '过去式' : 'Past'}</th>
                  <th className="px-5 py-2.5 font-normal">{isZh ? '现在式' : 'Present'}</th>
                  <th className="px-5 py-2.5 font-normal">{isZh ? '转写' : 'Transliteration'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-one-border)]">
                {activeRoot.conjugations.map((c) => (
                  <tr key={c.pronounAr} className="h-10">
                    <td className="px-5">
                      <span dir="rtl" className="text-base font-medium me-2" style={{ fontFamily: "'Amiri', serif" }}>
                        {applyTashkeelMode(c.pronounAr, tashkeelMode)}
                      </span>
                      <span className="text-[color:var(--color-one-text-dim)]">{c.pronounZh}</span>
                    </td>
                    <td dir="rtl" className="px-5 text-lg" style={{ fontFamily: "'Amiri', serif" }}>
                      {applyTashkeelMode(c.past, tashkeelMode)}
                    </td>
                    <td dir="rtl" className="px-5 text-lg" style={{ fontFamily: "'Amiri', serif" }}>
                      {applyTashkeelMode(c.present, tashkeelMode)}
                    </td>
                    <td className="px-5 font-mono text-[color:var(--color-one-text-muted)]">{c.translitPresent}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="pa-surface rounded-xl overflow-x-auto">
          <div className="border-b border-[var(--color-one-border)] px-5 py-3 text-xs text-[color:var(--color-one-text-muted)]">
            {isZh
              ? '打破“学了标准语听不懂街边话”的鸿沟：同一句意对照标准语（MSA）、埃及口语与黎凡特口语。'
              : 'Bridge Arabic diglossia: compare the same daily intent across MSA, Egyptian, and Levantine Arabic.'}
          </div>
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[var(--color-one-border)] text-left text-[11px] text-[color:var(--color-one-text-dim)]">
                <th className="px-4 py-2.5 font-normal">{isZh ? '表达意图' : 'Intent'}</th>
                <th className="px-4 py-2.5 font-normal">{isZh ? '标准语 MSA' : 'MSA'}</th>
                <th className="px-4 py-2.5 font-normal">{isZh ? '埃及口语' : 'Egyptian'}</th>
                <th className="px-4 py-2.5 font-normal">{isZh ? '黎凡特口语' : 'Levantine'}</th>
                <th className="px-4 py-2.5 font-normal text-right">{isZh ? '操作' : 'Action'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-one-border)]">
              {MSA_DIALECT_PAIRS.map((row) => (
                <tr key={row.id} className="align-top">
                  <td className="px-4 py-3 font-medium text-[color:var(--color-one-text)] whitespace-nowrap">
                    {isZh ? row.intentZh : row.intentEn}
                  </td>
                  <td className="px-4 py-3">
                    <div dir="rtl" className="text-lg" style={{ fontFamily: "'Amiri', serif" }}>
                      {applyTashkeelMode(row.msa, tashkeelMode)}
                    </div>
                    <div className="font-mono text-[11px] text-[color:var(--color-one-text-dim)]">{row.msaTranslit}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div dir="rtl" className="text-lg" style={{ fontFamily: "'Amiri', serif" }}>
                      {applyTashkeelMode(row.egyptian, tashkeelMode)}
                    </div>
                    <div className="font-mono text-[11px] text-[color:var(--color-one-text-dim)]">{row.egyptianTranslit}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div dir="rtl" className="text-lg" style={{ fontFamily: "'Amiri', serif" }}>
                      {applyTashkeelMode(row.levantine, tashkeelMode)}
                    </div>
                    <div className="font-mono text-[11px] text-[color:var(--color-one-text-dim)]">{row.levantineTranslit}</div>
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => {
                        addCardToGlobalSrsDeck({
                          front: `${row.msa} / ${row.egyptian}`,
                          phonetic: `MSA: ${row.msaTranslit} | EG: ${row.egyptianTranslit} | LB: ${row.levantineTranslit}`,
                          back: `${row.intentZh}（黎凡特：${row.levantine}）`,
                          lang: 'ar',
                          source: 'custom',
                        });
                        onSavedToSrs?.();
                        oneToast(isZh ? '已将三体对照存入 FSRS' : 'Saved dialect pair to FSRS');
                      }}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--color-one-border)] px-2.5 text-[11px] hover:border-[var(--i2-brand)] cursor-pointer"
                    >
                      <BookmarkPlus className="h-3.5 w-3.5" />
                      <span>{isZh ? '入卡' : 'Save'}</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
