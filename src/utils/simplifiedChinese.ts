/**
 * Lightweight client-side deterministic Traditional-to-Simplified Chinese normalizer.
 * Uses opencc-js/t2cn (~109KB) plus common regional phrase mappings so live captions,
 * browser SpeechRecognition results, and UI copy always render in Simplified Chinese.
 */
import * as OpenCC from 'opencc-js/t2cn';

const HAN_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;
const KANA_RE = /[\u3040-\u309F\u30A0-\u30FF]/;

const REGIONAL_PHRASE_FIXES: ReadonlyArray<[RegExp, string]> = [
  [/軟體/g, '软件'],
  [/硬體/g, '硬件'],
  [/網路/g, '网络'],
  [/資訊/g, '信息'],
  [/影片/g, '视频'],
  [/螢幕/g, '屏幕'],
  [/滑鼠/g, '鼠标'],
  [/記憶體/g, '内存'],
  [/伺服器/g, '服务器'],
  [/資料庫/g, '数据库'],
  [/作業系統/g, '操作系统'],
  [/檔案/g, '文件'],
  [/預設/g, '默认'],
  [/帳號/g, '账号'],
  [/登入/g, '登录'],
  [/下載/g, '下载'],
  [/上傳/g, '上传'],
  [/訊息/g, '消息'],
  [/聯絡/g, '联系'],
  [/部落格/g, '博客'],
  [/連結/g, '链接'],
  [/優化/g, '优化'],
];

let converter: ((input: string) => string) | null = null;

function getConverter() {
  if (!converter) {
    converter = OpenCC.Converter({ from: 't', to: 'cn' });
  }
  return converter;
}

export function toSimplifiedChinese(input: string): string {
  const raw = String(input ?? '');
  if (!raw || !HAN_RE.test(raw)) return raw;
  let out = raw;
  for (const [re, replacement] of REGIONAL_PHRASE_FIXES) {
    if (re.test(out)) out = out.replace(re, replacement);
  }
  return getConverter()(out);
}

export function normalizeChineseText(input: string, lang?: string | null): string {
  const raw = String(input ?? '');
  if (!raw || !HAN_RE.test(raw)) return raw;
  const base = String(lang || '').trim().toLowerCase().split(/[-_]/)[0];
  if (base === 'ja') return raw;
  if (base !== 'zh' && base !== 'yue' && KANA_RE.test(raw)) return raw;
  return toSimplifiedChinese(raw);
}
