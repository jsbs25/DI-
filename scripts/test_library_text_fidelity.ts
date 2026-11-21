/**
 * Regression tests for the Library 2.0 text pipeline: encoding detection, artifact-only cleaning,
 * Arabic normalization/detection and non-destructive quality reporting.
 * Run: npx tsx scripts/test_library_text_fidelity.ts
 */
import { sanitizeImportedBookText, sanitizeImportedChapterTitle, cleanBookTextWithReport } from '../src/utils/bookTextCleaner.ts';
import {
  normalizeArabicProse,
  normalizeArabicPresentationForms,
  detectArabicVisualReversal,
  detectBrokenArabicEncoding,
  detectArabicPdfLigatureCorruption,
  detectGarbledOrNumericPdfText,
  fixInvertedRtlBrackets,
} from '../src/utils/arabicTextNormalize.ts';
import { foldKangxiRadicals } from '../src/utils/bookText/cjk.ts';
import { decodeBookTextBytes, assessBookTextQuality, processBookTextBytes } from '../src/utils/bookText/index.ts';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail?: unknown) {
  if (cond) passed += 1;
  else {
    failed += 1;
    console.error(`FAIL ${name}`, detail ?? '');
  }
}

function pairEncoder(encoding: 'big5' | 'shift_jis') {
  const dec = new TextDecoder(encoding);
  const map = new Map<string, number[]>();
  for (let hi = 0x81; hi <= 0xfe; hi += 1)
    for (let lo = 0x40; lo <= 0xfe; lo += 1) {
      if (lo === 0x7f) continue;
      const ch = dec.decode(new Uint8Array([hi, lo]));
      if (ch.length === 1 && ch !== '\uFFFD' && !map.has(ch)) map.set(ch, [hi, lo]);
    }
  return (text: string) => {
    const out: number[] = [];
    for (const ch of text) {
      const cp = ch.codePointAt(0)!;
      if (cp < 0x80) out.push(cp);
      else {
        const bytes = map.get(ch);
        if (!bytes) throw new Error(`cannot encode ${ch} in ${encoding}`);
        out.push(...bytes);
      }
    }
    return new Uint8Array(out);
  };
}

function legacyEncoder(encoding: 'gb18030' | 'windows-1256') {
  const map = new Map<string, number[]>();
  if (encoding === 'windows-1256') {
    const dec = new TextDecoder('windows-1256');
    for (let b = 0x80; b <= 0xff; b += 1) map.set(dec.decode(new Uint8Array([b])), [b]);
  } else {
    const dec = new TextDecoder('gb18030');
    for (let hi = 0xa1; hi <= 0xf7; hi += 1)
      for (let lo = 0xa1; lo <= 0xfe; lo += 1) {
        const ch = dec.decode(new Uint8Array([hi, lo]));
        if (!map.has(ch)) map.set(ch, [hi, lo]);
      }
    for (const [ch, bytes] of [['，', [0xa3, 0xac]], ['。', [0xa1, 0xa3]], ['：', [0xa3, 0xba]]] as const) map.set(ch, [...bytes]);
  }
  return (text: string) => {
    const out: number[] = [];
    for (const ch of text) {
      const cp = ch.codePointAt(0)!;
      if (cp < 0x80) out.push(cp);
      else {
        const bytes = map.get(ch);
        if (!bytes) throw new Error(`cannot encode ${ch} in ${encoding}`);
        out.push(...bytes);
      }
    }
    return new Uint8Array(out);
  };
}

// --- Encoding detection -------------------------------------------------------------------
{
  const zh = '第一章 天下大势，分久必合，合久必分。周末七国分争，并入于秦。及秦灭之后，楚、汉分争，又并入于汉。';
  const gbBytes = legacyEncoder('gb18030')(zh);
  const r = decodeBookTextBytes(gbBytes);
  check('GBK Chinese detected as gb18030', r.encoding === 'gb18030' && r.text === zh, r);

  const ar = 'بسم الله الرحمن الرحيم. الحمد لله رب العالمين، والصلاة والسلام على رسول الله. هذا كتاب في العلم والأدب.';
  const arBytes = legacyEncoder('windows-1256')(ar);
  const r2 = decodeBookTextBytes(arBytes);
  check('CP1256 Arabic detected as windows-1256', r2.encoding === 'windows-1256' && r2.text === ar, r2);

  const mixed = 'Chapter 1 — 第一章 — الفصل الأول ✓ E=mc²';
  const utf8 = new TextEncoder().encode(mixed);
  const r3 = decodeBookTextBytes(utf8);
  check('UTF-8 strict', r3.encoding === 'utf-8' && r3.confidence === 1 && r3.text === mixed, r3);

  const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8]);
  const r4 = decodeBookTextBytes(bom);
  check('UTF-8 BOM stripped', r4.method === 'bom' && r4.text === mixed, r4);

  const u16 = new Uint8Array(mixed.length * 2 + 2);
  u16[0] = 0xff;
  u16[1] = 0xfe;
  for (let i = 0; i < mixed.length; i += 1) {
    const c = mixed.charCodeAt(i);
    u16[2 + i * 2] = c & 0xff;
    u16[3 + i * 2] = c >> 8;
  }
  check('UTF-16LE BOM', decodeBookTextBytes(u16).text === mixed);

  const rareZh = '亍丌兀丐廿卅丕亘丞鬲孬噩丨禺丿匕乇夭爻卮氐囟胤馗毓睾鼗丶亟鼐乜乩亓芈孛啬嘏仄厍厝厣厥厮靥赝匚叵匦匮匾赜卦卣';
  const rare = decodeBookTextBytes(legacyEncoder('gb18030')(rareZh));
  check('GB2312 text with rare hanzi detected as gb18030', rare.encoding === 'gb18030' && rare.text === rareZh, rare);
  const big5Text = '第一回 宴桃園豪傑三結義，斬黃巾英雄首立功。話說天下大勢，分久必合，合久必分。';
  const big5 = decodeBookTextBytes(pairEncoder('big5')(big5Text));
  check('Big5 Traditional Chinese detected', big5.encoding === 'big5' && big5.text === big5Text, big5);
  const sjisText = '吾輩は猫である。名前はまだ無い。どこで生れたかとんと見当がつかぬ。';
  const sjis = decodeBookTextBytes(pairEncoder('shift_jis')(sjisText));
  check('Shift_JIS Japanese detected', sjis.encoding === 'shift_jis' && sjis.text === sjisText, sjis);
  const cafe = decodeBookTextBytes(new Uint8Array([...new TextEncoder().encode('The caf'), 0xe9, ...new TextEncoder().encode(' was open all night long and served cr'), 0xe8, ...new TextEncoder().encode('me br'), 0xfb, ...new TextEncoder().encode('l'), 0xe9, 0x2e]));
  check('sparse Windows-1252 accents not turned into U+FFFD', cafe.encoding === 'windows-1252' && cafe.text.includes('café') && cafe.text.includes('crème brûlé'), cafe);

  const declared = decodeBookTextBytes(gbBytes, { declaredCharset: 'text/plain; charset=GBK' });
  check('declared charset honoured', declared.encoding === 'gb18030' && declared.method === 'declared', declared);

  const processed = processBookTextBytes(gbBytes, { sourceFormat: 'txt' });
  check('processBookTextBytes record', processed.record.encoding === 'gb18030' && processed.record.quality?.grade === 'good', processed.record);
}

// --- Cleaner preserves author text ---------------------------------------------------------
{
  const cases: Array<[string, string]> = [
    ['Einstein (1905) showed E=mc² in paper(3) and §2.', 'Einstein (1905) showed E=mc² in paper(3) and §2.'],
    ['See note [12] and footnote¹.', 'See note [12] and footnote¹.'],
    ['Wow!!! Really???', 'Wow!!! Really???'],
    ['He said → yes ★ ☺ 🌙', 'He said → yes ★ ☺ 🌙'],
    ['قال (٣) ﷺ', 'قال (٣) ﷺ'],
    ['【注】这是注释：（一）', '【注】这是注释：（一）'],
    ['\u202Bمرحبا\u202C \u200Fنص', '\u202Bمرحبا\u202C \u200Fنص'],
  ];
  for (const [input, expected] of cases) {
    const out = sanitizeImportedBookText(input, { preserveBlankLines: true });
    check(`preserve: ${input}`, out === expected, out);
  }
  const multi = sanitizeImportedBookText('Table\n1998\n٣\n第12页\nIV', { preserveBlankLines: true });
  check('standalone numeric lines kept', multi === 'Table\n1998\n٣\n第12页\nIV', multi);
  check('cid placeholder keeps word boundary', sanitizeImportedBookText('first(cid:42)second') === 'first second');
  check('U+FFFD kept for quality reporting', sanitizeImportedBookText('ab\uFFFDcd').includes('\uFFFD'));

  const r = cleanBookTextWithReport('a\u0000b (cid:12)c\r\n\r\n\r\n\r\n**bold** [link](https://x.y)', {});
  check('artifacts removed', r.text === 'ab c\n\nbold link', r.text);
  const ops = new Map(r.operations.map((o) => [o.op, o.count]));
  check('operations traced', ops.get('strip_control_chars') === 1 && ops.get('strip_cid_tokens') === 1 && (ops.get('strip_markdown_markup') || 0) >= 2, r.operations);

  check('raw markup kept when stripMarkup=false', sanitizeImportedBookText('**x** # y', { stripMarkup: false }) === '**x** # y');
  check('TOC leader title', sanitizeImportedChapterTitle('Chapter 1 ........ 14', 'x') === 'Chapter 1');
  check('dash title kept', sanitizeImportedChapterTitle('Part — 12', 'x') === 'Part — 12');
}

// --- Arabic normalization & detection ------------------------------------------------------
{
  const pres = '\uFEDF\uFEE0\uFEEA'; // presentation-form "لله"
  check('presentation forms mapped', normalizeArabicPresentationForms(pres) === 'لله', normalizeArabicPresentationForms(pres));
  const keep = 'محمد ﷺ قال： （١） ¹ ①';
  check('word ligature / CJK / superscript kept', normalizeArabicPresentationForms(keep) === keep);
  const prose = normalizeArabicProse('محمد ﷺ قال： مرحبا', { skipReverseCheck: true });
  check('normalizeArabicProse keeps ﷺ and fullwidth colon', prose.includes('ﷺ') && prose.includes('：'), prose);
  const diacritics = 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ';
  check('diacritics preserved', normalizeArabicProse(diacritics, { skipReverseCheck: true }) === diacritics);

  const normal = 'هذا لك يا عم ما لك في هذا';
  check('normal Arabic not flagged reversed', !detectArabicVisualReversal(normal));
  const reversed = 'يف باتكلا نم ملعلا ىلع سانلا هللا';
  check('reversed Arabic still detected', detectArabicVisualReversal(reversed));

  const legit = 'قال الوالي فال تخف وال تحزن خالف العالمات';
  check('legit Arabic not flagged corrupt', !detectArabicPdfLigatureCorruption(legit) && !detectBrokenArabicEncoding(legit));
  check('real ligature corruption still detected', detectArabicPdfLigatureCorruption('بسم هللا الرحمن الرحيم'));
}

// --- PDF glyph-mapping artifacts (seen in real browser-generated PDFs) ---------------------
{
  check('inverted RTL brackets fixed', fixInvertedRtlBrackets('الناطقون )2020–2024( الرتبة ]1[') === 'الناطقون (2020–2024) الرتبة [1]');
  check('balanced RTL brackets untouched', fixInvertedRtlBrackets('قال (نعم) [1]') === 'قال (نعم) [1]');
  check('list marker untouched', fixInvertedRtlBrackets('أولا) البند') === 'أولا) البند');
  check('LTR brackets untouched', fixInvertedRtlBrackets(')a(') === ')a(');
  check('Kangxi radicals folded', foldKangxiRadicals('林毓⽣ ⼈⺠') === '林毓生 人⺠', foldKangxiRadicals('林毓⽣ ⼈⺠'));
  const presentation = 'ﻫﻨﺎﻟﻚ اﻟﻌﺪﻳﺪ ﻣﻦ الآراء ﺣﻮل أﺻﻞ اﻟﻌﺮﺑﻴﺔ ﻟﺪى ﻗﺪاﻣﻰ اﻟﻠﻐﻮﻳﻴﻦ اﻟﻌﺮب، ﻣﻨﻬﺎ أن اﻟﻠﻐﺔ اﻟﻌﺮﺑﻴﺔ أﻗﺪم ﻣﻦ اﻟﻌﺮب';
  check('presentation-form Arabic not flagged broken', !detectBrokenArabicEncoding(presentation) && !detectGarbledOrNumericPdfText(presentation));
  check('والإدارة not flagged corrupt', !detectArabicPdfLigatureCorruption('لغة السياسة والإدارة والإسبانية'));
  const refs = '林毓生：〈鲁迅思想的特征 (http://www.nssd.org/articles/article_read.aspx?id=37438383)，存于互联网档案馆）〉刘禾：〈鲁迅生命 (http://www.nssd.org/articles/article_read.aspx?id=1003136122)';
  check('URL-heavy reference list not garbled', !detectGarbledOrNumericPdfText(refs));
  const alphabet = 'The modern Hijai sequence in fonts: ي و ه ن م ل ك ق ف غ ع ظ ط ض ص ش س ز ر ذ د خ ح ج ث ت ب ا and the Abjadi order is used for numbering in many traditional texts.';
  check('Latin page quoting isolated Arabic letters kept', !detectBrokenArabicEncoding(alphabet));
  check('Arabic-dominant shattered text still flagged', detectBrokenArabicEncoding('ا ل ك ت ا ب ف ي ا ل م د ر س ة ج م ي ل ج د ا'));
}

// --- Quality report ----------------------------------------------------------------------
{
  const good = assessBookTextQuality('这是一本很好的书。\n\nThis is a good book with plenty of text in it.');
  check('quality good', good.grade === 'good', good);
  const bad = assessBookTextQuality('Ø§Ù„ÙƒØªØ§Ø¨ Ø§Ù„Ø¹Ø±Ø¨ÙŠ text \uFFFD\uFFFD (cid:3) (cid:4)');
  const codes = new Set(bad.issues.map((i) => i.code));
  check('mojibake/replacement/cid detected', codes.has('mojibake') && codes.has('replacement_chars') && codes.has('cid_tokens') && bad.grade === 'unusable', bad);
  const dup = 'Paragraph that repeats itself many times for testing duplicates.';
  const dq = assessBookTextQuality([dup, dup, dup, 'Other text here that is long enough to count.'].join('\n\n'));
  check('duplicates detected', dq.issues.some((i) => i.code === 'duplicate_paragraphs' && i.count === 2), dq.issues);
  const scanned = assessBookTextQuality('12 13');
  check('near-empty text flagged', scanned.grade === 'unusable');
  const mixed = assessBookTextQuality('第一章 Chapter One الفصل الأول');
  check('mixed script', mixed.dominantScript === 'mixed', mixed);
}

console.log(`test_library_text_fidelity: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
