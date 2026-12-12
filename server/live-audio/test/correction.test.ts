/**
 * CORRECTION 补瞬时跳词自测（无测试框架，用 node:assert）。
 * 运行：`node_modules/.bin/tsx server/live-audio/test/correction.test.ts`
 * 覆盖：判定三道闸（真跳词采纳/缩水拒绝/幻觉拒绝）+ 迟到
 * CORRECTION 在 segmentManager 的路由（不打扰当前段）。
 */
import assert from 'node:assert/strict';
import { decideCorrection, trimCorrectionOverlap } from '../asr/correction.ts';
import {
  SemanticSegmentManager,
  type RecognitionEvent,
  type SegmentEvent,
} from '../segmentManager.ts';

let passed = 0;
function check(name: string, fn: () => void): void {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

// 02_en_continuous 实测：流式跳 "how are you"，离线复核全对 → 采纳。
check('en jump-word restored and adopted', () => {
  const d = decideCorrection(
    'HELLO TODAY I WANT TO GO TO THE UNIVERSITY TOMORROW TO MEET MY TEACHER AND TALK ABOUT THE MIDTERM EXAM',
    'Hello, how are you today? I want to go to the university tomorrow to meet my teacher and talk about the midterm exam.',
  );
  assert.equal(d.adopt, true, JSON.stringify(d));
  assert.match(d.text, /how are you/);
});

// 01_zh_continuous 实测：流式跳「去/见/讨论」，复核补回且字对 → 采纳。
check('zh jump-chars restored and adopted', () => {
  const d = decideCorrection(
    '你好今天怎么样 我想明天 大学我的老师一起乱阿拉伯语期中考',
    '银好,今天怎么样? 我想明天去大学,见我的老师,一起讨论阿拉伯与的其中考试。',
  );
  assert.equal(d.adopt, true, JSON.stringify(d));
  assert.match(d.text, /去大学/);
  assert.match(d.text, /讨论/);
});

// 10 双语混说实测：whisper 只认出中文半句（缩水）→ 拒绝，保留流式。
check('redecode shorter (dropped language half) rejected', () => {
  const d = decideCorrection(
    '你好你今天要去大 YES I WANT TO GO TO THE UNIVERSITY TOMORROW 好的我明天 在图书管剑 TOMORROW MORNING AT THE LIBRARY',
    '您好,您今天要去大学吗?',
  );
  assert.equal(d.adopt, false);
  assert.equal(d.reason, 'redecode-shorter');
});

// 09 丢从句实测：流式只剩前半句，复核找回整句（流式是复核近子集）
// → 采纳（时长预期闸不误拦）。
check('dropped clause restored via containment + duration gate', () => {
  const d = decideCorrection(
    '请把这本书放在书架',
    '请把这本书放在书架上 明天早上 我的一起去将是上课。',
    undefined,
    { durationSec: 5.1, language: 'zh' },
  );
  assert.equal(d.adopt, true, JSON.stringify(d));
});

// 噪声幻觉：复核文本与流式 FINAL 不是同一句话 → 拒绝。
check('hallucinated redecode rejected by similarity gate', () => {
  const d = decideCorrection('请把这本书放在书架', '今天天气晴朗我们去公园玩耍吧朋友们');
  assert.equal(d.adopt, false);
  assert.equal(d.reason, 'low-similarity');
});

// 复核膨胀补写 → 拒绝。
check('inflated redecode rejected', () => {
  const d = decideCorrection(
    '你好今天怎么样',
    '你好今天怎么样我想明天去大学见我的老师一起讨论阿拉伯语的期中考试还要去图书馆看书',
  );
  assert.equal(d.adopt, false);
  assert.equal(d.reason, 'redecode-longer');
});

// 01 实测重叠：seg0 复核尾巴「我想明天」= seg1 开头 → 剪掉。
check('overlap with next final trimmed', () => {
  assert.equal(
    trimCorrectionOverlap('你好,今天怎么样? 我想明天。', null, '我想明天'),
    '你好,今天怎么样?',
  );
  assert.equal(trimCorrectionOverlap('你好今天怎么样', null, '我想明天去大学'), '你好今天怎么样');
});

check('empty / identical redecode rejected', () => {
  assert.equal(decideCorrection('你好', '').reason, 'empty-redecode');
  assert.equal(decideCorrection('Hello today', 'hello, today!').reason, 'identical');
});

// --- 迟到 CORRECTION 路由：旧段已定稿、新段进行中 ---
function ev(partial: Partial<RecognitionEvent>): RecognitionEvent {
  return {
    sessionId: 's1',
    segmentId: 'seg-0',
    sequenceNumber: 0,
    sourceLanguage: 'en',
    text: '',
    timestamp: Date.now(),
    status: 'PARTIAL',
    ...partial,
  };
}

check('late correction revises finalized segment, current untouched', () => {
  const events: SegmentEvent[] = [];
  const mgr = new SemanticSegmentManager('s1', {
    onSegmentEvent: (e) => events.push(e),
  });
  mgr.handleRecognition(ev({ segmentId: 'seg-0', sequenceNumber: 1, text: 'HELLO TODAY', status: 'FINAL' }));
  mgr.forceFinalize('session-end');
  mgr.handleRecognition(ev({ segmentId: 'seg-1', sequenceNumber: 2, text: 'NEXT SENTENCE', status: 'PARTIAL' }));
  const before = events.length;
  mgr.handleRecognition(
    ev({ segmentId: 'seg-0', sequenceNumber: 3, text: 'Hello, how are you today?', status: 'CORRECTION' }),
  );
  const correction = events.slice(before).find((e) => e.reason === 'correction');
  assert.ok(correction, 'correction event emitted');
  assert.equal(correction.segmentId, 'seg-0');
  assert.equal(correction.level, 3);
  assert.equal(correction.corrected, true);
  assert.match(correction.text, /how are you/);
  // 当前段仍是 seg-1，未被误定稿。
  assert.equal(mgr.getCurrentSegment()?.segmentId, 'seg-1');
  assert.equal(mgr.getCurrentSegment()?.emittedLevel, 1);
});

check('correction for unknown segment dropped, no new segment opened', () => {
  const events: SegmentEvent[] = [];
  const mgr = new SemanticSegmentManager('s1', {
    onSegmentEvent: (e) => events.push(e),
  });
  mgr.handleRecognition(
    ev({ segmentId: 'seg-99', sequenceNumber: 1, text: 'ghost correction', status: 'CORRECTION' }),
  );
  assert.equal(events.length, 0);
  assert.equal(mgr.getCurrentSegment(), null);
});

check('stale correction (seq not greater) dropped', () => {
  const events: SegmentEvent[] = [];
  const mgr = new SemanticSegmentManager('s1', {
    onSegmentEvent: (e) => events.push(e),
  });
  mgr.handleRecognition(ev({ segmentId: 'seg-0', sequenceNumber: 5, text: 'HELLO TODAY', status: 'FINAL' }));
  mgr.forceFinalize('session-end');
  const before = events.length;
  mgr.handleRecognition(
    ev({ segmentId: 'seg-0', sequenceNumber: 5, text: 'Hello, how are you today?', status: 'CORRECTION' }),
  );
  assert.equal(events.length, before);
});

console.log(`\n${passed} checks passed`);
