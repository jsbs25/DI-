/**
 * Non-destructive quality assessment for extracted book text.
 * It only measures and reports problems (mojibake, missing glyphs, duplicates, abnormal
 * paragraphs); it never edits the text.
 */

export type BookTextIssueCode =
  | 'replacement_chars'
  | 'private_use_glyphs'
  | 'cid_tokens'
  | 'control_chars'
  | 'mojibake'
  | 'duplicate_paragraphs'
  | 'abnormal_paragraphs'
  | 'shattered_arabic'
  | 'too_short';

export interface BookTextIssue {
  code: BookTextIssueCode;
  severity: 'info' | 'warning' | 'error';
  count: number;
  message: string;
}

export interface BookTextQualityReport {
  version: 1;
  charCount: number;
  paragraphCount: number;
  scripts: { latin: number; cjk: number; arabic: number; other: number };
  dominantScript: 'latin' | 'cjk' | 'arabic' | 'mixed' | 'none';
  issues: BookTextIssue[];
  grade: 'good' | 'fair' | 'poor' | 'unusable';
}

const MOJIBAKE_PATTERNS: RegExp[] = [
  /[ØÙ][\u0080-\u00BF\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u02C6\u02DC\u2013\u2014\u2018-\u201E\u2020-\u2022\u2026\u2030\u2039\u203A\u20AC\u2122]/g,
  /[\u00E4-\u00E9][\u0080-\u00BF\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u02C6\u02DC\u2013\u2014\u2018-\u201E\u2020-\u2022\u2026\u2030\u2039\u203A\u20AC\u2122]{2}/g,
  /Ã[\u0080-\u00BF]/g,
  /â€[\u0099\u009C\u009D\u0153\u2122\u201C\u201D"]/g,
];

function count(text: string, re: RegExp): number {
  return (text.match(re) || []).length;
}

export function assessBookTextQuality(text: string): BookTextQualityReport {
  const source = String(text || '');
  const scripts = { latin: 0, cjk: 0, arabic: 0, other: 0 };
  for (const ch of source) {
    const cp = ch.codePointAt(0)!;
    if ((cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a) || (cp >= 0xc0 && cp <= 0x24f)) scripts.latin += 1;
    else if ((cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3400 && cp <= 0x4dbf) || (cp >= 0x3040 && cp <= 0x30ff) || (cp >= 0xac00 && cp <= 0xd7af) || (cp >= 0x20000 && cp <= 0x2ffff)) scripts.cjk += 1;
    else if ((cp >= 0x0600 && cp <= 0x06ff) || (cp >= 0x0750 && cp <= 0x077f) || (cp >= 0x08a0 && cp <= 0x08ff) || (cp >= 0xfb50 && cp <= 0xfdff) || (cp >= 0xfe70 && cp <= 0xfeff)) scripts.arabic += 1;
    else if (/\p{L}/u.test(ch)) scripts.other += 1;
  }
  const letters = scripts.latin + scripts.cjk + scripts.arabic + scripts.other;
  let dominantScript: BookTextQualityReport['dominantScript'] = 'none';
  if (letters > 0) {
    const top = (Object.entries(scripts) as [keyof typeof scripts, number][]).sort((a, b) => b[1] - a[1])[0];
    dominantScript = top[1] / letters >= 0.7 && top[0] !== 'other' ? top[0] : 'mixed';
  }

  const paragraphs = source.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const issues: BookTextIssue[] = [];
  const push = (code: BookTextIssueCode, severity: BookTextIssue['severity'], n: number, message: string) => {
    if (n > 0) issues.push({ code, severity, count: n, message });
  };

  const replacement = count(source, /\uFFFD/g);
  const pua = count(source, /[\uE000-\uF8FF]/g);
  const cid = count(source, /\(cid:\d+\)/gi);
  const control = count(source, /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g);
  const mojibake = MOJIBAKE_PATTERNS.reduce((sum, re) => sum + count(source, re), 0);
  const ratio = (n: number) => (letters ? n / letters : n > 0 ? 1 : 0);

  push('replacement_chars', ratio(replacement) > 0.01 ? 'error' : 'warning', replacement, `检测到 ${replacement} 个无法解码的字符（�），原文件编码可能未被正确识别。`);
  push('private_use_glyphs', ratio(pua) > 0.01 ? 'error' : 'warning', pua, `检测到 ${pua} 个私有区字形，PDF 字体可能缺少 Unicode 映射（缺字）。`);
  push('cid_tokens', 'error', cid, `检测到 ${cid} 个 (cid:N) 字形编号，PDF 字体缺少文字映射，建议对照原始页面或使用 OCR。`);
  push('control_chars', 'info', control, `检测到 ${control} 个控制字符。`);
  push('mojibake', ratio(mojibake * 2) > 0.02 ? 'error' : 'warning', mojibake, `检测到 ${mojibake} 处疑似乱码（编码被错误解读）。`);

  const seen = new Map<string, number>();
  let duplicates = 0;
  for (const p of paragraphs) {
    if (p.length < 40) continue;
    const key = p.replace(/\s+/g, ' ');
    const n = (seen.get(key) || 0) + 1;
    seen.set(key, n);
    if (n > 1) duplicates += 1;
  }
  push('duplicate_paragraphs', duplicates > Math.max(3, paragraphs.length * 0.1) ? 'warning' : 'info', duplicates, `检测到 ${duplicates} 个重复段落。`);

  let abnormal = 0;
  for (const p of paragraphs) {
    if (p.length > 12000) abnormal += 1;
    else if (p.length >= 20) {
      const letterCount = count(p, /\p{L}/gu);
      if (letterCount / p.length < 0.2) abnormal += 1;
    }
  }
  push('abnormal_paragraphs', abnormal > paragraphs.length * 0.2 ? 'warning' : 'info', abnormal, `检测到 ${abnormal} 个异常段落（超长或几乎没有文字）。`);

  if (scripts.arabic > 50 && scripts.arabic >= scripts.latin + scripts.cjk) {
    const tokens = source.match(/[\u0621-\u064A]+/g) || [];
    const singles = tokens.filter((t) => t.length === 1 && !'وفبلكأمه'.includes(t)).length;
    if (tokens.length && singles / tokens.length > 0.25) {
      push('shattered_arabic', 'error', singles, `阿拉伯语文字被拆散为单个字母（${singles} 处），文字层可能已损坏。`);
    }
  }
  if (letters < 20) push('too_short', 'warning', 1, '提取到的文字过少，可能是扫描版或图片 PDF。');

  const errors = issues.filter((i) => i.severity === 'error').length;
  const warnings = issues.filter((i) => i.severity === 'warning').length;
  const grade: BookTextQualityReport['grade'] =
    letters < 20 ? 'unusable' : errors >= 2 ? 'unusable' : errors === 1 ? 'poor' : warnings > 0 ? 'fair' : 'good';

  return { version: 1, charCount: source.length, paragraphCount: paragraphs.length, scripts, dominantScript, issues, grade };
}
