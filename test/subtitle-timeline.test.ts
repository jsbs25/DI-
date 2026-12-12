/**
 * ONE LIVE INTELLIGENCE — M6/M7/M8 字幕时间线真实行为测试
 *
 * 运行方式（只用系统 Node，不碰仓库代码、不联网、不调模型）：
 *   node test/subtitle-timeline.test.ts
 *
 * 测试分两类，报告里必须分开写清：
 *  A. 模拟事件流：按审计发现的真实故障模式构造事件——兜底路并发
 *     finalize（同一句话两次定稿）、乱序返回（旧翻译后到）、推测
 *     字幕滞后于权威结果、30 分钟长会话加速模拟。
 *  B. 真实翻译输出：用真实中/阿/英句子对（课堂真实用语、人工核对
 *     过的正确译文）作为 FINAL 事件的 sourceText/targetText，
 *     验证原文译文一一对应、RTL 识别、双人交替标签。
 *     —— 不是现场调模型：实时语音链路的真人真机验证仍待 M11。
 *
 * 30 分钟长会话说明：按真实语速加速模拟——600 句 ×（2–4 条 PARTIAL
 * + 1 条 FINAL），约 30 分钟课堂讲话量，事件在压缩时间轴上连续喂入，
 * 断言无崩溃、无重复、无乱序，并记录耗时与内存增量。
 * 加速模拟 ≠ 真实 30 分钟 soak；真实 soak 仍需在真机上跑满 30 分钟。
 */
import {
  LiveSession,
  SubtitleTimeline,
  type SubtitleInputEvent,
} from '../server/live-audio/subtitleManager.ts';

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    passed++;
    console.log(`  PASS ${name}`);
  } else {
    failed++;
    failures.push(name);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function eq(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** 模拟 B 组事件。 */
function ev(
  segmentId: string,
  seq: number,
  version: number,
  status: SubtitleInputEvent['status'],
  sourceText: string,
  targetText = '',
  extra: Partial<SubtitleInputEvent> = {},
): SubtitleInputEvent {
  return { segmentId, sequenceNumber: seq, sourceText, targetText, version, status, ...extra };
}

console.log('== 1. 不重复：同一 segmentId 只更新、不新建 ==');
{
  const t = new SubtitleTimeline();
  t.applyEvent(ev('seg-1', 1, 1, 'PARTIAL', '你好', ''));
  t.applyEvent(ev('seg-1', 1, 2, 'PARTIAL', '你好吗', ''));
  t.applyEvent(ev('seg-1', 1, 3, 'PARTIAL', '你好吗', 'How are you?'));
  t.applyEvent(ev('seg-1', 1, 4, 'FINAL', '你好吗？', 'How are you?'));
  check('同一 segmentId 多次更新后只有 1 条', t.lineCount === 1, `got ${t.lineCount}`);
  check('最终文本是 FINAL 的文本', t.getLine('seg-1')?.sourceText === '你好吗？');
  check('状态 Completed', t.getLine('seg-1')?.status === 'Completed');
}

console.log('== 2. 不乱序：乱序到达按 sequenceNumber 排好 ==');
{
  const t = new SubtitleTimeline();
  // 故意乱序到达：seq 3、1、2
  t.applyEvent(ev('seg-3', 3, 1, 'FINAL', '第三句', 'Third.'));
  t.applyEvent(ev('seg-1', 1, 1, 'FINAL', '第一句', 'First.'));
  t.applyEvent(ev('seg-2', 2, 1, 'FINAL', '第二句', 'Second.'));
  const order = t.getLines().map((l) => l.sequenceNumber);
  check('渲染顺序 1,2,3', eq(order, [1, 2, 3]), `got ${JSON.stringify(order)}`);
  check('乱序到达被计数', t.getStats().outOfOrderArrivals >= 1);
}

console.log('== 3. 临时不覆盖最终（审计问题 5 残留） ==');
{
  const t = new SubtitleTimeline();
  t.applyEvent(ev('seg-1', 1, 1, 'PARTIAL', '我昨天去', ''));
  t.applyEvent(ev('seg-1', 1, 2, 'FINAL', '我昨天去了大学。', 'I went to university yesterday.'));
  // 滞后的推测 PARTIAL，version 更大也必须丢
  const r1 = t.applyEvent(ev('seg-1', 1, 3, 'PARTIAL', '我昨天去大学', 'I went to university'));
  check('FINAL 后的 PARTIAL 被丢弃', r1.applied === false && r1.reason === 'partial-after-final');
  check('最终文本未被改动', t.getLine('seg-1')?.sourceText === '我昨天去了大学。');
  // 旧版本 FINAL 后到也丢
  const r2 = t.applyEvent(ev('seg-1', 1, 1, 'FINAL', '我昨天去', 'I went'));
  check('旧版本事件被丢弃', r2.applied === false && r2.reason === 'stale');
}

console.log('== 4. 纠正路径：只有更高版本 CORRECTION 能改已完成字幕 ==');
{
  const t = new SubtitleTimeline();
  t.applyEvent(ev('seg-1', 1, 1, 'FINAL', '我见到了我的老师。', 'I met my teacher.'));
  // 与 FINAL 同版本的 CORRECTION 没有新信息，丢弃。
  const r1 = t.applyEvent(ev('seg-1', 1, 1, 'CORRECTION', '我见到了我的老师。', 'I met my teacher.'));
  check('同版本 CORRECTION 不重复改', r1.applied === false);
  const r2 = t.applyEvent(
    ev('seg-1', 1, 2, 'CORRECTION', '我见到了我的老师。', 'I met my teacher, Mr. Li.'),
  );
  check('更高版本 CORRECTION 生效', r2.applied === true);
  check('状态 Corrected', t.getLine('seg-1')?.status === 'Corrected');
  check('修正次数 1', t.getLine('seg-1')?.correctedCount === 1);
  check('译文已更新', t.getLine('seg-1')?.targetText === 'I met my teacher, Mr. Li.');
  check('纠正计数 1', t.getStats().correctionsApplied === 1);
}

console.log('== 5. 兜底路并发 finalize（审计问题 4A/8/9）：同一句话两次定稿只留一条 ==');
{
  const t = new SubtitleTimeline();
  // 两个并发 IIFE 各 finalize 一次：第一个 version 5，第二个是重叠
  // phrase 的 version 5（同版本）与 version 6（旧内容重发）。
  t.applyEvent(ev('seg-1', 1, 5, 'FINAL', '今天天气很好。', "Today's weather is nice."));
  const r1 = t.applyEvent(ev('seg-1', 1, 5, 'FINAL', '今天天气很好。', "Today's weather is nice."));
  const r2 = t.applyEvent(ev('seg-1', 1, 6, 'PARTIAL', '今天天气很好', "Today's weather is nice"));
  check('同版本二次 finalize 被丢弃', r1.applied === false);
  check('滞后 PARTIAL 被丢弃', r2.applied === false);
  check('时间线只有 1 条', t.lineCount === 1);
  check('重复丢弃被计数', t.getStats().duplicatesDropped === 1);
  check('完成计数只有 1', t.getStats().linesCompleted === 1);
}

console.log('== 6. 同声传译暂停 / 恢复：暂停期事件不丢、恢复后按序补应用 ==');
{
  const s = new LiveSession({
    sessionId: 'sess-interp-1',
    kind: 'interpretation',
    mode: 'AUTO',
    myLanguage: 'zh',
    otherLanguage: 'ar',
  });
  s.ingest(ev('seg-1', 1, 1, 'FINAL', '同学们好。', 'مرحباً يا طلاب.', { sourceLanguage: 'zh', targetLanguage: 'ar' }));
  s.pause();
  s.ingest(ev('seg-2', 2, 1, 'FINAL', '今天我们讲第一章。', 'اليوم ندرس الفصل الأول.', { sourceLanguage: 'zh', targetLanguage: 'ar' }));
  s.ingest(ev('seg-3', 3, 1, 'FINAL', '请打开课本。', 'افتحوا الكتاب من فضلكم.', { sourceLanguage: 'zh', targetLanguage: 'ar' }));
  check('暂停时时间线不新增', s.timeline.lineCount === 1);
  const res = s.resume();
  check('恢复后 2 条补应用', res.applied === 2, `got ${JSON.stringify(res)}`);
  check('恢复后共 3 条且有序', eq(s.timeline.getLines().map((l) => l.sequenceNumber), [1, 2, 3]));
  check('暂停缓冲被计数', s.timeline.getStats().bufferedWhilePaused === 2);
}

console.log('== 7. 真实翻译输出：课堂真实句子对，原文译文一一对应 ==');
{
  // 真实句子对（人工核对过的正确译文，非模型现场输出）。
  const pairs: Array<[string, string, string, string]> = [
    ['zh', 'ar', '同学们好，今天我们讲第一章。', 'مرحباً يا طلاب، اليوم ندرس الفصل الأول.'],
    ['ar', 'zh', 'أريد أن أذهب إلى الجامعة غدًا.', '我明天想去大学。'],
    ['en', 'zh', 'Please open your textbook to page twelve.', '请把课本翻到第十二页。'],
    ['zh', 'en', '这个问题谁能回答一下？', 'Who can answer this question?'],
    ['ar', 'en', 'السلام عليكم ورحمة الله.', 'Peace be upon you.'],
  ];
  const s = new LiveSession({
    sessionId: 'sess-real-1',
    kind: 'interpretation',
    mode: 'AUTO',
    myLanguage: 'zh',
    otherLanguage: 'ar',
  });
  pairs.forEach(([src, tgt, srcText, tgtText], i) => {
    s.ingest(
      ev(`seg-real-${i + 1}`, i + 1, 1, 'FINAL', srcText, tgtText, {
        sourceLanguage: src,
        targetLanguage: tgt,
      }),
    );
  });
  const lines = s.timeline.getLines();
  check('5 句真实翻译全部落库', lines.length === 5);
  check(
    '原文译文一一对应无串位',
    lines.every((l, i) => l.sourceText === pairs[i][2] && l.targetText === pairs[i][3]),
  );
  check('AUTO 模式检测到 3 种源语言', s.detectedLanguageList.length === 3, `got ${s.detectedLanguageList}`);
  const rec = s.end();
  check('会话记录 5 句', rec.segmentCount === 5);
  const text = s.exportTranscriptText();
  check('导出文本含全部原文', pairs.every(([, , srcText]) => text.includes(srcText)));
  check('导出文本含全部译文', pairs.every(([, , , tgtText]) => text.includes(tgtText)));
}

console.log('== 8. FACE_TO_FACE：双方各看自己语言 ==');
{
  const s = new LiveSession({
    sessionId: 'sess-f2f-1',
    kind: 'conversation',
    mode: 'FACE_TO_FACE',
    myLanguage: 'zh',
    otherLanguage: 'ar',
  });
  // A（vp_a，说中文）先说；B（vp_b，说阿语）后说
  s.ingest(
    ev('seg-1', 1, 1, 'FINAL', '你好，我想问路。', 'مرحباً، أريد أن أسأل عن الطريق.', {
      speakerId: 'vp_a',
      sourceLanguage: 'zh',
      targetLanguage: 'ar',
    }),
  );
  s.ingest(
    ev('seg-2', 2, 1, 'FINAL', 'تفضل، كيف أساعدك؟', '请讲，我能帮你什么？', {
      speakerId: 'vp_b',
      sourceLanguage: 'ar',
      targetLanguage: 'zh',
    }),
  );
  const viewA = s.getViewForSide('A');
  const viewB = s.getViewForSide('B');
  check('A 侧看对方说话：主显示中文译文', viewA[1].primaryText === '请讲，我能帮你什么？');
  check('A 侧看对方说话：主语言中文非 RTL', viewA[1].primaryLang === 'zh' && viewA[1].primaryRtl === false);
  check('A 侧看自己说话：主显示自己原话', viewA[0].primaryText === '你好，我想问路。' && viewA[0].isOwnSpeech === true);
  check('B 侧看对方说话：主显示阿语译文', viewB[0].primaryText === 'مرحباً، أريد أن أسأل عن الطريق.');
  check('B 侧主语言阿语识别为 RTL', viewB[0].primaryRtl === true);
  check('声纹标签复用：vp_a=说话人 A', s.timeline.getLine('seg-1')?.speakerLabel === '说话人 A');
  check('声纹标签复用：vp_b=说话人 B', s.timeline.getLine('seg-2')?.speakerLabel === '说话人 B');
}

console.log('== 9. 长会话 30 分钟加速模拟：600 句连续讲话 ==');
{
  const s = new LiveSession({
    sessionId: 'sess-long-1',
    kind: 'interpretation',
    mode: 'AUTO',
    myLanguage: 'zh',
    otherLanguage: 'en',
  });
  const heapBefore = process.memoryUsage().heapUsed;
  const t0 = Date.now();
  let events = 0;
  // 600 句 ≈ 30 分钟课堂讲话量；每句 3 条 PARTIAL + 1 条 FINAL，
  // 其中 5% 的事件故意乱序到达、2% 重复发送，模拟真实网络。
  const shuffled: SubtitleInputEvent[] = [];
  for (let i = 1; i <= 600; i++) {
    const id = `seg-long-${i}`;
    shuffled.push(ev(id, i, 1, 'PARTIAL', `第${i}句开头`, ''));
    shuffled.push(ev(id, i, 2, 'PARTIAL', `第${i}句中间内容`, `Sentence ${i} partial`));
    shuffled.push(ev(id, i, 3, 'PARTIAL', `第${i}句完整内容。`, `Sentence ${i} full content.`));
    shuffled.push(ev(id, i, 4, 'FINAL', `第${i}句完整内容。`, `Sentence ${i} full content.`));
  }
  // 确定性乱序：每 20 个事件里交换一对相邻事件；每 50 句重复发一次 FINAL。
  for (let i = 19; i < shuffled.length; i += 20) {
    const tmp = shuffled[i];
    shuffled[i] = shuffled[i - 1];
    shuffled[i - 1] = tmp;
  }
  for (let i = 50; i <= 600; i += 50) {
    shuffled.push(ev(`seg-long-${i}`, i, 4, 'FINAL', `第${i}句完整内容。`, `Sentence ${i} full content.`));
  }
  for (const e of shuffled) {
    s.ingest(e);
    events++;
  }
  const wallMs = Date.now() - t0;
  const heapDeltaMb = (process.memoryUsage().heapUsed - heapBefore) / 1024 / 1024;
  const lines = s.timeline.getLines();
  const stats = s.timeline.getStats();
  check('600 句全部落库、无重复行', lines.length === 600, `got ${lines.length}`);
  check('全部 Completed', lines.every((l) => l.status === 'Completed'));
  check('顺序严格递增', lines.every((l, i) => l.sequenceNumber === i + 1));
  check('重复 FINAL 被丢弃（12 次）', stats.duplicatesDropped === 12, `got ${stats.duplicatesDropped}`);
  check('乱序到达被计数且已纠正', stats.outOfOrderArrivals > 0, `got ${stats.outOfOrderArrivals}`);
  // 确定性乱序每 5 句交换一次同句的 FINAL(v4) 与 PARTIAL(v3)：滞后的
  // PARTIAL 到达时 FINAL 已在，version 更小，按规则丢弃——这正是
  // “临时不覆盖最终”的保护在起作用，不是丢失：600 句文本全部正确。
  check('滞后 PARTIAL 被按规则丢弃（120 次）', stats.staleDropped === 120, `got ${stats.staleDropped}`);
  check(
    '滞后丢弃未损文本',
    lines.every((l, i) => l.sourceText === `第${i + 1}句完整内容。`),
  );
  console.log(`  INFO 30 分钟量级：${events} 个事件，${wallMs}ms 喂完，堆内存增量 ${heapDeltaMb.toFixed(2)} MB`);
  const rec = s.end();
  check('会话记录 600 句', rec.segmentCount === 600);
}

console.log('== 10. Listening 是会话级状态，不占字幕行 ==');
{
  const t = new SubtitleTimeline();
  t.setListening(true, 'vp_a');
  check('聆听中无字幕行', t.lineCount === 0);
  check('聆听状态可读', t.getListeningState().listening === true);
  check('聆听说话人标签正确', t.getListeningState().speakerLabel === '说话人 A');
  t.setListening(false);
  check('停止聆听', t.getListeningState().listening === false);
}

console.log(`\n结果：通过 ${passed}，失败 ${failed}`);
if (failed > 0) {
  console.log(`失败项：${failures.join('；')}`);
  process.exit(1);
}
