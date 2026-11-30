// 主页今日单词回归（2026-11-30 23:03 Boss 定版：每日系列主题成组 + 左句右词 + 全标符号）：
// ① 主题池 ≥4 个系列轮换；每主题正好 20 词 + 5 句；词/句阿英中三语齐全
// ② 阿语单词与句子全部带 تشكيل 符号（至少一个元音符号），且为阿拉伯字母
// ③ dailyThemeFor 同日恒定、次日换系列；句子确实由当天系列词组成（去符号后含主题词）
// ④ OneHome 挂载舞台；舞台右单字左句子、语言选择存 localStorage、动画只走 opacity/transform
// 运行：npx tsx scripts/test-home-daily-words.ts
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  DAILY_THEMES,
  dailyThemeFor,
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

const TASHKEEL = /[\u064B-\u0652\u0670]/;
const ARABIC = /^[\u0600-\u06FF\s،؟.!]+$/;
const stripTashkeel = (s: string) => s.replace(/[\u064B-\u0652\u0670]/g, '');

console.log('① 主题池完整性');
check('主题池 ≥4 个系列', DAILY_THEMES.length >= 4, `实际 ${DAILY_THEMES.length}`);
check('每主题正好 20 词', DAILY_THEMES.every((t) => t.words.length === 20));
check('每主题正好 5 句', DAILY_THEMES.every((t) => t.sentences.length === 5));
check('主题 id 无重复', new Set(DAILY_THEMES.map((t) => t.id)).size === DAILY_THEMES.length);
check('每词阿英中齐全', DAILY_THEMES.every((t) => t.words.every((w) => w.ar.trim() && w.en.trim() && w.zh.trim())));
check('每句阿英中齐全', DAILY_THEMES.every((t) => t.sentences.every((s) => s.ar.trim() && s.en.trim() && s.zh.trim())));
check('主题内词无重复', DAILY_THEMES.every((t) => new Set(t.words.map((w) => w.ar)).size === t.words.length));

console.log('② 符号（تشكيل）与规范化');
check('阿语单词全部带符号', DAILY_THEMES.every((t) => t.words.every((w) => TASHKEEL.test(w.ar))));
check('阿语句子全部带符号', DAILY_THEMES.every((t) => t.sentences.every((s) => TASHKEEL.test(s.ar))));
check('阿语单词均为阿拉伯字母', DAILY_THEMES.every((t) => t.words.every((w) => ARABIC.test(w.ar))));
check('英语词均为英文字母/空格', DAILY_THEMES.every((t) => t.words.every((w) => /^[A-Za-z ]+$/.test(w.en))));

console.log('③ 每日轮换与句子用词');
const d1 = new Date(2026, 10, 30);
const d2 = new Date(2026, 11, 1);
check('同日主题恒定', dailyThemeFor(d1).id === dailyThemeFor(new Date(2026, 10, 30, 23, 59)).id);
check('次日换系列', dailyThemeFor(d1).id !== dailyThemeFor(d2).id);
for (const lang of ['ar', 'en'] as const) {
  const today = dailyWordsFor(lang, d1);
  check(`${lang} 每日正好 20 个`, today.length === 20, `实际 ${today.length}`);
  check(`${lang} 组内无重复`, new Set(today.map((w) => w.word)).size === today.length);
}
check('每句至少含 1 个当天系列词', DAILY_THEMES.every((t) => {
  const stems = t.words.map((w) => stripTashkeel(w.ar));
  return t.sentences.every((s) => {
    const plain = stripTashkeel(s.ar);
    return stems.some((stem) => plain.includes(stem));
  });
}));

console.log('④ 主页挂载与舞台实现');
const home = read('src/components/home/OneHome.tsx');
check('OneHome 挂载 DailyWordsStage', home.includes('<DailyWordsStage'));
check('问候废话已去掉', !home.includes('庭院里都给你备好了') && !home.includes('greetingForHour'));
check('伙伴形象保留', home.includes('<CompanionAvatar'));
const stage = read('src/components/home/DailyWordsStage.tsx');
check('语言选择存 localStorage', stage.includes('localStorage') && stage.includes('eo-home-words-lang'));
check('默认阿拉伯语', stage.includes("=== 'en' ? 'en' : 'ar'"));
check('阿语走 qh-arabic 规范字体类', stage.includes('qh-arabic'));
check('右单字左句子（LTR 固定排版）', stage.includes('dir="ltr"') && stage.includes('advanceSentence') && stage.includes('advanceWord'));
check('动画只走 opacity/transform', stage.includes('opacity') && stage.includes('translateY'));
check('页面不可见时暂停轮播', stage.includes('document.hidden'));
check('尊重减少动态效果', stage.includes('prefers-reduced-motion'));
check('无新第三方依赖导入', !/from\s+['"](?!\.|react)/.test(stage) && !/from\s+['"](?!\.|react)/.test(read('src/components/home/dailyWordsData.ts')));

console.log(`\n结果：${pass} 过 / ${fail} 败`);
process.exit(fail > 0 ? 1 : 0);
