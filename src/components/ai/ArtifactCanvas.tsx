import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  Maximize2,
  Minimize2,
  Monitor,
  RotateCw,
  Smartphone,
  X,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';

export interface ArtifactItem {
  id: string;
  title: string;
  kind: 'html' | 'svg' | 'code' | 'markdown';
  language: string;
  content: string;
}

interface ArtifactCanvasProps {
  lang: Language;
  artifacts: ArtifactItem[];
  activeId: string;
  onSelectArtifact: (id: string) => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  onClose?: () => void;
}

function wrapHtmlOrSvgForPreview(artifact: ArtifactItem): string {
  if (artifact.kind === 'svg') {
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#FFFFFF;padding:24px;box-sizing:border-box;}svg{max-width:100%;height:auto;}</style></head><body>${artifact.content}</body></html>`;
  }
  if (/<!DOCTYPE|<html/i.test(artifact.content)) {
    return artifact.content;
  }
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;margin:0;padding:20px;background:#FFFFFF;color:#111827;line-height:1.6;}</style></head><body>${artifact.content}</body></html>`;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function markdownToStandaloneHtml(title: string, md: string): string {
  const escapedBody = escapeHtml(md)
    .replace(/^### (.+)$/gm, '<h3>$1</h3>')
    .replace(/^## (.+)$/gm, '<h2>$1</h2>')
    .replace(/^# (.+)$/gm, '<h1>$1</h1>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\n{2,}/g, '</p><p>')
    .replace(/\n/g, '<br/>');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 760px; margin: 48px auto; padding: 0 24px; color: #111827; background: #FFFFFF; line-height: 1.75; }
  h1, h2, h3 { margin-top: 1.6em; margin-bottom: 0.5em; line-height: 1.3; font-weight: 600; }
  code { background: #F3F4F6; padding: 2px 6px; border-radius: 6px; font-size: 0.9em; }
  p { margin: 0.8em 0; }
</style>
</head>
<body><h1>${escapeHtml(title)}</h1><p>${escapedBody}</p></body>
</html>`;
}

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)]+\))/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#111827] dark:text-[#F9FAFB]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded-md bg-[#F3F4F6] dark:bg-[#23252C] px-1.5 py-0.5 font-mono text-[13px] text-[#111827] dark:text-[#E5E7EB]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    const linkMatch = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
    if (linkMatch) {
      return (
        <a
          key={idx}
          href={linkMatch[2]}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#2563EB] underline decoration-[#2563EB]/40 underline-offset-2 hover:decoration-[#2563EB]"
        >
          {linkMatch[1]}
        </a>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

type MdBlock =
  | { type: 'heading'; level: number; text: string }
  | { type: 'code'; lang: string; code: string }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'quote'; lines: string[] }
  | { type: 'hr' }
  | { type: 'paragraph'; text: string };

function parseMarkdownBlocks(raw: string): MdBlock[] {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const blocks: MdBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    const fenceStart = line.match(/^```([a-zA-Z0-9_-]*)\s*$/);
    if (fenceStart) {
      const lang = fenceStart[1] || 'text';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push({ type: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    if (!line.trim()) {
      i += 1;
      continue;
    }

    if (/^\s*([-*_]){3,}\s*$/.test(line)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      blocks.push({ type: 'heading', level: hMatch[1].length, text: hMatch[2].trim() });
      i += 1;
      continue;
    }

    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/.test(lines[i + 1])
    ) {
      const splitRow = (rowStr: string) =>
        rowStr
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
      const headers = splitRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(splitRow(lines[i]));
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'quote', lines: quoteLines });
      continue;
    }

    const ulMatch = line.match(/^\s*[-*•]\s+(.+)$/);
    const olMatch = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (ulMatch || olMatch) {
      const ordered = Boolean(olMatch);
      const items: string[] = [];
      while (i < lines.length) {
        const m = ordered
          ? lines[i].match(/^\s*\d+[.)]\s+(.+)$/)
          : lines[i].match(/^\s*[-*•]\s+(.+)$/);
        if (!m) break;
        items.push(m[1].trim());
        i += 1;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i]) &&
      !/^#{1,4}\s+/.test(lines[i]) &&
      !/^\s*([-*_]){3,}\s*$/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: 'paragraph', text: paraLines.join(' ') });
  }

  return blocks;
}

const MarkdownArtifactRenderer: React.FC<{ content: string }> = ({ content }) => {
  const blocks = useMemo(() => parseMarkdownBlocks(content), [content]);

  return (
    <div className="mx-auto max-w-[68ch] space-y-4 px-6 py-7 text-[15px] leading-[1.72] text-[#111827] dark:text-[#F3F4F6]">
      {blocks.map((block, idx) => {
        if (block.type === 'heading') {
          if (block.level === 1) {
            return (
              <h1 key={idx} className="pt-2 text-xl font-semibold tracking-tight text-[#111827] dark:text-[#FFFFFF]">
                {renderInlineMarkdown(block.text)}
              </h1>
            );
          }
          if (block.level === 2) {
            return (
              <h2 key={idx} className="pt-3 text-lg font-semibold tracking-tight text-[#111827] dark:text-[#F9FAFB]">
                {renderInlineMarkdown(block.text)}
              </h2>
            );
          }
          return (
            <h3 key={idx} className="pt-2 text-[15px] font-semibold text-[#111827] dark:text-[#F3F4F6]">
              {renderInlineMarkdown(block.text)}
            </h3>
          );
        }

        if (block.type === 'hr') {
          return <hr key={idx} className="border-t border-[#E5E7EB] dark:border-[#27272A]" />;
        }

        if (block.type === 'quote') {
          return (
            <blockquote
              key={idx}
              className="rounded-xl bg-[#F7F7F8] dark:bg-[#1A1C21] px-4 py-3 text-[14px] text-[#4B5563] dark:text-[#D1D5DB]"
            >
              {block.lines.map((l, lIdx) => (
                <p key={lIdx}>{renderInlineMarkdown(l)}</p>
              ))}
            </blockquote>
          );
        }

        if (block.type === 'list') {
          const Tag = block.ordered ? 'ol' : 'ul';
          return (
            <Tag
              key={idx}
              className={`space-y-1.5 pl-5 ${block.ordered ? 'list-decimal' : 'list-disc'} marker:text-[#9CA3AF]`}
            >
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx} className="pl-1">
                  {renderInlineMarkdown(item)}
                </li>
              ))}
            </Tag>
          );
        }

        if (block.type === 'table') {
          return (
            <div key={idx} className="overflow-x-auto rounded-xl border border-[#E5E7EB] dark:border-[#27272A]">
              <table className="w-full border-collapse text-left text-[13px]">
                <thead className="bg-[#F9FAFB] dark:bg-[#191B20] text-[#374151] dark:text-[#D1D5DB]">
                  <tr>
                    {block.headers.map((h, hIdx) => (
                      <th key={hIdx} className="border-b border-[#E5E7EB] dark:border-[#27272A] px-3 py-2 font-medium">
                        {renderInlineMarkdown(h)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB] dark:divide-[#27272A] font-tabular">
                  {block.rows.map((row, rIdx) => (
                    <tr key={rIdx} className="hover:bg-[#F9FAFB]/70 dark:hover:bg-[#1B1D22]">
                      {block.headers.map((_, cIdx) => (
                        <td key={cIdx} className="px-3 py-2 text-[#111827] dark:text-[#E5E7EB]">
                          {renderInlineMarkdown(row[cIdx] || '')}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        if (block.type === 'code') {
          return (
            <pre
              key={idx}
              className="overflow-x-auto rounded-xl border border-[#E5E7EB] dark:border-[#27272A] bg-[#111215] p-4 font-mono text-xs leading-6 text-[#F3F4F6]"
            >
              <code>{block.code}</code>
            </pre>
          );
        }

        return (
          <p key={idx} className="break-words">
            {renderInlineMarkdown(block.text)}
          </p>
        );
      })}
    </div>
  );
};

export const ArtifactCanvas: React.FC<ArtifactCanvasProps> = ({
  lang,
  artifacts,
  activeId,
  onSelectArtifact,
  isFullscreen = false,
  onToggleFullscreen,
  onClose,
}) => {
  const isZh = lang === 'zh';
  const active = artifacts.find((a) => a.id === activeId) || artifacts[0] || null;
  const canVisualPreview = active?.kind === 'html' || active?.kind === 'svg' || active?.kind === 'markdown';
  const isFrameArtifact = active?.kind === 'html' || active?.kind === 'svg';

  const [tab, setTab] = useState<'preview' | 'code'>(canVisualPreview ? 'preview' : 'code');
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [reloadTick, setReloadTick] = useState(0);
  const [copied, setCopied] = useState(false);

  const effectiveTab = canVisualPreview ? tab : 'code';

  const srcDoc = useMemo(() => {
    if (!active || (active.kind !== 'html' && active.kind !== 'svg')) return '';
    return wrapHtmlOrSvgForPreview(active);
  }, [active]);

  const externalBlobUrl = useMemo(() => {
    if (!srcDoc) return '';
    const blob = new Blob([srcDoc], { type: 'text/html;charset=utf-8' });
    return URL.createObjectURL(blob);
  }, [srcDoc]);

  useEffect(() => {
    return () => {
      if (externalBlobUrl) {
        try {
          URL.revokeObjectURL(externalBlobUrl);
        } catch {}
      }
    };
  }, [externalBlobUrl]);

  if (!active) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-xs text-[#78716C]">
        {isZh ? '当 AI 生成网页代码、图表或长篇报告时，将在此实时渲染预览。' : 'Generated UI, SVG, or long-form documents preview here.'}
      </div>
    );
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(active.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  const handleDownload = () => {
    const ext =
      active.kind === 'html'
        ? 'html'
        : active.kind === 'svg'
          ? 'svg'
          : active.kind === 'markdown'
            ? 'md'
            : active.language || 'txt';
    const blob = new Blob([active.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${active.title.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportHtml = () => {
    const html =
      active.kind === 'markdown'
        ? markdownToStandaloneHtml(active.title, active.content)
        : wrapHtmlOrSvgForPreview(active);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${active.title.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex h-full flex-col bg-[#FFFFFF] dark:bg-[#141518] text-[#111827] dark:text-[#F3F4F6]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] dark:border-[#27272A] bg-[#F9FAFB] dark:bg-[#111215] px-3.5 py-2.5">
        <div className="min-w-0">
          <p className="truncate text-xs font-medium">{active.title}</p>
          <p className="font-mono text-[11px] tabular-nums text-[#6B7280]">
            {active.kind} · {active.content.split('\n').length} lines
          </p>
        </div>

        <div className="flex items-center gap-1">
          {canVisualPreview && (
            <div className="flex items-center rounded-lg bg-[#F3F4F6] dark:bg-[#1E2025] p-0.5 mr-1">
              <button
                type="button"
                onClick={() => setTab('preview')}
                className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium transition-colors ${
                  effectiveTab === 'preview'
                    ? 'bg-[#FFFFFF] dark:bg-[#27272A] text-[#111827] dark:text-[#F3F4F6] shadow-xs'
                    : 'text-[#6B7280] dark:text-[#9CA3AF]'
                }`}
              >
                <Eye className="h-3 w-3" />
                <span>{isZh ? '预览' : 'Preview'}</span>
              </button>
              <button
                type="button"
                onClick={() => setTab('code')}
                className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium transition-colors ${
                  effectiveTab === 'code'
                    ? 'bg-[#FFFFFF] dark:bg-[#27272A] text-[#111827] dark:text-[#F3F4F6] shadow-xs'
                    : 'text-[#6B7280] dark:text-[#9CA3AF]'
                }`}
              >
                <Code2 className="h-3 w-3" />
                <span>{isZh ? '代码' : 'Code'}</span>
              </button>
            </div>
          )}

          {effectiveTab === 'preview' && isFrameArtifact && (
            <div className="hidden items-center rounded-lg bg-[#F3F4F6] dark:bg-[#1E2025] p-0.5 mr-1 sm:flex">
              <button
                type="button"
                onClick={() => setViewport('desktop')}
                className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
                  viewport === 'desktop'
                    ? 'bg-[#FFFFFF] dark:bg-[#27272A] text-[#111827] dark:text-[#F3F4F6] shadow-xs'
                    : 'text-[#6B7280] dark:text-[#9CA3AF]'
                }`}
                title={isZh ? '桌面视口' : 'Desktop viewport'}
              >
                <Monitor className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewport('mobile')}
                className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
                  viewport === 'mobile'
                    ? 'bg-[#FFFFFF] dark:bg-[#27272A] text-[#111827] dark:text-[#F3F4F6] shadow-xs'
                    : 'text-[#6B7280] dark:text-[#9CA3AF]'
                }`}
                title={isZh ? '移动端视口 (390px)' : 'Mobile viewport (390px)'}
              >
                <Smartphone className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {effectiveTab === 'preview' && isFrameArtifact && (
            <button
              type="button"
              onClick={() => setReloadTick((n) => n + 1)}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] dark:hover:bg-[#27272A] dark:hover:text-[#F3F4F6]"
              title={isZh ? '刷新预览' : 'Refresh preview'}
            >
              <RotateCw className="h-3.5 w-3.5" />
            </button>
          )}

          {isFrameArtifact && externalBlobUrl && (
            <a
              href={externalBlobUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] dark:hover:bg-[#27272A] dark:hover:text-[#F3F4F6]"
              title={isZh ? '在新标签页全屏打开' : 'Open preview in new tab'}
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}

          <button
            type="button"
            onClick={() => void handleCopy()}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] dark:hover:bg-[#27272A] dark:hover:text-[#F3F4F6]"
            title={isZh ? '复制源码' : 'Copy'}
          >
            {copied ? <Check className="h-3.5 w-3.5 text-[#16A34A]" /> : <Copy className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={handleDownload}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] dark:hover:bg-[#27272A] dark:hover:text-[#F3F4F6]"
            title={isZh ? '一键下载文件' : 'Download file'}
          >
            <Download className="h-3.5 w-3.5" />
          </button>

          {active.kind === 'markdown' && (
            <button
              type="button"
              onClick={handleExportHtml}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] dark:hover:bg-[#27272A] dark:hover:text-[#F3F4F6]"
              title={isZh ? '导出为独立 HTML 网页报告' : 'Export as HTML report'}
            >
              <FileCode2 className="h-3.5 w-3.5" />
            </button>
          )}

          {onToggleFullscreen && (
            <button
              type="button"
              onClick={onToggleFullscreen}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] dark:hover:bg-[#27272A] dark:hover:text-[#F3F4F6]"
              title={isFullscreen ? (isZh ? '退出全屏' : 'Exit fullscreen') : (isZh ? '全屏' : 'Fullscreen')}
            >
              {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </button>
          )}

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] dark:hover:bg-[#27272A] dark:hover:text-[#F3F4F6]"
              title={isZh ? '收起画布' : 'Close'}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {artifacts.length > 1 && (
        <div className="flex items-center gap-1 overflow-x-auto border-b border-[#E5E7EB] dark:border-[#27272A] px-3 py-1.5">
          {artifacts.map((art) => (
            <button
              key={art.id}
              type="button"
              onClick={() => onSelectArtifact(art.id)}
              className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] transition-colors ${
                art.id === active.id
                  ? 'bg-[#F3F4F6] dark:bg-[#27272A] font-medium text-[#111827] dark:text-[#F3F4F6]'
                  : 'text-[#6B7280] dark:text-[#9CA3AF] hover:bg-[#F9FAFB] dark:hover:bg-[#1E2025]'
              }`}
            >
              {art.title}
            </button>
          ))}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto bg-[#F7F7F8] dark:bg-[#0D0E10]">
        {effectiveTab === 'preview' && isFrameArtifact ? (
          <div className={`h-full w-full ${viewport === 'mobile' ? 'flex items-start justify-center p-4' : ''}`}>
            <iframe
              key={`${active.id}_${reloadTick}`}
              srcDoc={srcDoc}
              title={active.title}
              sandbox="allow-scripts"
              className={
                viewport === 'mobile'
                  ? 'h-[700px] max-h-full w-[390px] max-w-full rounded-2xl border border-[#E5E7EB] dark:border-[#27272A] bg-white shadow-sm'
                  : 'h-full min-h-[420px] w-full border-0 bg-white'
              }
            />
          </div>
        ) : effectiveTab === 'preview' && active.kind === 'markdown' ? (
          <div className="min-h-full bg-[#FFFFFF] dark:bg-[#141518]">
            <MarkdownArtifactRenderer content={active.content} />
          </div>
        ) : (
          <pre className="h-full overflow-auto bg-[#111215] p-4 font-mono text-xs leading-6 text-[#E5E7EB]">
            <code>{active.content}</code>
          </pre>
        )}
      </div>
    </div>
  );
};
