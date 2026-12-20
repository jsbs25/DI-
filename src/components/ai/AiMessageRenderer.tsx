import React, { memo, useMemo, useState } from 'react';
import { Check, Code2, Copy, ExternalLink, Laptop, LayoutGrid, Play } from 'lucide-react';
import type { AIResearchSource } from '../../utils/aiStream.ts';

interface AiMessageRendererProps {
  text: string;
  isZh: boolean;
  sources?: AIResearchSource[];
  isStreaming?: boolean;
  onSaveCodeToComputer?: (code: string, codeLang: string) => void;
  onPinAsSpace?: (code: string, codeLang: string) => void;
  onOpenUrl?: (url: string) => void;
}

/* ── 1. Zero-Bloat LaTeX Math Formatter (XSS-safe React elements) ── */

const LATEX_SYMBOLS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε',
  zeta: 'ζ', eta: 'η', theta: 'θ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ',
  pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', varphi: 'φ', chi: 'χ',
  psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
  Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  infty: '∞', pm: '±', mp: '∓', times: '×', div: '÷', cdot: '·',
  leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠', approx: '≈', equiv: '≡',
  to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔',
  sum: '∑', prod: '∏', int: '∫', partial: '∂', nabla: '∇', forall: '∀', exists: '∃',
  in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', cup: '∪', cap: '∩',
  deg: '°', angle: '∠', perp: '⊥', parallel: '∥', therefore: '∴', because: '∵',
  ldots: '…', cdots: '⋯', quad: ' ', qquad: '  ',
};

function renderLatexInlineNodes(expr: string, keyPrefix: string): React.ReactNode[] {
  const s = expr
    .replace(/\\left\s*([([{|.])/g, '$1')
    .replace(/\\right\s*([)\]}|.])/g, '$1')
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/\\mathrm\{([^}]*)\}/g, '$1')
    .replace(/\\mathbf\{([^}]*)\}/g, '$1')
    .trim();

  const out: React.ReactNode[] = [];
  let i = 0;
  let k = 0;

  const readGroup = (startIdx: number): { content: string; nextIdx: number } => {
    if (s[startIdx] !== '{') {
      return { content: s[startIdx] || '', nextIdx: startIdx + 1 };
    }
    let depth = 0;
    let j = startIdx;
    while (j < s.length) {
      if (s[j] === '{') depth += 1;
      else if (s[j] === '}') {
        depth -= 1;
        if (depth === 0) {
          return { content: s.slice(startIdx + 1, j), nextIdx: j + 1 };
        }
      }
      j += 1;
    }
    return { content: s.slice(startIdx + 1), nextIdx: s.length };
  };

  while (i < s.length) {
    // \frac{a}{b}
    if (s.startsWith('\\frac', i)) {
      let cur = i + 5;
      while (cur < s.length && s[cur] === ' ') cur++;
      const num = readGroup(cur);
      cur = num.nextIdx;
      while (cur < s.length && s[cur] === ' ') cur++;
      const den = readGroup(cur);
      out.push(
        <span
          key={`${keyPrefix}-f-${k++}`}
          className="mx-0.5 inline-flex flex-col items-center align-middle leading-none text-[0.86em]"
        >
          <span className="border-b border-current px-1 pb-0.5">{renderLatexInlineNodes(num.content, `${keyPrefix}-fn-${k}`)}</span>
          <span className="px-1 pt-0.5">{renderLatexInlineNodes(den.content, `${keyPrefix}-fd-${k}`)}</span>
        </span>
      );
      i = den.nextIdx;
      continue;
    }

    // \sqrt{x}
    if (s.startsWith('\\sqrt', i)) {
      let cur = i + 5;
      while (cur < s.length && s[cur] === ' ') cur++;
      const rad = readGroup(cur);
      out.push(
        <span key={`${keyPrefix}-sq-${k++}`} className="inline-flex items-baseline">
          <span className="mr-0.5">√</span>
          <span className="border-t border-current px-0.5 leading-tight">
            {renderLatexInlineNodes(rad.content, `${keyPrefix}-sqr-${k}`)}
          </span>
        </span>
      );
      i = rad.nextIdx;
      continue;
    }

    // \command
    if (s[i] === '\\') {
      const m = s.slice(i + 1).match(/^([A-Za-z]+|[,;!%{}])/);
      if (m) {
        const cmd = m[1];
        if (LATEX_SYMBOLS[cmd]) {
          out.push(LATEX_SYMBOLS[cmd]);
        } else if (cmd === ',' || cmd === ';') {
          out.push(' ');
        } else if (cmd === '%') {
          out.push('%');
        } else if (cmd === '{' || cmd === '}') {
          out.push(cmd);
        } else {
          out.push(cmd);
        }
        i += 1 + cmd.length;
        continue;
      }
    }

    // Superscript ^
    if (s[i] === '^' && i + 1 < s.length) {
      const g = readGroup(i + 1);
      out.push(
        <sup key={`${keyPrefix}-sup-${k++}`} className="text-[0.74em] leading-none">
          {renderLatexInlineNodes(g.content, `${keyPrefix}-sp-${k}`)}
        </sup>
      );
      i = g.nextIdx;
      continue;
    }

    // Subscript _
    if (s[i] === '_' && i + 1 < s.length) {
      const g = readGroup(i + 1);
      out.push(
        <sub key={`${keyPrefix}-sub-${k++}`} className="text-[0.74em] leading-none">
          {renderLatexInlineNodes(g.content, `${keyPrefix}-sb-${k}`)}
        </sub>
      );
      i = g.nextIdx;
      continue;
    }

    // Plain run
    const nextSpecial = s.slice(i + 1).search(/[\\^_]/);
    if (nextSpecial === -1) {
      out.push(s.slice(i));
      break;
    }
    out.push(s.slice(i, i + 1 + nextSpecial));
    i += 1 + nextSpecial;
  }

  return out;
}

/* ── 2. Zero-Bloat Lexical Syntax Highlighter (XSS-safe React spans) ── */

const CODE_KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do', 'switch',
  'case', 'break', 'continue', 'default', 'try', 'catch', 'finally', 'throw', 'new', 'class',
  'extends', 'implements', 'interface', 'type', 'enum', 'import', 'export', 'from', 'as',
  'async', 'await', 'yield', 'void', 'typeof', 'instanceof', 'in', 'of', 'true', 'false',
  'null', 'undefined', 'this', 'super', 'public', 'private', 'protected', 'readonly', 'static',
  'def', 'elif', 'lambda', 'pass', 'with', 'None', 'True', 'False', 'and', 'or', 'not', 'is',
  'SELECT', 'FROM', 'WHERE', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'ON', 'GROUP', 'ORDER', 'BY',
  'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'CREATE', 'TABLE', 'ALTER', 'DROP',
  'LIMIT', 'OFFSET', 'AS', 'AND', 'OR', 'NOT', 'NULL', 'DISTINCT', 'HAVING',
  'fn', 'pub', 'mut', 'match', 'struct', 'impl', 'trait', 'use', 'mod', 'package', 'func', 'go', 'defer', 'chan',
]);

const CODE_TOKEN_RE =
  /(\/\/[^\n]*|#[^\n]*|--[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b(\d+(?:\.\d+)?)\b|\b([A-Za-z_][A-Za-z0-9_]*)\b/g;

function highlightCodeBody(code: string, lang: string): React.ReactNode[] {
  const lower = lang.toLowerCase();
  const supportsHashComment = ['py', 'python', 'bash', 'sh', 'zsh', 'yaml', 'yml', 'toml', 'ruby', 'rb'].includes(lower);
  const supportsDashComment = ['sql', 'postgres', 'sqlite', 'mysql'].includes(lower);

  const nodes: React.ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let k = 0;
  CODE_TOKEN_RE.lastIndex = 0;

  while ((match = CODE_TOKEN_RE.exec(code)) !== null) {
    const [full, comment, str, num, ident] = match;
    // Don't treat # or -- as comment in languages where they aren't comments
    if (comment) {
      if (comment.startsWith('#') && !supportsHashComment) continue;
      if (comment.startsWith('--') && !supportsDashComment) continue;
    }

    if (match.index > lastIdx) {
      nodes.push(code.slice(lastIdx, match.index));
    }

    if (comment) {
      nodes.push(
        <span key={k++} className="italic text-[#7A8494]">
          {comment}
        </span>
      );
    } else if (str) {
      nodes.push(
        <span key={k++} className="text-[#98C379]">
          {str}
        </span>
      );
    } else if (num) {
      nodes.push(
        <span key={k++} className="text-[#D19A66]">
          {num}
        </span>
      );
    } else if (ident) {
      if (CODE_KEYWORDS.has(ident) || (supportsDashComment && CODE_KEYWORDS.has(ident.toUpperCase()))) {
        nodes.push(
          <span key={k++} className="font-medium text-[#C678DD]">
            {ident}
          </span>
        );
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(ident)) {
        nodes.push(
          <span key={k++} className="text-[var(--nh-signal)]">
            {ident}
          </span>
        );
      } else if (code[CODE_TOKEN_RE.lastIndex] === '(') {
        nodes.push(
          <span key={k++} className="text-[#61AFEF]">
            {ident}
          </span>
        );
      } else {
        nodes.push(ident);
      }
    } else {
      nodes.push(full);
    }
    lastIdx = CODE_TOKEN_RE.lastIndex;
  }

  if (lastIdx < code.length) {
    nodes.push(code.slice(lastIdx));
  }
  return nodes;
}

/* ── 3. Inline Markdown + Math + [1] Citation Parser (XSS-safe) ── */

function safeDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url.slice(0, 32);
  }
}

function renderInline(
  line: string,
  keyPrefix: string,
  onOpenUrl?: (url: string) => void,
  sources?: AIResearchSource[],
): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const regex =
    /(`[^`\n]+`)|(\$(?!\s)([^$\n]+?)(?<!\s)\$|\\\((.+?)\\\))|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)|(\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\))|(\[(\d{1,2})\])|(https?:\/\/[^\s<>()]+(?<![.,!?;:)\]]))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let partIdx = 0;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(line.slice(lastIndex, match.index));
    }
    const [
      full,
      inlineCode,
      mathWrap,
      dollarMath,
      parenMath,
      boldText,
      italicText,
      mdLink,
      linkLabel,
      linkUrl,
      citeWrap,
      citeNumStr,
      bareUrl,
    ] = match;
    const k = `${keyPrefix}-${partIdx++}`;

    if (inlineCode) {
      tokens.push(
        <code
          key={k}
          className="rounded-md border border-[var(--i2-border)]/60 bg-[var(--i2-fill-secondary)] px-1.5 py-0.5 font-mono text-[0.86em] text-[var(--i2-text)]"
        >
          {inlineCode.slice(1, -1)}
        </code>
      );
    } else if (mathWrap) {
      const expr = dollarMath || parenMath || '';
      tokens.push(
        <span
          key={k}
          className="mx-0.5 inline-block rounded px-1 font-serif italic text-[1.03em] text-[var(--i2-text)]"
        >
          {renderLatexInlineNodes(expr, k)}
        </span>
      );
    } else if (boldText) {
      tokens.push(
        <strong key={k} className="font-semibold text-[var(--i2-text)]">
          {boldText.slice(2, -2)}
        </strong>
      );
    } else if (italicText) {
      tokens.push(
        <em key={k} className="italic text-[var(--i2-text)]">
          {italicText.slice(1, -1)}
        </em>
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
    } else if (citeWrap && citeNumStr) {
      const idx = Number.parseInt(citeNumStr, 10) - 1;
      const matchedSource = Array.isArray(sources) && idx >= 0 && idx < sources.length ? sources[idx] : null;
      if (matchedSource) {
        tokens.push(
          <button
            key={k}
            type="button"
            onClick={() => onOpenUrl?.(matchedSource.url)}
            title={`${matchedSource.title || matchedSource.url} (${safeDomain(matchedSource.url)})`}
            className="mx-0.5 inline-flex h-[18px] min-w-[18px] -translate-y-[2px] items-center justify-center rounded-full border border-[var(--i2-brand)]/35 bg-[var(--i2-brand-soft)] px-1 font-mono text-[10px] font-semibold leading-none text-[var(--i2-brand)] tabular-nums transition hover:bg-[var(--i2-brand)] hover:text-white cursor-pointer"
          >
            {citeNumStr}
          </button>
        );
      } else {
        tokens.push(full);
      }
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
  const s = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return s.split('|').map((c) => c.trim());
}

function buildInteractiveSrcDoc(codeBody: string, codeLang: string): string {
  const lang = codeLang.toLowerCase();
  if (lang === 'svg') {
    return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:16px;display:flex;align-items:center;justify-content:center;min-height:100vh;box-sizing:border-box;background:#fafafa;font-family:-apple-system,BlinkMacSystemFont,sans-serif;}svg{max-width:100%;height:auto;}</style></head><body>${codeBody}</body></html>`;
  }
  if (/<!doctype|<html/i.test(codeBody)) return codeBody;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;padding:14px;box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#ffffff;color:#111827;}</style></head><body>${codeBody}</body></html>`;
}

/**
 * Streaming-aware fenced code scanner:
 * Safely handles unclosed ```lang code blocks during active streaming so the layout never
 * flickers or exposes raw backtick fences before the closing delimiter arrives.
 */
interface MarkdownSegment {
  type: 'prose' | 'code';
  content: string;
  lang?: string;
  closed?: boolean;
}

export function splitMarkdownSegments(text: string): MarkdownSegment[] {
  const segments: MarkdownSegment[] = [];
  const fenceRe = /```([^\n`]*)\n?/g;
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = fenceRe.exec(text)) !== null) {
    const openIdx = match.index;
    const lang = (match[1] || '').trim();
    const bodyStart = fenceRe.lastIndex;

    if (openIdx > cursor) {
      segments.push({ type: 'prose', content: text.slice(cursor, openIdx) });
    }

    const closeIdx = text.indexOf('```', bodyStart);
    if (closeIdx === -1) {
      // Unclosed streaming code fence -> render cleanly inside dark code card
      segments.push({
        type: 'code',
        lang,
        content: text.slice(bodyStart),
        closed: false,
      });
      cursor = text.length;
      break;
    }

    segments.push({
      type: 'code',
      lang,
      content: text.slice(bodyStart, closeIdx),
      closed: true,
    });
    cursor = closeIdx + 3;
    fenceRe.lastIndex = cursor;
  }

  if (cursor < text.length) {
    segments.push({ type: 'prose', content: text.slice(cursor) });
  }
  return segments;
}

/** Renders a prose chunk with block LaTeX math, GFM tables, headings, lists, blockquotes & inline links/citations. */
function renderProseBlocks(
  raw: string,
  chunkIdx: number,
  onOpenUrl?: (url: string) => void,
  sources?: AIResearchSource[],
): React.ReactNode[] {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const nodes: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Display math block: $$ ... $$ or \[ ... \]
    if (trimmed.startsWith('$$') || trimmed.startsWith('\\[')) {
      const isBracket = trimmed.startsWith('\\[');
      const endTok = isBracket ? '\\]' : '$$';
      let expr = trimmed.slice(2);
      if (expr.endsWith(endTok) && expr.length >= 2) {
        expr = expr.slice(0, -2).trim();
        i += 1;
      } else {
        const mathLines: string[] = [expr];
        i += 1;
        while (i < lines.length) {
          const cur = lines[i].trim();
          if (cur.endsWith(endTok)) {
            mathLines.push(cur.slice(0, -2));
            i += 1;
            break;
          }
          mathLines.push(lines[i]);
          i += 1;
        }
        expr = mathLines.join(' ').trim();
      }
      nodes.push(
        <div
          key={`math-${chunkIdx}-${i}`}
          className="my-2.5 overflow-x-auto rounded-xl border border-[var(--i2-border)]/70 bg-[var(--i2-surface-sunken)]/70 px-4 py-3 text-center font-serif italic text-[16px] leading-relaxed text-[var(--i2-text)]"
        >
          {renderLatexInlineNodes(expr, `math-${chunkIdx}-${i}`)}
        </div>
      );
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      nodes.push(<hr key={`hr-${chunkIdx}-${i}`} className="my-3 border-t border-[var(--i2-separator)]" />);
      i += 1;
      continue;
    }

    // GFM Table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
      const headers = splitTableRow(lines[i]);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().includes('|')) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      nodes.push(
        <div
          key={`tbl-${chunkIdx}-${i}`}
          className="my-2.5 overflow-x-auto rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)]"
        >
          <table className="w-full border-collapse text-left text-[13.5px] tabular-nums">
            <thead>
              <tr className="border-b border-[var(--i2-border)] bg-[var(--i2-fill-secondary)]/70">
                {headers.map((h, hi) => (
                  <th key={hi} className="px-3.5 py-2 font-semibold text-[var(--i2-text)]">
                    {renderInline(h, `th-${chunkIdx}-${i}-${hi}`, onOpenUrl, sources)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri} className="border-b border-[var(--i2-separator)]/70 last:border-b-0">
                  {headers.map((_, ci) => (
                    <td key={ci} className="px-3.5 py-2 text-[var(--i2-text-secondary)]">
                      {renderInline(r[ci] || '', `td-${chunkIdx}-${i}-${ri}-${ci}`, onOpenUrl, sources)}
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

    // Headings (# / ## / ### / ####)
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = headingMatch[2];
      const cls =
        level === 1
          ? 'mt-3.5 mb-1.5 text-[18px] font-semibold tracking-tight text-[var(--i2-text)]'
          : level === 2
            ? 'mt-3 mb-1 text-[16.5px] font-semibold tracking-tight text-[var(--i2-text)]'
            : 'mt-2.5 mb-0.5 text-[15px] font-semibold text-[var(--i2-text)]';
      nodes.push(
        <div key={`h-${chunkIdx}-${i}`} className={cls}>
          {renderInline(content, `h-${chunkIdx}-${i}`, onOpenUrl, sources)}
        </div>
      );
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      nodes.push(
        <blockquote
          key={`bq-${chunkIdx}-${i}`}
          className="my-2 border-l-2 border-[var(--i2-brand)]/55 pl-3.5 text-[14.5px] leading-[1.7] text-[var(--i2-text-secondary)]"
        >
          {quoteLines.map((ql, qi) => (
            <div key={qi}>{renderInline(ql, `bq-${chunkIdx}-${i}-${qi}`, onOpenUrl, sources)}</div>
          ))}
        </blockquote>
      );
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      nodes.push(
        <ul key={`ul-${chunkIdx}-${i}`} className="my-1.5 list-disc space-y-1.5 pl-5">
          {items.map((it, ii) => (
            <li key={ii} className="leading-[1.75]">
              {renderInline(it, `ul-${chunkIdx}-${i}-${ii}`, onOpenUrl, sources)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      nodes.push(
        <ol key={`ol-${chunkIdx}-${i}`} className="my-1.5 list-decimal space-y-1.5 pl-5">
          {items.map((it, ii) => (
            <li key={ii} className="leading-[1.75]">
              {renderInline(it, `ol-${chunkIdx}-${i}-${ii}`, onOpenUrl, sources)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Regular paragraph
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      const ct = cur.trim();
      if (
        !ct ||
        ct.startsWith('$$') ||
        ct.startsWith('\\[') ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(ct) ||
        /^#{1,4}\s+/.test(ct) ||
        ct.startsWith('>') ||
        /^[-*•]\s+/.test(ct) ||
        /^\d+\.\s+/.test(ct) ||
        (ct.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(cur);
      i += 1;
    }
    nodes.push(
      <p key={`p-${chunkIdx}-${i}`} className="whitespace-pre-wrap leading-[1.78]">
        {paraLines.map((pl, pi) => (
          <React.Fragment key={pi}>
            {pi > 0 && <br />}
            {renderInline(pl, `p-${chunkIdx}-${i}-${pi}`, onOpenUrl, sources)}
          </React.Fragment>
        ))}
      </p>
    );
  }

  return nodes;
}

export const AiMessageRenderer: React.FC<AiMessageRendererProps> = memo(({
  text,
  isZh,
  sources,
  isStreaming = false,
  onSaveCodeToComputer,
  onPinAsSpace,
  onOpenUrl,
}) => {
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [savedIdx, setSavedIdx] = useState<number | null>(null);
  const [pinnedIdx, setPinnedIdx] = useState<number | null>(null);
  const [livePreviewMap, setLivePreviewMap] = useState<Record<number, boolean>>({});

  const segments = useMemo(() => splitMarkdownSegments(text), [text]);

  return (
    <div className="space-y-2.5 text-[15.5px] leading-[1.78] break-words text-[var(--i2-text)]">
      {segments.map((seg, idx) => {
        if (seg.type === 'code') {
          const codeLang = seg.lang || '';
          const codeBody = seg.content;
          const isClosed = seg.closed !== false;
          const lineCount = codeBody.replace(/\n$/, '').split('\n').length;
          const isPreviewable = isClosed && /^(html|htm|svg)$/i.test(codeLang) && codeBody.trim().length > 24;
          const isHtmlOrJs = /^(html|htm|svg|js|javascript)$/i.test(codeLang);
          const previewOpen = livePreviewMap[idx] ?? isPreviewable;
          // Defer syntax highlighting while a code block is still streaming open (zero flicker & CPU savings)
          const shouldHighlight = isClosed && !isStreaming && codeBody.length <= 18_000;

          return (
            <div
              key={idx}
              className="my-2 overflow-hidden rounded-xl border border-[var(--i2-border)] bg-[#16181D] text-[#E6EDF3]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#1D2028] px-3.5 py-2 text-[11px] text-[#9BA3B0]">
                <span className="inline-flex items-center gap-2 font-mono tabular-nums">
                  <span className="font-medium text-[#D1D7E0]">{codeLang || 'code'}</span>
                  <span className="opacity-65">· {lineCount} {isZh ? '行' : 'lines'}</span>
                  {!isClosed && (
                    <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-[#A8B3C5]">
                      {isZh ? '生成中…' : 'Streaming…'}
                    </span>
                  )}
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
                  {isClosed && onSaveCodeToComputer && (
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
                    {copiedIdx === idx ? <Check className="h-3 w-3 text-emerald-300" /> : <Copy className="h-3 w-3" />}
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
                <pre className="overflow-x-auto p-3.5 font-mono text-[13px] leading-[1.65]">
                  <code>{shouldHighlight ? highlightCodeBody(codeBody, codeLang) : codeBody}</code>
                </pre>
              )}
            </div>
          );
        }

        const trimmed = seg.content.trim();
        if (!trimmed) return null;
        return (
          <div key={idx} className="space-y-2">
            {renderProseBlocks(seg.content, idx, onOpenUrl, sources)}
          </div>
        );
      })}
    </div>
  );
});

AiMessageRenderer.displayName = 'AiMessageRenderer';
