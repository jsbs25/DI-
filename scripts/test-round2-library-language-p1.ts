/**
 * Round 2B 图书馆/语言 P1 测试：Locator 同步 LWW + 离线队列合并 + 正确率分档 + 时间区间估算
 * 运行：npx tsx scripts/test-round2-library-language-p1.ts
 */
import assert from 'node:assert';
import {
  isLocatorNewer,
  locatorFromLegacy,
  mergeLocator,
  progressionFromSegment,
  sanitizeLocator,
} from '../server/library/readingLocator.ts';
import { activeSegmentAt, estimateSegmentTimings, speakableLength } from '../server/ttsTiming.ts';
import {
  adaptiveTutorParams,
  cefrRank,
  questionMatchScore,
  recentAccuracy,
  tierForAccuracy,
} from '../server/languageIntel/adaptiveTutor.ts';
import { chunkKey, mergeSegments } from '../src/components/library/one/offlineReading.ts';
import { resolveResumeSegmentIndex } from '../src/components/library/one/readingLocator.ts';
import { adaptiveParamsFromResults, recentAccuracy as feRecentAccuracy } from '../src/components/learning/tutorPrefs.ts';
import type { BookSegmentItem } from '../src/types/index.ts';

function seg(index: number): BookSegmentItem {
  return {
    index,
    id: `ch_0_seg_${index}`,
    chapterIndex: 0,
    chapterId: 'ch_0',
    chapterTitle: '第一章',
    paragraphIndex: index,
    isChapterStart: index === 0,
    text: `段落 ${index}`,
  };
}

async function main() {
  /* ---- 1) Locator 清洗与 last-write-wins ---- */
  const now = new Date('2026-11-30T10:00:00.000Z');
  const older = sanitizeLocator(
    { segmentIndex: 10, offset: 3, progression: 0.25, updatedAt: '2026-11-30T09:00:00.000Z', deviceId: 'phone' },
    'book1',
    now
  );
  const newer = sanitizeLocator(
    { segmentIndex: 20, progression: 0.5, updatedAt: '2026-11-30T09:30:00.000Z', deviceId: 'tablet' },
    'book1',
    now
  );
  assert.ok(older && newer, '合法 Locator 应清洗成功');
  assert.equal(isLocatorNewer(newer, older), true, 'updatedAt 晚的胜');
  assert.equal(isLocatorNewer(older, newer), false, 'updatedAt 早的不胜');
  assert.equal(isLocatorNewer(newer, newer), false, '时间相等保留已有（不抖动）');
  assert.equal(mergeLocator(older, newer)?.segmentIndex, 20, '合并取新位置');
  assert.equal(mergeLocator(newer, older)?.segmentIndex, 20, '旧的离线记录不覆盖新位置');
  assert.equal(mergeLocator(null, older)?.segmentIndex, 10, '无已有时取 incoming');
  assert.equal(mergeLocator(older, null)?.segmentIndex, 10, '无 incoming 时保留已有');

  // 非法输入 → null（调用方回退旧字段，不拒绝整次保存）
  assert.equal(sanitizeLocator(null, 'book1', now), null);
  assert.equal(sanitizeLocator({ segmentIndex: -1 }, 'book1', now), null, '负 segmentIndex 非法');
  assert.equal(sanitizeLocator({ segmentIndex: 'abc' }, 'book1', now), null);
  // 未来时间钳制：时钟错乱设备不能永久压制其他设备
  const future = sanitizeLocator(
    { segmentIndex: 5, updatedAt: '2030-01-01T00:00:00.000Z' },
    'book1',
    now
  );
  assert.ok(future && Date.parse(future.updatedAt) <= now.getTime() + 60_000, '未来时间应钳制到 now+60s 内');
  // progression 钳制
  assert.equal(sanitizeLocator({ segmentIndex: 1, progression: 7 }, 'book1', now)?.progression, 1);
  assert.equal(progressionFromSegment(0, 100), 0.01);
  assert.equal(progressionFromSegment(99, 100), 1);
  assert.equal(progressionFromSegment(500, 100), 1, '越界钳制');

  // 旧字段推导兜底
  const legacy = locatorFromLegacy({ bookId: 'book1', lastReadSegmentIndex: 42, progress: 30, updatedAt: '2026-11-29T00:00:00.000Z' });
  assert.equal(legacy?.segmentIndex, 42);
  assert.equal(legacy?.progression, 0.3);
  assert.equal(locatorFromLegacy({ bookId: 'book1', progress: 30 }), null, '只有百分比无法定位 segment');

  // 前端恢复：Locator 优先于旧字段
  assert.equal(
    resolveResumeSegmentIndex({ locator: newer!, lastReadSegmentIndex: 3 }, 100),
    20,
    '恢复位置 Locator 优先'
  );
  assert.equal(resolveResumeSegmentIndex({ lastReadSegmentIndex: 7 }, 100), 7, '无 Locator 走旧字段');
  assert.equal(resolveResumeSegmentIndex({ lastReadSegmentIndex: 700 }, 100), 99, '越界钳制到末段');
  assert.equal(resolveResumeSegmentIndex(null, 100), undefined);
  console.log('✓ Locator LWW / 清洗 / 恢复优先');

  /* ---- 2) 离线 segments 合并（队列纯逻辑） ---- */
  assert.equal(chunkKey('book1', 40), 'book1@40');
  const merged = mergeSegments([seg(0), seg(1), seg(2)], [seg(2), seg(3), seg(4)]);
  assert.deepEqual(merged.map((s) => s.index), [0, 1, 2, 3, 4], '合并去重排序');
  const capped = mergeSegments([], Array.from({ length: 10 }, (_, i) => seg(i)), 5);
  assert.equal(capped.length, 5, '单书缓存上限截断');
  assert.deepEqual(mergeSegments([], []), []);
  console.log('✓ 离线 segments 合并/截断');

  /* ---- 3) 陪练正确率分档（服务端 + 前端同口径） ---- */
  assert.equal(recentAccuracy([true, true]).accuracy, null, '样本不足走默认档');
  assert.equal(recentAccuracy(Array(20).fill(true)).accuracy, 1);
  // 只取最近 20 条：前面全错、后面 20 全对 → 1.0
  assert.equal(recentAccuracy([...Array(10).fill(false), ...Array(20).fill(true)]).accuracy, 1);
  assert.equal(tierForAccuracy(0.5), 'support');
  assert.equal(tierForAccuracy(0.6), 'steady');
  assert.equal(tierForAccuracy(0.85), 'steady');
  assert.equal(tierForAccuracy(0.9), 'challenge');
  assert.equal(tierForAccuracy(null), 'steady');

  const support = adaptiveTutorParams([false, false, true, false, false, true]);
  assert.equal(support.tier, 'support');
  assert.equal(support.speechRate, 0.85, '低正确率放慢');
  assert.equal(support.vocabLevel, 1);
  assert.ok(support.waitMs > adaptiveTutorParams(Array(20).fill(true)).waitMs, '低正确率等待更久');
  const challenge = adaptiveTutorParams(Array(20).fill(true));
  assert.equal(challenge.tier, 'challenge');
  assert.equal(challenge.speechRate, 1.15);
  assert.equal(challenge.cefr, 'B2');
  // 手动设置覆盖自适应
  const overridden = adaptiveTutorParams(Array(20).fill(true), { speechRate: 0.85, level: 'beginner' });
  assert.equal(overridden.speechRate, 0.85, '手动语速覆盖');
  assert.equal(overridden.vocabLevel, 1, '手动熟练度覆盖用词档');
  assert.equal(overridden.cefr, 'A2');
  // 前端镜像同口径
  assert.equal(feRecentAccuracy(Array(20).fill(true)).accuracy, 1);
  const feParams = adaptiveParamsFromResults([false, false, true, false, false, true]);
  assert.equal(feParams.tier, 'support');
  assert.equal(feParams.speed, 'slow');
  assert.equal(feParams.level, 'beginner');
  assert.equal(feParams.silenceMs, 2000, '前端静默等待与既有分级同尺');
  // CEFR 标签匹配：无标签走默认中性分
  assert.equal(cefrRank('B1'), 3);
  assert.equal(cefrRank('x'), 0);
  assert.equal(questionMatchScore(undefined, 'B1'), 0.5, '无标签默认档');
  assert.equal(questionMatchScore('B1', 'B1'), 1);
  assert.ok(questionMatchScore('C2', 'A1') < questionMatchScore('A2', 'A1'));
  console.log('✓ 陪练正确率分档 / 手动覆盖 / CEFR 匹配');

  /* ---- 4) TTS 时间区间估算 ---- */
  assert.deepEqual(estimateSegmentTimings([]), []);
  assert.deepEqual(estimateSegmentTimings([{ id: 'a', text: '   ' }]), [], '空文本不产生区间');
  const timings = estimateSegmentTimings(
    [
      { id: 's1', text: '第一句话。' },
      { id: 's2', text: '第二句稍微长一点点的内容在这里。' },
      { id: 's3', text: '第三句。' },
    ],
    { lang: 'zh', durationSec: 9 }
  );
  assert.equal(timings.length, 3);
  assert.equal(timings[0].startSec, 0);
  assert.equal(timings[2].endSec, 9, '区间总和对齐真实总时长');
  assert.ok(timings.every((t) => t.estimated === true), '一律标注 estimated');
  assert.ok(timings[1].endSec - timings[1].startSec > timings[0].endSec - timings[0].startSec, '长句区间更长');
  assert.ok(timings[0].endSec <= timings[1].startSec && timings[1].endSec <= timings[2].startSec, '区间不重叠递增');
  assert.equal(activeSegmentAt(timings, 0.1), 's1');
  assert.equal(activeSegmentAt(timings, timings[1].startSec + 0.01), 's2');
  assert.equal(activeSegmentAt(timings, 100), null, '播完后不高亮');
  // 无总时长时按语速估算，每段至少 0.4s
  const est = estimateSegmentTimings([{ id: 'x', text: '你好。' }], { lang: 'zh' });
  assert.ok(est[0].endSec >= 0.4);
  assert.ok(speakableLength('你好，世界。') > speakableLength('你好'));
  console.log('✓ TTS 时间区间估算 / 当前段定位');

  console.log('\nRound 2B P1 全部断言通过');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
