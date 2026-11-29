import React from 'react';

/**
 * ONE NEXT §6.4 安全 Markdown-lite 渲染：只解析白名单结构（标题/段落/列表/任务清单/表格/引用/行内强调/代码/链接），
 * 全部输出 React 元素，绝不注入原始 HTML。链接只允许 http/https，点击走调用方回调（小浏览器）。
 */

type InlineNode = React.ReactNode;

function renderInline(text: string, keyPrefix: string, onOpenLink?: (url: string) => void): InlineNode[] {
  const nodes: InlineNode[] = [];
  // 链接 [text](url) 与裸 URL、**粗体**、*斜体*、`代码`
  const pattern = /(\[[^\]]+\]\(https?:\/\/[^\s)]+\))|(\*\*[^*]+\*\*)|(\*[^*\n]+\*)|(`[^`\n]+`)|(https?:\/\/[^\s<>"'）)]+)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = pattern.exec(text)) !== null) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    const token = m[0];
    const key = `${keyPrefix}-${k++}`;
    if (token.startsWith('[')) {
      const close = token.indexOf('](');
      const label = token.slice(1, close);
      const url = token.slice(close + 2, -1);
      nodes.push(
        <a
          key={key}
          href={url}
          onClick={(e) => {
            if (onOpenLink) {
              e.preventDefault();
              onOpenLink(url);
            }
          }}
          target={onOpenLink ? undefined : '_blank'}
          rel="noreferrer"
          className="underline decoration-[var(--i2-border-strong,#c7c7cc)] underline-offset-2"
          style={{ color: 'var(--i2-brand)' }}
        >
          {label}
        </a>,
      );
    } else if (token.startsWith('**')) {
      nodes.push(<strong key={key} className="font-semibold">{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('`')) {
      nodes.push(
        <code key={key} className="rounded px-1 py-0.5 font-mono text-[0.88em]" style={{ background: 'var(--i2-fill, rgba(120,120,128,0.12))' }}>
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('*')) {
      nodes.push(<em key={key}>{token.slice(1, -1)}</em>);
    } else {
      // 裸 URL
      nodes.push(
        <a
          key={key}
          href={token}
          onClick={(e) => {
            if (onOpenLink) {
              e.preventDefault();
              onOpenLink(token);
            }
          }}
          target={onOpenLink ? undefined : '_blank'}
          rel="noreferrer"
          className="break-all underline decoration-[var(--i2-border-strong,#c7c7cc)] underline-offset-2"
          style={{ color: 'var(--i2-brand)' }}
        >
          {token}
        </a>,
      );
    }
    last = m.index + token.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function isTableSeparator(line: string): boolean {
  return /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(line) && line.includes('-');
}

export const MarkdownLite: React.FC<{ text: string; onOpenLink?: (url: string) => void }> = ({ text, onOpenLink }) => {
  const lines = String(text || '').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let bk = 0;

  const pushPara = (buf: string[]) => {
    const joined = buf.join('\n').trim();
    if (!joined) return;
    blocks.push(
      <p key={`b${bk++}`} className="whitespace-pre-wrap">
        {renderInline(joined, `p${bk}`, onOpenLink)}
      </p>,
    );
  };

  let paraBuf: string[] = [];

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // 表格：当前行含 | 且下一行是分隔行
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      pushPara(paraBuf);
      paraBuf = [];
      const header = splitTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim()) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      const key = `b${bk++}`;
      blocks.push(
        <div key={key} className="overflow-x-auto">
          <table className="w-full border-collapse text-[13.5px] leading-relaxed">
            <thead>
              <tr>
                {header.map((h, ci) => (
                  <th
                    key={ci}
                    className="border-b px-2 py-1.5 text-left font-semibold"
                    style={{ borderColor: 'var(--i2-separator, var(--i2-border))' }}
                  >
                    {renderInline(h, `${key}-h${ci}`, onOpenLink)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>
                  {r.map((c, ci) => (
                    <td
                      key={ci}
                      className="border-b px-2 py-1.5 align-top"
                      style={{ borderColor: 'var(--i2-separator, var(--i2-border))' }}
                    >
                      {renderInline(c, `${key}-r${ri}c${ci}`, onOpenLink)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // 标题
    const heading = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      pushPara(paraBuf);
      paraBuf = [];
      const level = heading[1].length;
      const cls = level <= 2 ? 'text-[17px] font-semibold' : 'text-[15.5px] font-semibold';
      blocks.push(
        <p key={`b${bk++}`} className={`${cls} mt-1`}>
          {renderInline(heading[2], `h${bk}`, onOpenLink)}
        </p>,
      );
      i += 1;
      continue;
    }

    // 引用
    if (trimmed.startsWith('> ')) {
      pushPara(paraBuf);
      paraBuf = [];
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('> ')) {
        quoteLines.push(lines[i].trim().slice(2));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={`b${bk++}`}
          className="border-l-2 pl-3 whitespace-pre-wrap"
          style={{ borderColor: 'var(--i2-separator, var(--i2-border))', color: 'var(--i2-text-secondary)' }}
        >
          {renderInline(quoteLines.join('\n'), `q${bk}`, onOpenLink)}
        </blockquote>,
      );
      continue;
    }

    // 列表（无序/有序/任务清单）
    const listMatch = trimmed.match(/^([-*+]|\d+[.)])\s+(.+)$/);
    if (listMatch) {
      pushPara(paraBuf);
      paraBuf = [];
      const ordered = /^\d/.test(listMatch[1]);
      const items: Array<{ text: string; checked?: boolean }> = [];
      while (i < lines.length) {
        const lm = lines[i].trim().match(/^([-*+]|\d+[.)])\s+(.+)$/);
        if (!lm) break;
        const task = lm[2].match(/^\[([ xX])\]\s+(.+)$/);
        if (task) items.push({ text: task[2], checked: task[1].toLowerCase() === 'x' });
        else items.push({ text: lm[2] });
        i += 1;
      }
      const key = `b${bk++}`;
      const ListTag = ordered ? 'ol' : 'ul';
      blocks.push(
        <ListTag key={key} className={`${ordered ? 'list-decimal' : 'list-disc'} space-y-1 pl-5`}>
          {items.map((it, ii) => (
            <li key={ii} className={it.checked !== undefined ? 'list-none -ml-5 flex items-start gap-2' : undefined}>
              {it.checked !== undefined && (
                <input type="checkbox" checked={it.checked} readOnly className="mt-1 shrink-0" aria-label={it.text} />
              )}
              <span>{renderInline(it.text, `${key}-i${ii}`, onOpenLink)}</span>
            </li>
          ))}
        </ListTag>,
      );
      continue;
    }

    // 分割线
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      pushPara(paraBuf);
      paraBuf = [];
      blocks.push(<hr key={`b${bk++}`} style={{ borderColor: 'var(--i2-separator, var(--i2-border))' }} />);
      i += 1;
      continue;
    }

    if (!trimmed) {
      pushPara(paraBuf);
      paraBuf = [];
      i += 1;
      continue;
    }

    paraBuf.push(line);
    i += 1;
  }
  pushPara(paraBuf);

  return <div className="space-y-2.5">{blocks}</div>;
};
