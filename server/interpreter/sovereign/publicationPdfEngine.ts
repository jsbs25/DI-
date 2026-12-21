/**
 * ONE 独一出版级多脚本矢量 PDF 排版引擎
 * Publication-Grade Editorial HTML + Vector SVG Mind Map + Multi-Script Vector PDFKit Engine
 *
 * Aesthetic: Ceramic Paper (#FAF9F6) × Deep Ink (#1B1E23) × Cinnabar Seal (#C83E21)
 * Guarantees:
 *  - NEVER dumps messy chat bubbles; renders an editorial monograph / executive dossier.
 *  - Draws true crisp vector Mind Maps (SVG in HTML/Playwright; native Bezier vector curves in PDFKit).
 *  - Multi-script font selection (NotoSansSC for CJK, NotoNaskhArabic + RTL reshaping for Arabic, NotoSans for Latin/Cyrillic).
 *  - Supports selective inclusion of all 5 user-selected innovative modules.
 */
import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { escapeHtml, reshapeArabicForPdfKit } from '../pdfEngine.ts';
import { isRtlLanguage } from '../languages.ts';
import type {
  DossierModuleSelection,
  PublicationDossier,
  PublicationMindMap,
} from './dossierSynthesizer.ts';

export interface GeneratedDossierPdf {
  buffer: Buffer;
  pageCount: number;
  engine: 'playwright-chromium' | 'pdfkit-sovereign-vector';
}

export const DEFAULT_DOSSIER_MODULES: DossierModuleSelection = {
  includeMindMapAndHighlights: true,
  includeQaAndTimeline: true,
  includeQuizAndReviewPlan: true,
  includeGlossaryFlashcards: true,
  includeCornellParallel: true,
};

const FONT_CACHE_DIR = path.resolve(process.cwd(), 'data', 'interpreter', 'fonts');

function pickFont(candidates: string[]): string | null {
  for (const p of candidates) {
    try {
      if (fs.existsSync(p) && fs.statSync(p).size > 8192) return p;
    } catch {}
  }
  return null;
}

/**
 * Generates a crisp, self-contained Vector SVG Mind Map from `PublicationMindMap`.
 */
export function renderMindMapSvg(mindMap: PublicationMindMap): string {
  const branches = mindMap.branches.slice(0, 6);
  const rowHeight = 76;
  const paddingY = 26;
  const totalHeight = Math.max(240, branches.length * rowHeight + paddingY * 2);
  const svgW = 820;
  const rootX = 24;
  const rootW = 186;
  const rootH = 54;
  const rootY = Math.round((totalHeight - rootH) / 2);

  const branchX = 264;
  const branchW = 216;
  const leafX = 534;
  const leafW = 262;

  const palette = ['#0071E3', '#0369A1', '#0F766E', '#4F46E5', '#334155', '#64748B'];
  const parts: string[] = [];

  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} ${totalHeight}" width="100%" style="display:block;max-width:100%;height:auto;font-family:'Noto Sans SC','Plus Jakarta Sans',sans-serif;">`,
  );
  parts.push(`<rect x="0" y="0" width="${svgW}" height="${totalHeight}" rx="12" fill="#F8FAFC" stroke="#E2E8F0" stroke-width="1"/>`);

  // Branches + Leaves
  branches.forEach((b, idx) => {
    const color = palette[idx % palette.length];
    const cy = paddingY + idx * rowHeight + rowHeight / 2;
    const by = cy - 22;

    const c1x = rootX + rootW + 26;
    const c2x = branchX - 26;
    parts.push(
      `<path d="M ${rootX + rootW} ${rootY + rootH / 2} C ${c1x} ${rootY + rootH / 2}, ${c2x} ${cy}, ${branchX} ${cy}" fill="none" stroke="${color}" stroke-width="1.8" stroke-opacity="0.78"/>`,
    );

    parts.push(
      `<rect x="${branchX}" y="${by}" width="${branchW}" height="44" rx="8" fill="#FFFFFF" stroke="${color}" stroke-width="1.4"/>`,
    );
    parts.push(`<circle cx="${branchX + 14}" cy="${cy}" r="4" fill="${color}"/>`);
    const bLabel = b.title.length > 16 ? `${b.title.slice(0, 15)}…` : b.title;
    parts.push(
      `<text x="${branchX + 26}" y="${cy + 4}" font-size="12.5" font-weight="600" fill="#1D1D1F">${escapeHtml(bLabel)}</text>`,
    );

    const leavesText = (b.children || []).slice(0, 3).join(' · ') || b.emphasis || '核心分支';
    const leafTrunc = leavesText.length > 34 ? `${leavesText.slice(0, 33)}…` : leavesText;
    parts.push(
      `<path d="M ${branchX + branchW} ${cy} C ${branchX + branchW + 22} ${cy}, ${leafX - 22} ${cy}, ${leafX} ${cy}" fill="none" stroke="#CBD5E1" stroke-width="1.2"/>`,
    );
    parts.push(
      `<rect x="${leafX}" y="${cy - 18}" width="${leafW}" height="36" rx="7" fill="#F1F5F9" stroke="#E2E8F0" stroke-width="1"/>`,
    );
    parts.push(
      `<text x="${leafX + 12}" y="${cy + 4}" font-size="11" fill="#334155">${escapeHtml(leafTrunc)}</text>`,
    );
  });

  // Central Root Node
  parts.push(
    `<rect x="${rootX}" y="${rootY}" width="${rootW}" height="${rootH}" rx="10" fill="#1D1D1F"/>`,
  );
  parts.push(`<rect x="${rootX + 10}" y="${rootY + 12}" width="4" height="${rootH - 24}" rx="2" fill="#0071E3"/>`);
  const rootLabel = mindMap.centralTopic.length > 13 ? `${mindMap.centralTopic.slice(0, 12)}…` : mindMap.centralTopic;
  parts.push(
    `<text x="${rootX + 24}" y="${rootY + 32}" font-size="13.5" font-weight="700" fill="#FFFFFF">${escapeHtml(rootLabel)}</text>`,
  );

  parts.push('</svg>');
  return parts.join('');
}

/**
 * Renders the full Publication-Grade Editorial HTML document (used for both
 * browser preview/print AND Playwright Chromium print-to-PDF).
 */
export function renderPublicationDossierHtml(
  dossier: PublicationDossier,
  modules: DossierModuleSelection = DEFAULT_DOSSIER_MODULES,
): string {
  const sceneBadge =
    dossier.sceneType === 'classroom'
      ? '课堂深度讲义'
      : dossier.sceneType === 'meeting'
        ? '高层会议精编纪要'
        : dossier.sceneType === 'call'
          ? '跨语种通话纪要'
          : '同声传译精编手册';

  const dateDisplay = new Date(dossier.generatedAt || Date.now()).toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const mindMapHtml =
    modules.includeMindMapAndHighlights && dossier.mindMap.branches.length > 0
      ? `
      <section class="section avoid-break">
        <div class="sec-head">
          <span class="sec-num">02</span>
          <h2>知识导图高清矢量图（无损缩放）</h2>
        </div>
        <div class="mindmap-frame">${renderMindMapSvg(dossier.mindMap)}</div>
      </section>`
      : '';

  const chaptersHtml = dossier.chapters
    .map(
      (ch) => `
      <article class="chapter">
        <div class="chapter-head">
          <h3><span class="ch-idx">${String(ch.index).padStart(2, '0')}</span> ${escapeHtml(ch.heading)}</h3>
          ${ch.timeRange ? `<span class="mono-meta">${escapeHtml(ch.timeRange)}</span>` : ''}
        </div>
        <p class="prose">${escapeHtml(ch.synthesizedProse)}</p>
        ${
          modules.includeMindMapAndHighlights && ch.examFocusPoints.length > 0
            ? `<div class="focus-box">
                <div class="focus-title">${dossier.sceneType === 'classroom' ? '老师核心考点与划重点' : '本节关键结论'}</div>
                <ul>${ch.examFocusPoints.map((pt) => `<li>${escapeHtml(pt)}</li>`).join('')}</ul>
              </div>`
            : ''
        }
        ${
          modules.includeMindMapAndHighlights && ch.goldenQuotes.length > 0
            ? ch.goldenQuotes
                .map(
                  (q) => `
                <blockquote class="quote-card">
                  <p class="quote-src">“${escapeHtml(q.quote)}”</p>
                  ${q.translation ? `<p class="quote-tr">${escapeHtml(q.translation)}</p>` : ''}
                  <footer>${escapeHtml(q.speaker)}${q.timestamp ? ` · ${escapeHtml(q.timestamp)}` : ''}</footer>
                </blockquote>`,
                )
                .join('')
            : ''
        }
      </article>`,
    )
    .join('');

  const qaAndTimelineHtml =
    modules.includeQaAndTimeline && (dossier.qaPairs.length > 0 || dossier.actionTimeline.length > 0)
      ? `
      <section class="section">
        <div class="sec-head">
          <span class="sec-num">03</span>
          <h2>${dossier.sceneType === 'classroom' ? '师生问答结构化与课后行动时间轴' : '核心问答与会议决议待办时间轴'}</h2>
        </div>
        ${
          dossier.qaPairs.length > 0
            ? `<div class="qa-list">
                ${dossier.qaPairs
                  .map(
                    (qa) => `
                  <div class="qa-item avoid-break">
                    <div class="qa-q"><span class="qa-tag">问</span> <strong>${escapeHtml(qa.asker)}</strong> <span class="mono-meta">${escapeHtml(qa.timestamp)}</span>：${escapeHtml(qa.question)}</div>
                    <div class="qa-a"><span class="qa-tag ans">答</span> <strong>${escapeHtml(qa.responder)}</strong>：${escapeHtml(qa.answer)}</div>
                    ${qa.keyTakeaway ? `<div class="qa-insight">要点提炼：${escapeHtml(qa.keyTakeaway)}</div>` : ''}
                  </div>`,
                  )
                  .join('')}
              </div>`
            : ''
        }
        ${
          dossier.actionTimeline.length > 0
            ? `<table class="editorial-table">
                <thead><tr><th style="width:12%">时间</th><th style="width:13%">类型</th><th style="width:18%">负责人</th><th>决议 / 待办事项</th><th style="width:16%">节点</th></tr></thead>
                <tbody>
                  ${dossier.actionTimeline
                    .map(
                      (item) => `
                    <tr>
                      <td class="mono-meta">${escapeHtml(item.timestamp || '—')}</td>
                      <td>${item.kind === 'decision' ? '决议' : item.kind === 'milestone' ? '里程碑' : '行动项'}</td>
                      <td><strong>${escapeHtml(item.owner)}</strong></td>
                      <td>${escapeHtml(item.description)}</td>
                      <td>${escapeHtml(item.deadline)}</td>
                    </tr>`,
                    )
                    .join('')}
                </tbody>
              </table>`
            : ''
        }
      </section>`
      : '';

  const glossaryHtml =
    modules.includeGlossaryFlashcards && dossier.glossary.length > 0
      ? `
      <section class="section">
        <div class="sec-head">
          <span class="sec-num">04</span>
          <h2>双语专业术语词典与闪卡清单</h2>
        </div>
        <table class="editorial-table">
          <thead><tr><th style="width:24%">原词 / 术语</th><th style="width:22%">精准译法</th><th>语境释义与课堂例句</th></tr></thead>
          <tbody>
            ${dossier.glossary
              .map(
                (g) => `
              <tr>
                <td><strong>${escapeHtml(g.term)}</strong>${g.phonetic ? `<div class="mono-meta">${escapeHtml(g.phonetic)}</div>` : ''}</td>
                <td class="cinnabar-ink"><strong>${escapeHtml(g.translation)}</strong></td>
                <td>${escapeHtml(g.definition)}${g.example ? `<div class="example-line">例：${escapeHtml(g.example)}</div>` : ''}</td>
              </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </section>`
      : '';

  const quizAndPlanHtml =
    modules.includeQuizAndReviewPlan && (dossier.selfTestQuiz.length > 0 || dossier.reviewSchedule.length > 0)
      ? `
      <section class="section">
        <div class="sec-head">
          <span class="sec-num">05</span>
          <h2>AI 随堂自测与遗忘曲线复习计划</h2>
        </div>
        ${
          dossier.selfTestQuiz.length > 0
            ? `<div class="quiz-grid">
                ${dossier.selfTestQuiz
                  .map(
                    (q, idx) => `
                  <div class="quiz-card avoid-break">
                    <div class="quiz-q"><strong>Q${idx + 1}.</strong> ${escapeHtml(q.question)}</div>
                    ${
                      q.options && q.options.length > 0
                        ? `<ol class="quiz-opts" type="A">${q.options.map((o) => `<li>${escapeHtml(o)}</li>`).join('')}</ol>`
                        : ''
                    }
                    <div class="quiz-ans"><strong>参考解析：</strong>${escapeHtml(q.answer)}${q.explanation ? ` — ${escapeHtml(q.explanation)}` : ''}</div>
                  </div>`,
                  )
                  .join('')}
              </div>`
            : ''
        }
        ${
          dossier.reviewSchedule.length > 0
            ? `<div class="plan-grid">
                ${dossier.reviewSchedule
                  .map(
                    (st) => `
                  <div class="plan-card avoid-break">
                    <div class="plan-stage">${escapeHtml(st.stage)}</div>
                    <div class="plan-focus">${escapeHtml(st.focus)}</div>
                    <ul>${st.checklist.map((c) => `<li>☐ ${escapeHtml(c)}</li>`).join('')}</ul>
                  </div>`,
                  )
                  .join('')}
              </div>`
            : ''
        }
      </section>`
      : '';

  const stitchedRows =
    dossier.stitchedManuscript && dossier.stitchedManuscript.length > 0
      ? dossier.stitchedManuscript
      : dossier.cornellPairs.map((c, idx) => ({
          id: `row_${idx + 1}`,
          timestamp: c.timestamp,
          speaker: c.speaker,
          sourceLanguage: c.sourceLanguage,
          targetLanguage: c.targetLanguage,
          original: c.original,
          translation: c.translation,
          citationNumbers: [] as number[],
        }));

  const isStackedArabic =
    dossier.dualLayout === 'stacked_arabic' ||
    stitchedRows.some((r) => isRtlLanguage(r.sourceLanguage) || isRtlLanguage(r.targetLanguage));

  const manuscriptHtml =
    modules.includeCornellParallel && stitchedRows.length > 0
      ? `
      <section class="section page-break-before">
        <div class="sec-head">
          <span class="sec-num">03</span>
          <h2>连续双语对照正稿（${isStackedArabic ? '阿语优化上下双轨' : '左右精准对齐'}）</h2>
        </div>
        ${
          isStackedArabic
            ? `<div class="stacked-manuscript">
                ${stitchedRows
                  .map((row) => {
                    const srcRtl = isRtlLanguage(row.sourceLanguage) || /[\u0600-\u06FF]/.test(row.original);
                    const trRtl = isRtlLanguage(row.targetLanguage) || /[\u0600-\u06FF]/.test(row.translation);
                    const sups = (row.citationNumbers || []).map((n) => `<sup class="cite-sup">${n}</sup>`).join('');
                    return `
                    <article class="para-stack avoid-break">
                      <div class="row-meta">${escapeHtml(row.speaker)} · <span class="mono-meta">${escapeHtml(row.timestamp)}</span></div>
                      <p class="orig-txt ${srcRtl ? 'rtl-block' : ''}" dir="${srcRtl ? 'rtl' : 'ltr'}">${escapeHtml(row.original)}</p>
                      <p class="tr-txt ${trRtl ? 'rtl-block' : ''}" dir="${trRtl ? 'rtl' : 'ltr'}">${escapeHtml(row.translation)}${sups}</p>
                    </article>`;
                  })
                  .join('')}
              </div>`
            : `<table class="cornell-table">
                <thead>
                  <tr>
                    <th style="width:48%">原文连续正稿</th>
                    <th style="width:52%">译文连续正稿</th>
                  </tr>
                </thead>
                <tbody>
                  ${stitchedRows
                    .map((row) => {
                      const srcRtl = isRtlLanguage(row.sourceLanguage) || /[\u0600-\u06FF]/.test(row.original);
                      const trRtl = isRtlLanguage(row.targetLanguage) || /[\u0600-\u06FF]/.test(row.translation);
                      const sups = (row.citationNumbers || []).map((n) => `<sup class="cite-sup">${n}</sup>`).join('');
                      return `
                      <tr class="avoid-break">
                        <td class="${srcRtl ? 'rtl-block' : ''}" dir="${srcRtl ? 'rtl' : 'ltr'}">
                          <div class="row-meta" dir="ltr">${escapeHtml(row.speaker)} · <span class="mono-meta">${escapeHtml(row.timestamp)}</span></div>
                          <div class="orig-txt">${escapeHtml(row.original)}</div>
                        </td>
                        <td class="${trRtl ? 'rtl-block' : ''}" dir="${trRtl ? 'rtl' : 'ltr'}">
                          <div class="tr-txt">${escapeHtml(row.translation)}${sups}</div>
                        </td>
                      </tr>`;
                    })
                    .join('')}
                </tbody>
              </table>`
        }
      </section>`
      : '';

  const citations = dossier.citationsAppendix || [];
  const citationsAppendixHtml =
    citations.length > 0
      ? `
      <section class="section page-break-before">
        <div class="sec-head">
          <span class="sec-num">04</span>
          <h2>AI 查证资料与出处溯源附录（共 ${citations.length} 处）</h2>
        </div>
        <div class="citation-list">
          ${citations
            .map((c) => {
              const kindLabel =
                c.sourceKind === 'local_library'
                  ? '本地数字图书馆精准定位'
                  : c.sourceKind === 'web'
                    ? '权威网络查证'
                    : '经典文献核验';
              const excerptRtl = /[\u0600-\u06FF]/.test(c.originalExcerpt || '');
              return `
              <article class="citation-card avoid-break">
                <div class="cit-head">
                  <span class="cit-num">[${c.index}]</span>
                  <strong>${escapeHtml(c.bookTitle)}</strong>
                  ${c.author ? `<span class="cit-author">· ${escapeHtml(c.author)}</span>` : ''}
                  <span class="cit-meta">${escapeHtml(kindLabel)} · ${escapeHtml(c.timestamp)}</span>
                </div>
                <div class="cit-loc">定位出处：${escapeHtml(c.locationDetail)}</div>
                ${
                  c.originalExcerpt
                    ? `<blockquote class="cit-excerpt ${excerptRtl ? 'rtl-block' : ''}" dir="${excerptRtl ? 'rtl' : 'ltr'}">${escapeHtml(c.originalExcerpt)}</blockquote>`
                    : ''
                }
                <p class="cit-exp">${escapeHtml(c.bilingualExplanation)}</p>
                ${c.sourceUrl ? `<div class="mono-meta">${escapeHtml(c.sourceUrl)}</div>` : ''}
              </article>`;
            })
            .join('')}
        </div>
      </section>`
      : '';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<title>${escapeHtml(dossier.title)} — ONE 独一出版级双语手册</title>
<style>
  @page { size: A4; margin: 16mm 15mm 18mm 15mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 28px 32px;
    background: #FFFFFF; color: #1D1D1F;
    font-family: "Noto Sans SC", "PingFang SC", "Plus Jakarta Sans", -apple-system, sans-serif;
    font-size: 13.5px; line-height: 1.76;
    -webkit-font-smoothing: antialiased;
  }
  .rtl-block {
    font-family: "Amiri", "Noto Naskh Arabic", "Geeza Pro", "Noto Sans Arabic", serif;
    text-align: right;
    unicode-bidi: plaintext;
    font-size: 15px;
    line-height: 1.95;
  }
  .doc-wrap { max-width: 820px; margin: 0 auto; }
  .cover {
    border-top: 2.5px solid #1D1D1F;
    border-bottom: 1px solid #E5E7EB;
    padding: 20px 0 22px;
    margin-bottom: 24px;
  }
  .kicker { font-size: 11px; letter-spacing: 0.12em; color: #0071E3; font-weight: 700; margin-bottom: 8px; }
  h1 { margin: 0 0 8px; font-size: 26px; line-height: 1.25; font-weight: 700; color: #1D1D1F; }
  .subtitle { margin: 0 0 14px; font-size: 14px; color: #6E6E73; }
  .meta-line { font-size: 12px; color: #6E6E73; display: flex; flex-wrap: wrap; gap: 10px; }
  .mono-meta { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 11.5px; color: #6E6E73; font-variant-numeric: tabular-nums; }
  .summary-box {
    background: #F5F5F7; border: 1px solid #E5E7EB; border-radius: 10px;
    padding: 18px 20px; margin-bottom: 24px;
  }
  .summary-box h2 { margin: 0 0 10px; font-size: 14px; color: #0071E3; letter-spacing: 0.04em; }
  .summary-box p { margin: 0 0 8px; color: #1D1D1F; }
  .takeaways { margin: 12px 0 0; padding-top: 10px; border-top: 1px solid #E2E8F0; display: grid; grid-template-columns: 1fr 1fr; gap: 8px 16px; }
  .takeaway-item { font-size: 12.5px; color: #1D1D1F; }
  .section { margin-bottom: 28px; }
  .sec-head { display: flex; align-items: baseline; gap: 10px; border-bottom: 1px solid #E5E7EB; padding-bottom: 6px; margin-bottom: 14px; }
  .sec-num { font-family: "JetBrains Mono", monospace; font-size: 12px; font-weight: 700; color: #0071E3; }
  .sec-head h2 { margin: 0; font-size: 16.5px; font-weight: 700; color: #1D1D1F; }
  .mindmap-frame { background: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 10px; padding: 10px; }
  .chapter { margin-bottom: 20px; }
  .chapter-head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 6px; }
  .chapter-head h3 { margin: 0; font-size: 15px; font-weight: 700; color: #1D1D1F; }
  .ch-idx { font-family: "JetBrains Mono", monospace; color: #0071E3; margin-right: 4px; }
  .prose { margin: 0 0 10px; text-align: justify; color: #2C2C2E; }
  .focus-box { background: #F0F7FF; border: 1px solid #CCE4FF; border-radius: 8px; padding: 10px 14px; margin: 10px 0; }
  .focus-title { font-size: 12px; font-weight: 700; color: #0071E3; margin-bottom: 4px; }
  .focus-box ul { margin: 0; padding-left: 18px; font-size: 12.8px; color: #1D1D1F; }
  .quote-card { margin: 10px 0; padding: 10px 14px; background: #F8FAFC; border: 1px solid #E5E7EB; border-radius: 8px; }
  .quote-src { margin: 0 0 4px; font-style: italic; color: #1D1D1F; }
  .quote-tr { margin: 0 0 4px; color: #4A505B; font-size: 12.8px; }
  .quote-card footer { font-size: 11.5px; color: #6E6E73; }
  .editorial-table, .cornell-table { width: 100%; border-collapse: collapse; background: #FFFFFF; border: 1px solid #E5E7EB; font-size: 12.8px; }
  .editorial-table th, .cornell-table th { background: #F5F5F7; color: #1D1D1F; text-align: left; padding: 9px 11px; border-bottom: 1px solid #E2E8F0; font-weight: 600; }
  .editorial-table td, .cornell-table td { padding: 10px 11px; border-bottom: 1px solid #F1F5F9; vertical-align: top; }
  .cinnabar-ink { color: #0071E3; }
  .example-line { margin-top: 3px; font-size: 11.8px; color: #6E6E73; }
  .stacked-manuscript { display: flex; flex-direction: column; gap: 14px; }
  .para-stack { padding: 12px 0; border-bottom: 1px solid #E5E7EB; }
  .row-meta { font-size: 11px; color: #86868B; margin-bottom: 5px; }
  .orig-txt { margin: 0 0 6px; color: #52525B; }
  .tr-txt { margin: 0; color: #1D1D1F; font-weight: 500; }
  .cite-sup { color: #0071E3; font-size: 10px; font-weight: 700; margin-left: 2px; }
  .citation-list { display: flex; flex-direction: column; gap: 12px; }
  .citation-card { border: 1px solid #E5E7EB; border-radius: 10px; padding: 12px 15px; background: #FAFAFC; }
  .cit-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px; margin-bottom: 4px; font-size: 13px; }
  .cit-num { font-family: "JetBrains Mono", monospace; font-weight: 700; color: #0071E3; }
  .cit-author { color: #52525B; font-size: 12.5px; }
  .cit-meta { margin-left: auto; font-size: 11px; color: #6E6E73; }
  .cit-loc { font-size: 12px; color: #0071E3; margin-bottom: 6px; font-weight: 500; }
  .cit-excerpt { margin: 6px 0; padding: 8px 12px; background: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 6px; color: #1D1D1F; font-size: 12.8px; }
  .cit-exp { margin: 4px 0 0; font-size: 12.5px; color: #3F3F46; }
  .qa-item { background: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 8px; padding: 12px 14px; margin-bottom: 10px; }
  .qa-tag { display: inline-block; width: 20px; height: 20px; line-height: 20px; text-align: center; border-radius: 4px; background: #1D1D1F; color: #FFF; font-size: 11px; margin-right: 6px; }
  .qa-tag.ans { background: #0071E3; }
  .qa-q { margin-bottom: 6px; }
  .qa-a { margin-bottom: 4px; color: #2C2C2E; }
  .qa-insight { font-size: 12px; color: #6E6E73; padding-top: 4px; border-top: 1px dashed #E5E7EB; }
  .quiz-grid { display: grid; grid-template-columns: 1fr; gap: 10px; margin-bottom: 14px; }
  .quiz-card { background: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 8px; padding: 12px 14px; }
  .quiz-opts { margin: 6px 0 8px 18px; padding: 0; font-size: 12.8px; }
  .quiz-ans { font-size: 12px; color: #4A515E; background: #F5F5F7; padding: 6px 10px; border-radius: 6px; }
  .plan-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
  .plan-card { background: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 8px; padding: 12px; }
  .plan-stage { font-size: 12.5px; font-weight: 700; color: #0071E3; margin-bottom: 4px; }
  .plan-focus { font-size: 12px; color: #363C46; margin-bottom: 6px; }
  .plan-card ul { margin: 0; padding: 0; list-style: none; font-size: 11.8px; color: #525965; }
  .plan-card li { margin-bottom: 3px; }
  .avoid-break { break-inside: avoid; page-break-inside: avoid; }
  .page-break-before { page-break-before: always; break-before: page; }
  .doc-footer { margin-top: 28px; padding-top: 10px; border-top: 1px solid #E5E7EB; font-size: 11px; color: #86868B; display: flex; justify-content: space-between; }
  @media print { body { padding: 0; background: #FFFFFF; } }
</style>
</head>
<body>
  <div class="doc-wrap">
    <header class="cover">
      <div class="kicker">ONE 独一智声 · ${escapeHtml(sceneBadge)} · 出版级双语编译</div>
      <h1>${escapeHtml(dossier.title)}</h1>
      <p class="subtitle">${escapeHtml(dossier.subtitle)}</p>
      <div class="meta-line">
        <span>${escapeHtml(dateDisplay)}</span>
        <span>·</span>
        <span>时长 ${escapeHtml(dossier.durationLabel)}</span>
        ${dossier.languagesDetected.length ? `<span>·</span><span>涉及语种：${escapeHtml(dossier.languagesDetected.join(' / '))}</span>` : ''}
        ${citations.length ? `<span>·</span><span>已查证出处：${citations.length} 处</span>` : ''}
      </div>
    </header>

    <section class="section">
      <div class="sec-head">
        <span class="sec-num">01</span>
        <h2>核心纪要（本场主题 · 核心结论 · 关键术语）</h2>
      </div>
      <div class="summary-box avoid-break">
        ${dossier.executiveSummary.map((p) => `<p>${escapeHtml(p)}</p>`).join('')}
        ${
          dossier.coreTakeaways.length > 0
            ? `<div class="takeaways">${dossier.coreTakeaways
                .map((t, i) => `<div class="takeaway-item"><strong style="color:#0071E3">0${i + 1}.</strong> ${escapeHtml(t)}</div>`)
                .join('')}</div>`
            : ''
        }
      </div>
      ${chaptersHtml}
    </section>

    ${mindMapHtml}
    ${manuscriptHtml}
    ${citationsAppendixHtml}
    ${glossaryHtml}
    ${qaAndTimelineHtml}
    ${quizAndPlanHtml}

    <footer class="doc-footer">
      <span>EARTH ONE · 独一智声出版级双语编译引擎</span>
      <span>会话编号 ${escapeHtml(dossier.sessionId)}</span>
    </footer>
  </div>
</body>
</html>`;
}

async function tryPlaywrightPublicationPdf(html: string): Promise<GeneratedDossierPdf | null> {
  try {
    const pw = await import('playwright').catch(() => null);
    if (!pw?.chromium) return null;
    const browser = await pw.chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
    try {
      const page = await (browser as any).newPage();
      await page.setContent(html, { waitUntil: 'load', timeout: 15_000 });
      const pdfBytes = await page.pdf({
        format: 'A4',
        printBackground: true,
        margin: { top: '14mm', bottom: '16mm', left: '14mm', right: '14mm' },
      });
      const buf = Buffer.from(pdfBytes);
      const pageCount = Math.max(1, (buf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length);
      return { buffer: buf, pageCount, engine: 'playwright-chromium' };
    } finally {
      await browser.close().catch(() => {});
    }
  } catch {
    return null;
  }
}

/**
 * Native Vector PDFKit Publication Renderer:
 * Draws crisp vector Mind Map curves/boxes, multi-script CJK/Arabic/Latin prose,
 * Teacher Exam Focus highlights, Q&A, Glossary, Self-Test Quiz, Review Plan, and Cornell 3-Column layout.
 */
async function generateNativeVectorPublicationPdf(
  dossier: PublicationDossier,
  modules: DossierModuleSelection,
): Promise<GeneratedDossierPdf> {
  const cjkFont = pickFont([
    path.join(FONT_CACHE_DIR, 'NotoSansSC-Regular.otf'),
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
    '/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf',
  ]);
  const arabicFont = pickFont([
    '/usr/share/fonts/truetype/noto/NotoNaskhArabic-Regular.ttf',
    path.join(FONT_CACHE_DIR, 'NotoNaskhArabic-Regular.ttf'),
  ]);
  const latinFont = pickFont([
    '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    path.join(FONT_CACHE_DIR, 'NotoSans-Regular.ttf'),
  ]);

  return new Promise<GeneratedDossierPdf>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 46, bottom: 52, left: 46, right: 46 },
      bufferPages: true,
      info: {
        Title: dossier.title,
        Author: 'ONE Sovereign Interpreter',
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => {
      const buffer = Buffer.concat(chunks);
      const range = doc.bufferedPageRange();
      resolve({ buffer, pageCount: Math.max(1, range.count), engine: 'pdfkit-sovereign-vector' });
    });
    doc.on('error', reject);

    if (cjkFont) doc.registerFont('CJK', cjkFont);
    if (arabicFont) doc.registerFont('AR', arabicFont);
    if (latinFont) doc.registerFont('LAT', latinFont);

    const pageW = doc.page.width;
    const pageH = doc.page.height;
    const margin = 46;
    const contentW = pageW - margin * 2;

    const chooseFontForText = (txt: string): string => {
      if (/[\u0600-\u06FF]/.test(txt) && arabicFont) return 'AR';
      if (/[\u3000-\u9FFF\uAC00-\uD7AF]/.test(txt) && cjkFont) return 'CJK';
      return cjkFont ? 'CJK' : latinFont ? 'LAT' : 'Helvetica';
    };

    const prepText = (txt: string): string => {
      const clean = String(txt || '').replace(/\s+/g, ' ').trim();
      if (/[\u0600-\u06FF]/.test(clean)) return reshapeArabicForPdfKit(clean);
      return clean;
    };

    const ensureSpace = (needed: number) => {
      if (doc.y + needed > pageH - 60) {
        doc.addPage();
      }
    };

    const writeText = (
      txt: string,
      opts: { x?: number; y?: number; width?: number; size?: number; color?: string; align?: 'left' | 'right' | 'center' } = {},
    ) => {
      const str = prepText(txt);
      if (!str) return;
      doc.font(chooseFontForText(str)).fontSize(opts.size ?? 10.5).fillColor(opts.color ?? '#1B1E23');
      doc.text(str, opts.x ?? margin, opts.y ?? doc.y, {
        width: opts.width ?? contentW,
        align: opts.align ?? (/[\u0600-\u06FF]/.test(str) ? 'right' : 'left'),
        lineGap: 3,
      });
    };

    const drawSectionHeader = (num: string, title: string) => {
      ensureSpace(44);
      doc.y += 10;
      const y = doc.y;
      writeText(`${num}  ${title}`, { x: margin, y, size: 13, color: '#14161A' });
      doc.moveTo(margin, doc.y + 3).lineTo(pageW - margin, doc.y + 3).strokeColor('#D94221').lineWidth(1.1).stroke();
      doc.y += 12;
    };

    // Cover Masthead
    doc.moveTo(margin, margin).lineTo(pageW - margin, margin).strokeColor('#1B1E23').lineWidth(2.4).stroke();
    doc.y = margin + 12;
    writeText('ONE 独一智声 · 出版级知识讲义', { size: 9.5, color: '#C83E21' });
    doc.y += 2;
    writeText(dossier.title, { size: 20, color: '#14161A' });
    doc.y += 2;
    writeText(dossier.subtitle, { size: 10.5, color: '#5A616C' });
    doc.y += 4;
    const metaStr = [
      new Date(dossier.generatedAt).toLocaleDateString('zh-CN'),
      `时长 ${dossier.durationLabel}`,
      dossier.languagesDetected.length ? `语种：${dossier.languagesDetected.join(' / ')}` : '',
    ]
      .filter(Boolean)
      .join('  ·  ');
    writeText(metaStr, { size: 9, color: '#747B87' });
    doc.y += 10;

    // Executive Summary Box
    ensureSpace(90);
    const sumStartY = doc.y;
    doc.y = sumStartY + 10;
    writeText('核心执行摘要', { x: margin + 12, width: contentW - 24, size: 11, color: '#C83E21' });
    doc.y += 3;
    for (const p of dossier.executiveSummary) {
      writeText(p, { x: margin + 12, width: contentW - 24, size: 10, color: '#22262E' });
      doc.y += 3;
    }
    const sumEndY = doc.y + 8;
    doc.roundedRect(margin, sumStartY, contentW, sumEndY - sumStartY, 6).strokeColor('#DFDAD0').lineWidth(0.9).stroke();
    doc.y = sumEndY + 8;

    // 01. Native Vector Mind Map Diagram
    if (modules.includeMindMapAndHighlights && dossier.mindMap.branches.length > 0) {
      drawSectionHeader('01', '知识结构思维导图');
      const branches = dossier.mindMap.branches.slice(0, 6);
      const rowH = 38;
      const boxH = Math.max(130, branches.length * rowH + 22);
      ensureSpace(boxH + 14);
      const mapTop = doc.y;
      doc.roundedRect(margin, mapTop, contentW, boxH, 7).fillAndStroke('#FBF9F5', '#E4DFD5');

      const rootW = 122;
      const rootH = 34;
      const rootX = margin + 12;
      const rootY = mapTop + (boxH - rootH) / 2;
      const brX = margin + 162;
      const brW = 136;
      const lfX = margin + 318;
      const lfW = contentW - 330;
      const branchColors = ['#C83E21', '#2B5B84', '#2E6F5E', '#8B5E34', '#5A4A82', '#3F4E5F'];

      branches.forEach((b, idx) => {
        const col = branchColors[idx % branchColors.length];
        const cy = mapTop + 11 + idx * rowH + rowH / 2;
        doc
          .moveTo(rootX + rootW, rootY + rootH / 2)
          .bezierCurveTo(rootX + rootW + 14, rootY + rootH / 2, brX - 14, cy, brX, cy)
          .strokeColor(col)
          .lineWidth(1.2)
          .stroke();
        doc.roundedRect(brX, cy - 13, brW, 26, 5).fillAndStroke('#FFFFFF', col);
        writeText(b.title.slice(0, 14), { x: brX + 8, y: cy - 6, width: brW - 14, size: 8.8, color: '#1B1E23' });

        doc.moveTo(brX + brW, cy).lineTo(lfX, cy).strokeColor('#C9C3B8').lineWidth(0.9).stroke();
        doc.roundedRect(lfX, cy - 12, lfW, 24, 4).fillAndStroke('#F4F1EA', '#E3DDD2');
        const leafSummary = (b.children || []).slice(0, 2).join(' · ').slice(0, 28) || '核心要点';
        writeText(leafSummary, { x: lfX + 7, y: cy - 5, width: lfW - 14, size: 8.2, color: '#434954' });
      });

      doc.roundedRect(rootX, rootY, rootW, rootH, 6).fill('#1B1E23');
      writeText(dossier.mindMap.centralTopic.slice(0, 11), {
        x: rootX + 8,
        y: rootY + 11,
        width: rootW - 16,
        size: 9.5,
        color: '#FAF9F6',
        align: 'center',
      });
      doc.y = mapTop + boxH + 10;
    }

    // 02. Structured Chapters + Exam Highlights
    drawSectionHeader('02', '结构化核心章节');
    for (const ch of dossier.chapters) {
      ensureSpace(70);
      writeText(`${String(ch.index).padStart(2, '0')}. ${ch.heading}${ch.timeRange ? `  (${ch.timeRange})` : ''}`, {
        size: 11.5,
        color: '#16191E',
      });
      doc.y += 2;
      writeText(ch.synthesizedProse, { size: 10, color: '#282C34' });
      doc.y += 4;
      if (modules.includeMindMapAndHighlights && ch.examFocusPoints.length > 0) {
        for (const pt of ch.examFocusPoints) {
          ensureSpace(22);
          writeText(`★ 重点：${pt}`, { x: margin + 10, width: contentW - 10, size: 9.5, color: '#B83519' });
        }
        doc.y += 4;
      }
      if (modules.includeMindMapAndHighlights && ch.goldenQuotes.length > 0) {
        for (const q of ch.goldenQuotes) {
          ensureSpace(32);
          writeText(`“${q.quote}”${q.translation ? ` — ${q.translation}` : ''} (${q.speaker})`, {
            x: margin + 10,
            width: contentW - 10,
            size: 9.2,
            color: '#4F5663',
          });
        }
        doc.y += 4;
      }
    }

    // 03. Q&A + Action Timeline
    if (modules.includeQaAndTimeline && (dossier.qaPairs.length > 0 || dossier.actionTimeline.length > 0)) {
      drawSectionHeader('03', dossier.sceneType === 'classroom' ? '师生问答与课后行动时间轴' : '核心问答与决议待办时间轴');
      for (const qa of dossier.qaPairs) {
        ensureSpace(48);
        writeText(`[问 · ${qa.asker} ${qa.timestamp}] ${qa.question}`, { size: 9.8, color: '#1B1E23' });
        writeText(`[答 · ${qa.responder}] ${qa.answer}`, { x: margin + 10, width: contentW - 10, size: 9.5, color: '#3C424D' });
        doc.y += 5;
      }
      for (const act of dossier.actionTimeline) {
        ensureSpace(26);
        writeText(`• [${act.timestamp || '待定'}] (${act.owner}) ${act.description} — 节点：${act.deadline}`, {
          size: 9.5,
          color: '#252932',
        });
      }
    }

    // 04. Bilingual Glossary
    if (modules.includeGlossaryFlashcards && dossier.glossary.length > 0) {
      drawSectionHeader('04', '双语专业术语词典与闪卡清单');
      for (const g of dossier.glossary) {
        ensureSpace(34);
        writeText(`${g.term}${g.phonetic ? ` [${g.phonetic}]` : ''}  →  ${g.translation}`, {
          size: 10,
          color: '#B83519',
        });
        writeText(g.definition + (g.example ? `  例：${g.example}` : ''), {
          x: margin + 10,
          width: contentW - 10,
          size: 9.2,
          color: '#434A56',
        });
        doc.y += 4;
      }
    }

    // 05. AI Self-Test Quiz + Review Plan
    if (modules.includeQuizAndReviewPlan && (dossier.selfTestQuiz.length > 0 || dossier.reviewSchedule.length > 0)) {
      drawSectionHeader('05', 'AI 随堂自测与遗忘曲线复习计划');
      dossier.selfTestQuiz.forEach((q, idx) => {
        ensureSpace(56);
        writeText(`Q${idx + 1}. ${q.question}`, { size: 10, color: '#181B20' });
        if (q.options?.length) {
          q.options.forEach((opt, oi) => {
            writeText(`${String.fromCharCode(65 + oi)}. ${opt}`, { x: margin + 14, width: contentW - 14, size: 9.2, color: '#39404B' });
          });
        }
        writeText(`解析：${q.answer}${q.explanation ? ` — ${q.explanation}` : ''}`, {
          x: margin + 10,
          width: contentW - 10,
          size: 9,
          color: '#626976',
        });
        doc.y += 5;
      });
      for (const st of dossier.reviewSchedule) {
        ensureSpace(36);
        writeText(`${st.stage} · ${st.focus}`, { size: 9.8, color: '#C83E21' });
        writeText(st.checklist.map((c) => `☐ ${c}`).join('   '), {
          x: margin + 10,
          width: contentW - 10,
          size: 9.2,
          color: '#3D444F',
        });
        doc.y += 4;
      }
    }

    // 03. Continuous Dual-Track Manuscript (RTL/LTR aligned)
    const stitchedPdfRows =
      dossier.stitchedManuscript && dossier.stitchedManuscript.length > 0
        ? dossier.stitchedManuscript
        : dossier.cornellPairs.map((c, idx) => ({
            id: `row_${idx + 1}`,
            timestamp: c.timestamp,
            speaker: c.speaker,
            sourceLanguage: c.sourceLanguage,
            targetLanguage: c.targetLanguage,
            original: c.original,
            translation: c.translation,
            citationNumbers: [] as number[],
          }));

    if (modules.includeCornellParallel && stitchedPdfRows.length > 0) {
      doc.addPage();
      drawSectionHeader('03', '连续双语对照正稿');
      const col1W = Math.floor(contentW * 0.47);
      const col2W = contentW - col1W - 14;

      for (const row of stitchedPdfRows.slice(0, 90)) {
        ensureSpace(54);
        const startY = doc.y;
        const citeSuffix =
          row.citationNumbers && row.citationNumbers.length > 0
            ? ` [${row.citationNumbers.join(',')}]`
            : '';
        writeText(`${row.speaker} · ${row.timestamp}`, { x: margin, y: startY, width: col1W, size: 8, color: '#6E6E73' });
        const afterMetaY = doc.y;
        writeText(row.original, { x: margin, y: afterMetaY, width: col1W, size: 9.4, color: '#4B5563' });
        const y1 = doc.y;

        writeText(`${row.translation}${citeSuffix}`, {
          x: margin + col1W + 14,
          y: startY + 2,
          width: col2W,
          size: 9.8,
          color: '#1D1D1F',
        });
        const y2 = doc.y;

        const nextY = Math.max(y1, y2) + 7;
        doc.moveTo(margin, nextY).lineTo(pageW - margin, nextY).strokeColor('#E5E7EB').lineWidth(0.5).stroke();
        doc.y = nextY + 7;
      }
    }

    // 04. AI Verified Citations & Source Appendix
    if (dossier.citationsAppendix && dossier.citationsAppendix.length > 0) {
      doc.addPage();
      drawSectionHeader('04', 'AI 查证资料与出处溯源附录');
      for (const c of dossier.citationsAppendix) {
        ensureSpace(72);
        const sourceTag =
          c.sourceKind === 'local_library' ? '本地数字图书馆' : c.sourceKind === 'web' ? '权威网络查证' : '经典文献核验';
        writeText(`[${c.index}] ${c.bookTitle}${c.author ? ` · ${c.author}` : ''}  (${sourceTag} · ${c.timestamp})`, {
          size: 10.2,
          color: '#0071E3',
        });
        writeText(`出处定位：${c.locationDetail}`, { x: margin + 10, width: contentW - 10, size: 9.2, color: '#1D1D1F' });
        if (c.originalExcerpt) {
          writeText(c.originalExcerpt, { x: margin + 10, width: contentW - 10, size: 9.4, color: '#374151' });
        }
        writeText(c.bilingualExplanation, { x: margin + 10, width: contentW - 10, size: 9.2, color: '#4B5563' });
        if (c.sourceUrl) {
          writeText(c.sourceUrl, { x: margin + 10, width: contentW - 10, size: 8.2, color: '#6E6E73' });
        }
        doc.y += 6;
      }
    }

    // Margin-safe page footers
    const range = doc.bufferedPageRange();
    for (let p = 0; p < range.count; p++) {
      doc.switchToPage(p);
      const savedBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      const fy = pageH - 32;
      doc.moveTo(margin, fy - 6).lineTo(pageW - margin, fy - 6).strokeColor('#E5E0D7').lineWidth(0.5).stroke();
      writeText(`ONE 独一智声 · ${dossier.sessionId}`, { x: margin, y: fy, width: contentW * 0.65, size: 8, color: '#868D9A', align: 'left' });
      writeText(`第 ${p + 1} / ${range.count} 页`, { x: margin + contentW * 0.65, y: fy, width: contentW * 0.35, size: 8, color: '#868D9A', align: 'right' });
      doc.page.margins.bottom = savedBottom;
    }

    doc.end();
  });
}

export async function generatePublicationDossierPdf(
  dossier: PublicationDossier,
  modules: DossierModuleSelection = DEFAULT_DOSSIER_MODULES,
): Promise<GeneratedDossierPdf> {
  const html = renderPublicationDossierHtml(dossier, modules);
  const pwRes = await tryPlaywrightPublicationPdf(html);
  if (pwRes) return pwRes;
  return await generateNativeVectorPublicationPdf(dossier, modules);
}
