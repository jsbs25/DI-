/**
 * ONE INTERPRETER — Professional Multilingual Bilingual PDF & Interactive HTML Engine (Part 8)
 *
 * Dual-engine architecture:
 *  1) Headless Chromium (Playwright) HTML-to-PDF when Chromium binary is installed on the host.
 *  2) Built-in multi-script PDFKit renderer with real OS Unicode fonts:
 *       - Latin / European: NotoSans-Regular / NotoSans-Bold
 *       - Arabic / Persian / Urdu: NotoNaskhArabic-Regular / NotoNaskhArabic-Bold + Contextual Reshaper & RTL BiDi
 *       - Devanagari (Hindi / Nepali): NotoSansDevanagari-Regular
 *       - Hebrew: NotoSansHebrew-Regular
 *       - CJK (Chinese / Japanese / Korean) & Universal BMP: Unifont OTF
 *
 * Supports all 4 layouts:
 *  - vertical         (Layout A: Original top -> Translation bottom)
 *  - reverse_vertical (Layout B: Translation top -> Original bottom)
 *  - parallel         (Layout C: Side-by-side two-column table)
 *  - multilingual     (Layout D: Speaker + Timestamp + Original + Translation + optional extra columns)
 */
import fs from 'node:fs';
import PDFDocument from 'pdfkit';
import { getLanguageSpec, isRtlLanguage } from './languages.ts';
import type {
  InterpreterRefinedSegmentRow,
  InterpreterRefinementBundleRow,
  InterpreterSessionRow,
  InterpreterTranscriptSegmentRow,
  PdfLayoutType,
} from './db.ts';

export interface BilingualPdfOptions {
  session: InterpreterSessionRow;
  segments: InterpreterTranscriptSegmentRow[];
  refinedSegments?: InterpreterRefinedSegmentRow[];
  refinementBundle?: InterpreterRefinementBundleRow | null;
  layout: PdfLayoutType;
  includeRefined?: boolean;
  includeAiSummary?: boolean;
  includeVocabulary?: boolean;
  includeGlossary?: boolean;
  includeLearningNotes?: boolean;
  customTitle?: string;
}

export interface GeneratedPdfResult {
  buffer: Buffer;
  pageCount: number;
  engine: 'playwright-chromium' | 'pdfkit-unicode-rtl';
}

const FONT_PATHS = {
  latinRegular: '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf',
  latinBold: '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
  arabicRegular: '/usr/share/fonts/truetype/noto/NotoNaskhArabic-Regular.ttf',
  arabicBold: '/usr/share/fonts/truetype/noto/NotoNaskhArabic-Bold.ttf',
  devanagari: '/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf',
  hebrew: '/usr/share/fonts/truetype/noto/NotoSansHebrew-Regular.ttf',
  cjk: '/usr/share/fonts/opentype/unifont/unifont.otf',
};

export function escapeHtml(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatMsTimestamp(ms: number): string {
  const totalSec = Math.max(0, Math.floor(Number(ms || 0) / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function safeParseJsonArray<T>(raw: string | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Arabic Contextual Presentation Forms-B Reshaper (for PDFKit rendering when HarfBuzz/Chromium is absent).
 * Maps Arabic + Persian + Urdu base letters into [isolated, final, initial, medial] forms
 * and handles Lam-Alef ligatures (U+FEF5–U+FEFC) so cursive Arabic joins cleanly in PDFKit.
 */
const ARABIC_FORMS: Record<number, [number, number, number?, number?]> = {
  0x0621: [0xfe80, 0xfe80], // HAMZA
  0x0622: [0xfe81, 0xfe82], // ALEF WITH MADDA
  0x0623: [0xfe83, 0xfe84], // ALEF WITH HAMZA ABOVE
  0x0624: [0xfe85, 0xfe86], // WAW WITH HAMZA
  0x0625: [0xfe87, 0xfe88], // ALEF WITH HAMZA BELOW
  0x0626: [0xfe89, 0xfe8a, 0xfe8b, 0xfe8c], // YEH WITH HAMZA
  0x0627: [0xfe8d, 0xfe8e], // ALEF
  0x0628: [0xfe8f, 0xfe90, 0xfe91, 0xfe92], // BEH
  0x0629: [0xfe93, 0xfe94], // TEH MARBUTA
  0x062a: [0xfe95, 0xfe96, 0xfe97, 0xfe98], // TEH
  0x062b: [0xfe99, 0xfe9a, 0xfe9b, 0xfe9c], // THEH
  0x062c: [0xfe9d, 0xfe9e, 0xfe9f, 0xfea0], // JEEM
  0x062d: [0xfea1, 0xfea2, 0xfea3, 0xfea4], // HAH
  0x062e: [0xfea5, 0xfea6, 0xfea7, 0xfea8], // KHAH
  0x062f: [0xfea9, 0xfeaa], // DAL
  0x0630: [0xfeab, 0xfeac], // THAL
  0x0631: [0xfead, 0xfeae], // REH
  0x0632: [0xfeaf, 0xfeb0], // ZAIN
  0x0633: [0xfeb1, 0xfeb2, 0xfeb3, 0xfeb4], // SEEN
  0x0634: [0xfeb5, 0xfeb6, 0xfeb7, 0xfeb8], // SHEEN
  0x0635: [0xfeb9, 0xfeba, 0xfebb, 0xfebc], // SAD
  0x0636: [0xfebd, 0xfebe, 0xfebf, 0xfec0], // DAD
  0x0637: [0xfec1, 0xfec2, 0xfec3, 0xfec4], // TAH
  0x0638: [0xfec5, 0xfec6, 0xfec7, 0xfec8], // ZAH
  0x0639: [0xfec9, 0xfeca, 0xfecb, 0xfecc], // AIN
  0x063a: [0xfecd, 0xfece, 0xfecf, 0xfed0], // GHAIN
  0x0640: [0x0640, 0x0640, 0x0640, 0x0640], // TATWEEL
  0x0641: [0xfed1, 0xfed2, 0xfed3, 0xfed4], // FEH
  0x0642: [0xfed5, 0xfed6, 0xfed7, 0xfed8], // QAF
  0x0643: [0xfed9, 0xfeda, 0xfedb, 0xfedc], // KAF
  0x0644: [0xfedd, 0xfede, 0xfedf, 0xfee0], // LAM
  0x0645: [0xfee1, 0xfee2, 0xfee3, 0xfee4], // MEEM
  0x0646: [0xfee5, 0xfee6, 0xfee7, 0xfee8], // NOON
  0x0647: [0xfee9, 0xfeea, 0xfeeb, 0xfeec], // HEH
  0x0648: [0xfeed, 0xfeee], // WAW
  0x0649: [0xfeef, 0xfef0], // ALEF MAKSURA
  0x064a: [0xfef1, 0xfef2, 0xfef3, 0xfef4], // YEH
  // Persian / Urdu extensions
  0x067e: [0xfb56, 0xfb57, 0xfb58, 0xfb59], // PEH
  0x0686: [0xfb7a, 0xfb7b, 0xfb7c, 0xfb7d], // TCHEH
  0x0698: [0xfb8a, 0xfb8b], // JEH
  0x06a9: [0xfb8e, 0xfb8f, 0xfb90, 0xfb91], // KEHEH
  0x06af: [0xfb92, 0xfb93, 0xfb94, 0xfb95], // GAF
  0x06cc: [0xfbfc, 0xfbfd, 0xfbfe, 0xfbff], // FARSI YEH
  0x06d2: [0xfbae, 0xfbaf], // YEH BARREE (Urdu)
};

const LAM_ALEF_LIGATURES: Record<number, [number, number]> = {
  0x0622: [0xfef5, 0xfef6],
  0x0623: [0xfef7, 0xfef8],
  0x0625: [0xfef9, 0xfefa],
  0x0627: [0xfefb, 0xfefc],
};

function isArabicDiacritic(cp: number): boolean {
  return (cp >= 0x064b && cp <= 0x065f) || cp === 0x0670;
}

function canJoinNext(cp: number): boolean {
  const f = ARABIC_FORMS[cp];
  return Boolean(f && f[2] !== undefined);
}

function canJoinPrev(cp: number): boolean {
  return Boolean(ARABIC_FORMS[cp]);
}

export function reshapeArabicForPdfKit(text: string): string {
  const chars = Array.from(text);
  const out: string[] = [];

  const prevBaseIndex = (i: number): number => {
    for (let k = i - 1; k >= 0; k--) {
      const cp = chars[k].codePointAt(0) || 0;
      if (!isArabicDiacritic(cp)) return k;
    }
    return -1;
  };
  const nextBaseIndex = (i: number): number => {
    for (let k = i + 1; k < chars.length; k++) {
      const cp = chars[k].codePointAt(0) || 0;
      if (!isArabicDiacritic(cp)) return k;
    }
    return -1;
  };

  for (let i = 0; i < chars.length; i++) {
    const cp = chars[i].codePointAt(0) || 0;
    if (isArabicDiacritic(cp)) {
      // Skip standalone harakat in PDFKit visual-order mode to prevent box/overlap artifacts
      continue;
    }

    const forms = ARABIC_FORMS[cp];
    if (!forms) {
      out.push(chars[i]);
      continue;
    }

    const pIdx = prevBaseIndex(i);
    const nIdx = nextBaseIndex(i);
    const pCp = pIdx >= 0 ? chars[pIdx].codePointAt(0) || 0 : 0;
    const nCp = nIdx >= 0 ? chars[nIdx].codePointAt(0) || 0 : 0;

    const joinedPrev = pIdx >= 0 && canJoinNext(pCp);

    // Handle Lam-Alef ligatures
    if (cp === 0x0644 && nIdx >= 0 && LAM_ALEF_LIGATURES[nCp]) {
      const [isoLig, finLig] = LAM_ALEF_LIGATURES[nCp];
      out.push(String.fromCodePoint(joinedPrev ? finLig : isoLig));
      i = nIdx;
      continue;
    }

    const joinedNext = nIdx >= 0 && canJoinPrev(nCp) && forms[2] !== undefined;
    let shapedCp = forms[0];
    if (joinedPrev && joinedNext && forms[3] !== undefined) shapedCp = forms[3];
    else if (!joinedPrev && joinedNext && forms[2] !== undefined) shapedCp = forms[2];
    else if (joinedPrev && !joinedNext) shapedCp = forms[1];
    out.push(String.fromCodePoint(shapedCp));
  }

  return out.join('');
}

function hasArabicScript(text: string): boolean {
  return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(text);
}

function hasHebrewScript(text: string): boolean {
  return /[\u0590-\u05FF]/.test(text);
}

function hasDevanagariScript(text: string): boolean {
  return /[\u0900-\u097F]/.test(text);
}

function hasCjkScript(text: string): boolean {
  return /[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\u3040-\u30FF\uFF00-\uFFEF]/.test(text);
}

/**
 * Reorders an RTL line into visual left-to-right drawing order for PDFKit while keeping
 * embedded LTR numbers and Latin tokens readable left-to-right.
 */
function visualOrderRtlLine(line: string): string {
  const shaped = hasArabicScript(line) ? reshapeArabicForPdfKit(line) : line;
  // Split into RTL runs vs LTR/digit runs
  const tokens = shaped.match(/[A-Za-z0-9@._/:+-]+(?:\s+[A-Za-z0-9@._/:+-]+)*|\s+|[^\sA-Za-z0-9]+/g) || [shaped];
  const reversedTokens = tokens.reverse().map((tok) => {
    if (/^[A-Za-z0-9]/.test(tok)) return tok;
    if (/^\s+$/.test(tok)) return tok;
    return Array.from(tok).reverse().join('');
  });
  return reversedTokens.join('');
}

function selectPdfKitFontKey(text: string, langCode?: string, bold = false): string {
  if (hasArabicScript(text) || langCode === 'ar' || langCode === 'fa' || langCode === 'ur' || langCode === 'ku') {
    return bold ? 'arabicBold' : 'arabicRegular';
  }
  if (hasCjkScript(text) || langCode === 'zh' || langCode === 'ja' || langCode === 'ko') {
    return 'cjk';
  }
  if (hasDevanagariScript(text) || langCode === 'hi' || langCode === 'ne') {
    return 'devanagari';
  }
  if (hasHebrewScript(text) || langCode === 'he') {
    return 'hebrew';
  }
  return bold ? 'latinBold' : 'latinRegular';
}

function wrapTextForWidth(doc: PDFKit.PDFDocument, text: string, maxWidth: number, isRtl: boolean): string[] {
  const paragraphs = String(text || '').split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;

    // For CJK (which often lacks spaces), split cleanly by character or space-separated word
    const units = hasCjkScript(trimmed)
      ? Array.from(trimmed)
      : trimmed.split(/(\s+)/).filter((u) => u.length > 0);

    let current = '';
    for (const unit of units) {
      const candidate = current + unit;
      const measureSample = isRtl ? visualOrderRtlLine(candidate) : candidate;
      if (doc.widthOfString(measureSample) <= maxWidth || !current.trim()) {
        current = candidate;
      } else {
        lines.push(current.trim());
        current = unit.trimStart();
      }
    }
    if (current.trim()) lines.push(current.trim());
  }

  return lines.length ? lines : [''];
}

function getEffectiveSegments(opts: BilingualPdfOptions) {
  const refinedMap = new Map<string, InterpreterRefinedSegmentRow>();
  if (opts.includeRefined && opts.refinedSegments?.length) {
    for (const r of opts.refinedSegments) refinedMap.set(r.rawSegmentId, r);
  }
  return opts.segments.map((seg) => {
    const ref = refinedMap.get(seg.id);
    return {
      ...seg,
      displaySource: ref?.refinedSourceText || seg.sourceText,
      displayTranslated: ref?.refinedTranslatedText || seg.translatedText,
      terminologyNotes: ref?.terminologyNotes || '',
      uncertainFlags: safeParseJsonArray<string>(ref?.uncertainFlagsJson),
      isRefined: Boolean(ref),
    };
  });
}

/**
 * Generates clean, audio-linked bilingual HTML (used both for interactive web preview
 * where clicking a paragraph seeks the recording AND for Playwright Chromium PDF when installed).
 */
export function renderBilingualDocumentHtml(opts: BilingualPdfOptions): string {
  const { session, layout } = opts;
  const title = opts.customTitle?.trim() || session.title;
  const rows = getEffectiveSegments(opts);
  const mySpec = getLanguageSpec(session.myLanguage);
  const otherSpec = getLanguageSpec(session.otherLanguage);
  const langPairLabel = `${mySpec ? `${mySpec.nameEn} (${mySpec.nameNative})` : session.myLanguage} ↔ ${
    otherSpec ? `${otherSpec.nameEn} (${otherSpec.nameNative})` : session.otherLanguage
  }`;

  const bundle = opts.refinementBundle;
  const keyVocab = safeParseJsonArray<{ term: string; translation: string; note?: string }>(bundle?.keyVocabularyJson);
  const glossary = safeParseJsonArray<{ term: string; definition: string }>(bundle?.glossaryJson);

  const renderSegBlock = (seg: ReturnType<typeof getEffectiveSegments>[number]) => {
    const srcRtl = isRtlLanguage(seg.sourceLanguage) || hasArabicScript(seg.displaySource);
    const tgtRtl = isRtlLanguage(seg.targetLanguage) || hasArabicScript(seg.displayTranslated);
    const ts = formatMsTimestamp(seg.startMs);
    const speaker = escapeHtml(seg.speakerLabel || (seg.direction === 'B' ? 'Participant B' : 'Me'));
    const srcHtml = `<div class="seg-src" dir="${srcRtl ? 'rtl' : 'ltr'}" lang="${escapeHtml(seg.sourceLanguage)}">${escapeHtml(seg.displaySource)}</div>`;
    const tgtHtml = `<div class="seg-tgt" dir="${tgtRtl ? 'rtl' : 'ltr'}" lang="${escapeHtml(seg.targetLanguage)}">${escapeHtml(seg.displayTranslated)}</div>`;
    const metaHtml = `<div class="seg-meta"><button type="button" class="ts-btn" data-start-ms="${seg.startMs}" title="Jump to audio ${ts}">${ts}</button><span class="spk">${speaker}</span><span class="lang-tag">${escapeHtml(seg.sourceLanguage.toUpperCase())} → ${escapeHtml(seg.targetLanguage.toUpperCase())}</span></div>`;

    if (layout === 'parallel') {
      return `
        <tr class="par-row" data-start-ms="${seg.startMs}">
          <td class="col-meta"><button type="button" class="ts-btn" data-start-ms="${seg.startMs}">${ts}</button><div class="spk">${speaker}</div></td>
          <td class="col-text" dir="${srcRtl ? 'rtl' : 'ltr'}">${escapeHtml(seg.displaySource)}</td>
          <td class="col-text col-trans" dir="${tgtRtl ? 'rtl' : 'ltr'}">${escapeHtml(seg.displayTranslated)}</td>
        </tr>`;
    }

    if (layout === 'reverse_vertical') {
      return `<article class="seg-card" data-start-ms="${seg.startMs}">${metaHtml}${tgtHtml}${srcHtml}</article>`;
    }

    if (layout === 'multilingual') {
      return `
        <article class="seg-card multi" data-start-ms="${seg.startMs}">
          ${metaHtml}
          <div class="multi-grid">
            <div class="multi-cell"><div class="cell-label">Original (${escapeHtml(seg.sourceLanguage.toUpperCase())})</div>${srcHtml}</div>
            <div class="multi-cell"><div class="cell-label">Translation (${escapeHtml(seg.targetLanguage.toUpperCase())})</div>${tgtHtml}</div>
          </div>
          ${seg.terminologyNotes ? `<div class="term-note">Note: ${escapeHtml(seg.terminologyNotes)}</div>` : ''}
        </article>`;
    }

    // Default: Layout A (vertical)
    return `<article class="seg-card" data-start-ms="${seg.startMs}">${metaHtml}${srcHtml}${tgtHtml}</article>`;
  };

  const bodyContent =
    layout === 'parallel'
      ? `<table class="parallel-table">
          <thead><tr><th style="width:16%">Time / Speaker</th><th style="width:42%">Original</th><th style="width:42%">Translation</th></tr></thead>
          <tbody>${rows.map(renderSegBlock).join('')}</tbody>
         </table>`
      : `<div class="stream">${rows.map(renderSegBlock).join('')}</div>`;

  const aiSections: string[] = [];
  if (opts.includeAiSummary && bundle?.executiveSummary) {
    aiSections.push(`
      <section class="ai-box">
        <div class="ai-head"><span>Executive Summary</span><span class="ai-badge">AI-Generated</span></div>
        <p>${escapeHtml(bundle.executiveSummary)}</p>
      </section>`);
  }
  if (opts.includeVocabulary !== false && keyVocab.length) {
    aiSections.push(`
      <section class="ai-box">
        <div class="ai-head"><span>Key Vocabulary & Expressions</span><span class="ai-badge">AI-Generated</span></div>
        <table class="vocab-table">
          <thead><tr><th>Term</th><th>Translation</th><th>Note</th></tr></thead>
          <tbody>${keyVocab
            .map(
              (v) =>
                `<tr><td>${escapeHtml(v.term)}</td><td>${escapeHtml(v.translation)}</td><td>${escapeHtml(v.note || '')}</td></tr>`,
            )
            .join('')}</tbody>
        </table>
      </section>`);
  }
  if (opts.includeGlossary !== false && glossary.length) {
    aiSections.push(`
      <section class="ai-box">
        <div class="ai-head"><span>Terminology Glossary</span><span class="ai-badge">AI-Generated</span></div>
        <ul class="glossary-list">${glossary
          .map((g) => `<li><strong>${escapeHtml(g.term)}</strong> — ${escapeHtml(g.definition)}</li>`)
          .join('')}</ul>
      </section>`);
  }
  if (opts.includeLearningNotes !== false && bundle?.learningNotes) {
    aiSections.push(`
      <section class="ai-box">
        <div class="ai-head"><span>Learning Notes</span><span class="ai-badge">AI-Generated</span></div>
        <p>${escapeHtml(bundle.learningNotes)}</p>
      </section>`);
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)} — ONE INTERPRETER</title>
<style>
  @page { size: A4; margin: 18mm 16mm 18mm 16mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 28px; color: #16181d; background: #ffffff;
    font-family: "Noto Sans", "Noto Naskh Arabic", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
    font-size: 13px; line-height: 1.6;
  }
  .doc-header { border-bottom: 1px solid #e2e5ec; padding-bottom: 16px; margin-bottom: 20px; }
  .brand { font-size: 10px; letter-spacing: 0.14em; text-transform: uppercase; color: #64748b; font-weight: 600; }
  h1 { margin: 6px 0 8px; font-size: 21px; font-weight: 600; color: #0f172a; letter-spacing: -0.02em; }
  .meta-grid { display: flex; flex-wrap: wrap; gap: 16px; font-size: 11px; color: #475569; }
  .seg-card { padding: 12px 0; border-bottom: 1px solid #eef0f5; page-break-inside: avoid; }
  .seg-meta { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; font-size: 11px; color: #64748b; }
  .ts-btn {
    font-variant-numeric: tabular-nums; font-family: ui-monospace, SFMono-Regular, monospace;
    background: #f1f5f9; border: 1px solid #e2e8f0; border-radius: 4px; padding: 1px 6px;
    font-size: 10.5px; color: #334155; cursor: pointer;
  }
  .spk { font-weight: 600; color: #1e293b; }
  .lang-tag { color: #64748b; font-size: 10px; letter-spacing: 0.04em; }
  .seg-src { font-size: 13.5px; color: #1e293b; margin-bottom: 4px; }
  .seg-tgt { font-size: 14px; color: #0f172a; font-weight: 500; }
  .parallel-table, .vocab-table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  .parallel-table th, .parallel-table td, .vocab-table th, .vocab-table td {
    border: 1px solid #e2e8f0; padding: 9px 10px; vertical-align: top; text-align: left;
  }
  .parallel-table th, .vocab-table th { background: #f8fafc; font-size: 11px; color: #475569; font-weight: 600; }
  .col-trans { background: #fcfcfd; font-weight: 500; }
  .multi-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .multi-cell { background: #f8fafc; padding: 10px; border-radius: 6px; border: 1px solid #e2e8f0; }
  .cell-label { font-size: 10px; color: #64748b; text-transform: uppercase; letter-spacing: 0.06em; margin-bottom: 4px; }
  .term-note { margin-top: 6px; font-size: 11px; color: #475569; }
  .ai-box { margin-top: 22px; padding: 14px 16px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; page-break-inside: avoid; }
  .ai-head { display: flex; justify-content: space-between; align-items: center; font-weight: 600; color: #0f172a; margin-bottom: 8px; font-size: 13px; }
  .ai-badge { font-size: 10px; text-transform: uppercase; letter-spacing: 0.06em; color: #475569; border: 1px solid #cbd5e1; padding: 1px 6px; border-radius: 4px; }
  .glossary-list { margin: 6px 0 0; padding-left: 18px; }
  .doc-footer { margin-top: 28px; padding-top: 10px; border-top: 1px solid #e2e8f0; font-size: 10px; color: #94a3b8; display: flex; justify-content: space-between; }
</style>
</head>
<body>
  <header class="doc-header">
    <div class="brand">ONE INTERPRETER · BILINGUAL TRANSCRIPT RECORD</div>
    <h1>${escapeHtml(title)}</h1>
    <div class="meta-grid">
      <span>Date: ${escapeHtml(session.startedAt.slice(0, 19).replace('T', ' '))} UTC</span>
      <span>Languages: ${escapeHtml(langPairLabel)}</span>
      <span>Mode: ${escapeHtml(session.mode.replace(/_/g, ' '))}</span>
      <span>Transcript: ${opts.includeRefined ? 'AI-Refined (Raw Preserved)' : 'Raw Verbatim'}</span>
      <span>Segments: ${rows.length}</span>
    </div>
  </header>
  ${bodyContent}
  ${aiSections.join('')}
  <footer class="doc-footer">
    <span>Generated by ONE INTERPRETER · Provider: ${escapeHtml(session.provider)}</span>
    <span>Session ID: ${escapeHtml(session.id)}</span>
  </footer>
</body>
</html>`;
}

/**
 * Tries Playwright headless Chromium if a browser binary exists on disk (production).
 * Returns null cleanly when Chromium is unavailable so we seamlessly use PDFKit Unicode RTL.
 */
async function tryPlaywrightPdf(html: string): Promise<GeneratedPdfResult | null> {
  try {
    const pw: any = await import('playwright');
    const execPath = pw?.chromium?.executablePath?.();
    if (!execPath || !fs.existsSync(execPath)) return null;
    const browser = await pw.chromium.launch({ headless: true, args: ['--no-sandbox'] });
    try {
      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: 'networkidle' });
      const buf = Buffer.from(
        await page.pdf({
          format: 'A4',
          printBackground: true,
          displayHeaderFooter: true,
          headerTemplate: '<div style="font-size:8px;color:#94a3b8;padding-left:16mm;">ONE INTERPRETER</div>',
          footerTemplate:
            '<div style="font-size:8px;color:#94a3b8;width:100%;text-align:right;padding-right:16mm;">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>',
          margin: { top: '18mm', bottom: '18mm', left: '14mm', right: '14mm' },
        }),
      );
      const pageMatches = buf.toString('latin1').match(/\/Type\s*\/Page\b/g);
      return {
        buffer: buf,
        pageCount: Math.max(1, pageMatches ? pageMatches.length : 1),
        engine: 'playwright-chromium',
      };
    } finally {
      await browser.close();
    }
  } catch {
    return null;
  }
}

/**
 * Multi-script Unicode PDFKit renderer (always available, zero external browser binary required).
 * Embeds real Noto Sans, Noto Naskh Arabic, Noto Devanagari, Noto Hebrew, and Unifont CJK.
 */
async function generatePdfKitBilingual(opts: BilingualPdfOptions): Promise<GeneratedPdfResult> {
  const { session, layout } = opts;
  const title = opts.customTitle?.trim() || session.title;
  const rows = getEffectiveSegments(opts);
  const bundle = opts.refinementBundle;
  const keyVocab = safeParseJsonArray<{ term: string; translation: string; note?: string }>(bundle?.keyVocabularyJson);
  const glossary = safeParseJsonArray<{ term: string; definition: string }>(bundle?.glossaryJson);

  return await new Promise<GeneratedPdfResult>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 48,
      bufferPages: true,
      info: {
        Title: `${title} — ONE INTERPRETER`,
        Author: 'ONE INTERPRETER',
        Subject: `Bilingual Transcript (${session.myLanguage} <-> ${session.otherLanguage})`,
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('error', reject);
    doc.on('end', () => {
      const buffer = Buffer.concat(chunks);
      const range = doc.bufferedPageRange();
      resolve({
        buffer,
        pageCount: Math.max(1, range.count || 1),
        engine: 'pdfkit-unicode-rtl',
      });
    });

    // Register real OS Unicode fonts when present
    const registered = new Set<string>();
    const reg = (key: string, filePath: string) => {
      if (fs.existsSync(filePath)) {
        try {
          doc.registerFont(key, filePath);
          registered.add(key);
        } catch {}
      }
    };
    reg('latinRegular', FONT_PATHS.latinRegular);
    reg('latinBold', FONT_PATHS.latinBold);
    reg('arabicRegular', FONT_PATHS.arabicRegular);
    reg('arabicBold', FONT_PATHS.arabicBold);
    reg('devanagari', FONT_PATHS.devanagari);
    reg('hebrew', FONT_PATHS.hebrew);
    reg('cjk', FONT_PATHS.cjk);

    const useFont = (key: string) => {
      if (registered.has(key)) doc.font(key);
      else if (registered.has('cjk')) doc.font('cjk');
      else if (registered.has('latinRegular')) doc.font('latinRegular');
      else doc.font('Helvetica');
    };

    const pageW = doc.page.width;
    const pageH = doc.page.height;
    const margin = 48;
    const contentW = pageW - margin * 2;
    const bottomLimit = pageH - 64;

    const ensureSpace = (needed: number) => {
      if (doc.y + needed > bottomLimit) {
        doc.addPage();
        doc.y = 54;
      }
    };

    const drawMultiScriptBlock = (
      text: string,
      optsDraw: {
        x: number;
        y: number;
        width: number;
        fontSize: number;
        color: string;
        langCode?: string;
        bold?: boolean;
        lineGap?: number;
      },
    ): number => {
      const clean = String(text || '').trim();
      if (!clean) return optsDraw.y;
      const isRtl = isRtlLanguage(optsDraw.langCode) || hasArabicScript(clean) || hasHebrewScript(clean);
      const fontKey = selectPdfKitFontKey(clean, optsDraw.langCode, optsDraw.bold);
      useFont(fontKey);
      doc.fontSize(optsDraw.fontSize).fillColor(optsDraw.color);
      const lines = wrapTextForWidth(doc, clean, optsDraw.width, isRtl);
      const lineHeight = optsDraw.fontSize * 1.48 + (optsDraw.lineGap ?? 2);
      let cursorY = optsDraw.y;
      for (const line of lines) {
        if (cursorY + lineHeight > bottomLimit) {
          doc.addPage();
          cursorY = 54;
          useFont(fontKey);
          doc.fontSize(optsDraw.fontSize).fillColor(optsDraw.color);
        }
        const rendered = isRtl ? visualOrderRtlLine(line) : line;
        doc.text(rendered, optsDraw.x, cursorY, {
          width: optsDraw.width,
          align: isRtl ? 'right' : 'left',
          lineBreak: false,
        });
        cursorY += lineHeight;
      }
      return cursorY;
    };

    // Document Header
    useFont('latinBold');
    doc.fontSize(8.5).fillColor('#64748b').text('ONE INTERPRETER  ·  BILINGUAL TRANSCRIPT RECORD', margin, 42);
    doc.y = drawMultiScriptBlock(title, {
      x: margin,
      y: 58,
      width: contentW,
      fontSize: 18,
      color: '#0f172a',
      bold: true,
    });

    const mySpec = getLanguageSpec(session.myLanguage);
    const otherSpec = getLanguageSpec(session.otherLanguage);
    const metaLine = [
      `Date: ${session.startedAt.slice(0, 19).replace('T', ' ')} UTC`,
      `Pair: ${mySpec?.nameEn || session.myLanguage} <-> ${otherSpec?.nameEn || session.otherLanguage}`,
      `Layout: ${layout}`,
      `Mode: ${opts.includeRefined ? 'AI-Refined' : 'Raw Verbatim'}`,
      `Segments: ${rows.length}`,
    ].join('   |   ');

    doc.y = drawMultiScriptBlock(metaLine, {
      x: margin,
      y: doc.y + 4,
      width: contentW,
      fontSize: 8.5,
      color: '#475569',
    });

    doc
      .moveTo(margin, doc.y + 8)
      .lineTo(pageW - margin, doc.y + 8)
      .strokeColor('#cbd5e1')
      .lineWidth(0.75)
      .stroke();
    doc.y += 18;

    // Render Transcript according to chosen layout
    if (layout === 'parallel') {
      const colMetaW = 78;
      const colGap = 10;
      const colTextW = (contentW - colMetaW - colGap * 2) / 2;

      // Table Header
      doc.rect(margin, doc.y, contentW, 20).fill('#f1f5f9');
      useFont('latinBold');
      doc.fontSize(8.5).fillColor('#334155');
      doc.text('Time / Speaker', margin + 6, doc.y + 6, { width: colMetaW - 8, lineBreak: false });
      doc.text('Original', margin + colMetaW + colGap, doc.y + 6, { width: colTextW, lineBreak: false });
      doc.text('Translation', margin + colMetaW + colGap * 2 + colTextW, doc.y + 6, { width: colTextW, lineBreak: false });
      doc.y += 24;

      for (const seg of rows) {
        ensureSpace(58);
        const startY = doc.y;
        const ts = formatMsTimestamp(seg.startMs);
        useFont('latinBold');
        doc.fontSize(8).fillColor('#475569').text(ts, margin + 4, startY, { width: colMetaW - 6, lineBreak: false });
        const metaEndY = drawMultiScriptBlock(seg.speakerLabel || 'Speaker', {
          x: margin + 4,
          y: startY + 12,
          width: colMetaW - 6,
          fontSize: 8.5,
          color: '#1e293b',
        });

        const srcEndY = drawMultiScriptBlock(seg.displaySource, {
          x: margin + colMetaW + colGap,
          y: startY,
          width: colTextW,
          fontSize: 10,
          color: '#1e293b',
          langCode: seg.sourceLanguage,
        });

        const tgtEndY = drawMultiScriptBlock(seg.displayTranslated, {
          x: margin + colMetaW + colGap * 2 + colTextW,
          y: startY,
          width: colTextW,
          fontSize: 10,
          color: '#0f172a',
          langCode: seg.targetLanguage,
          bold: false,
        });

        const nextY = Math.max(metaEndY, srcEndY, tgtEndY) + 8;
        doc
          .moveTo(margin, nextY)
          .lineTo(pageW - margin, nextY)
          .strokeColor('#e2e8f0')
          .lineWidth(0.5)
          .stroke();
        doc.y = nextY + 8;
      }
    } else {
      for (const seg of rows) {
        ensureSpace(64);
        const ts = formatMsTimestamp(seg.startMs);
        const headerText = `[${ts}]  ${seg.speakerLabel || 'Speaker'}   (${seg.sourceLanguage.toUpperCase()} -> ${seg.targetLanguage.toUpperCase()})`;
        doc.y = drawMultiScriptBlock(headerText, {
          x: margin,
          y: doc.y,
          width: contentW,
          fontSize: 8.5,
          color: '#64748b',
          bold: true,
        });

        if (layout === 'reverse_vertical') {
          doc.y = drawMultiScriptBlock(seg.displayTranslated, {
            x: margin,
            y: doc.y + 2,
            width: contentW,
            fontSize: 11,
            color: '#0f172a',
            langCode: seg.targetLanguage,
          });
          doc.y = drawMultiScriptBlock(seg.displaySource, {
            x: margin,
            y: doc.y + 2,
            width: contentW,
            fontSize: 10,
            color: '#475569',
            langCode: seg.sourceLanguage,
          });
        } else if (layout === 'multilingual') {
          doc.y = drawMultiScriptBlock(`Original [${seg.sourceLanguage.toUpperCase()}]: ${seg.displaySource}`, {
            x: margin + 8,
            y: doc.y + 2,
            width: contentW - 8,
            fontSize: 10,
            color: '#334155',
            langCode: seg.sourceLanguage,
          });
          doc.y = drawMultiScriptBlock(`Translation [${seg.targetLanguage.toUpperCase()}]: ${seg.displayTranslated}`, {
            x: margin + 8,
            y: doc.y + 2,
            width: contentW - 8,
            fontSize: 10.5,
            color: '#0f172a',
            langCode: seg.targetLanguage,
          });
          if (seg.terminologyNotes) {
            doc.y = drawMultiScriptBlock(`Note: ${seg.terminologyNotes}`, {
              x: margin + 8,
              y: doc.y + 2,
              width: contentW - 8,
              fontSize: 8.5,
              color: '#64748b',
            });
          }
        } else {
          // Layout A: vertical (Original top -> Translation bottom)
          doc.y = drawMultiScriptBlock(seg.displaySource, {
            x: margin,
            y: doc.y + 2,
            width: contentW,
            fontSize: 10.5,
            color: '#334155',
            langCode: seg.sourceLanguage,
          });
          doc.y = drawMultiScriptBlock(seg.displayTranslated, {
            x: margin,
            y: doc.y + 2,
            width: contentW,
            fontSize: 11,
            color: '#0f172a',
            langCode: seg.targetLanguage,
          });
        }

        doc
          .moveTo(margin, doc.y + 5)
          .lineTo(pageW - margin, doc.y + 5)
          .strokeColor('#eef2f6')
          .lineWidth(0.5)
          .stroke();
        doc.y += 12;
      }
    }

    // Optional AI-Generated Sections (clearly labeled)
    const addAiSection = (heading: string, lines: string[]) => {
      if (!lines.length) return;
      ensureSpace(70);
      doc.y += 8;
      doc.rect(margin, doc.y, contentW, 18).fill('#f8fafc');
      useFont('latinBold');
      doc.fontSize(9.5).fillColor('#0f172a').text(`${heading}  [AI-Generated]`, margin + 6, doc.y + 4, {
        width: contentW - 12,
        lineBreak: false,
      });
      doc.y += 24;
      for (const ln of lines) {
        doc.y = drawMultiScriptBlock(ln, {
          x: margin + 4,
          y: doc.y,
          width: contentW - 8,
          fontSize: 9.5,
          color: '#334155',
        });
        doc.y += 3;
      }
    };

    if (opts.includeAiSummary && bundle?.executiveSummary) {
      addAiSection('Executive Summary', [bundle.executiveSummary]);
    }
    if (opts.includeVocabulary !== false && keyVocab.length) {
      addAiSection(
        'Key Vocabulary & Expressions',
        keyVocab.map((v) => `• ${v.term}  —  ${v.translation}${v.note ? ` (${v.note})` : ''}`),
      );
    }
    if (opts.includeGlossary !== false && glossary.length) {
      addAiSection(
        'Terminology Glossary',
        glossary.map((g) => `• ${g.term}: ${g.definition}`),
      );
    }
    if (opts.includeLearningNotes !== false && bundle?.learningNotes) {
      addAiSection('Learning Notes', [bundle.learningNotes]);
    }

    // Page footers with page numbers
    const range = doc.bufferedPageRange();
    for (let p = 0; p < range.count; p++) {
      doc.switchToPage(p);
      useFont('latinRegular');
      doc.fontSize(8).fillColor('#94a3b8');
      doc.text(`ONE INTERPRETER · ${session.id}`, margin, pageH - 36, {
        width: contentW / 2,
        align: 'left',
        lineBreak: false,
      });
      doc.text(`Page ${p + 1} of ${range.count}`, margin + contentW / 2, pageH - 36, {
        width: contentW / 2,
        align: 'right',
        lineBreak: false,
      });
    }

    doc.end();
  });
}

export async function generateBilingualPdf(opts: BilingualPdfOptions): Promise<GeneratedPdfResult> {
  const html = renderBilingualDocumentHtml(opts);
  const playwrightResult = await tryPlaywrightPdf(html);
  if (playwrightResult) return playwrightResult;
  return await generatePdfKitBilingual(opts);
}
