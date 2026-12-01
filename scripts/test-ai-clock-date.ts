/**
 * AI 日期说错修复测试（2026-12-01）。
 * 背景：Boss 在安曼时间 2026-12-01 01:32 问 AI 日期，AI 答「十一月三十号」
 * 还自称「刚在系统里核对过了」。根因：提示词从不注入日期 + 服务端答题器用
 * 服务器本地时区。本测试覆盖：时钟按 Asia/Amman 计算、跨日边界 23:59→00:01、
 * 答题器按时区答日期、提示词接线存在（源码级）。
 * 星期真值已用系统 date 核对：2026-11-30 星期一，2026-12-01 星期二（Asia/Amman）。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  buildClockPromptSection,
  formatClockLineZh,
  getClockParts,
} from '../src/utils/clockContext.ts';
import { solvePrecisionQuery } from '../src/utils/precisionSolver.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, extra?: string) {
  if (ok) {
    passed += 1;
  } else {
    failed += 1;
    console.error(`FAIL ${name}${extra ? ` :: ${extra}` : ''}`);
  }
}

// 安曼时间三个时刻（epoch 秒，系统 date 核对）
const amman2359 = new Date(1796072340 * 1000); // 2026-11-30 23:59 +03 星期一
const amman0001 = new Date(1796072460 * 1000); // 2026-12-01 00:01 +03 星期二
const amman0132 = new Date(1796077920 * 1000); // 2026-12-01 01:32 +03 星期二（截图时刻）

// 1. 时钟按 Asia/Amman 算，跨日边界正确
const p2359 = getClockParts(amman2359, 'Asia/Amman');
check('23:59 still Nov 30', p2359.year === 2026 && p2359.month === 11 && p2359.day === 30, JSON.stringify(p2359));
check('23:59 weekday Monday', p2359.weekday === 1, String(p2359.weekday));
check('23:59 hour/minute', p2359.hour === 23 && p2359.minute === 59);

const p0001 = getClockParts(amman0001, 'Asia/Amman');
check('00:01 rolls to Dec 1', p0001.year === 2026 && p0001.month === 12 && p0001.day === 1, JSON.stringify(p0001));
check('00:01 weekday Tuesday', p0001.weekday === 2, String(p0001.weekday));
check('00:01 hour/minute', p0001.hour === 0 && p0001.minute === 1);

const p0132 = getClockParts(amman0132, 'Asia/Amman');
check('01:32 Dec 1 Tuesday', p0132.month === 12 && p0132.day === 1 && p0132.weekday === 2 && p0132.hour === 1 && p0132.minute === 32, JSON.stringify(p0132));

// 2. 同一时刻按 UTC 算是 11 月 30 日（旧 bug 的来源，证明时区必须传对）
const pUtc = getClockParts(amman0132, 'UTC');
check('same instant in UTC is Nov 30', pUtc.month === 11 && pUtc.day === 30, JSON.stringify(pUtc));

// 3. 中文时钟行
check('clock line zh 01:32', formatClockLineZh(amman0132, 'Asia/Amman') === '2026年12月1日，星期二，01:32', formatClockLineZh(amman0132, 'Asia/Amman'));

// 4. 提示词时钟段：含正确日期、禁止凭记忆推断、禁止假称核对
const section = buildClockPromptSection(amman0132, 'Asia/Amman');
check('prompt section has Dec 1', section.includes('2026年12月1日，星期二，01:32'), section);
check('prompt section not Nov 30', !section.includes('11月30日'), section);
check('prompt section forbids guessing', section.includes('禁止凭记忆'));
check('prompt section forbids fake check claim', section.includes('核对过了'));
const sectionEn = buildClockPromptSection(amman0132, 'Asia/Amman', 'en');
check('prompt section en has Dec 1 2026', sectionEn.includes('December 1, 2026'), sectionEn);

// 5. 答题器按时区答日期（服务端传 Asia/Amman 时必须是 12 月 1 日）
const ansAmman = solvePrecisionQuery('今天几号', true, { now: amman0132, timeZone: 'Asia/Amman' });
check('solver Amman says Dec 1', !!ansAmman && ansAmman.answer.includes('12 月 1 日') && ansAmman.answer.includes('星期二'), ansAmman?.answer);
const ansUtc = solvePrecisionQuery('今天几号', true, { now: amman0132, timeZone: 'UTC' });
check('solver UTC says Nov 30 (old bug)', !!ansUtc && ansUtc.answer.includes('11 月 30 日'), ansUtc?.answer);
const ansTime = solvePrecisionQuery('现在几点', true, { now: amman0132, timeZone: 'Asia/Amman' });
check('solver Amman time 01:32', !!ansTime && ansTime.answer.includes('01 点 32 分'), ansTime?.answer);
const ansTmr = solvePrecisionQuery('明天几号', true, { now: amman2359, timeZone: 'Asia/Amman' });
check('solver tomorrow across midnight Dec 1', !!ansTmr && ansTmr.answer.includes('12 月 1 日'), ansTmr?.answer);

// 6. 接线（源码级）：各对话链路都注入时钟段、服务端答题器都传时区
const ctxTs = readFileSync(join(root, 'server/ai/contextOrchestrator.ts'), 'utf8');
check('orchestrator imports clock', ctxTs.includes("from '../../src/utils/clockContext.ts'"));
check('orchestrator injects clockSection', ctxTs.includes('clockSection,'));
check('tutor mode injects clock en', ctxTs.includes("buildClockPromptSection(new Date(), params.timeZone, 'en')"));

const readingTs = readFileSync(join(root, 'server/libraryReadingAi.ts'), 'utf8');
check('reading AI injects clock', readingTs.includes('buildClockPromptSection(new Date(), undefined,' + " 'en')"));

const coachTs = readFileSync(join(root, 'server/languageCoach.ts'), 'utf8');
check('language coach injects clock x3', (coachTs.match(/buildClockPromptSection\(new Date\(\), undefined, 'en'\)/g) || []).length === 3);

const workerTs = readFileSync(join(root, 'server/agentRuntime/worker.ts'), 'utf8');
check('runtime worker fallback has clock', workerTs.includes('runtimeSystemPromptWithClock()'));

for (const f of ['server/ai/toolExecutor.ts', 'server/aiLiveWs.ts', 'server/liveKnowledge.ts', 'server/oneAi/agentOrchestrator.ts']) {
  const src = readFileSync(join(root, f), 'utf8');
  check(`${f} solver passes Asia/Amman`, src.includes("solvePrecisionQuery(") && src.includes("{ timeZone: 'Asia/Amman' }"));
}

console.log(`\ntest-ai-clock-date: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
