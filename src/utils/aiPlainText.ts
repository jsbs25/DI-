/**
 * Shared plain-text sanitizer for ONE AI replies.
 * Ensures normal AI replies read like crisp, clean human language without Markdown symbols,
 * decorative brackets, bullet glyphs, or emojis (preserving code fences only in code mode).
 */

/**
 * 只剥内部动作标记（[[BROWSER_ACTION: ...]]、[[TOOL:...]]、[[ACTION:...]] 一类大写标记，
 * 含未闭合尾巴与流式孤儿残片），不动正文其他内容。
 * 2026-11-30 Boss 截图实证：模型幻觉标记原样漏进正文——渲染层兜底过滤。
 * 只认大写标记名，[[1]]、[[note]] 等普通双括号内容保留。
 */
export function stripInternalMarkersOnly(raw: string): string {
  return String(raw || '')
    .replace(/\[\[[A-Z][A-Z0-9_]*\s*(?::[\s\S]*?)?\]\]/g, '')
    // 裸内部标记名（无 [[ ]] 包裹的 BROWSER_ACTION 等）同样不许渲染（2026-12-04 E30 实证）
    .replace(/\b(?:BROWSER_ACTION|CREATE_FILE|TOOL_CALL)\b\s*[:：]?/g, '')
    .replace(/\[\[[A-Z][\s\S]*$/g, '')
    .replace(/\[\[$/, '')
    .replace(/\[$/, '');
}

export function sanitizeAiPlainReply(
  raw: string,
  options?: { preserveCodeBlocks?: boolean }
): string {
  if (!raw) return '';
  const preserveCodeBlocks = Boolean(options?.preserveCodeBlocks);

  // Strip internal control / thought tags first
  let text = String(raw)
    .replace(/\r\n/g, '\n')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<thought>[\s\S]*?<\/thought>/gi, '')
    .replace(/<(?:think|thought)>[\s\S]*$/i, '')
    .replace(/\[\[(?:EMO|EMOTION):[^\]]*\]\]\s*/gi, '')
    .replace(/\[\[ACTION:[\s\S]*?\]\]\s*/gi, '')
    .replace(/\[\[CREATE_FILE:[^\]]*\]\][\s\S]*?\[\[\/CREATE_FILE\]\]\s*/gi, '')
    .replace(/\[\[CREATE_FILE:[\s\S]*$/i, '')
    .replace(/\[\[(?:EMO|EMOTION)(?::[a-z_-]*)?\]?\]?$/i, '')
    .replace(/\[\[ACTION:[\s\S]*$/i, '')
    // 通用内部标记兜底（2026-11-30 标记泄漏修复）：BROWSER_ACTION/TOOL 等一切
    // [[大写标记]] 都不许渲染，含未闭合尾巴；普通 [[1]]、[[note]] 不碰。
    .replace(/\[\[[A-Z][A-Z0-9_]*\s*(?::[\s\S]*?)?\]\]\s*/g, '')
    // 裸内部标记名（无 [[ ]] 包裹）同样不许渲染/朗读（2026-12-04 E30 实证）
    .replace(/\b(?:BROWSER_ACTION|CREATE_FILE|TOOL_CALL)\b\s*[:：]?/g, '')
    .replace(/\[\[[A-Z][\s\S]*$/g, '')
    .replace(/\[\[$/, '')
    .replace(/\[$/, '')
    // 语音模型内部控制标记（<no speech>、{pause}、[silence] 一类）绝不许显示/朗读：
    // 完整标签、花括号/方括号标记、流式分片留下的孤儿残片、结尾未闭合标签一律剥掉。
    .replace(/<\/?\s*(?:no[\s_-]?speech|speech|pause|silence|break|speak|prosody|emphasis|voice|audio|emotion|system|tool|function|thinking|reasoning|end[\s_-]?of[\s_-]?turn|turn)[^>]*>/gi, '')
    .replace(/\{\s*(?:pause|silence|break|no[\s_-]?speech|speech|breath|laugh|sigh)[^}]*\}/gi, '')
    .replace(/\[\s*(?:pause|silence|break|no[\s_-]?speech|speech|breath|laugh|sigh)\s*\]/gi, '')
    .replace(/^\s*(?:no[\s_-]?speech|speech|pause|silence)\s*>\s*/i, '')
    .replace(/<\/?[a-zA-Z][a-zA-Z ]{0,24}$/, '');

  const codeBlocks: string[] = [];
  if (preserveCodeBlocks) {
    text = text.replace(/```[\s\S]*?```/g, (block) => {
      const idx = codeBlocks.length;
      codeBlocks.push(block);
      return `__ONE_CODE_BLOCK_${idx}__`;
    });
  } else {
    // Strip code fence markers while keeping inner lines cleanly readable
    text = text.replace(/```[a-zA-Z0-9_+-]*\n?/g, '').replace(/```/g, '');
  }

  // Convert markdown links & images into plain labels
  text = text
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1 ($2)')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');

  // Unwrap inline markdown styling (**bold**, *italic*, __underline__, `code`, ~~strike~~)
  text = text
    .replace(/\*\*\*([^*\n]+)\*\*\*/g, '$1')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/__([^_\n]+)__/g, '$1')
    .replace(/~~([^~\n]+)~~/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/(^|[^\w*])\*([^*\n]+)\*(?=[^\w*]|$)/g, '$1$2');

  // Unwrap decorative CJK brackets & stray formatting symbols
  text = text
    .replace(/【([^】\n]+)】/g, '$1')
    .replace(/「([^」\n]+)」/g, '$1')
    .replace(/『([^』\n]+)』/g, '$1')
    .replace(/〖([^〗\n]+)〗/g, '$1')
    .replace(/〔([^〕\n]+)〕/g, '$1');

  // Strip emojis, pictographs, variation selectors, ZWJ, box drawing & dingbat glyphs
  try {
    text = text.replace(/\p{Extended_Pictographic}/gu, '');
  } catch {
    // Fallback for engines without Extended_Pictographic
    text = text.replace(/[\uD83C-\uDBFF\uDC00-\uDFFF]+/g, '');
  }
  text = text
    .replace(/[\u2600-\u27BF\u2500-\u25FF\u2B00-\u2BFF\uFE0E\uFE0F\u200D]/g, '')
    .replace(/[•‣◦⁃∙⋅※†‡§¶◆◇★☆■□▲▼►◄👉💡📌🎯🔥✨🌟🎉🚀✅✔✕✖➤➔➜➡🔹🔸🔺🔻]/g, '');

  // Clean line-level markdown structures (# headings, HR lines, > quotes, - / * bullets)
  const cleanedLines = text
    .split('\n')
    .map((line) => {
      if (/^\s*(?:[-*_]){3,}\s*$/.test(line)) return '';
      return line
        .replace(/^\s{0,3}#{1,6}\s+/, '')
        .replace(/^\s{0,3}>\s?/, '')
        .replace(/^\s*[-*+]\s+/, '')
        .replace(/\*{2,}/g, '')
        .replace(/`+/g, '')
        .replace(/[ \t]{2,}/g, ' ')
        .trimEnd();
    });

  text = cleanedLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (preserveCodeBlocks && codeBlocks.length > 0) {
    text = text.replace(/__ONE_CODE_BLOCK_(\d+)__/g, (_m, idxStr) => codeBlocks[Number(idxStr)] || '');
  }

  return text;
}
