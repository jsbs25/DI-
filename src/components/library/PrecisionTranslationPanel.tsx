import React, { useState } from 'react';
import { BookOpenCheck, Columns2, Copy, Check, Loader2, RefreshCw, X } from 'lucide-react';

export type PrecisionTargetLang = 'zh' | 'en' | 'ar';

export interface PrecisionTranslatedSegment {
  index: number;
  original: string;
  translation: string;
}

export interface PrecisionGlossaryEntry {
  term: string;
  translation: string;
  note?: string;
}

export interface PrecisionPageTranslationState {
  loading: boolean;
  error?: string;
  cached?: boolean;
  pageNumber?: number;
  targetLang: PrecisionTargetLang;
  sourceLanguage?: string;
  segments: PrecisionTranslatedSegment[];
  glossary: PrecisionGlossaryEntry[];
  fullTranslation?: string;
}

interface PrecisionTranslationPanelProps {
  title: string;
  pageLabel: string;
  state: PrecisionPageTranslationState | null;
  targetLang: PrecisionTargetLang;
  onChangeTargetLang: (lang: PrecisionTargetLang) => void;
  onRetry: () => void;
  onClose: () => void;
  isZh: boolean;
  palette: {
    bg: string;
    paper: string;
    surface: string;
    ink: string;
    muted: string;
    border: string;
    isDark: boolean;
  };
  fontSize?: number;
}

const TARGET_LANG_OPTIONS: Array<{ id: PrecisionTargetLang; label: string }> = [
  { id: 'zh', label: '中文' },
  { id: 'en', label: 'EN' },
  { id: 'ar', label: 'العربية' },
];

export const PrecisionTranslationPanel: React.FC<PrecisionTranslationPanelProps> = ({
  title,
  pageLabel,
  state,
  targetLang,
  onChangeTargetLang,
  onRetry,
  onClose,
  isZh,
  palette,
  fontSize = 15,
}) => {
  const [viewStyle, setViewStyle] = useState<'aligned' | 'pure'>('aligned');
  const [copied, setCopied] = useState(false);

  const isTargetRtl = targetLang === 'ar';
  const hasOriginals = Boolean(state?.segments?.some((s) => s.original && s.original.trim().length > 0));
  const showAligned = viewStyle === 'aligned' && hasOriginals;

  const handleCopyAll = () => {
    const text =
      state?.fullTranslation ||
      state?.segments?.map((s) => s.translation).filter(Boolean).join('\n\n') ||
      '';
    if (!text) return;
    void navigator.clipboard?.writeText(text).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <aside
      aria-label={isZh ? '精确对照译文' : 'Precision Page Translation'}
      className="flex h-full min-h-0 flex-col border-l"
      style={{
        backgroundColor: palette.paper,
        borderColor: palette.border,
        color: palette.ink,
      }}
    >
      {/* Clean Editorial Header */}
      <div
        className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-2.5"
        style={{ borderColor: palette.border, backgroundColor: palette.surface }}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold tracking-tight">
            <BookOpenCheck className="h-3.5 w-3.5 shrink-0 text-[var(--i2-brand)]" />
            <span className="truncate">{isZh ? '精确译文' : 'Exact Translation'}</span>
            <span className="text-[11px] font-normal tabular-nums" style={{ color: palette.muted }}>
              · {pageLabel}
            </span>
          </div>
          <div className="truncate text-[10.5px] mt-0.5" style={{ color: palette.muted }}>
            {title}
            {state?.cached ? (isZh ? ' · 已缓存秒开' : ' · Instant cache') : ''}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {/* Target Language Switcher */}
          <div
            className="inline-flex items-center rounded-lg border p-0.5 text-[11px]"
            style={{ borderColor: palette.border, backgroundColor: palette.paper }}
          >
            {TARGET_LANG_OPTIONS.map((opt) => {
              const active = targetLang === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeTargetLang(opt.id)}
                  className="rounded-md px-2 py-0.5 font-medium whitespace-nowrap shrink-0 transition cursor-pointer"
                  style={
                    active
                      ? {
                          backgroundColor: palette.isDark ? 'rgba(224,104,74,0.22)' : 'var(--i2-brand)',
                          color: palette.isDark ? '#E8C9A8' : '#FFF8F0',
                        }
                      : { color: palette.muted }
                  }
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={isZh ? '关闭精确译文面板' : 'Close translation panel'}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg opacity-70 hover:opacity-100 transition cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Sub-bar: Alignment Mode + Actions */}
      <div
        className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-1.5 text-[11px]"
        style={{ borderColor: palette.border, color: palette.muted }}
      >
        <div className="flex items-center gap-3">
          {hasOriginals && (
            <>
              <button
                type="button"
                onClick={() => setViewStyle('aligned')}
                className="inline-flex items-center gap-1 font-medium whitespace-nowrap shrink-0 transition cursor-pointer"
                style={{ color: viewStyle === 'aligned' ? palette.ink : palette.muted }}
              >
                <Columns2 className="h-3 w-3" />
                <span>{isZh ? '逐段对照' : 'Aligned'}</span>
              </button>
              <span className="opacity-40">·</span>
              <button
                type="button"
                onClick={() => setViewStyle('pure')}
                className="font-medium whitespace-nowrap shrink-0 transition cursor-pointer"
                style={{ color: viewStyle === 'pure' ? palette.ink : palette.muted }}
              >
                {isZh ? '纯净译文' : 'Clean View'}
              </button>
            </>
          )}
          {!hasOriginals && (
            <span className="tabular-nums">
              {state?.segments?.length
                ? isZh
                  ? `共 ${state.segments.length} 段精译`
                  : `${state.segments.length} segments`
                : isZh
                  ? '逐段精准校译'
                  : 'Paragraph-aligned translation'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {state && !state.loading && state.segments.length > 0 && (
            <button
              type="button"
              onClick={handleCopyAll}
              className="inline-flex items-center gap-1 hover:opacity-100 opacity-80 transition cursor-pointer whitespace-nowrap"
            >
              {copied ? <Check className="h-3 w-3 text-[var(--i2-success)]" /> : <Copy className="h-3 w-3" />}
              <span>{copied ? (isZh ? '已复制' : 'Copied') : isZh ? '复制' : 'Copy'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onRetry}
            disabled={Boolean(state?.loading)}
            className="inline-flex items-center gap-1 hover:opacity-100 opacity-80 disabled:opacity-40 transition cursor-pointer whitespace-nowrap"
            title={isZh ? '重新精确翻译本页' : 'Re-translate page'}
          >
            <RefreshCw className={`h-3 w-3 ${state?.loading ? 'animate-spin' : ''}`} />
            <span>{isZh ? '重译' : 'Retry'}</span>
          </button>
        </div>
      </div>

      {/* Main Scrollable Translation Body */}
      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-5 space-y-5">
        {!state || state.loading ? (
          <div className="space-y-4 py-4">
            <div className="flex items-center gap-2 text-xs" style={{ color: palette.ink }}>
              <Loader2 className="h-4 w-4 animate-spin text-[var(--i2-brand)] shrink-0" />
              <span>
                {isZh
                  ? `正在逐段精确翻译 ${pageLabel}…`
                  : `Generating precision translation for ${pageLabel}…`}
              </span>
            </div>
            <div className="space-y-2.5 opacity-30">
              <div className="h-3.5 w-3/4 rounded animate-pulse" style={{ backgroundColor: palette.muted }} />
              <div className="h-3.5 w-full rounded animate-pulse" style={{ backgroundColor: palette.muted }} />
              <div className="h-3.5 w-11/12 rounded animate-pulse" style={{ backgroundColor: palette.muted }} />
              <div className="h-3.5 w-5/6 rounded animate-pulse" style={{ backgroundColor: palette.muted }} />
            </div>
          </div>
        ) : state.error ? (
          <div
            className="rounded-xl border p-4 space-y-3 text-xs"
            style={{ borderColor: palette.border, backgroundColor: palette.surface }}
          >
            <p className="text-[var(--i2-danger)] leading-relaxed">{state.error}</p>
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--i2-brand)] px-3 py-1.5 text-xs font-medium text-[var(--i2-on-brand)] cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{isZh ? '重新精确翻译' : 'Try Again'}</span>
            </button>
          </div>
        ) : state.segments.length === 0 ? (
          <p className="py-8 text-center text-xs" style={{ color: palette.muted }}>
            {isZh ? '当前页暂无可翻译正文。' : 'No translatable text detected on this page.'}
          </p>
        ) : (
          <>
            <div className="space-y-4">
              {state.segments.map((seg, i) => {
                const origIsRtl = /[\u0600-\u06FF]/.test(seg.original || '');
                return (
                  <div
                    key={`${seg.index}_${i}`}
                    className="pb-4 border-b last:border-b-0 space-y-2"
                    style={{ borderColor: palette.border }}
                  >
                    {showAligned && seg.original && (
                      <p
                        dir={origIsRtl ? 'rtl' : 'auto'}
                        lang={origIsRtl ? 'ar' : undefined}
                        className="m-0 text-[12.5px] leading-[1.75] opacity-75"
                        style={{
                          color: palette.muted,
                          fontFamily: origIsRtl
                            ? '"Amiri", "Noto Naskh Arabic", serif'
                            : undefined,
                        }}
                      >
                        <span className="inline-block mr-2 font-mono text-[10px] tabular-nums opacity-65 select-none">
                          {String(i + 1).padStart(2, '0')}
                        </span>
                        {seg.original}
                      </p>
                    )}
                    <p
                      dir={isTargetRtl ? 'rtl' : 'ltr'}
                      lang={isTargetRtl ? 'ar' : targetLang === 'zh' ? 'zh-Hans' : 'en'}
                      className="m-0 break-words whitespace-pre-line"
                      style={{
                        color: palette.ink,
                        fontSize: `${isTargetRtl ? Math.max(fontSize + 2, 18) : Math.max(14, fontSize)}px`,
                        lineHeight: isTargetRtl ? 2.15 : 1.88,
                        fontFamily: isTargetRtl
                          ? '"Amiri", "Noto Naskh Arabic", serif'
                          : targetLang === 'zh'
                            ? '"Noto Serif SC", "Songti SC", "PingFang SC", serif'
                            : '"Lora", Georgia, serif',
                      }}
                    >
                      {seg.translation}
                    </p>
                  </div>
                );
              })}
            </div>

            {/* Scholarly Terminology Glossary */}
            {state.glossary && state.glossary.length > 0 && (
              <div
                className="rounded-xl border p-3.5 space-y-2"
                style={{ borderColor: palette.border, backgroundColor: palette.surface }}
              >
                <div className="text-[11px] font-semibold tracking-wide" style={{ color: palette.muted }}>
                  {isZh ? '关键术语与典故校注' : 'Terminology & Reference Notes'}
                </div>
                <dl className="space-y-1.5 text-xs">
                  {state.glossary.map((g, idx) => (
                    <div key={idx} className="leading-relaxed">
                      <dt className="inline font-semibold" style={{ color: palette.ink }}>
                        {g.term}
                      </dt>
                      <span className="mx-1.5 opacity-55">→</span>
                      <dd className="inline" style={{ color: palette.ink }}>
                        {g.translation}
                        {g.note ? (
                          <span className="ml-1.5 text-[11px]" style={{ color: palette.muted }}>
                            · {g.note}
                          </span>
                        ) : null}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
};

export default PrecisionTranslationPanel;
