import React, { useMemo, useState } from 'react';
import { Check, Code2, Copy, Download, Eye, Maximize2, Minimize2, X } from 'lucide-react';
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
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;margin:0;padding:20px;background:#FFFFFF;color:#1C1917;line-height:1.6;}</style></head><body>${artifact.content}</body></html>`;
}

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
  const [tab, setTab] = useState<'preview' | 'code'>(canVisualPreview ? 'preview' : 'code');
  const [copied, setCopied] = useState(false);

  const effectiveTab = canVisualPreview ? tab : 'code';
  const srcDoc = useMemo(() => {
    if (!active || (active.kind !== 'html' && active.kind !== 'svg')) return '';
    return wrapHtmlOrSvgForPreview(active);
  }, [active]);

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

          <button
            type="button"
            onClick={() => void handleCopy()}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] dark:hover:bg-[#27272A] dark:hover:text-[#F3F4F6]"
            title={isZh ? '复制' : 'Copy'}
          >
            {copied ? <Check className="h-3.5 w-3.5 text-[#16A34A]" /> : <Copy className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={handleDownload}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] dark:hover:bg-[#27272A] dark:hover:text-[#F3F4F6]"
            title={isZh ? '下载' : 'Download'}
          >
            <Download className="h-3.5 w-3.5" />
          </button>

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

      <div className="min-h-0 flex-1 overflow-y-auto">
        {effectiveTab === 'preview' && (active.kind === 'html' || active.kind === 'svg') ? (
          <iframe
            srcDoc={srcDoc}
            title={active.title}
            sandbox="allow-scripts"
            className="h-full min-h-[420px] w-full border-0 bg-white"
          />
        ) : effectiveTab === 'preview' && active.kind === 'markdown' ? (
          <div className="mx-auto max-w-[65ch] p-6 text-[15px] leading-[1.7] whitespace-pre-wrap">
            {active.content}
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
