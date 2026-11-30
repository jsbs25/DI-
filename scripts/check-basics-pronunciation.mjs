// 语言基础发音逐项核对（内置数据）：阿语 28 字母 + 英语 26 字母
// 检查：nameArabic/exampleArabic 是否带完整 تشكيل、forms 是否合理、英语字母名拼写
import fs from 'node:fs';

const arSrc = fs.readFileSync('src/components/learning/arabicLearning.ts', 'utf-8');
const lbSrc = fs.readFileSync('src/components/learning/LanguageBasics.tsx', 'utf-8');

const TASHKEEL = /[\u064B-\u0652\u0670]/; // 任意元音符
const hasTashkeel = (s) => TASHKEEL.test(s || '');

// 提取 ARABIC_LETTERS 条目（按行正则，避免 TS 执行）
const arRows = [...arSrc.matchAll(/\{\s*id:\s*'([^']+)',\s*nameArabic:\s*'([^']+)',\s*nameLatin:\s*'([^']+)',[\s\S]*?exampleArabic:\s*'([^']+)',\s*exampleLatin:\s*'([^']+)',\s*meaningZh:\s*'([^']+)'/g)];
console.log(`阿语字母条目: ${arRows.length}`);
let arIssues = 0;
for (const [, id, nameAr, nameLat, exAr, exLat, zh] of arRows) {
  const probs = [];
  if (!hasTashkeel(nameAr)) probs.push('nameArabic 无 تشكيل');
  if (!hasTashkeel(exAr)) probs.push('exampleArabic 无 تشكيل');
  // 例词每个阿拉伯字母后应有元音符或长音字母（粗查：例词中元音符数量 >=1）
  const marks = (exAr.match(/[\u064B-\u0652\u0670]/g) || []).length;
  if (marks === 0) probs.push('例词零元音符');
  if (probs.length) { arIssues++; console.log(`  ✗ ${id} ${nameAr}(${nameLat}) 例词 ${exAr}(${exLat}=${zh}): ${probs.join('; ')}`); }
}
console.log(`阿语数据问题: ${arIssues}`);

// 英语字母
const enRows = [...lbSrc.matchAll(/\{\s*letter:\s*'([A-Z])',\s*name:\s*'([^']+)',\s*soundZh:\s*'([^']+)',\s*example:\s*'([^']+)',\s*exampleZh:\s*'([^']+)'\s*\}/g)];
console.log(`英语字母条目: ${enRows.length}`);
let enIssues = 0;
const EXPECTED_NAMES = { A:'ay',B:'bee',C:'cee',D:'dee',E:'ee',F:'ef',G:'gee',H:'aitch',I:'eye',J:'jay',K:'kay',L:'el',M:'em',N:'en',O:'oh',P:'pee',Q:'cue',R:'ar',S:'ess',T:'tee',U:'you',V:'vee',W:'double-you',X:'ex',Y:'why',Z:'zee' };
for (const [, letter, name, soundZh, example, exZh] of enRows) {
  const probs = [];
  if (EXPECTED_NAMES[letter] !== name) probs.push(`字母名应为 ${EXPECTED_NAMES[letter]} 实为 ${name}`);
  if (!/^[a-z]+$/.test(example)) probs.push('例词非纯小写英文');
  if (probs.length) { enIssues++; console.log(`  ✗ ${letter} ${name} 例词 ${example}(${exZh}): ${probs.join('; ')}`); }
}
console.log(`英语数据问题: ${enIssues}`);

// 点读调用点核查：字母按钮到底把什么文本送给 TTS
const speakCalls = [...lbSrc.matchAll(/onClick=\{\(\) => speak\(([^)]+)\)\}/g)].map(m => m[1]);
console.log('点读调用点:', speakCalls.join(' | '));
