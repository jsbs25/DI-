/**
 * ONE LIVE INTELLIGENCE — Milestone 2/3 自测（无测试框架，用 node:assert）。
 * 运行：`node_modules/.bin/tsx server/live-audio/test/audioEngine.test.ts`
 * 退出码 0 = 全部通过；任一断言失败即非 0 并打印用例名。
 */
import assert from 'node:assert/strict';
import { OneAudioEngine, Pcm16Resampler, FRAME_SAMPLES } from '../audioEngine.ts';
import { SegmentLedger } from '../asr/segmentLedger.ts';
import type { RecognitionEvent } from '../asr/types.ts';

function sine(samples: number, amplitude = 12000, freqHz = 440, rate = 16000): Int16Array {
  const out = new Int16Array(samples);
  for (let i = 0; i < samples; i++) {
    out[i] = Math.round(amplitude * Math.sin((2 * Math.PI * freqHz * i) / rate));
  }
  return out;
}

function event(partial: Partial<RecognitionEvent> & { status: RecognitionEvent['status'] }): RecognitionEvent {
  return {
    sessionId: 's1',
    segmentId: 'seg-0',
    sequenceNumber: 0,
    sourceLanguage: 'zh',
    text: '',
    timestamp: Date.now(),
    provider: 'test',
    ...partial,
  };
}

let passed = 0;
function check(name: string, fn: () => void): void {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

// --- 1. 16kHz 透传：320 采样 = 1 帧，序号从 0 起 ---
check('16k passthrough yields one 20ms frame', () => {
  const engine = new OneAudioEngine('s1');
  engine.start();
  const frames = engine.pushPcm16(sine(FRAME_SAMPLES), { timestampMs: 1000000 });
  assert.equal(frames.length, 1);
  assert.equal(frames[0].sequenceNumber, 0);
  assert.equal(frames[0].pcm.length, FRAME_SAMPLES);
  assert.equal(engine.getStats().queuedFrames, 1);
});

// --- 2. 48kHz 重采样到 16kHz ---
check('48k resamples to ~320 samples per 20ms', () => {
  const resampler = new Pcm16Resampler(48000);
  const out = resampler.process(sine(960, 12000, 440, 48000));
  assert.ok(out.length >= 315 && out.length <= 325, `got ${out.length}`);
  const engine = new OneAudioEngine('s1');
  engine.start();
  const frames = engine.pushPcm16(sine(960, 12000, 440, 48000), { sampleRate: 48000, timestampMs: 1000000 });
  assert.equal(frames.length, 1);
});

// --- 3. 不足一帧的尾巴不丢，攒够再出 ---
check('partial frame tails accumulate, not dropped', () => {
  const engine = new OneAudioEngine('s1');
  engine.start();
  assert.equal(engine.pushPcm16(sine(100), { timestampMs: 1000000 }).length, 0);
  assert.equal(engine.pushPcm16(sine(100), { timestampMs: 1000020 }).length, 0);
  assert.equal(engine.pushPcm16(sine(120), { timestampMs: 1000040 }).length, 1);
});

// --- 4. 缺口检测 ---
check('timestamp jump records a gap', () => {
  const engine = new OneAudioEngine('s1');
  engine.start();
  engine.pushPcm16(sine(FRAME_SAMPLES), { timestampMs: 1000000 });
  engine.pushPcm16(sine(FRAME_SAMPLES), { timestampMs: 1000500 });
  const stats = engine.getStats();
  assert.equal(stats.gaps, 1);
  assert.ok(stats.missingMsTotal >= 300);
});

// --- 5. 队列满丢最旧并计数（审计问题 7：不再静默丢） ---
check('queue overflow drops oldest and counts', () => {
  const engine = new OneAudioEngine('s1', { maxQueueFrames: 3 });
  engine.start();
  for (let i = 0; i < 5; i++) {
    engine.pushPcm16(sine(FRAME_SAMPLES), { timestampMs: 1000000 + i * 20 });
  }
  const stats = engine.getStats();
  assert.equal(stats.queuedFrames, 3);
  assert.ok(stats.droppedFrames >= 2);
  assert.equal(stats.droppedByReason['queue-overflow'], stats.droppedFrames);
});

// --- 6. 设备切换不断会话、不重置序号 ---
check('device switch keeps session and sequence', () => {
  const engine = new OneAudioEngine('s1');
  engine.start();
  const events: string[] = [];
  engine.on((e) => {
    if (e.type === 'device-switch') events.push(e.deviceId);
  });
  engine.pushPcm16(sine(FRAME_SAMPLES), { timestampMs: 1000000 });
  engine.switchDevice('mic-2');
  const frames = engine.pushPcm16(sine(FRAME_SAMPLES), { timestampMs: 1000020 });
  assert.deepEqual(events, ['mic-2']);
  assert.equal(frames[0].sequenceNumber, 1);
  assert.equal(engine.getStats().deviceId, 'mic-2');
});

// --- 7. 网络中断 → 恢复缓冲 → 按原序号续接 ---
check('network interruption buffers and restores in order', () => {
  const engine = new OneAudioEngine('s1');
  engine.start();
  engine.pushPcm16(sine(FRAME_SAMPLES), { timestampMs: 1000000 });
  engine.onNetworkInterrupted();
  assert.equal(engine.getState(), 'interrupted');
  for (let i = 0; i < 3; i++) {
    engine.pushPcm16(sine(FRAME_SAMPLES), { timestampMs: 1000020 + i * 20 });
  }
  assert.equal(engine.getStats().queuedFrames, 1);
  assert.equal(engine.getStats().recoveryBufferedFrames, 3);
  const restored = engine.onNetworkRestored();
  assert.equal(restored.length, 3);
  assert.deepEqual(restored.map((f) => f.sequenceNumber), [1, 2, 3]);
  assert.equal(engine.getState(), 'capturing');
});

// --- 8. 回声门：播放窗口内上行不进 ASR ---
check('playback window gates uplink frames', () => {
  const engine = new OneAudioEngine('s1');
  engine.start();
  engine.setPlaybackActive(true, 'A');
  const frames = engine.pushPcm16(sine(FRAME_SAMPLES), { timestampMs: 1000000 });
  assert.equal(frames[0].echoGated, true);
  assert.equal(engine.getStats().echoGatedFrames, 1);
  assert.equal(engine.drain().length, 0);
  engine.setPlaybackActive(false);
  assert.equal(engine.getStats().droppedByReason['echo-gate-stale'], 1);
});

// --- 9. 客户端线协议帧解析（复用 audioEngine.ts 的格式） ---
check('wire frame [channel][pcm16] parses', () => {
  const engine = new OneAudioEngine('s1');
  engine.start();
  const pcm = sine(FRAME_SAMPLES);
  const wire = new Uint8Array(1 + pcm.byteLength);
  wire[0] = 0x02;
  wire.set(new Uint8Array(pcm.buffer), 1);
  const frames = engine.pushWireFrame(wire, 1000000);
  assert.equal(frames.length, 1);
  assert.equal(frames[0].channel, 'A');
});

// --- 10. 输入状态监控 ---
check('input monitor reports silent vs speech', () => {
  const engine = new OneAudioEngine('s1');
  engine.start();
  engine.pushPcm16(new Int16Array(FRAME_SAMPLES), { timestampMs: 1000000 });
  assert.equal(engine.getStats().inputActivity, 'silent');
  engine.pushPcm16(sine(FRAME_SAMPLES), { timestampMs: 1000020 });
  assert.equal(engine.getStats().inputActivity, 'speech');
});

// --- 11. 定稿账本：FINAL 绝不被 PARTIAL 覆盖 ---
check('ledger: partial after final is rejected', () => {
  const ledger = new SegmentLedger();
  assert.equal(ledger.apply(event({ status: 'PARTIAL', sequenceNumber: 0, text: '你好' })).accepted, true);
  assert.equal(ledger.apply(event({ status: 'PARTIAL', sequenceNumber: 1, text: '你好吗' })).accepted, true);
  assert.equal(ledger.apply(event({ status: 'FINAL', sequenceNumber: 2, text: '你好吗？' })).accepted, true);
  assert.equal(ledger.getText('s1', 'seg-0'), '你好吗？');
  const late = ledger.apply(event({ status: 'PARTIAL', sequenceNumber: 3, text: '你好吗？？' }));
  assert.equal(late.accepted, false);
  assert.equal(late.reason, 'partial-after-final');
  assert.equal(ledger.getText('s1', 'seg-0'), '你好吗？');
});

// --- 12. 定稿账本：重复 FINAL 与过期 CORRECTION 拒绝，新 CORRECTION 采纳 ---
check('ledger: duplicate final rejected, newer correction accepted', () => {
  const ledger = new SegmentLedger();
  assert.equal(ledger.apply(event({ status: 'FINAL', sequenceNumber: 0, text: 'A' })).accepted, true);
  assert.equal(ledger.apply(event({ status: 'FINAL', sequenceNumber: 1, text: 'A2' })).accepted, false);
  const stale = ledger.apply(event({ status: 'CORRECTION', sequenceNumber: 0, text: 'B' }));
  assert.equal(stale.accepted, false);
  assert.equal(stale.reason, 'stale-correction');
  assert.equal(ledger.apply(event({ status: 'CORRECTION', sequenceNumber: 5, text: 'B' })).accepted, true);
  assert.equal(ledger.getText('s1', 'seg-0'), 'B');
});

console.log(`\nAll ${passed} audio engine + ledger checks passed.`);
