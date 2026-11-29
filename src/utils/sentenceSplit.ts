/**
 * 逐句切分（ONE READING ENGINE §3H）：把一段文字切成句子数组，供逐句朗读与高亮。
 * 支持中文（。！？；…）、英文（.!?）与阿拉伯语（؟ ۔）句末标点，标点保留在句尾。
 * 纯函数、无依赖；切分失败时整段返回为一句，绝不丢字。
 */

const SENTENCE_END = /([。！？；…]+|[.!?]+[”’"')\]]*|[؟۔]+)/;

export function splitSentences(text: string): string[] {
  const raw = String(text || '').replace(/\r\n/g, '\n');
  if (!raw.trim()) return [];
  const out: string[] = [];
  // 先按段落切，再按句末标点切
  for (const para of raw.split(/\n+/)) {
    const p = para.trim();
    if (!p) continue;
    const parts = p.split(SENTENCE_END);
    let buf = '';
    for (const part of parts) {
      if (part === undefined) continue;
      buf += part;
      if (SENTENCE_END.test(part) && buf.trim()) {
        out.push(buf.trim());
        buf = '';
      }
    }
    if (buf.trim()) out.push(buf.trim());
  }
  // 过短的碎片并入前一句，避免逐句朗读碎片化
  const merged: string[] = [];
  for (const s of out) {
    if (merged.length > 0 && s.length <= 2) merged[merged.length - 1] += s;
    else merged.push(s);
  }
  return merged.length > 0 ? merged : [raw.trim()];
}

/** 选区是「词」还是「段」：汉字 ≤4 字、拉丁/阿拉伯无空白 ≤24 字符 → 词级菜单；否则段级菜单。 */
export function isWordSelection(text: string): boolean {
  const t = String(text || '').trim();
  if (!t) return false;
  if (/\s/.test(t)) return false;
  const cjkCount = (t.match(/[\u4e00-\u9fff]/g) || []).length;
  if (cjkCount > 0 && cjkCount === t.length) return t.length <= 4;
  return t.length <= 24;
}
