/**
 * AI 文本展示清洗（2026-12-01 全站审查）：模型输出常带 markdown 符号
 * （**加粗**、# 标题、--- 分隔线、``` 代码块）与内部标记（[[...]]），
 * 直接渲染会满屏乱符号。展示前过一遍，只去符号、留内容：
 * - 去内部标记 [[...]]（整段删除，绝不露给用户）
 * - 代码块保留内文、去围栏
 * - **加粗** / *斜体* / __加粗__ 去标记留字
 * - 行首 # 标题号、> 引用号去除
 * - --- / *** / ___ 分隔线整行删除
 * - 3 行以上空行压成 1 行；行尾空格去除
 * 不改动阿拉伯语/中文正文本身，不动标点与数字。
 */
export function cleanAiText(raw: string): string {
  if (!raw) return raw;
  let text = String(raw);

  // 内部标记：[[BROWSER_ACTION: ...]] 等整段删除
  text = text.replace(/\[\[[\s\S]*?\]\]/g, '');

  // 代码块围栏：保留内文
  text = text.replace(/```[a-zA-Z0-9_-]*\n?/g, '');

  // 加粗/斜体标记（** __ * _ 成对时去标记留字）
  text = text.replace(/\*\*([^*]+)\*\*/g, '$1');
  text = text.replace(/__([^_]+)__/g, '$1');
  text = text.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2');

  const lines = text.split('\n').map((line) => {
    let l = line.replace(/[ \t]+$/g, '');
    // 分隔线整行删除
    if (/^\s*([-*_])\1{2,}\s*$/.test(l)) return '';
    // 标题号 / 引用号
    l = l.replace(/^\s{0,3}#{1,6}\s+/, '');
    l = l.replace(/^\s{0,3}>\s?/, '');
    return l;
  });

  // 连续空行压成一行空行
  const out: string[] = [];
  let blankRun = 0;
  for (const l of lines) {
    if (l.trim() === '') {
      blankRun += 1;
      if (blankRun <= 1) out.push('');
    } else {
      blankRun = 0;
      out.push(l);
    }
  }
  return out.join('\n').trim();
}
