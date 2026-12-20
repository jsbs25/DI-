import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LIVE_ACTIVITY_DETECTION,
  resolveFallbackTranslationFlushDelay,
  resolveLiveActivityDetection,
  resolveLiveInputLanguageHints,
} from '../liveVadConfig.ts';
import {
  BIN_V2_HEADER_BYTES,
  BIN_V2_UP_A,
  BIN_V2_UP_AUTO,
  BIN_V2_UP_B,
  parseV2AudioFrame,
} from '../v2/types.ts';

test('live translation keeps sensitive onset detection and a balanced default pause window', () => {
  assert.equal(LIVE_ACTIVITY_DETECTION.disabled, false);
  assert.equal(LIVE_ACTIVITY_DETECTION.prefixPaddingMs, 120);
  assert.ok(
    LIVE_ACTIVITY_DETECTION.silenceDurationMs >= 500 &&
      LIVE_ACTIVITY_DETECTION.silenceDurationMs <= 800,
    'the default silence window should remain within the 500–800ms responsive range',
  );
});

test('ASR hints include both languages that may be spoken into the bidirectional microphone', () => {
  assert.deepEqual(resolveLiveInputLanguageHints('ar', 'zh'), ['ar', 'zh-Hans']);
  assert.deepEqual(resolveLiveInputLanguageHints('zh', 'ar'), ['zh-Hans', 'ar']);
  assert.deepEqual(resolveLiveInputLanguageHints('en-US', 'ar'), ['en-US', 'ar']);
  assert.deepEqual(resolveLiveInputLanguageHints('zh-CN', 'en'), ['zh-Hans', 'en']);
  assert.deepEqual(resolveLiveInputLanguageHints('zh-TW', 'en'), ['zh-Hant', 'en']);
  assert.deepEqual(resolveLiveInputLanguageHints('auto', 'ar'), []);
  assert.deepEqual(resolveLiveInputLanguageHints('ar', 'auto'), []);
  assert.deepEqual(resolveLiveInputLanguageHints('und', 'en'), []);
  assert.deepEqual(resolveLiveInputLanguageHints('', ''), []);
  assert.deepEqual(resolveLiveInputLanguageHints('not_a_language', 'auto'), []);
});

test('both translation directions share the most pause-tolerant VAD window for their language pair', () => {
  assert.equal(resolveLiveActivityDetection('ar', 'zh').silenceDurationMs, 800);
  assert.equal(resolveLiveActivityDetection('zh', 'ar').silenceDurationMs, 800);
  assert.equal(resolveLiveActivityDetection('ar-JO', 'zh-CN').silenceDurationMs, 800);
  assert.equal(resolveLiveActivityDetection('zh', 'zh').silenceDurationMs, 600);
  assert.equal(resolveLiveActivityDetection('en', 'zh').silenceDurationMs, 700);
  assert.equal(resolveLiveActivityDetection('en', 'en').silenceDurationMs, 700);
  assert.equal(resolveLiveActivityDetection('auto', 'ar').silenceDurationMs, 800);
  assert.equal(resolveLiveActivityDetection('auto', 'auto').silenceDurationMs, 750);
  assert.equal(resolveLiveActivityDetection('ar', 'zh').prefixPaddingMs, 120);
  assert.equal(resolveLiveActivityDetection('ar', 'zh').endSpeechSensitivity, 'low');
  assert.equal(resolveLiveActivityDetection('zh', 'ar').endSpeechSensitivity, 'low');
});

test('fallback ASR debounce joins natural pauses but flushes completed sentences sooner', () => {
  assert.equal(resolveFallbackTranslationFlushDelay('ar', 'ثم نذهب إلى الجامعة'), 1050);
  assert.equal(resolveFallbackTranslationFlushDelay('en', 'and then we go to school'), 800);
  assert.equal(resolveFallbackTranslationFlushDelay('zh', '然后我们去学校'), 700);
  assert.equal(resolveFallbackTranslationFlushDelay('ar', 'وصلنا إلى الجامعة؟'), 500);
  assert.equal(resolveFallbackTranslationFlushDelay('en', 'We are ready.'), 500);
});

test('V2 sequenced audio frames decode their 8-byte header and preserve the PCM payload', () => {
  for (const [tag, channel] of [
    [BIN_V2_UP_AUTO, 'AUTO'],
    [BIN_V2_UP_A, 'A'],
    [BIN_V2_UP_B, 'B'],
  ] as const) {
    const pcm = Buffer.alloc(640);
    for (let i = 0; i < pcm.length; i++) pcm[i] = i & 0xff;
    const frame = Buffer.alloc(BIN_V2_HEADER_BYTES + pcm.length);
    frame[0] = tag;
    frame[1] = 3;
    frame.writeUInt32LE(42, 2);
    frame.writeUInt16LE(16384, 6);
    pcm.copy(frame, BIN_V2_HEADER_BYTES);

    const decoded = parseV2AudioFrame(frame);
    assert.ok(decoded);
    assert.equal(decoded.header.channel, channel);
    assert.equal(decoded.header.flags, 3);
    assert.equal(decoded.header.seq, 42);
    assert.ok(Math.abs(decoded.header.rms - 16384 / 32767) < 0.000001);
    assert.deepEqual(decoded.pcm, pcm);
  }
});

test('V2 audio decoder rejects short and unknown frames instead of forwarding header bytes as speech', () => {
  assert.equal(parseV2AudioFrame(Buffer.alloc(BIN_V2_HEADER_BYTES + 1)), null);
  const unknown = Buffer.alloc(BIN_V2_HEADER_BYTES + 640);
  unknown[0] = 0x7f;
  assert.equal(parseV2AudioFrame(unknown), null);
});
