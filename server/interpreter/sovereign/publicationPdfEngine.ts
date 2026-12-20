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

  const palette = ['#C83E21', '#2B5B84', '#2E6F5E', '#8B5E34', '#5A4A82', '#3F4E5F'];
  const parts: string[] = [];

  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} ${totalHeight}" width="100%" style="display:block;max-width:100%;height:auto;font-family:'Noto Sans SC','Plus Jakarta Sans',sans-serif;">`,
  );
  parts.push(`<rect x="0" y="0" width="${svgW}" height="${totalHeight}" rx="12" fill="#FBF9F5" stroke="#E6E1D8" stroke-width="1"/>`);

  // Branches + Leaves
  branches.forEach((b, idx) => {
    const color = palette[idx % palette.length];
    const cy = paddingY + idx * rowHeight + rowHeight / 2;
    const by = cy - 22;

    // Curve root -> branch
    const c1x = rootX + rootW + 26;
    const c2x = branchX - 26;
    parts.push(
      `<path d="M ${rootX + rootW} ${rootY + rootH / 2} C ${c1x} ${rootY + rootH / 2}, ${c2x} ${cy}, ${branchX} ${cy}" fill="none" stroke="${color}" stroke-width="1.8" stroke-opacity="0.72"/>`,
    );

    // Branch box
    parts.push(
      `<rect x="${branchX}" y="${by}" width="${branchW}" height="44" rx="8" fill="#FFFFFF" stroke="${color}" stroke-width="1.4"/>`,
    );
    parts.push(`<circle cx="${branchX + 14}" cy="${cy}" r="4" fill="${color}"/>`);
    const bLabel = b.title.length > 16 ? `${b.title.slice(0, 15)}…` : b.title;
    parts.push(
      `<text x="${branchX + 26}" y="${cy + 4}" font-size="12.5" font-weight="600" fill="#1B1E23">${escapeHtml(bLabel)}</text>`,
    );

    // Leaf summary pill/lines
    const leavesText = (b.children || []).slice(0, 3).join(' · ') || b.emphasis || '核心分支';
    const leafTrunc = leavesText.length > 34 ? `${leavesText.slice(0, 33)}…` : leavesText;
    parts.push(
      `<path d="M ${branchX + branchW} ${cy} C ${branchX + branchW + 22} ${cy}, ${leafX - 22} ${cy}, ${leafX} ${cy}" fill="none" stroke="#C8C2B8" stroke-width="1.2"/>`,
    );
    parts.push(
      `<rect x="${leafX}" y="${cy - 18}" width="${leafW}" height="36" rx="7" fill="#F5F2EB" stroke="#E4DFD5" stroke-width="1"/>`,
    );
    parts.push(
      `<text x="${leafX + 12}" y="${cy + 4}" font-size="11" fill="#3E434D">${escapeHtml(leafTrunc)}</text>`,
    );
  });

  // Central Root Node
  parts.push(
    `<rect x="${rootX}" y="${rootY}" width="${rootW}" height="${rootH}" rx="10" fill="#1B1E23"/>`,
  );
  parts.push(`<rect x="${rootX + 10}" y="${rootY + 12}" width="4" height="${rootH - 24}" rx="2" fill="#D94221"/>`);
  const rootLabel = mindMap.centralTopic.length > 13 ? `${mindMap.centralTopic.slice(0, 12)}…` : mindMap.centralTopic;
  parts.push(
    `<text x="${rootX + 24}" y="${rootY + 32}" font-size="13.5" font-weight="700" fill="#FAF9F6">${escapeHtml(rootLabel)}</text>`,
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
  const referenceIndexById = new Map((dossier.references || []).map((reference, index) => [reference.id, index + 1]));
  const formatReferenceTime = (ms: number) => {
    const sec = Math.max(0, Math.floor(Number(ms || 0) / 1000));
    return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
  };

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
          <span class="sec-num">01</span>
          <h2>知识结构思维导图</h2>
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

  const cornellHtml =
    modules.includeCornellParallel && dossier.cornellPairs.length > 0
      ? `
      <section class="section page-break-before">
        <div class="sec-head">
          <span class="sec-num">06</span>
          <h2>多语双栏精排版与康奈尔批注栏</h2>
        </div>
        <table class="cornell-table">
          <thead>
            <tr>
              <th style="width:37%">原文精校记录</th>
              <th style="width:39%">流畅译文对照</th>
              <th style="width:24%">右侧批注 / 提示词</th>
            </tr>
          </thead>
          <tbody>
            ${dossier.cornellPairs
              .map((row) => {
                const srcDir = isRtlLanguage(row.sourceLanguage) ? ' dir="rtl"' : '';
                const trDir = isRtlLanguage(row.targetLanguage) ? ' dir="rtl"' : '';
                const rowReferences = (dossier.references || []).filter((reference) => reference.segmentId === row.segmentId);
                const referenceMarkers = rowReferences.map((reference) => {
                  const marker = referenceIndexById.get(reference.id);
                  return marker ? `<sup class="ref-marker">[${marker}]</sup>` : '';
                }).join('');
                return `
                <tr class="${row.isHighlight ? 'hl-row' : ''}">
                  <td${srcDir}>
                    <div class="row-meta">${escapeHtml(row.speaker)} · <span class="mono-meta">${escapeHtml(row.timestamp)}</span></div>
                    <div class="orig-txt">${escapeHtml(row.original)}</div>${referenceMarkers}
                  </td>
                  <td${trDir}>
                    <div class="tr-txt">${escapeHtml(row.translation)}</div>
                  </td>
                  <td class="margin-col">
                    <div class="cue-txt">${escapeHtml(row.marginCue)}</div>
                  </td>
                </tr>`;
              })
              .join('')}
          </tbody>
        </table>
      </section>`
      : '';

  const referencesHtml =
    (dossier.references || []).length > 0
      ? `
      <section class="section page-break-before">
        <div class="sec-head">
          <span class="sec-num">07</span>
          <h2>AI 引用溯源与资料查证附录</h2>
        </div>
        <ol class="reference-list">
          ${(dossier.references || []).map((reference, index) => {
            const sourceLabel = reference.source === 'library' ? 'ONE 本地图书馆' : '公开网络候选';
            const statusLabel = reference.status === 'matched'
              ? '检索片段命中（页码/摘录来自本地入库原文；不代表整条论断已被完全证实）'
              : '候选来源（尚未完成原文级核验）';
            const location = reference.source === 'library'
              ? [reference.chapterTitle, reference.page ? `第 ${reference.page} 页` : '页码未标注'].filter(Boolean).join(' · ')
              : '网页未提供可验证的卷册/页码';
            const safeUrl = /^https?:\\/\\//i.test(String(reference.url || '')) ? reference.url : '';
            return `
              <li class="reference-item">
                <div class="reference-title"><strong>[${index + 1}] ${escapeHtml(reference.title)}</strong> <span class="mono-meta">${escapeHtml(formatReferenceTime(reference.timestampMs))}</span></div>
                <div class="reference-meta">${escapeHtml(sourceLabel)} · ${escapeHtml(location)} · ${escapeHtml(statusLabel)}</div>
                <div class="reference-meta">关联线索：${escapeHtml(reference.query)}</div>
                ${reference.quote ? `<blockquote class="reference-quote">${escapeHtml(reference.quote)}</blockquote>` : ''}
                ${reference.snippet ? `<p class="reference-snippet">${escapeHtml(reference.snippet)}</p>` : ''}
                ${safeUrl ? `<p class="reference-link">${escapeHtml(safeUrl)}</p>` : ''}
              </li>`;
          }).join('')}
        </ol>
      </section>`
      : '';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<title>${escapeHtml(dossier.title)} — ONE 独一出版级讲义</title>
<style>
  @page { size: A4; margin: 16mm 15mm 18mm 15mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 28px 32px;
    background: #FAF9F6; color: #1B1E23;
    font-family: "Noto Sans SC", "PingFang SC", "Plus Jakarta Sans", -apple-system, sans-serif;
    font-size: 13.5px; line-height: 1.72;
    -webkit-font-smoothing: antialiased;
  }
  .doc-wrap { max-width: 820px; margin: 0 auto; }
  .cover {
    border-top: 3px solid #1B1E23;
    border-bottom: 1px solid #DFDAD0;
    padding: 20px 0 22px;
    margin-bottom: 24px;
  }
  .kicker { font-size: 11px; letter-spacing: 0.14em; color: #C83E21; font-weight: 700; margin-bottom: 8px; }
  h1 { margin: 0 0 8px; font-size: 26px; line-height: 1.25; font-weight: 700; color: #14161A; }
  .subtitle { margin: 0 0 14px; font-size: 14px; color: #565C66; }
  .meta-line { font-size: 12px; color: #676D77; display: flex; flex-wrap: wrap; gap: 10px; }
  .mono-meta { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 11.5px; color: #707784; font-variant-numeric: tabular-nums; }
  .summary-box {
    background: #FFFFFF; border: 1px solid #E5E0D6; border-radius: 10px;
    padding: 18px 20px; margin-bottom: 24px;
  }
  .summary-box h2 { margin: 0 0 10px; font-size: 14px; color: #C83E21; letter-spacing: 0.04em; }
  .summary-box p { margin: 0 0 8px; color: #242830; }
  .takeaways { margin: 12px 0 0; padding-top: 10px; border-top: 1px solid #EFECE5; display: grid; grid-template-columns: 1fr 1fr; gap: 8px 16px; }
  .takeaway-item { font-size: 12.5px; color: #1E2229; }
  .section { margin-bottom: 28px; }
  .sec-head { display: flex; align-items: baseline; gap: 10px; border-bottom: 1px solid #E3DED5; padding-bottom: 6px; margin-bottom: 14px; }
  .sec-num { font-family: "JetBrains Mono", monospace; font-size: 12px; font-weight: 700; color: #C83E21; }
  .sec-head h2 { margin: 0; font-size: 16.5px; font-weight: 700; color: #16191E; }
  .mindmap-frame { background: #FFFFFF; border: 1px solid #E5E0D6; border-radius: 10px; padding: 10px; }
  .chapter { margin-bottom: 22px; }
  .chapter-head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 6px; }
  .chapter-head h3 { margin: 0; font-size: 15px; font-weight: 700; color: #181B20; }
  .ch-idx { font-family: "JetBrains Mono", monospace; color: #C83E21; margin-right: 4px; }
  .prose { margin: 0 0 10px; text-align: justify; color: #262A32; }
  .focus-box { background: #FDF6F3; border: 1px solid #F0D5CC; border-radius: 8px; padding: 10px 14px; margin: 10px 0; }
  .focus-title { font-size: 12px; font-weight: 700; color: #B83519; margin-bottom: 4px; }
  .focus-box ul { margin: 0; padding-left: 18px; font-size: 12.8px; color: #2C211E; }
  .quote-card { margin: 10px 0; padding: 10px 14px; background: #FFFFFF; border: 1px solid #E6E1D8; border-radius: 8px; }
  .quote-src { margin: 0 0 4px; font-style: italic; color: #1B1E23; }
  .quote-tr { margin: 0 0 4px; color: #4A505B; font-size: 12.8px; }
  .quote-card footer { font-size: 11.5px; color: #777E8B; }
  .qa-item { background: #FFFFFF; border: 1px solid #E5E0D6; border-radius: 8px; padding: 12px 14px; margin-bottom: 10px; }
  .qa-tag { display: inline-block; width: 20px; height: 20px; line-height: 20px; text-align: center; border-radius: 4px; background: #1B1E23; color: #FFF; font-size: 11px; margin-right: 6px; }
  .qa-tag.ans { background: #C83E21; }
  .qa-q { margin-bottom: 6px; }
  .qa-a { margin-bottom: 4px; color: #2B303A; }
  .qa-insight { font-size: 12px; color: #6B7280; padding-top: 4px; border-top: 1px dashed #E8E4DC; }
  .editorial-table, .cornell-table { width: 100%; border-collapse: collapse; background: #FFFFFF; border: 1px solid #E3DED5; font-size: 12.5px; }
  .editorial-table th, .cornell-table th { background: #F4F1EA; color: #2A2E37; text-align: left; padding: 8px 10px; border-bottom: 1px solid #DED8CD; font-weight: 600; }
  .editorial-table td, .cornell-table td { padding: 8px 10px; border-bottom: 1px solid #EFECE5; vertical-align: top; }
  .cinnabar-ink { color: #B83519; }
  .example-line { margin-top: 3px; font-size: 11.8px; color: #6B7280; }
  .quiz-grid { display: grid; grid-template-columns: 1fr; gap: 10px; margin-bottom: 14px; }
  .quiz-card { background: #FFFFFF; border: 1px solid #E5E0D6; border-radius: 8px; padding: 12px 14px; }
  .quiz-opts { margin: 6px 0 8px 18px; padding: 0; font-size: 12.8px; }
  .quiz-ans { font-size: 12px; color: #4A515E; background: #F7F5F0; padding: 6px 10px; border-radius: 6px; }
  .plan-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
  .plan-card { background: #FFFFFF; border: 1px solid #E5E0D6; border-radius: 8px; padding: 12px; }
  .plan-stage { font-size: 12.5px; font-weight: 700; color: #C83E21; margin-bottom: 4px; }
  .plan-focus { font-size: 12px; color: #363C46; margin-bottom: 6px; }
  .plan-card ul { margin: 0; padding: 0; list-style: none; font-size: 11.8px; color: #525965; }
  .plan-card li { margin-bottom: 3px; }
  .row-meta { font-size: 11px; color: #757C89; margin-bottom: 3px; }
  .orig-txt { color: #434954; }
  .tr-txt { color: #16181D; font-weight: 500; }
  .margin-col { background: #FBF9F4; border-left: 1px solid #E8E3DA; }
  .cue-txt { font-size: 11.8px; color: #7B3423; }
  .hl-row td { background: #FDF8F5; }
  .avoid-break { break-inside: avoid; page-break-inside: avoid; }
  .page-break-before { page-break-before: always; break-before: page; }
  .doc-footer { margin-top: 28px; padding-top: 10px; border-top: 1px solid #E3DED5; font-size: 11px; color: #828996; display: flex; justify-content: space-between; }
  @media print { body { padding: 0; background: #FFFFFF; } }
</style>
</head>
<body>
  <div class="doc-wrap">
    <header class="cover">
      <div class="kicker">ONE 独一智声 · ${escapeHtml(sceneBadge)}</div>
      <h1>${escapeHtml(dossier.title)}</h1>
      <p class="subtitle">${escapeHtml(dossier.subtitle)}</p>
      <div class="meta-line">
        <span>${escapeHtml(dateDisplay)}</span>
        <span>·</span>
        <span>时长 ${escapeHtml(dossier.durationLabel)}</span>
        ${dossier.languagesDetected.length ? `<span>·</span><span>涉及语种：${escapeHtml(dossier.languagesDetected.join(' / '))}</span>` : ''}
        ${dossier.speakerStats.length ? `<span>·</span><span>发言角色：${escapeHtml(dossier.speakerStats.map((s) => `${s.label}(${s.count})`).join('、'))}</span>` : ''}
      </div>
    </header>

    <section class="summary-box avoid-break">
      <h2>核心执行摘要</h2>
      ${dossier.executiveSummary.map((p) => `<p>${escapeHtml(p)}</p>`).join('')}
      ${
        dossier.coreTakeaways.length > 0
          ? `<div class="takeaways">${dossier.coreTakeaways
              .map((t, i) => `<div class="takeaway-item"><strong style="color:#C83E21">0${i + 1}.</strong> ${escapeHtml(t)}</div>`)
              .join('')}</div>`
          : ''
      }
    </section>

    ${mindMapHtml}

    <section class="section">
      <div class="sec-head">
        <span class="sec-num">02</span>
        <h2>结构化核心章节</h2>
      </div>
      ${chaptersHtml}
    </section>

    ${qaAndTimelineHtml}
    ${glossaryHtml}
    ${quizAndPlanHtml}
    ${cornellHtml}
    ${referencesHtml}

    <footer class="doc-footer">
      <span>EARTH ONE · 独一智声出版级知识讲义</span>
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

    // 06. Cornell 3-Column Parallel Layout + Margin Annotation Rail
    if (modules.includeCornellParallel && dossier.cornellPairs.length > 0) {
      doc.addPage();
      drawSectionHeader('06', '多语双栏对照与康奈尔批注栏');
      const col1W = Math.floor(contentW * 0.37);
      const col2W = Math.floor(contentW * 0.39);
      const col3W = contentW - col1W - col2W - 16;

      for (const row of dossier.cornellPairs.slice(0, 90)) {
        ensureSpace(54);
        const startY = doc.y;
        writeText(`${row.speaker} · ${row.timestamp}`, { x: margin, y: startY, width: col1W, size: 8, color: '#7D8490' });
        const afterMetaY = doc.y;
        writeText(row.original, { x: margin, y: afterMetaY, width: col1W, size: 9.2, color: '#454C57' });
        const y1 = doc.y;

        writeText(row.translation, { x: margin + col1W + 8, y: startY + 2, width: col2W, size: 9.5, color: '#16181D' });
        const y2 = doc.y;

        writeText(row.marginCue, { x: margin + col1W + col2W + 16, y: startY + 2, width: col3W, size: 8.6, color: '#9E3820' });
        const y3 = doc.y;

        const nextY = Math.max(y1, y2, y3) + 6;
        doc.moveTo(margin, nextY).lineTo(pageW - margin, nextY).strokeColor('#EAE6DF').lineWidth(0.5).stroke();
        doc.y = nextY + 6;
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
