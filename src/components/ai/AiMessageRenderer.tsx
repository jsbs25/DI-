import React, { useState } from 'react';
import { Check, Code2, Copy, ExternalLink, Laptop, LayoutGrid, Play } from 'lucide-react';

interface AiMessageRendererProps {
  text: string;
  isZh: boolean;
  onSaveCodeToComputer?: (code: string, codeLang: string) => void;
  onPinAsSpace?: (code: string, codeLang: string) => void;
  onOpenUrl?: (url: string) => void;
}

/**
 * XSS-safe inline Markdown parser (bold, inline code, markdown links & bare URLs).
 * Never uses dangerouslySetInnerHTML.
 */
function renderInline(
  line: string,
  keyPrefix: string,
  onOpenUrl?: (url: string) => void
): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const regex =
    /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\))|(https?:\/\/[^\s<>()]+(?<![.,!?;:)\]]))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let partIdx = 0;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(line.slice(lastIndex, match.index));
    }
    const [full, inlineCode, boldText, mdLink, linkLabel, linkUrl, bareUrl] = match;
    const k = `${keyPrefix}-${partIdx++}`;

    if (inlineCode) {
      tokens.push(
        <code
          key={k}
          className="rounded-md bg-[var(--i2-fill-secondary)] px-1.5 py-0.5 font-mono text-[0.86em] text-[var(--i2-text)]"
        >
          {inlineCode.slice(1, -1)}
        </code>
      );
    } else if (boldText) {
      tokens.push(
        <strong key={k} className="font-semibold text-[var(--i2-text)]">
          {boldText.slice(2, -2)}
        </strong>
      );
    } else if (mdLink && linkUrl) {
      tokens.push(
        <button
          key={k}
          type="button"
          onClick={() => onOpenUrl?.(linkUrl)}
          className="inline-flex items-baseline gap-0.5 font-medium text-[var(--i2-brand)] underline decoration-[var(--i2-brand)]/40 underline-offset-2 hover:decoration-[var(--i2-brand)] cursor-pointer"
        >
          <span>{linkLabel}</span>
          <ExternalLink className="inline h-3 w-3 shrink-0 translate-y-[1px] opacity-70" aria-hidden="true" />
        </button>
      );
    } else if (bareUrl) {
      tokens.push(
        <button
          key={k}
          type="button"
          onClick={() => onOpenUrl?.(bareUrl)}
          className="inline-flex items-baseline gap-0.5 break-all text-[var(--i2-brand)] underline decoration-[var(--i2-brand)]/40 underline-offset-2 hover:decoration-[var(--i2-brand)] cursor-pointer"
        >
          <span>{bareUrl}</span>
          <ExternalLink className="inline h-3 w-3 shrink-0 translate-y-[1px] opacity-70" aria-hidden="true" />
        </button>
      );
    } else {
      tokens.push(full);
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < line.length) {
    tokens.push(line.slice(lastIndex));
  }
  return tokens;
}

function isTableSeparatorLine(line: string): boolean {
  const s = line.trim();
  if (!s.includes('|') || !s.includes('-')) return false;
  return /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(s);
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

function buildInteractiveSrcDoc(codeBody: string, codeLang: string): string {
  const lang = codeLang.toLowerCase();
  if (lang === 'svg') {
    return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:16px;display:flex;align-items:center;justify-content:center;min-height:100vh;box-sizing:border-box;background:#fafafa;font-family:-apple-system,BlinkMacSystemFont,sans-serif;}svg{max-width:100%;height:auto;}</style></head><body>${codeBody}</body></html>`;
  }
  if (/<!doctype|<html/i.test(codeBody)) return codeBody;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;padding:14px;box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#ffffff;color:#111827;}</style></head><body>${codeBody}</body></html>`;
}

/** Renders a prose chunk (no fenced code blocks) with GFM tables, headings, lists, blockquotes & inline links. */
function renderProseBlocks(
  prose: string,
  chunkIdx: number,
  onOpenUrl?: (url: string) => void
): React.ReactNode[] {
  const lines = prose.split('\n');
  const nodes: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1])
    ) {
      const headers = splitTableRow(raw);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      nodes.push(
        <div
          key={`tbl-${chunkIdx}-${i}`}
          className="my-2 overflow-x-auto rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)]"
        >
          <table className="w-full border-collapse text-left text-[13px] tabular-nums">
            <thead>
              <tr className="border-b border-[var(--i2-border)] bg-[var(--i2-fill-secondary)]/60">
                {headers.map((h, hi) => (
                  <th key={hi} className="px-3 py-2 font-semibold text-[var(--i2-text)] whitespace-nowrap">
                    {renderInline(h, `th-${chunkIdx}-${i}-${hi}`, onOpenUrl)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--i2-border)]">
              {rows.map((r, ri) => (
                <tr key={ri}>
                  {headers.map((_, ci) => (
                    <td key={ci} className="px-3 py-2 text-[var(--i2-text-secondary)]">
                      {renderInline(r[ci] ?? '', `td-${chunkIdx}-${i}-${ri}-${ci}`, onOpenUrl)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = headingMatch[2];
      const cls =
        level === 1
          ? 'text-[17px] font-semibold tracking-tight text-[var(--i2-text)] pt-1'
          : level === 2
            ? 'text-[15.5px] font-semibold tracking-tight text-[var(--i2-text)] pt-1'
            : 'text-[14.5px] font-semibold text-[var(--i2-text)] pt-0.5';
      nodes.push(
        <div key={`hd-${chunkIdx}-${i}`} className={cls}>
          {renderInline(content, `h-${chunkIdx}-${i}`, onOpenUrl)}
        </div>
      );
      i += 1;
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      nodes.push(<hr key={`hr-${chunkIdx}-${i}`} className="my-2 border-[var(--i2-border)]" />);
      i += 1;
      continue;
    }

    if (trimmed.startsWith('> ')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('> ')) {
        quoteLines.push(lines[i].trim().slice(2));
        i += 1;
      }
      nodes.push(
        <blockquote
          key={`bq-${chunkIdx}-${i}`}
          className="rounded-xl border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)]/55 px-3.5 py-2.5 text-[14px] leading-relaxed text-[var(--i2-text-secondary)]"
        >
          {quoteLines.map((ql, qi) => (
            <p key={qi}>{renderInline(ql, `bq-${chunkIdx}-${i}-${qi}`, onOpenUrl)}</p>
          ))}
        </blockquote>
      );
      continue;
    }

    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      nodes.push(
        <ul key={`ul-${chunkIdx}-${i}`} className="list-disc space-y-1 pl-5">
          {items.map((it, li) => (
            <li key={li} className="leading-[1.72]">
              {renderInline(it, `ul-${chunkIdx}-${i}-${li}`, onOpenUrl)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''));
        i += 1;
      }
      nodes.push(
        <ol key={`ol-${chunkIdx}-${i}`} className="list-decimal space-y-1 pl-5">
          {items.map((it, li) => (
            <li key={li} className="leading-[1.72]">
              {renderInline(it, `ol-${chunkIdx}-${i}-${li}`, onOpenUrl)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,3})\s+/.test(lines[i].trim()) &&
      !/^[-*•]\s+/.test(lines[i].trim()) &&
      !/^\d+[.)]\s+/.test(lines[i].trim()) &&
      !lines[i].trim().startsWith('> ') &&
      !(lines[i].trim().includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]))
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    nodes.push(
      <p key={`p-${chunkIdx}-${i}`} className="whitespace-pre-wrap leading-[1.78]">
        {paraLines.map((pl, pi) => (
          <React.Fragment key={pi}>
            {pi > 0 && <br />}
            {renderInline(pl, `p-${chunkIdx}-${i}-${pi}`, onOpenUrl)}
          </React.Fragment>
        ))}
      </p>
    );
  }

  return nodes;
}

export const AiMessageRenderer: React.FC<AiMessageRendererProps> = ({
  text,
  isZh,
  onSaveCodeToComputer,
  onPinAsSpace,
  onOpenUrl,
}) => {
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [savedIdx, setSavedIdx] = useState<number | null>(null);
  const [pinnedIdx, setPinnedIdx] = useState<number | null>(null);
  const [livePreviewMap, setLivePreviewMap] = useState<Record<number, boolean>>({});
  const parts = text.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-2.5 text-[15px] leading-[1.78] break-words">
      {parts.map((part, idx) => {
        if (part.startsWith('```') && part.endsWith('```')) {
          const inner = part.slice(3, -3);
          const firstNl = inner.indexOf('\n');
          const codeLang = firstNl > -1 ? inner.slice(0, firstNl).trim() : '';
          const codeBody = firstNl > -1 ? inner.slice(firstNl + 1) : inner;
          const lineCount = codeBody.replace(/\n$/, '').split('\n').length;
          const isPreviewable = /^(html|htm|svg)$/i.test(codeLang) && codeBody.trim().length > 24;
          const isHtmlOrJs = /^(html|htm|svg|js|javascript)$/i.test(codeLang);
          const previewOpen = livePreviewMap[idx] ?? isPreviewable;

          return (
            <div
              key={idx}
              className="overflow-hidden rounded-2xl border border-[var(--i2-border)] bg-[#17191C] text-[#F1F2F3]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-3.5 py-2 text-[11px] text-[#B3B9C1]">
                <span className="font-mono tabular-nums">
                  {codeLang || 'code'} · {lineCount} {isZh ? '行' : 'lines'}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {isPreviewable && (
                    <button
                      type="button"
                      onClick={() =>
                        setLivePreviewMap((prev) => ({
                          ...prev,
                          [idx]: !previewOpen,
                        }))
                      }
                      className="inline-flex items-center gap-1 rounded-md bg-white/12 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-white/20 cursor-pointer"
                    >
                      {previewOpen ? <Code2 className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                      <span>
                        {previewOpen
                          ? isZh ? '查看源码' : 'View Code'
                          : isZh ? '现场运行' : 'Live Preview'}
                      </span>
                    </button>
                  )}
                  {isPreviewable && onPinAsSpace && (
                    <button
                      type="button"
                      onClick={() => {
                        onPinAsSpace(buildInteractiveSrcDoc(codeBody, codeLang), codeLang);
                        setPinnedIdx(idx);
                        setTimeout(() => setPinnedIdx(null), 2000);
                      }}
                      className="inline-flex items-center gap-1 rounded-md bg-white/12 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-white/20 cursor-pointer"
                    >
                      {pinnedIdx === idx ? <Check className="h-3 w-3 text-emerald-300" /> : <LayoutGrid className="h-3 w-3" />}
                      <span>
                        {pinnedIdx === idx
                          ? isZh ? '已固定到空间' : 'Pinned'
                          : isZh ? '固定为空间' : 'Pin as Space'}
                      </span>
                    </button>
                  )}
                  {onSaveCodeToComputer && (
                    <button
                      type="button"
                      onClick={() => {
                        onSaveCodeToComputer(codeBody, codeLang);
                        setSavedIdx(idx);
                        setTimeout(() => setSavedIdx(null), 1800);
                      }}
                      className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-0.5 text-[11px] text-[#E4E7EB] hover:bg-white/15 cursor-pointer"
                    >
                      {savedIdx === idx ? <Check className="h-3 w-3 text-emerald-300" /> : <Laptop className="h-3 w-3" />}
                      <span>
                        {savedIdx === idx
                          ? isZh ? '已打开' : 'Opened'
                          : isHtmlOrJs
                            ? isZh ? '展开到画布' : 'Open Canvas'
                            : isZh ? '存到小电脑' : 'Save'}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        void navigator.clipboard.writeText(codeBody);
                        setCopiedIdx(idx);
                        setTimeout(() => setCopiedIdx(null), 1800);
                      } catch {}
                    }}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-[#E4E7EB] hover:bg-white/10 cursor-pointer"
                  >
                    {copiedIdx === idx ? <Check className="h-3 w-3 text-[#a3bc8c]" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedIdx === idx ? (isZh ? '已复制' : 'Copied') : (isZh ? '复制' : 'Copy')}</span>
                  </button>
                </div>
              </div>
              {isPreviewable && previewOpen ? (
                <div className="bg-white">
                  <iframe
                    title={isZh ? '交互式微应用实时预览' : 'Interactive Artifact Live Preview'}
                    srcDoc={buildInteractiveSrcDoc(codeBody, codeLang)}
                    sandbox="allow-scripts allow-forms"
                    className="h-[340px] w-full border-0 bg-white"
                  />
                </div>
              ) : (
                <pre className="overflow-x-auto p-3.5 font-mono text-[13px] leading-6">
                  <code>{codeBody}</code>
                </pre>
              )}
            </div>
          );
        }
        const trimmed = part.trim();
        if (!trimmed) return null;
        return (
          <div key={idx} className="space-y-2">
            {renderProseBlocks(part, idx, onOpenUrl)}
          </div>
        );
      })}
    </div>
  );
};
