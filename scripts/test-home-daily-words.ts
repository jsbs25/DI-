// 主页每日单词卡回归（2026-11-30 Boss 定版）：
// ① 词库阿语/英语各 ≥100 词、无重复、每词带中文释义；阿语词为阿拉伯字母、英语词为英文字母
// ② dailyWordsFor 每日 20 个、同日恒定、次日换组、组内无重复、全部来自词库
// ③ OneHome 问候废话已去掉并挂载 DailyWordsStage；舞台组件用 localStorage 记语言、动画只走 opacity/transform
// 运行：npx tsx scripts/test-home-daily-words.ts
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  ARABIC_DAILY_WORDS,
  ENGLISH_DAILY_WORDS,
  dailyWordsFor,
} from '../src/components/home/dailyWordsData.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => readFileSync(path.join(root, p), 'utf8');

let pass = 0;
let fail = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (ok) { pass += 1; console.log(`  ✓ ${name}`); }
  else { fail += 1; console.log(`  ✗ ${name} ${extra}`); }
};

console.log('① 词库完整性');
check('阿语词库 ≥100 词', ARABIC_DAILY_WORDS.length >= 100, `实际 ${ARABIC_DAILY_WORDS.length}`);
check('英语词库 ≥100 词', ENGLISH_DAILY_WORDS.length >= 100, `实际 ${ENGLISH_DAILY_WORDS.length}`);
check('阿语词库无重复', new Set(ARABIC_DAILY_WORDS.map((w) => w.word)).size === ARABIC_DAILY_WORDS.length);
check('英语词库无重复', new Set(ENGLISH_DAILY_WORDS.map((w) => w.word)).size === ENGLISH_DAILY_WORDS.length);
check('每词都有中文释义', [...ARABIC_DAILY_WORDS, ...ENGLISH_DAILY_WORDS].every((w) => w.word.trim() && w.zh.trim()));
check('阿语词均为阿拉伯字母', ARABIC_DAILY_WORDS.every((w) => /^[\u0600-\u06FF\s]+$/.test(w.word)));
check('英语词均为英文字母', ENGLISH_DAILY_WORDS.every((w) => /^[A-Za-z]+$/.test(w.word)));

console.log('② 每日选词');
const d1 = new Date(2026, 10, 30);
const d2 = new Date(2026, 11, 1);
for (const lang of ['ar', 'en'] as const) {
  const today = dailyWordsFor(lang, d1);
  const again = dailyWordsFor(lang, new Date(2026, 10, 30, 23, 59));
  const tomorrow = dailyWordsFor(lang, d2);
  const bank = lang === 'ar' ? ARABIC_DAILY_WORDS : ENGLISH_DAILY_WORDS;
  check(`${lang} 每日正好 20 个`, today.length === 20, `实际 ${today.length}`);
  check(`${lang} 同日恒定`, JSON.stringify(today) === JSON.stringify(again));
  check(`${lang} 次日换组`, JSON.stringify(today) !== JSON.stringify(tomorrow));
  check(`${lang} 组内无重复`, new Set(today.map((w) => w.word)).size === today.length);
  check(`${lang} 全部来自词库`, today.every((w) => bank.some((b) => b.word === w.word && b.zh === w.zh)));
}

console.log('③ 主页挂载与舞台实现');
const home = read('src/components/home/OneHome.tsx');
check('OneHome 挂载 DailyWordsStage', home.includes('<DailyWordsStage'));
check('问候废话已去掉', !home.includes('庭院里都给你备好了') && !home.includes('greetingForHour'));
check('伙伴形象保留', home.includes('<CompanionAvatar'));
const stage = read('src/components/home/DailyWordsStage.tsx');
check('语言选择存 localStorage', stage.includes('localStorage') && stage.includes('eo-home-words-lang'));
check('默认阿拉伯语', stage.includes("=== 'en' ? 'en' : 'ar'"));
check('阿语走 qh-arabic 规范字体类', stage.includes('qh-arabic'));
check('动画只走 opacity/transform', stage.includes('opacity') && stage.includes('translateY') && !/width|height|top|left/.test(stage.split('transition:')[1]?.split(',')[0] ?? ''));
check('页面不可见时暂停轮播', stage.includes('document.hidden'));
check('尊重减少动态效果', stage.includes('prefers-reduced-motion'));
check('无新第三方依赖导入', !/from\s+['"](?!\.|react)/.test(stage) && !/from\s+['"](?!\.|react)/.test(read('src/components/home/dailyWordsData.ts')));

console.log(`\n结果：${pass} 过 / ${fail} 败`);
process.exit(fail > 0 ? 1 : 0);
