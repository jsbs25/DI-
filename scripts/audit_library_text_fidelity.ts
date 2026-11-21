// Phase 1 audit (EARTH ONE Library 2.0): reproduces how the current text pipeline alters original book text.
// Run: npx tsx scripts/audit_library_text_fidelity.ts  (synthetic strings only; no network or user data)
import { sanitizeImportedBookText } from '../src/utils/bookTextCleaner.ts';
import { normalizeArabicProse, detectArabicVisualReversal, detectBrokenArabicEncoding } from '../src/utils/arabicTextNormalize.ts';
const show=(label:string,a:string,b:string)=>console.log(`${a===b?'SAME   ':'CHANGED'} | ${label}\n   in : ${JSON.stringify(a)}\n   out: ${JSON.stringify(b)}`);
const S=(s:string)=>sanitizeImportedBookText(s,{preserveBlankLines:true});
const cases:[string,string][]= [
 ['Footnote-like real text','Einstein (1905) showed E=mc² in paper(3) and §2.'],
 ['Math/asterisk','Let a*b*c = 2*3*4 and x_1__x_2'],
 ['Bidi marks in mixed text','قال \u200Fالنبي\u200F: "Hello" \u2067ABC\u2069 2024'],
 ['Year-only line','1998'],
 ['Roman-like word line','mix'],
 ['Verse number line','٣'],
 ['Chinese 第x页 line','第12页'],
 ['Arrows/bullets','• 第一点 → 第二点 ★ 重点'],
 ['Emoji/pictographs','我爱读书📚 ❤'],
 ['Exclamation','Wow!!! Really???'],
 ['Wiki brackets ref','See note [12] and {3}'],
 ['PUA glyph (Arabic font)','\uE001\uE002 كتاب'],
 ['U+FFFD from wrong encoding','\uFFFD\uFFFD\uFFFD中文'],
 ['TOC line real','Chapter 1 .......... 14'],
];
for(const [l,s] of cases) show('sanitizeImportedBookText: '+l,s,S(s));
const ar:[string,string][]= [
 ['ﷺ ligature','قال رسول الله ﷺ إن'],
 ['ﷲ','بسم ﷲ'],
 ['Mixed CJK+Arabic fullwidth punct','阿拉伯语：كتاب（书），好！'],
 ['Superscript footnote digit','العلم¹ نور'],
 ['Circled number','① الأول'],
 ['Normal sentence with لك/عم/نم words','لك عم نم ال يف ام هذه'],
];
for(const [l,s] of ar) show('normalizeArabicProse: '+l,s,normalizeArabicProse(s));
console.log('reversal false-positive test:', detectArabicVisualReversal('هذا لك يا عم ما لك ال نا'));
console.log('broken detection on legit "وال فال":', detectBrokenArabicEncoding('قال الوالي فال تخف وال تحزن يا صديقي العزيز'));
// GBK chinese decoded as utf8
const gbk = Buffer.from([0xd6,0xd0,0xce,0xc4,0xca,0xe9,0xbc,0xae]); // 中文书籍 in GBK
const dec = new TextDecoder('utf-8').decode(gbk); show('GBK file decoded as UTF-8 then sanitized', dec, S(dec));
const w1256 = Buffer.from([0xc7,0xe1,0xdf,0xca,0xc7,0xc8]); // الكتاب in cp1256
const d2=new TextDecoder('utf-8').decode(w1256); show('CP1256 Arabic decoded as UTF-8 then sanitized', d2, S(d2));
