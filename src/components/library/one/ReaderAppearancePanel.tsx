import React, { useMemo } from 'react';
import {
  AlignJustify,
  AlignLeft,
  Bold,
  BookOpen,
  Columns2,
  Play,
  RotateCcw,
  Rows3,
  Square,
  WifiOff,
  X,
} from 'lucide-react';
import {
  DEFAULT_READER_PREFS,
  READER_BG_PRESETS,
  READER_FONT_FAMILIES,
  READER_FONT_GROUPS,
  type ReaderBgPresetId,
  type ReaderFontFamilyId,
  type ReaderFontGroupId,
  type ReaderMarginMode,
  type ReaderPreferences,
  type ReaderWidthMode,
} from '../../../utils/readerPreferences.ts';
import type { LibraryLocale } from './libraryTypes.ts';
import { ElasticSlider } from '../../ui/interactions.tsx';

export interface ReaderAppearancePanelProps {
  open: boolean;
  locale: LibraryLocale;
  prefs: ReaderPreferences;
  isArabicBook: boolean;
  isChineseBook: boolean;
  glassSurfaceBg: string;
  glassBorder: string;
  inkColor: string;
  mutedColor: string;
  isDark: boolean;
  uiRtl: boolean;
  /** Optional anchored position override; defaults to bottom-right near the Aa button. */
  className?: string;
  onUpdate: (patch: Partial<ReaderPreferences>) => void;
  onClose: () => void;
  /** Optional TTS speed & offline cache slot (used by reflowable OneBookReader) */
  ttsRate?: number;
  onTtsRateChange?: (rate: number) => void;
  offlineCached?: boolean;
  onSaveOfflineNow?: () => void;
}

const PRESET_ORDER: Array<Exclude<ReaderBgPresetId, 'custom' | 'night'>> = [
  'white',
  'warm',
  'cream',
  'dark',
  'black',
];

export const ReaderAppearancePanel: React.FC<ReaderAppearancePanelProps> = ({
  open,
  locale,
  prefs,
  isArabicBook,
  isChineseBook,
  glassSurfaceBg,
  glassBorder,
  inkColor,
  mutedColor,
  uiRtl,
  className,
  onUpdate,
  onClose,
  ttsRate,
  onTtsRateChange,
  offlineCached,
  onSaveOfflineNow,
}) => {
  // Prioritize the book's native script group right below Original & System
  const orderedGroups = useMemo(() => {
    const groups = [...READER_FONT_GROUPS];
    const rank = (id: ReaderFontGroupId): number => {
      if (id === 'original') return 0;
      if (isArabicBook && id === 'ar') return 1;
      if (isChineseBook && id === 'zh') return 1;
      if (!isArabicBook && !isChineseBook && id === 'en') return 1;
      if (id === 'zh') return 2;
      if (id === 'ar') return 3;
      if (id === 'en') return 4;
      return 5; // a11y
    };
    return groups.sort((a, b) => rank(a.id) - rank(b.id));
  }, [isArabicBook, isChineseBook]);

  if (!open) return null;

  const layoutMode =
    prefs.layoutMode === 'scroll'
      ? 'scroll'
      : prefs.layoutMode === 'spread'
        ? 'spread'
        : 'single';

  return (
    <div
      dir={uiRtl ? 'rtl' : 'ltr'}
      onClick={(e) => e.stopPropagation()}
      className={
        className ||
        `fixed bottom-[max(68px,calc(var(--one-safe-bottom)+58px))] ${
          uiRtl ? 'left-3.5 sm:left-6' : 'right-3.5 sm:right-6'
        } z-[140] w-[356px] max-w-[calc(100vw-28px)] max-h-[78dvh] overflow-y-auto overscroll-contain rounded-[24px] p-4 shadow-[0_24px_64px_rgba(0,0,0,0.26)] border backdrop-blur-2xl space-y-4`
      }
      style={{
        backgroundColor: glassSurfaceBg,
        borderColor: glassBorder,
        color: inkColor,
      }}
    >
      {/* Panel Header */}
      <div className="flex items-center justify-between gap-2 pb-2 border-b" style={{ borderColor: glassBorder }}>
        <span className="text-[13.5px] font-semibold tracking-tight">
          {locale === 'en' ? 'Themes & Typography' : locale === 'ar' ? 'المظهر والخط والصفحة' : '主题与苹果级排版'}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onUpdate({ ...DEFAULT_READER_PREFS })}
            title={locale === 'en' ? 'Reset typography' : locale === 'ar' ? 'إعادة ضبط' : '恢复默认排版'}
            className="min-h-[36px] px-2 rounded-lg text-[11.5px] inline-flex items-center gap-1 opacity-70 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/10"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {locale === 'en' ? 'Reset' : locale === 'ar' ? 'ضبط' : '重置'}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close appearance"
            className="w-9 h-9 rounded-full flex items-center justify-center opacity-75 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 1. Background Theme Presets */}
      <div className="grid grid-cols-5 gap-1.5">
        {PRESET_ORDER.map((id) => {
          const p = READER_BG_PRESETS[id];
          const active = prefs.bgPreset === id || (id === 'dark' && prefs.bgPreset === 'night');
          return (
            <button
              key={id}
              type="button"
              onClick={() => onUpdate({ bgPreset: id })}
              className={`min-h-[44px] py-1.5 px-1 rounded-xl text-[11px] font-medium border flex flex-col items-center justify-center gap-0.5 transition-all whitespace-nowrap ${
                active ? 'ring-2 ring-[#9B5B2E] border-[#9B5B2E]' : ''
              }`}
              style={{
                backgroundColor: p.paper,
                color: p.ink,
                borderColor: active ? '#9B5B2E' : 'rgba(128,120,110,0.28)',
              }}
            >
              <span className="text-[13px] font-serif leading-none">Aa</span>
              <span className="text-[10px] opacity-80 leading-tight">{p.label}</span>
            </button>
          );
        })}
      </div>

      {/* 2. Page Arrangement: Single / Two-Page Spread / Continuous Scroll */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[12px]">
          <span style={{ color: mutedColor }}>
            {locale === 'en' ? 'Page Layout' : locale === 'ar' ? 'تخطيط الصفحة' : '页面排列'}
          </span>
          {!isArabicBook && (
            <div className="inline-flex rounded-lg border overflow-hidden" style={{ borderColor: glassBorder }}>
              {(
                [
                  { id: 'horizontal' as const, zh: '横排', en: 'Horiz', ar: 'أفقي' },
                  { id: 'vertical' as const, zh: '竖排古籍', en: 'Vert', ar: 'عمودي' },
                ] as const
              ).map((wm) => {
                const active = (prefs.writingMode || 'horizontal') === wm.id;
                return (
                  <button
                    key={wm.id}
                    type="button"
                    onClick={() => onUpdate({ writingMode: wm.id })}
                    className={`px-2 py-1 text-[11px] whitespace-nowrap transition-colors ${
                      active ? 'bg-[#9B5B2E] text-white font-medium' : 'opacity-75 hover:opacity-100'
                    }`}
                  >
                    {wm[locale]}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <div className="grid grid-cols-3 rounded-xl overflow-hidden border" style={{ borderColor: glassBorder }}>
          {(
            [
              { id: 'single' as const, icon: Square, zh: '单页翻阅', en: 'Single', ar: 'صفحة' },
              { id: 'spread' as const, icon: Columns2, zh: '双页对开', en: 'Spread', ar: 'صفحتان' },
              { id: 'scroll' as const, icon: Rows3, zh: '连续滚动', en: 'Scroll', ar: 'تمرير' },
            ] as const
          ).map((mode) => {
            const Icon = mode.icon;
            const active = layoutMode === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                onClick={() => onUpdate({ layoutMode: mode.id })}
                className={`min-h-[42px] px-2 py-1.5 text-[11.5px] inline-flex items-center justify-center gap-1 whitespace-nowrap transition-colors ${
                  active ? 'bg-[#9B5B2E] text-white font-medium' : 'hover:bg-black/5 dark:hover:bg-white/5'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{mode[locale]}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Size Stepper & Bold Text Switch */}
      <div className="flex items-center justify-between gap-2 text-[12.5px]">
        <div className="flex items-center gap-2">
          <span style={{ color: mutedColor }}>
            {locale === 'en' ? 'Size' : locale === 'ar' ? 'الحجم' : '字号'}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onUpdate({ fontSize: Math.max(14, prefs.fontSize - 1) })}
              className="w-9 h-9 rounded-lg border flex items-center justify-center text-[13px] font-medium hover:bg-black/5 dark:hover:bg-white/5"
              style={{ borderColor: glassBorder }}
            >
              A-
            </button>
            <span className="w-8 text-center tabular-nums text-[12.5px] font-medium">
              {prefs.fontSize}
            </span>
            <button
              type="button"
              onClick={() => onUpdate({ fontSize: Math.min(36, prefs.fontSize + 1) })}
              className="w-9 h-9 rounded-lg border flex items-center justify-center text-[14px] font-medium hover:bg-black/5 dark:hover:bg-white/5"
              style={{ borderColor: glassBorder }}
            >
              A+
            </button>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onUpdate({ boldText: !prefs.boldText })}
          className={`min-h-[38px] px-3 rounded-lg border inline-flex items-center gap-1 text-[12px] whitespace-nowrap transition-colors ${
            prefs.boldText
              ? 'border-[#9B5B2E] bg-[#9B5B2E] text-white font-semibold'
              : 'hover:bg-black/5 dark:hover:bg-white/5'
          }`}
          style={prefs.boldText ? undefined : { borderColor: glassBorder }}
        >
          <Bold className="w-3.5 h-3.5" />
          <span>{locale === 'en' ? 'Bold' : locale === 'ar' ? 'عريض' : '加粗正文'}</span>
        </button>
      </div>

      {/* 4. Apple-Style 5-Group Categorized Fonts */}
      <div className="space-y-2.5 pt-1 border-t" style={{ borderColor: glassBorder }}>
        <div className="flex items-center justify-between text-[11.5px]" style={{ color: mutedColor }}>
          <span>
            {locale === 'en' ? 'Fonts by Script' : locale === 'ar' ? 'الخطوط حسب اللغة' : '字体分类（原版 / 中 / 阿 / 西 / 易读）'}
          </span>
        </div>
        {orderedGroups.map((group) => {
          const fonts = READER_FONT_FAMILIES.filter((f) => f.script === group.id);
          if (fonts.length === 0) return null;
          return (
            <div key={group.id}>
              <div className="mb-1 text-[11px] font-medium flex items-center justify-between" style={{ color: mutedColor }}>
                <span>{group[locale]}</span>
                {((isArabicBook && group.id === 'ar') || (isChineseBook && group.id === 'zh')) && (
                  <span className="text-[10.5px] text-[#9B5B2E]">
                    {locale === 'en' ? 'Book Script' : locale === 'ar' ? 'لغة الكتاب' : '本书适用'}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {fonts.map((f) => {
                  const active = prefs.fontFamily === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => onUpdate({ fontFamily: f.id as ReaderFontFamilyId })}
                      className={`min-h-[38px] flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-[11.5px] transition-colors ${
                        active
                          ? 'border-[#9B5B2E] bg-[#9B5B2E]/15 text-[#9B5B2E] font-semibold'
                          : 'hover:bg-black/5 dark:hover:bg-white/5'
                      }`}
                      style={active ? undefined : { borderColor: glassBorder }}
                    >
                      <span className="truncate text-[11px]">{f.label}</span>
                      <span
                        dir={group.id === 'ar' ? 'rtl' : 'ltr'}
                        lang={group.id === 'ar' ? 'ar' : undefined}
                        className="shrink-0 text-[13px] leading-none"
                        style={f.css ? { fontFamily: f.css } : undefined}
                      >
                        {f.sample}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* 5. Fine Typography Spacing Sliders (Line, Character, Word, Paragraph) */}
      <div className="space-y-2.5 pt-2 border-t text-[12px]" style={{ borderColor: glassBorder }}>
        {/* Line Spacing */}
        <div className="flex items-center justify-between gap-3">
          <span className="shrink-0" style={{ color: mutedColor }}>
            {locale === 'en' ? 'Line Space' : locale === 'ar' ? 'تباعد الأسطر' : '行距'}
          </span>
          <div className="flex items-center gap-2 flex-1 justify-end">
            <ElasticSlider
              min={1.35}
              max={2.4}
              step={0.05}
              value={prefs.lineHeight}
              onChange={(e) => onUpdate({ lineHeight: Number(e.target.value) })}
              className="w-32"
            />
            <span className="w-9 text-end tabular-nums text-[11.5px]">{prefs.lineHeight.toFixed(2)}</span>
          </div>
        </div>

        {/* Character Spacing */}
        <div className="flex items-center justify-between gap-3">
          <span className="shrink-0" style={{ color: mutedColor }}>
            {locale === 'en' ? 'Char Space' : locale === 'ar' ? 'تباعد الحروف' : '字距'}
          </span>
          {isArabicBook ? (
            <span className="text-[11px] opacity-65">
              {locale === 'en' ? 'Locked 0 (Arabic script)' : locale === 'ar' ? 'مثبّت 0 لحماية وصل الحروف' : '阿语连写自动锁 0'}
            </span>
          ) : (
            <div className="flex items-center gap-2 flex-1 justify-end">
              <ElasticSlider
                min={-0.02}
                max={0.14}
                step={0.01}
                value={prefs.letterSpacing}
                onChange={(e) => onUpdate({ letterSpacing: Number(e.target.value) })}
                className="w-32"
              />
              <span className="w-9 text-end tabular-nums text-[11.5px]">
                {prefs.letterSpacing >= 0 ? `+${prefs.letterSpacing.toFixed(2)}` : prefs.letterSpacing.toFixed(2)}
              </span>
            </div>
          )}
        </div>

        {/* Word Spacing */}
        <div className="flex items-center justify-between gap-3">
          <span className="shrink-0" style={{ color: mutedColor }}>
            {locale === 'en' ? 'Word Space' : locale === 'ar' ? 'تباعد الكلمات' : '词距'}
          </span>
          <div className="flex items-center gap-2 flex-1 justify-end">
            <ElasticSlider
              min={-0.05}
              max={0.35}
              step={0.02}
              value={prefs.wordSpacing || 0}
              onChange={(e) => onUpdate({ wordSpacing: Number(e.target.value) })}
              className="w-32"
            />
            <span className="w-9 text-end tabular-nums text-[11.5px]">
              {(prefs.wordSpacing || 0) >= 0 ? `+${(prefs.wordSpacing || 0).toFixed(2)}` : (prefs.wordSpacing || 0).toFixed(2)}
            </span>
          </div>
        </div>

        {/* Paragraph Spacing */}
        <div className="flex items-center justify-between gap-3">
          <span className="shrink-0" style={{ color: mutedColor }}>
            {locale === 'en' ? 'Para Space' : locale === 'ar' ? 'تباعد الفقرات' : '段距'}
          </span>
          <div className="flex items-center gap-2 flex-1 justify-end">
            <ElasticSlider
              min={0.4}
              max={2.2}
              step={0.1}
              value={prefs.paragraphSpacing}
              onChange={(e) => onUpdate({ paragraphSpacing: Number(e.target.value) })}
              className="w-32"
            />
            <span className="w-9 text-end tabular-nums text-[11.5px]">{prefs.paragraphSpacing.toFixed(1)}</span>
          </div>
        </div>
      </div>

      {/* 6. Margins, Column Width, Alignment & Hyphenation */}
      <div className="space-y-2 pt-2 border-t text-[12px]" style={{ borderColor: glassBorder }}>
        {/* Margins */}
        <div className="flex items-center justify-between gap-2">
          <span style={{ color: mutedColor }}>{locale === 'en' ? 'Margins' : locale === 'ar' ? 'الهوامش' : '页边距'}</span>
          <div className="flex gap-1">
            {(
              [
                { id: 'compact' as ReaderMarginMode, zh: '窄', en: 'Narrow', ar: 'ضيق' },
                { id: 'standard' as ReaderMarginMode, zh: '适中', en: 'Medium', ar: 'متوسط' },
                { id: 'generous' as ReaderMarginMode, zh: '宽', en: 'Wide', ar: 'واسع' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => onUpdate({ marginMode: m.id })}
                className={`min-h-[34px] px-2.5 py-1 rounded-lg text-[11.5px] border whitespace-nowrap ${
                  prefs.marginMode === m.id ? 'border-[#9B5B2E] bg-[#9B5B2E]/15 text-[#9B5B2E] font-medium' : ''
                }`}
                style={prefs.marginMode === m.id ? undefined : { borderColor: glassBorder }}
              >
                {m[locale]}
              </button>
            ))}
          </div>
        </div>

        {/* Text Width */}
        <div className="flex items-center justify-between gap-2">
          <span style={{ color: mutedColor }}>{locale === 'en' ? 'Width' : locale === 'ar' ? 'عرض النص' : '版心宽'}</span>
          <div className="flex gap-1">
            {(
              [
                { id: 'narrow' as ReaderWidthMode, zh: '紧凑', en: 'Compact', ar: 'ضيق' },
                { id: 'standard' as ReaderWidthMode, zh: '标准', en: 'Standard', ar: 'قياسي' },
                { id: 'wide' as ReaderWidthMode, zh: '舒展', en: 'Full', ar: 'كامل' },
              ] as const
            ).map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => onUpdate({ widthMode: w.id })}
                className={`min-h-[34px] px-2.5 py-1 rounded-lg text-[11.5px] border whitespace-nowrap ${
                  prefs.widthMode === w.id ? 'border-[#9B5B2E] bg-[#9B5B2E]/15 text-[#9B5B2E] font-medium' : ''
                }`}
                style={prefs.widthMode === w.id ? undefined : { borderColor: glassBorder }}
              >
                {w[locale]}
              </button>
            ))}
          </div>
        </div>

        {/* Justification & Hyphenation */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex rounded-lg border overflow-hidden" style={{ borderColor: glassBorder }}>
            <button
              type="button"
              onClick={() => onUpdate({ align: 'justify' })}
              className={`min-h-[34px] px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 whitespace-nowrap ${
                prefs.align === 'justify' ? 'bg-[#9B5B2E] text-white font-medium' : 'opacity-75'
              }`}
            >
              <AlignJustify className="w-3.5 h-3.5" />
              <span>{locale === 'en' ? 'Justify' : locale === 'ar' ? 'ضبط' : '两端对齐'}</span>
            </button>
            <button
              type="button"
              onClick={() => onUpdate({ align: 'left' })}
              className={`min-h-[34px] px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 whitespace-nowrap ${
                prefs.align === 'left' ? 'bg-[#9B5B2E] text-white font-medium' : 'opacity-75'
              }`}
            >
              <AlignLeft className="w-3.5 h-3.5" />
              <span>{locale === 'en' ? 'Natural' : locale === 'ar' ? 'محاذاة طبيعية' : '自然齐头'}</span>
            </button>
          </div>
          {!isArabicBook && !isChineseBook && (
            <button
              type="button"
              onClick={() => onUpdate({ hyphenation: !prefs.hyphenation })}
              className={`min-h-[34px] px-2.5 py-1 rounded-lg border text-[11.5px] whitespace-nowrap inline-flex items-center gap-1 ${
                prefs.hyphenation ? 'border-[#9B5B2E] bg-[#9B5B2E]/15 text-[#9B5B2E] font-medium' : 'opacity-70'
              }`}
              style={prefs.hyphenation ? undefined : { borderColor: glassBorder }}
            >
              <BookOpen className="w-3 h-3" />
              <span>{locale === 'en' ? 'Hyphenate' : locale === 'ar' ? 'وصل تلقائي' : '西文断词'}</span>
            </button>
          )}
        </div>
      </div>

      {/* 7. Optional TTS Speed + Offline Cache Footer */}
      {(onTtsRateChange || onSaveOfflineNow) && (
        <div className="pt-2 border-t flex items-center justify-between gap-2 text-[12px]" style={{ borderColor: glassBorder }}>
          {onTtsRateChange ? (
            <div className="flex items-center gap-1.5">
              <Play className="w-3.5 h-3.5 opacity-60" />
              {([0.8, 1.0, 1.25, 1.5] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => onTtsRateChange(r)}
                  className={`px-1.5 py-0.5 rounded text-[11px] tabular-nums ${
                    ttsRate === r ? 'bg-[#9B5B2E] text-white font-medium' : 'opacity-65'
                  }`}
                >
                  {r}x
                </button>
              ))}
            </div>
          ) : (
            <span />
          )}
          {onSaveOfflineNow && (
            <button
              type="button"
              onClick={onSaveOfflineNow}
              className="inline-flex items-center gap-1 text-[11.5px] opacity-80 hover:opacity-100 whitespace-nowrap"
            >
              <WifiOff className="w-3.5 h-3.5" />
              {offlineCached
                ? locale === 'en'
                  ? 'Offline Ready'
                  : locale === 'ar'
                    ? 'متاح محلياً'
                    : '已离线缓存'
                : locale === 'en'
                  ? 'Cache'
                  : locale === 'ar'
                    ? 'حفظ'
                    : '缓存本书'}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
