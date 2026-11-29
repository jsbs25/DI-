import React, { useMemo } from 'react';

interface CleanReadingProseProps {
  text?: string | null;
  className?: string;
  compact?: boolean;
  mutedColor?: string;
  accentColor?: string;
}

type ProseBlock =
  | { type: 'heading'; text: string }
  | { type: 'item'; text: string }
  | { type: 'paragraph'; text: string };

/**
 * Strips raw Markdown syntax, ASCII dividers, excess brackets, and decorative emoji
 * so AI explanations, summaries, Q&A, and translations read like refined book typography.
 */
export function stripReadingSymbols(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/\r\n/g, '\n')
    // Remove fenced code block markers
    .replace(/```[\w-]*\n?/g, '')
    .replace(/```/g, '')
    // Remove horizontal rules like --- *** ___ ===
    .replace(/^\s*([-*_═─—=])\1{2,}\s*$/gm, '')
    // Remove inline bold/italic/code/strikethrough symbols
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/(^|[\s(（【「『])\*([^*\n]+?)\*(?=[\s.,;:!?，。；：！？)）】」』]|$)/g, '$1$2')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/~~(.+?)~~/g, '$1')
    // Remove stray leftover markdown stars or hash markers
    .replace(/^\s*#{1,6}\s*/gm, '')
    .replace(/^\s*>\s?/gm, '')
    // Strip decorative emojis / dingbats that clutter calm reading
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    // Collapse excess blank lines
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseCleanBlocks(raw?: string | null): ProseBlock[] {
  const cleaned = stripReadingSymbols(raw);
  if (!cleaned) return [];

  const lines = cleaned.split('\n');
  const blocks: ProseBlock[] = [];
  let paragraphBuf: string[] = [];

  const flushParagraph = () => {
    if (paragraphBuf.length > 0) {
      blocks.push({ type: 'paragraph', text: paragraphBuf.join(' ').replace(/\s{2,}/g, ' ').trim() });
      paragraphBuf = [];
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushParagraph();
      continue;
    }

    // Bracketed section heading e.g. 【核心大意】 or [核心大意]
    const bracketHeading = line.match(/^[【\[]([^】\]]{2,22})[】\]][：:\s]*(.*)$/);
    if (bracketHeading) {
      flushParagraph();
      blocks.push({ type: 'heading', text: bracketHeading[1].trim() });
      if (bracketHeading[2] && bracketHeading[2].trim()) {
        paragraphBuf.push(bracketHeading[2].trim());
      }
      continue;
    }

    // Short standalone section heading ending with colon or matching standard editorial headings
    const colonHeading = line.match(
      /^(核心大意|核心主旨|核心观点|重点词句|关键词汇|深度剖析|难点剖析|句子结构|延伸启发|阅读建议|背景语境|要点提炼|总结|Core Meaning|Key Vocabulary|Deeper Analysis|Reading Takeaways|Summary)[：:\s]*(.*)$/i
    );
    if (colonHeading) {
      flushParagraph();
      blocks.push({ type: 'heading', text: colonHeading[1].trim() });
      if (colonHeading[2] && colonHeading[2].trim()) {
        paragraphBuf.push(colonHeading[2].trim());
      }
      continue;
    }

    // List item (- / * / • / · / 1. / 1、)
    const listMatch = line.match(/^(?:[-*•·▪▫◦]|(?:\d{1,2}[.、)）]))\s+(.+)$/);
    if (listMatch) {
      flushParagraph();
      const itemText = listMatch[1].replace(/\*{1,2}/g, '').trim();
      if (itemText) {
        blocks.push({ type: 'item', text: itemText });
      }
      continue;
    }

    // Clean any remaining stray asterisks
    const cleanLine = line.replace(/\*{2,}/g, '').trim();
    if (!cleanLine) continue;

    // Short standalone title line (no trailing sentence punctuation, under 18 chars) after blank line
    if (
      paragraphBuf.length === 0 &&
      cleanLine.length <= 16 &&
      !/[。！？.!?,，；;]$/.test(cleanLine) &&
      blocks.length > 0
    ) {
      blocks.push({ type: 'heading', text: cleanLine.replace(/[：:]$/, '') });
      continue;
    }

    paragraphBuf.push(cleanLine);
  }

  flushParagraph();
  return blocks;
}

export const CleanReadingProse: React.FC<CleanReadingProseProps> = ({
  text,
  className = '',
  compact = false,
  mutedColor,
  accentColor,
}) => {
  const blocks = useMemo(() => parseCleanBlocks(text), [text]);

  if (!blocks.length) return null;

  return (
    <div
      dir="auto"
      className={`${compact ? 'space-y-2 text-[12.5px] leading-[1.75]' : 'space-y-3 text-[13.5px] leading-[1.88]'} tracking-[0.012em] ${className}`}
    >
      {blocks.map((block, idx) => {
        if (block.type === 'heading') {
          return (
            <h4
              key={idx}
              className={`${idx === 0 ? 'mt-0' : compact ? 'pt-1.5' : 'pt-2.5'} qh-serif text-[12.5px] font-semibold tracking-[0.04em]`}
              style={accentColor ? { color: accentColor } : undefined}
            >
              {block.text}
            </h4>
          );
        }
        if (block.type === 'item') {
          return (
            <div key={idx} className="flex items-start gap-2.5 pl-0.5">
              <span
                aria-hidden="true"
                className="mt-[0.68em] h-1 w-1 shrink-0 rounded-full opacity-55"
                style={{ backgroundColor: mutedColor || 'currentColor' }}
              />
              <p className="m-0 flex-1">{block.text}</p>
            </div>
          );
        }
        return (
          <p key={idx} className="m-0">
            {block.text}
          </p>
        );
      })}
    </div>
  );
};

export default CleanReadingProse;
