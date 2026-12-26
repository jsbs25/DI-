import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Download,
  FileText,
  GraduationCap,
  Layers,
  Loader2,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type { Book } from '../../../types/index.ts';

export type EssenceLanguage = 'zh' | 'ar' | 'en';

export interface BilingualExamItem {
  arabic: string;
  chinese: string;
  examNote: string;
}

export interface PageStudyCardItem {
  unitIndex: number;
  unitLabel: string;
  whatItSays: string;
  keyPoints: string[];
  examMustKnows: string[];
  arabicChineseBilingual: BilingualExamItem[];
  comparisons: string;
  coreValues: string;
  keyTermsAndQuotes: string;
}

export interface WholeBookEssencePayload {
  language: EssenceLanguage;
  whatBookIsAbout: string;
  coreValues: string;
  authorPhilosophy: string;
  essentialHighlights: string;
  keyContrasts: string;
  timelessQuotes: string;
  fullText: string;
  generatedAt: string;
}

export interface WholeBookStudyUnitSource {
  unitIndex: number;
  unitLabel: string;
  text: string;
}

export interface WholeBookStudyStudioModalProps {
  open: boolean;
  book: Book;
  units?: WholeBookStudyUnitSource[];
  currentExcerpt?: string;
  dark?: boolean;
  onClose: () => void;
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function containsArabicChars(text: string): boolean {
  return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(text);
}

function formatProseHtml(raw: string, rtl: boolean): string {
  const lines = String(raw || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.replace(/\*\*/g, '').replace(/^#+\s*/, '').trim())
    .filter(Boolean);
  return lines
    .map((line) => {
      const isBullet = /^[-•*]\s+/.test(line);
      const body = isBullet ? line.replace(/^[-•*]\s+/, '') : line;
      const lineRtl = rtl || containsArabicChars(body);
      const cls = isBullet ? 'bullet' : 'para';
      return `<p class="${cls}" dir="${lineRtl ? 'rtl' : 'ltr'}">${isBullet ? '• ' : ''}${escapeHtml(body)}</p>`;
    })
    .join('\n');
}

function openPrintablePdfWindow(title: string, htmlBody: string, lang: EssenceLanguage): boolean {
  const isAr = lang === 'ar';
  const isEn = lang === 'en';
  const fontStack = isAr
    ? "'Amiri', 'Scheherazade New', 'Geeza Pro', 'Noto Naskh Arabic', serif"
    : isEn
      ? "'Baskerville', 'Georgia', 'Times New Roman', serif"
      : "'Songti SC', 'Noto Serif SC', 'Source Han Serif SC', 'STSong', Georgia, serif";

  const fullDoc = `<!doctype html>
<html lang="${lang}" dir="${isAr ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>
  @page { size: A4; margin: 18mm 18mm 20mm 18mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    color: #211c17;
    background: #ffffff;
    font-family: ${fontStack};
    font-size: ${isAr ? '14.5px' : '12.5px'};
    line-height: ${isAr ? '2.05' : '1.8'};
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .cover {
    min-height: 245mm;
    padding: 28mm 18mm;
    background: #fcfaf5;
    border-${isAr ? 'right' : 'left'}: 5px solid #9c5c2e;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    page-break-after: always;
  }
  .cover-tag {
    color: #9c5c2e;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.06em;
  }
  .cover-title {
    font-size: ${isAr ? '32px' : '28px'};
    font-weight: 700;
    line-height: 1.4;
    margin: 18px 0 12px;
  }
  .cover-sub {
    color: #6e6357;
    font-size: 14px;
    line-height: 1.7;
  }
  .cover-meta {
    color: #6e6357;
    font-size: 11.5px;
    line-height: 2;
    border-top: 1px solid #e5dccb;
    padding-top: 14px;
  }
  .section {
    margin-bottom: 18px;
    page-break-inside: avoid;
  }
  h2 {
    color: #9c5c2e;
    font-size: ${isAr ? '17px' : '15px'};
    margin: 18px 0 8px;
    padding-bottom: 4px;
    border-bottom: 1px solid #ece3d5;
  }
  h2.exam { color: #b72924; }
  h2.blue { color: #2e6ba8; }
  h3 {
    color: #9c5c2e;
    font-size: 14px;
    margin: 22px 0 8px;
    padding: 6px 10px;
    background: #faf5ec;
    border-radius: 6px;
  }
  p.para {
    margin: 0 0 8px;
    text-indent: ${isAr || isEn ? '0' : '2em'};
    text-align: justify;
  }
  p.bullet {
    margin: 0 0 6px;
    padding-${isAr ? 'right' : 'left'}: 12px;
  }
  .bi-card {
    margin: 8px 0;
    padding: 9px 12px;
    border: 1px solid #e5dccb;
    border-radius: 8px;
    background: #fcfaf6;
    page-break-inside: avoid;
  }
  .bi-ar {
    font-family: 'Amiri', 'Scheherazade New', 'Geeza Pro', serif;
    font-size: 16.5px;
    line-height: 1.95;
    direction: rtl;
    text-align: right;
    color: #1c1712;
  }
  .bi-zh {
    font-size: 12px;
    color: #544a3f;
    margin-top: 4px;
  }
  .print-bar {
    position: sticky;
    top: 0;
    z-index: 10;
    background: #211c17;
    color: #fff;
    padding: 10px 18px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-family: system-ui, sans-serif;
    font-size: 13px;
  }
  .print-btn {
    background: #9c5c2e;
    color: #fff;
    border: none;
    border-radius: 6px;
    padding: 6px 14px;
    font-weight: 600;
    cursor: pointer;
  }
  @media print { .print-bar { display: none !important; } }
</style>
</head>
<body>
  <div class="print-bar">
    <span>${escapeHtml(title)} — 请在弹出打印框中选择「存储为 PDF / Save as PDF」</span>
    <button class="print-btn" onclick="window.print()">立即保存 PDF</button>
  </div>
  ${htmlBody}
  <script>setTimeout(function(){ try { window.print(); } catch(e){} }, 350);</script>
</body>
</html>`;

  const w = window.open('', '_blank', 'width=940,height=780');
  if (!w) return false;
  w.document.open();
  w.document.write(fullDoc);
  w.document.close();
  return true;
}

export const WholeBookStudyStudioModal: React.FC<WholeBookStudyStudioModalProps> = ({
  open,
  book,
  units = [],
  currentExcerpt = '',
  dark = false,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<'essence' | 'pages'>('essence');
  const [essenceLang, setEssenceLang] = useState<EssenceLanguage>('zh');
  const [essenceMap, setEssenceMap] = useState<Partial<Record<EssenceLanguage, WholeBookEssencePayload>>>({});
  const [essenceBusy, setEssenceBusy] = useState(false);
  const [essenceError, setEssenceError] = useState('');

  const [pageCards, setPageCards] = useState<Record<number, PageStudyCardItem>>({});
  const [selectedUnitIdx, setSelectedUnitIdx] = useState<number>(1);
  const [scanBusy, setScanBusy] = useState(false);
  const [scanStatus, setScanStatus] = useState('');
  const stopScanRef = useRef(false);

  const resolvedUnits = useMemo<WholeBookStudyUnitSource[]>(() => {
    if (units.length > 0) return units;
    const bookChapters = Array.isArray((book as any).chapters) ? ((book as any).chapters as any[]) : [];
    if (bookChapters.length > 0) {
      return bookChapters.map((ch, idx) => ({
        unitIndex: idx + 1,
        unitLabel: ch?.title ? `第 ${idx + 1} 章 · ${String(ch.title)}` : `第 ${idx + 1} 章`,
        text: String(ch?.content || ''),
      }));
    }
    const fallbackText = currentExcerpt || String((book as any).content || book.description || '');
    return fallbackText.trim()
      ? [{ unitIndex: 1, unitLabel: '当前阅读内容', text: fallbackText }]
      : [];
  }, [units, book, currentExcerpt]);

  // Load persisted caches from localStorage when opened
  useEffect(() => {
    if (!open) return;
    try {
      const loaded: Partial<Record<EssenceLanguage, WholeBookEssencePayload>> = {};
      (['zh', 'ar', 'en'] as EssenceLanguage[]).forEach((lg) => {
        const raw = localStorage.getItem(`one_lib_essence_v1::${book.id}::${lg}`);
        if (raw) {
          const parsed = JSON.parse(raw) as WholeBookEssencePayload;
          if (parsed?.whatBookIsAbout) loaded[lg] = parsed;
        }
      });
      setEssenceMap(loaded);

      const rawPages = localStorage.getItem(`one_lib_page_cards_v1::${book.id}`);
      if (rawPages) {
        const parsed = JSON.parse(rawPages) as Record<number, PageStudyCardItem>;
        if (parsed && typeof parsed === 'object') setPageCards(parsed);
      }
    } catch {
      // ignore storage errors
    }
  }, [open, book.id]);

  const buildSampleExcerpts = useCallback((): string => {
    if (resolvedUnits.length === 0) {
      return (currentExcerpt || book.description || '').slice(0, 9000);
    }
    const maxSamples = Math.min(8, resolvedUnits.length);
    const picked: WholeBookStudyUnitSource[] = [];
    if (resolvedUnits.length <= maxSamples) {
      picked.push(...resolvedUnits);
    } else {
      for (let i = 0; i < maxSamples; i++) {
        const idx = Math.round((i / Math.max(1, maxSamples - 1)) * (resolvedUnits.length - 1));
        const item = resolvedUnits[idx];
        if (item && !picked.includes(item)) picked.push(item);
      }
    }
    return picked
      .map((u) => `【${u.unitLabel}】\n${u.text.slice(0, 1200)}`)
      .join('\n\n')
      .slice(0, 10000);
  }, [resolvedUnits, currentExcerpt, book.description]);

  const generateEssence = useCallback(
    async (lang: EssenceLanguage, force = false): Promise<WholeBookEssencePayload | null> => {
      setEssenceLang(lang);
      if (!force && essenceMap[lang]) return essenceMap[lang]!;
      setEssenceBusy(true);
      setEssenceError('');
      try {
        const res = await fetch('/api/library/ai/whole-book-essence', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            bookId: book.id,
            bookTitle: book.title,
            author: book.author || '',
            content: buildSampleExcerpts(),
            lang,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data?.success || !data?.essence) {
          throw new Error(data?.error || '整书精华生成失败，请稍后重试。');
        }
        const payload: WholeBookEssencePayload = {
          language: lang,
          whatBookIsAbout: String(data.essence.whatBookIsAbout || ''),
          coreValues: String(data.essence.coreValues || ''),
          authorPhilosophy: String(data.essence.authorPhilosophy || ''),
          essentialHighlights: String(data.essence.essentialHighlights || ''),
          keyContrasts: String(data.essence.keyContrasts || ''),
          timelessQuotes: String(data.essence.timelessQuotes || ''),
          fullText: String(data.essence.fullText || ''),
          generatedAt: new Date().toISOString(),
        };
        setEssenceMap((prev) => {
          const next = { ...prev, [lang]: payload };
          try {
            localStorage.setItem(`one_lib_essence_v1::${book.id}::${lang}`, JSON.stringify(payload));
          } catch {}
          return next;
        });
        return payload;
      } catch (err: any) {
        setEssenceError(err?.message || '网络波动，请稍后重试。');
        return null;
      } finally {
        setEssenceBusy(false);
      }
    },
    [book.id, book.title, book.author, essenceMap, buildSampleExcerpts],
  );

  const exportEssencePdf = useCallback(
    async (lang: EssenceLanguage) => {
      const report = essenceMap[lang] || (await generateEssence(lang, false));
      if (!report) return;
      const isAr = lang === 'ar';
      const isEn = lang === 'en';
      const headings = isAr
        ? [
            'أولاً · ملخص الكتاب الشامل: عمَّ يتحدث الكتاب',
            'ثانياً · القيم الجوهرية والمبادئ الأساسية',
            'ثالثاً · فكر المؤلف وما يريد إيصاله للقارئ',
            'رابعاً · أهم المحاور ونقاط الامتحان الجوهرية',
            'خامساً · أبرز المقارنات والتمايزات الفكرية',
            'سادساً · أبرز الاقتباسات والثمار العملية',
          ]
        : isEn
          ? [
              'I. Executive Overview — What This Book Is About',
              'II. Core Values & Foundational Principles',
              "III. Author's Central Philosophy & Message",
              'IV. Essential Takeaways & Exam Highlights',
              'V. Key Contrasts & Conceptual Distinctions',
              'VI. Memorable Quotes & Lasting Reader Takeaways',
            ]
          : [
              '一、整本书到底讲了什么（精选总览）',
              '二、整本书体现的核心价值观',
              '三、作者最想表达的核心思想与写书初衷',
              '四、全书精选核心重点与考试必考点',
              '五、全书贯穿的核心对比与概念辨析',
              '六、经典原词金句与读完带走的启发',
            ];

      const coverTag = isAr
        ? 'EARTH ONE · الخلاصة التنفيذية المنتقاة للكتاب بالكامل'
        : isEn
          ? 'EARTH ONE · EXECUTIVE WHOLE-BOOK ESSENCE EDITION'
          : 'EARTH ONE · 整书精华总览典藏版（核心价值观与作者思想精选）';
      const coverSub = isAr
        ? 'عمَّ يتحدث الكتاب · القيم الجوهرية · فكر المؤلف · أهم المحاور والمقارنات'
        : isEn
          ? "What the Book Is About · Core Values · Author's Philosophy · Key Takeaways"
          : '整本书讲了什么 · 核心价值观 · 作者思想 · 精选重点与深度对比';

      const dateStr = new Date().toLocaleString();
      const bodyHtml = `
        <section class="cover">
          <div>
            <div class="cover-tag">${escapeHtml(coverTag)}</div>
            <div class="cover-title">${escapeHtml(isAr ? `«${book.title}»` : isEn ? book.title : `《${book.title}》`)}</div>
            <div class="cover-sub">${escapeHtml(coverSub)}</div>
          </div>
          <div class="cover-meta">
            <div>${isAr ? 'المؤلف' : isEn ? 'Author' : '作者'}：${escapeHtml(book.author || '—')}</div>
            <div>${isAr ? 'اللغة' : isEn ? 'Language' : '版本语言'}：${isAr ? 'العربية الفصحى (RTL)' : isEn ? 'English' : '简体中文'}</div>
            <div>${isAr ? 'التاريخ' : isEn ? 'Exported' : '生成时间'}：${escapeHtml(dateStr)}</div>
          </div>
        </section>
        ${report.whatBookIsAbout ? `<section class="section"><h2>${escapeHtml(headings[0])}</h2>${formatProseHtml(report.whatBookIsAbout, isAr)}</section>` : ''}
        ${report.coreValues ? `<section class="section"><h2>${escapeHtml(headings[1])}</h2>${formatProseHtml(report.coreValues, isAr)}</section>` : ''}
        ${report.authorPhilosophy ? `<section class="section"><h2 class="blue">${escapeHtml(headings[2])}</h2>${formatProseHtml(report.authorPhilosophy, isAr)}</section>` : ''}
        ${report.essentialHighlights ? `<section class="section"><h2 class="exam">${escapeHtml(headings[3])}</h2>${formatProseHtml(report.essentialHighlights, isAr)}</section>` : ''}
        ${report.keyContrasts ? `<section class="section"><h2 class="blue">${escapeHtml(headings[4])}</h2>${formatProseHtml(report.keyContrasts, isAr)}</section>` : ''}
        ${report.timelessQuotes ? `<section class="section"><h2>${escapeHtml(headings[5])}</h2>${formatProseHtml(report.timelessQuotes, isAr)}</section>` : ''}
      `;
      const suffix = isAr ? 'العربية' : isEn ? 'English' : '中文';
      openPrintablePdfWindow(`《${book.title}》_整书精华总览_${suffix}`, bodyHtml, lang);
    },
    [book.title, book.author, essenceMap, generateEssence],
  );

  const explainUnit = useCallback(
    async (unit: WholeBookStudyUnitSource): Promise<PageStudyCardItem | null> => {
      const res = await fetch('/api/library/ai/page-study-card', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          bookId: book.id,
          bookTitle: book.title,
          author: book.author || '',
          unitLabel: unit.unitLabel,
          text: unit.text.slice(0, 3400),
          lang: 'zh',
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success || !data?.card) return null;
      const card: PageStudyCardItem = {
        unitIndex: unit.unitIndex,
        unitLabel: unit.unitLabel,
        whatItSays: String(data.card.whatItSays || ''),
        keyPoints: Array.isArray(data.card.keyPoints) ? data.card.keyPoints.map(String) : [],
        examMustKnows: Array.isArray(data.card.examMustKnows) ? data.card.examMustKnows.map(String) : [],
        arabicChineseBilingual: Array.isArray(data.card.arabicChineseBilingual) ? data.card.arabicChineseBilingual : [],
        comparisons: String(data.card.comparisons || ''),
        coreValues: String(data.card.coreValues || ''),
        keyTermsAndQuotes: String(data.card.keyTermsAndQuotes || ''),
      };
      setPageCards((prev) => {
        const next = { ...prev, [unit.unitIndex]: card };
        try {
          localStorage.setItem(`one_lib_page_cards_v1::${book.id}`, JSON.stringify(next));
        } catch {}
        return next;
      });
      return card;
    },
    [book.id, book.title, book.author],
  );

  const scanAllUnits = useCallback(async () => {
    if (scanBusy || resolvedUnits.length === 0) return;
    stopScanRef.current = false;
    setScanBusy(true);
    const pending = resolvedUnits.filter((u) => !pageCards[u.unitIndex] && u.text.trim().length >= 16);
    for (let i = 0; i < pending.length; i++) {
      if (stopScanRef.current) break;
      const u = pending[i];
      setScanStatus(`正在显微精讲 ${u.unitLabel}（${i + 1} / ${pending.length}）…`);
      await explainUnit(u);
    }
    setScanBusy(false);
    setScanStatus('');
  }, [scanBusy, resolvedUnits, pageCards, explainUnit]);

  const exportFullPageByPagePdf = useCallback(() => {
    const ordered = Object.values(pageCards).sort((a, b) => a.unitIndex - b.unitIndex);
    const zhEssence = essenceMap.zh;
    if (ordered.length === 0 && !zhEssence) return;

    const essenceSection = zhEssence
      ? `
        <section class="section">
          <h2>第一篇 · 整书精华总览与核心价值观</h2>
          ${formatProseHtml(zhEssence.whatBookIsAbout, false)}
          <h2>核心价值观</h2>
          ${formatProseHtml(zhEssence.coreValues, false)}
          <h2 class="blue">作者思想与读者收获</h2>
          ${formatProseHtml(zhEssence.authorPhilosophy, false)}
        </section>`
      : '';

    const pagesHtml = ordered
      .map(
        (c) => `
      <section class="section">
        <h3>【${escapeHtml(c.unitLabel)}】</h3>
        <p class="para"><strong>细微精讲：</strong>${escapeHtml(c.whatItSays)}</p>
        ${c.keyPoints.length ? `<h2 class="blue">核心重点</h2>${c.keyPoints.map((p) => `<p class="bullet">• ${escapeHtml(p)}</p>`).join('')}` : ''}
        ${c.examMustKnows.length ? `<h2 class="exam">考试必考点与必背知识点</h2>${c.examMustKnows.map((e) => `<p class="bullet">★ ${escapeHtml(e)}</p>`).join('')}` : ''}
        ${
          c.arabicChineseBilingual.length
            ? `<h2 class="blue">阿汉双语必背对照（保留阿语原文 + 汉译）</h2>${c.arabicChineseBilingual
                .map(
                  (bi) => `<div class="bi-card"><div class="bi-ar">${escapeHtml(bi.arabic)}</div><div class="bi-zh">译：${escapeHtml(bi.chinese)}${bi.examNote ? ` [${escapeHtml(bi.examNote)}]` : ''}</div></div>`,
                )
                .join('')}`
            : ''
        }
        ${c.comparisons ? `<h2 class="blue">深度对比与辨析</h2>${formatProseHtml(c.comparisons, false)}` : ''}
        ${c.coreValues ? `<h2>核心价值观</h2>${formatProseHtml(c.coreValues, false)}` : ''}
      </section>`,
      )
      .join('\n');

    const bodyHtml = `
      <section class="cover">
        <div>
          <div class="cover-tag">EARTH ONE · 整书与逐页显微级 AI 精讲完整版</div>
          <div class="cover-title">《${escapeHtml(book.title)}》</div>
          <div class="cover-sub">全书总纲 · 逐页显微精讲 · 考试必考点 · 阿汉双语原文对照</div>
        </div>
        <div class="cover-meta">
          <div>作者：${escapeHtml(book.author || '—')}</div>
          <div>已精讲单元：${ordered.length} / ${Math.max(1, resolvedUnits.length)}</div>
          <div>导出时间：${escapeHtml(new Date().toLocaleString())}</div>
        </div>
      </section>
      ${essenceSection}
      ${pagesHtml}
    `;
    openPrintablePdfWindow(`《${book.title}》_ONE逐页完整AI精讲`, bodyHtml, 'zh');
  }, [book.title, book.author, pageCards, essenceMap.zh, resolvedUnits.length]);

  const exportAnkiCsv = useCallback(() => {
    const ordered = Object.values(pageCards).sort((a, b) => a.unitIndex - b.unitIndex);
    const esc = (s: string) => `"${String(s || '').replace(/"/g, '""').replace(/\n/g, '<br>')}"`;
    const rows = ['Front,Back,Hint,Book,Category'];
    for (const c of ordered) {
      for (const ex of c.examMustKnows) {
        rows.push(`${esc(`【${c.unitLabel} · 考试必考点】`)},${esc(ex)},${esc(c.keyPoints[0] || '')},${esc(book.title)},${esc('考试必考点')}`);
      }
      for (const bi of c.arabicChineseBilingual) {
        rows.push(`${esc(bi.arabic)},${esc(bi.chinese)},${esc(bi.examNote || '阿汉双语必背')},${esc(book.title)},${esc('阿汉双语')}`);
      }
    }
    if (rows.length <= 1) return;
    const blob = new Blob(['\uFEFF' + rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${book.title.slice(0, 40)}_ONE背考卡_Anki.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [pageCards, book.title]);

  if (!open) return null;

  const activeEssence = essenceMap[essenceLang];
  const isAr = essenceLang === 'ar';
  const activeUnit = resolvedUnits.find((u) => u.unitIndex === selectedUnitIdx) || resolvedUnits[0];
  const activeCard = activeUnit ? pageCards[activeUnit.unitIndex] : undefined;
  const completedCount = Object.keys(pageCards).length;

  return (
    <div className="fixed inset-0 z-[260] flex items-center justify-center bg-black/55 backdrop-blur-sm p-3 sm:p-6">
      <div
        className={`w-full max-w-5xl h-[86vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden ${
          dark ? 'bg-[#161513] text-[#ece8df] border-white/12' : 'bg-[#fcfaf5] text-[#211c17] border-[#e2d9c8]'
        }`}
      >
        {/* Top Studio Header */}
        <div className="px-5 py-3.5 border-b border-current/10 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <BookOpen className="w-4 h-4 text-[#9c5c2e] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-[15px] font-bold truncate">《{book.title}》· 整书精华与逐页显微精讲工坊</h2>
              <p className="text-[11px] opacity-65 truncate">
                支持独立导出中/阿(RTL)/英「整书精华 PDF」+ 保留完整「逐页必考点 PDF」与 Anki 背考卡
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('essence')}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold transition ${
                activeTab === 'essence' ? 'bg-[#9c5c2e] text-white' : 'bg-black/5 dark:bg-white/8 hover:opacity-85'
              }`}
            >
              整书精华总览（三语）
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('pages')}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold transition ${
                activeTab === 'pages' ? 'bg-[#9c5c2e] text-white' : 'bg-black/5 dark:bg-white/8 hover:opacity-85'
              }`}
            >
              逐页/逐章精讲 ({completedCount}/{Math.max(1, resolvedUnits.length)})
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭"
              className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-black/8 dark:hover:bg-white/10"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* TAB 1: TRILINGUAL WHOLE-BOOK ESSENCE */}
        {activeTab === 'essence' ? (
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            <div className="rounded-xl p-3.5 border border-[#9c5c2e]/25 bg-[#9c5c2e]/[0.05] flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-1.5">
                {([
                  ['zh', '简体中文'],
                  ['ar', 'العربية 阿语 (RTL)'],
                  ['en', 'English 英语'],
                ] as [EssenceLanguage, string][]).map(([code, label]) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setEssenceLang(code)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold transition ${
                      essenceLang === code ? 'bg-[#9c5c2e] text-white' : 'bg-black/5 dark:bg-white/10'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={essenceBusy}
                  onClick={() => void generateEssence(essenceLang, Boolean(activeEssence))}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#9c5c2e] text-white hover:opacity-90 disabled:opacity-50"
                >
                  {essenceBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  {essenceBusy ? '正在提炼精华…' : activeEssence ? '重新提炼' : '一键生成整书精华'}
                </button>
                <button
                  type="button"
                  disabled={essenceBusy}
                  onClick={() => void exportEssencePdf(essenceLang)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#297a57] text-white hover:opacity-90 disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  导出{essenceLang === 'ar' ? '阿语 RTL ' : essenceLang === 'en' ? '英语 ' : '中文'}精华 PDF
                </button>
              </div>
            </div>

            {essenceError && (
              <div className="rounded-lg px-3.5 py-2.5 text-xs bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20">
                {essenceError}
              </div>
            )}

            {essenceBusy && !activeEssence ? (
              <div className="py-16 flex flex-col items-center gap-3 text-center opacity-80">
                <Loader2 className="w-7 h-7 animate-spin text-[#9c5c2e]" />
                <p className="text-sm font-medium">正在通读全书并凝练核心价值观、作者思想与精选要点…</p>
              </div>
            ) : activeEssence ? (
              <div dir={isAr ? 'rtl' : 'ltr'} className="space-y-4">
                {[
                  {
                    t: isAr ? 'أولاً · ملخص الكتاب الشامل' : essenceLang === 'en' ? 'I. What This Book Is About' : '一、整本书到底讲了什么（精选总览）',
                    v: activeEssence.whatBookIsAbout,
                    cls: 'border-[#9c5c2e]/25',
                  },
                  {
                    t: isAr ? 'ثانياً · القيم الجوهرية والمبادئ الأساسية' : essenceLang === 'en' ? 'II. Core Values & Principles' : '二、整本书体现的核心价值观',
                    v: activeEssence.coreValues,
                    cls: 'border-[#9c5c2e]/35 bg-[#9c5c2e]/[0.04]',
                  },
                  {
                    t: isAr ? 'ثالثاً · فكر المؤلف وما يريد إيصاله' : essenceLang === 'en' ? "III. Author's Central Philosophy" : '三、作者最想表达的思想与写书初衷',
                    v: activeEssence.authorPhilosophy,
                    cls: 'border-[#2e6ba8]/30 bg-[#2e6ba8]/[0.04]',
                  },
                  {
                    t: isAr ? 'رابعاً · أهم المحاور ونقاط الامتحان' : essenceLang === 'en' ? 'IV. Essential Takeaways & Exam Highlights' : '四、全书精选核心重点与考试必考点',
                    v: activeEssence.essentialHighlights,
                    cls: 'border-[#b72924]/30 bg-[#b72924]/[0.04]',
                  },
                  {
                    t: isAr ? 'خامساً · أبرز المقارنات والتمايزات' : essenceLang === 'en' ? 'V. Key Contrasts & Distinctions' : '五、全书贯穿的核心对比与辨析',
                    v: activeEssence.keyContrasts,
                    cls: 'border-current/12',
                  },
                  {
                    t: isAr ? 'سادساً · أبرز الاقتباسات والثمار العملية' : essenceLang === 'en' ? 'VI. Memorable Quotes & Takeaways' : '六、经典原词金句与现实启发',
                    v: activeEssence.timelessQuotes,
                    cls: 'border-current/12',
                  },
                ]
                  .filter((sec) => sec.v.trim())
                  .map((sec) => (
                    <div key={sec.t} className={`rounded-xl p-4 border ${sec.cls}`}>
                      <h3 className="text-[13.5px] font-bold text-[#9c5c2e] mb-2">{sec.t}</h3>
                      <div
                        className="text-[13.5px] leading-relaxed whitespace-pre-line"
                        style={isAr ? { fontFamily: '"Amiri", "Scheherazade New", serif', fontSize: '16px', lineHeight: 2.0 } : undefined}
                      >
                        {sec.v}
                      </div>
                    </div>
                  ))}
              </div>
            ) : (
              <div className="py-16 flex flex-col items-center gap-3 text-center max-w-lg mx-auto">
                <GraduationCap className="w-10 h-10 text-[#9c5c2e]" />
                <h3 className="text-base font-bold">三语「整书精华总览」已就绪</h3>
                <p className="text-xs opacity-70 leading-relaxed">
                  区别于一页一页的逐页精讲，这里专门为你凝练「整本书讲了什么、核心价值观、作者最想表达的思想、精选重点与对比」，支持一键生成并导出 <strong>简体中文 / العربية 阿语(RTL) / English 英语</strong> 三语独立精华 PDF！
                </p>
                <button
                  type="button"
                  onClick={() => void generateEssence(essenceLang, false)}
                  className="mt-1 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-[#9c5c2e] text-white"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  立即生成{essenceLang === 'ar' ? '阿语 (RTL) ' : essenceLang === 'en' ? '英语 ' : '中文'}整书精华
                </button>
              </div>
            )}
          </div>
        ) : (
          /* TAB 2: PAGE-BY-PAGE GRANULAR COMMENTARY + EXAM MUST-KNOWS + AR-ZH BILINGUAL + FULL PDF */
          <div className="flex-1 flex min-h-0">
            <aside className="w-60 shrink-0 border-r border-current/10 flex flex-col p-3 gap-2">
              <div className="flex items-center justify-between gap-1">
                {scanBusy ? (
                  <button
                    type="button"
                    onClick={() => { stopScanRef.current = true; }}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-red-600 text-white"
                  >
                    <Square className="w-3 h-3" /> 暂停（保留已完成）
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void scanAllUnits()}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-[#9c5c2e] text-white"
                  >
                    <Layers className="w-3.5 h-3.5" /> 逐章扫描精讲
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={completedCount === 0}
                  onClick={exportFullPageByPagePdf}
                  className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-[#2e6ba8] text-white disabled:opacity-40"
                >
                  <FileText className="w-3 h-3" /> 逐页完整 PDF
                </button>
                <button
                  type="button"
                  disabled={completedCount === 0}
                  onClick={exportAnkiCsv}
                  className="px-2 py-1.5 rounded-lg text-[11px] font-semibold border border-[#9c5c2e]/35 text-[#9c5c2e] disabled:opacity-40"
                >
                  Anki 卡
                </button>
              </div>

              {scanStatus && <p className="text-[10.5px] text-[#9c5c2e]">{scanStatus}</p>}

              <div className="flex-1 overflow-y-auto space-y-1 pr-1">
                {resolvedUnits.map((u) => {
                  const done = Boolean(pageCards[u.unitIndex]);
                  const sel = selectedUnitIdx === u.unitIndex;
                  return (
                    <button
                      key={u.unitIndex}
                      type="button"
                      onClick={() => setSelectedUnitIdx(u.unitIndex)}
                      className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-1.5 transition ${
                        sel ? 'bg-[#9c5c2e] text-white font-semibold' : 'hover:bg-black/5 dark:hover:bg-white/8'
                      }`}
                    >
                      <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${done ? (sel ? 'text-white' : 'text-emerald-600') : 'opacity-25'}`} />
                      <span className="truncate">{u.unitLabel}</span>
                    </button>
                  );
                })}
              </div>
            </aside>

            <main className="flex-1 overflow-y-auto p-5 space-y-4">
              {activeCard ? (
                <>
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-bold">{activeCard.unitLabel}</h3>
                    {activeUnit && (
                      <button
                        type="button"
                        onClick={() => void explainUnit(activeUnit)}
                        className="text-xs px-2.5 py-1 rounded-md border border-current/15 hover:bg-black/5"
                      >
                        重新精讲本节
                      </button>
                    )}
                  </div>
                  <div className="rounded-xl p-4 border border-current/10">
                    <h4 className="text-xs font-bold text-[#9c5c2e] mb-1.5">一、细微精讲（本节讲了什么）</h4>
                    <p className="text-[13px] leading-relaxed whitespace-pre-line">{activeCard.whatItSays}</p>
                  </div>
                  {activeCard.examMustKnows.length > 0 && (
                    <div className="rounded-xl p-4 border border-[#b72924]/30 bg-[#b72924]/[0.04]">
                      <h4 className="text-xs font-bold text-[#b72924] mb-1.5">二、考试必考点与必背知识点</h4>
                      <ul className="space-y-1.5 text-[13px]">
                        {activeCard.examMustKnows.map((pt, i) => (
                          <li key={i}>★ {pt}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {activeCard.arabicChineseBilingual.length > 0 && (
                    <div className="rounded-xl p-4 border border-[#2e6ba8]/30 bg-[#2e6ba8]/[0.04] space-y-2.5">
                      <h4 className="text-xs font-bold text-[#2e6ba8]">三、阿汉双语必背对照（保留阿语原文 + 汉译）</h4>
                      {activeCard.arabicChineseBilingual.map((bi, i) => (
                        <div key={i} className="rounded-lg p-3 bg-white/70 dark:bg-black/25 border border-current/10">
                          <div dir="rtl" className="text-right text-base leading-loose" style={{ fontFamily: '"Amiri", "Scheherazade New", serif' }}>
                            {bi.arabic}
                          </div>
                          <div className="text-xs opacity-80 mt-1">
                            译：{bi.chinese}
                            {bi.examNote ? ` · [${bi.examNote}]` : ''}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {activeCard.comparisons && (
                    <div className="rounded-xl p-4 border border-current/10">
                      <h4 className="text-xs font-bold text-[#2e6ba8] mb-1.5">四、深度对比与辨析</h4>
                      <p className="text-[13px] leading-relaxed whitespace-pre-line">{activeCard.comparisons}</p>
                    </div>
                  )}
                  {activeCard.coreValues && (
                    <div className="rounded-xl p-4 border border-[#9c5c2e]/25 bg-[#9c5c2e]/[0.04]">
                      <h4 className="text-xs font-bold text-[#9c5c2e] mb-1.5">五、核心价值观与读者收获</h4>
                      <p className="text-[13px] leading-relaxed whitespace-pre-line">{activeCard.coreValues}</p>
                    </div>
                  )}
                </>
              ) : activeUnit ? (
                <div className="py-16 flex flex-col items-center gap-3 text-center">
                  <p className="text-sm font-semibold">{activeUnit.unitLabel}</p>
                  <p className="text-xs opacity-65 max-w-md">点击下方按钮立即对本节生成【细微精讲 + 考试必考点 + 阿汉原文对照 + 深度对比 + 核心价值观】。</p>
                  <button
                    type="button"
                    onClick={() => void explainUnit(activeUnit)}
                    className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#9c5c2e] text-white"
                  >
                    立即精讲本节
                  </button>
                </div>
              ) : null}
            </main>
          </div>
        )}
      </div>
    </div>
  );
};
