/**
 * LEVEL 2 提前翻译 + 冷启动预热开关 — 确定性测试（模拟时钟，无网络）。
 * 运行：node_modules/.bin/tsx server/live-audio/test/earlyLevel2.test.ts
 */
process.env.ONE_LIVE_WARMUP = '0';

import {
  SemanticSegmentManager,
  type SegmentEvent,
} from '../segmentManager.ts';
import { SubtitleTimeline } from '../subtitleManager.ts';
import { getWarmupState, warmUpLiveTranslationLanes } from '../warmup.ts';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) pass += 1;
  else fail += 1;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

function feed(
  mgr: SemanticSegmentManager,
  parts: string[],
  lang: string,
  t0: number,
  stepMs = 300,
): void {
  parts.forEach((text, i) => {
    mgr.handleRecognition({
      sessionId: 's',
      segmentId: 'seg-1',
      sequenceNumber: i + 1,
      sourceLanguage: lang,
      text,
      timestamp: t0 + i * stepMs,
      status: 'PARTIAL',
    });
  });
}

const T0 = 1_000_000;

// 1. 提前 LEVEL 2：没说完、没 FINAL、没静音，稳定段先开翻
{
  const events: SegmentEvent[] = [];
  const mgr = new SemanticSegmentManager('s', { onSegmentEvent: (e) => events.push(e) });
  feed(mgr, [
    'اليوم ذهبت',
    'اليوم ذهبت إلى الجامعة',
    'اليوم ذهبت إلى الجامعة في الصباح',
    'اليوم ذهبت إلى الجامعة في الصباح وحضرت محاضرة',
    'اليوم ذهبت إلى الجامعة في الصباح وحضرت محاضرة اللغة العربية',
  ], 'ar', T0);
  const firstL2 = events.find((e) => e.level === 2);
  check('提前 LEVEL2 在说完前触发', Boolean(firstL2) && firstL2!.reason === 'early-stable',
    firstL2 ? `at +${firstL2.updatedAt - T0}ms` : 'none');
  check('提前 LEVEL2 不早于 700ms', Boolean(firstL2) && firstL2!.updatedAt - T0 >= 700);
}

// 2. 句尾连词拦截：话说一半不提前翻
{
  const events: SegmentEvent[] = [];
  const mgr = new SemanticSegmentManager('s', { onSegmentEvent: (e) => events.push(e) });
  feed(mgr, [
    'ذهبت إلى الجامعة اليوم و',
    'ذهبت إلى الجامعة اليوم وحضرت المحاضرة ثم',
    'ذهبت إلى الجامعة اليوم وحضرت المحاضرة ثم ذهبت إلى المكتبة لكن',
    'ذهبت إلى الجامعة اليوم وحضرت المحاضرة ثم ذهبت إلى المكتبة لكنني لم أجد الكتاب و',
  ], 'ar', T0);
  check('句尾连词不提前 LEVEL2', !events.some((e) => e.reason === 'early-stable'));
}

// 3. 过短不提前
{
  const events: SegmentEvent[] = [];
  const mgr = new SemanticSegmentManager('s', { onSegmentEvent: (e) => events.push(e) });
  feed(mgr, ['你好', '你好吗', '你好吗我', '你好吗我是'], 'zh', T0);
  check('过短文本不提前 LEVEL2', !events.some((e) => e.level === 2));
}

// 4. 修订节流：100ms 一个 partial 时 LEVEL2 重发有间隔，不逐条重翻
{
  const events: SegmentEvent[] = [];
  const mgr = new SemanticSegmentManager('s', { onSegmentEvent: (e) => events.push(e) });
  const words = 'اليوم ذهبت إلى الجامعة في الصباح وحضرت محاضرة اللغة العربية مع أصدقائي في القاعة الكبيرة'.split(' ');
  const parts = words.map((_, i) => words.slice(0, i + 1).join(' '));
  feed(mgr, parts, 'ar', T0, 100);
  const l2 = events.filter((e) => e.level === 2);
  const gaps = l2.slice(1).map((e, i) => e.updatedAt - l2[i].updatedAt);
  check('LEVEL2 修订节流（间隔≥700ms 或终点）', gaps.every((g) => g >= 700),
    `l2=${l2.length} gaps=${gaps.join(',')}`);
  check('LEVEL1 预览在节流期间仍更新原文', events.some((e) => e.level === 1 && e.updatedAt > (l2[0]?.updatedAt ?? 0)));
}

// 5. 受控修正 + final 不被 partial 覆盖 + 不重复行
{
  const events: SegmentEvent[] = [];
  const mgr = new SemanticSegmentManager('s', { onSegmentEvent: (e) => events.push(e) });
  feed(mgr, [
    '我今天早上去了大学',
    '我今天早上去了大学上阿拉伯语课',
    '我今天早上去了大学上阿拉伯语课老师讲得清楚',
  ], 'zh', T0);
  mgr.handleRecognition({
    sessionId: 's', segmentId: 'seg-1', sequenceNumber: 99, sourceLanguage: 'zh',
    text: '我今天早上去了大学上阿拉伯语课，老师讲得非常清楚。', timestamp: T0 + 1600, status: 'FINAL',
  });
  const l3 = events.filter((e) => e.level === 3);
  check('提前 LEVEL2 后 FINAL 定稿一次', l3.length === 1 && events.some((e) => e.reason === 'early-stable'));

  const tl = new SubtitleTimeline();
  let v = 0;
  const apply = (status: 'PARTIAL' | 'FINAL', source: string, target: string) =>
    tl.applyEvent({
      segmentId: 'seg-1', sequenceNumber: 1, sourceText: source, targetText: target,
      version: ++v, status, speakerId: 'a', speakerLabel: 'A',
      sourceLanguage: 'zh', targetLanguage: 'ar', timestamp: T0 + v,
    });
  apply('PARTIAL', '我今天早上去了大学', 'ذهبت إلى الجامعة'); // 提前译文
  apply('PARTIAL', '我今天早上去了大学上课', ''); // 节流期原文预览，空译文
  const mid = tl.getLine('seg-1');
  check('空译文预览不冲掉提前译文/状态不回退',
    mid?.targetText === 'ذهبت إلى الجامعة' && mid?.status !== 'Recognizing', mid?.status);
  apply('FINAL', '我今天早上去了大学上阿拉伯语课。', 'ذهبت إلى الجامعة لحضور درس العربية');
  const late = apply('PARTIAL', '我今天早上去了大学', 'ذهبت');
  const line = tl.getLine('seg-1');
  check('partial 不覆盖 final', !late.applied && line?.status === 'Completed' &&
    line?.targetText === 'ذهبت إلى الجامعة لحضور درس العربية');
  check('同一段只有一行字幕（不重复）', tl.getLines().length === 1);
}

// 6. earlyLevel2=false 回到旧行为：说话中不进 LEVEL2
{
  const events: SegmentEvent[] = [];
  const mgr = new SemanticSegmentManager('s', { onSegmentEvent: (e) => events.push(e) }, { earlyLevel2: false });
  feed(mgr, [
    'اليوم ذهبت إلى الجامعة',
    'اليوم ذهبت إلى الجامعة في الصباح',
    'اليوم ذهبت إلى الجامعة في الصباح وحضرت محاضرة اللغة العربية',
  ], 'ar', T0);
  check('关开关时说话中无 LEVEL2（旧行为）', !events.some((e) => e.level === 2));
}

// 7. 预热开关：ONE_LIVE_WARMUP=0 时不发任何预热
{
  await warmUpLiveTranslationLanes('test', { force: true });
  check('ONE_LIVE_WARMUP=0 预热全关', getWarmupState().warmCount === 0);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
