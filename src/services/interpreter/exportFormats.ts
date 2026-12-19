/**
 * ONE INTERPRETER — Multi-Format Client Transcript Exporter (.md / .srt / .txt)
 *
 * Generates clean, standards-compliant Markdown, SRT bilingual subtitle files,
 * and plain text transcripts with timestamps, speaker labels, bookmarks, and AI notes.
 */
import type {
  InterpreterBookmark,
  InterpreterRefinementBundle,
  InterpreterSegment,
  InterpreterSession,
} from './types';

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

function pad3(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(3, '0');
}

export function formatMmSs(ms: number): string {
  const totalSec = Math.max(0, Math.floor((ms || 0) / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${pad2(m)}:${pad2(s)}`;
}

export function formatSrtTime(ms: number): string {
  const safe = Math.max(0, Math.floor(ms || 0));
  const h = Math.floor(safe / 3_600_000);
  const m = Math.floor((safe % 3_600_000) / 60_000);
  const s = Math.floor((safe % 60_000) / 1000);
  const rem = safe % 1000;
  return `${pad2(h)}:${pad2(m)}:${pad2(s)},${pad3(rem)}`;
}

export function buildMarkdownTranscript(opts: {
  session?: InterpreterSession | null;
  segments: InterpreterSegment[];
  bookmarks?: InterpreterBookmark[];
  refinementBundle?: InterpreterRefinementBundle | null;
}): string {
  const title = opts.session?.title || 'ONE 独一实时同传记录';
  const dateStr = opts.session?.startedAt
    ? opts.session.startedAt.slice(0, 16).replace('T', ' ')
    : new Date().toISOString().slice(0, 16).replace('T', ' ');
  const lines: string[] = [
    `# ${title}`,
    '',
    `- **时间**：${dateStr}`,
    `- **记录条数**：${opts.segments.length}`,
    '',
  ];

  if (opts.refinementBundle?.executiveSummary) {
    lines.push('## 内容摘要', '', opts.refinementBundle.executiveSummary.trim(), '');
  }

  if (opts.bookmarks && opts.bookmarks.length > 0) {
    const kindLabel: Record<string, string> = { highlight: '重点', action: '待办', question: '疑问' };
    lines.push('## 重点书签与时间戳', '');
    for (const bm of opts.bookmarks) {
      lines.push(`- \`[${formatMmSs(bm.timestampMs)}]\` **${kindLabel[bm.kind] || bm.kind}**${bm.note ? `：${bm.note}` : ''}`);
    }
    lines.push('');
  }

  lines.push('## 双语实录', '');
  for (const seg of opts.segments) {
    const ts = formatMmSs(seg.startMs);
    const spk = seg.speakerLabel || (seg.direction === 'B' ? '对方' : '我方');
    lines.push(`### [${ts}] ${spk}`);
    if (seg.sourceText) lines.push(`> ${seg.sourceText}`);
    if (seg.translatedText) lines.push('', seg.translatedText);
    lines.push('');
  }

  if (opts.refinementBundle?.learningNotes) {
    lines.push('## 学习与复盘笔记', '', opts.refinementBundle.learningNotes.trim(), '');
  }

  return lines.join('\n');
}

export function buildSrtSubtitles(segments: InterpreterSegment[]): string {
  const blocks: string[] = [];
  segments.forEach((seg, idx) => {
    const startMs = Math.max(0, Number(seg.startMs || idx * 3000));
    const endMs = Math.max(startMs + 1500, Number(seg.endMs || startMs + 2800));
    const lines = [seg.translatedText || seg.sourceText, seg.sourceText && seg.sourceText !== seg.translatedText ? seg.sourceText : '']
      .filter(Boolean)
      .join('\n');
    blocks.push(`${idx + 1}\n${formatSrtTime(startMs)} --> ${formatSrtTime(endMs)}\n${lines}`);
  });
  return blocks.join('\n\n') + (blocks.length ? '\n' : '');
}

export function buildPlainTextTranscript(opts: {
  session?: InterpreterSession | null;
  segments: InterpreterSegment[];
  bookmarks?: InterpreterBookmark[];
}): string {
  const title = opts.session?.title || 'ONE 独一实时同传记录';
  const out: string[] = [title, '='.repeat(32), ''];
  for (const seg of opts.segments) {
    const ts = formatMmSs(seg.startMs);
    const spk = seg.speakerLabel || (seg.direction === 'B' ? '对方' : '我方');
    out.push(`[${ts}] ${spk}`);
    if (seg.sourceText) out.push(`原文：${seg.sourceText}`);
    if (seg.translatedText) out.push(`译文：${seg.translatedText}`);
    out.push('');
  }
  if (opts.bookmarks && opts.bookmarks.length > 0) {
    out.push('--- 重点书签 ---');
    for (const bm of opts.bookmarks) {
      out.push(`[${formatMmSs(bm.timestampMs)}] (${bm.kind}) ${bm.note}`);
    }
    out.push('');
  }
  return out.join('\n');
}

export function triggerTextDownload(filename: string, content: string, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
