import assert from 'node:assert/strict';
import test from 'node:test';
import { SimultaneousPreviewScheduler } from './simultaneousPreviewScheduler.ts';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('emits multiple live translations WHILE speaker is continuously talking (zero self-abort starvation)', async () => {
  const emitted: Array<{ sourceText: string; translatedText: string; atMs: number }> = [];
  const startedInputs: Array<{ text: string; previousTranslation: string }> = [];
  const start = Date.now();

  const scheduler = new SimultaneousPreviewScheduler({
    initialDebounceMs: 25,
    minIntervalMs: 80,
    execute: async (ctx) => {
      startedInputs.push({ text: ctx.text, previousTranslation: ctx.previousTranslation });
      // Simulate a fast streaming MT pass (~50ms first token, ~90ms complete)
      await sleep(45);
      if (ctx.shouldAbort()) return;
      ctx.onPartial(`TR(${ctx.text.slice(0, Math.ceil(ctx.text.length / 2))})`, 45);
      await sleep(45);
      if (ctx.shouldAbort()) return;
      ctx.onPartial(`TR(${ctx.text})`, 90);
    },
    onEmit: (payload) => {
      emitted.push({
        sourceText: payload.sourceText,
        translatedText: payload.translatedText,
        atMs: Date.now() - start,
      });
    },
  });

  // Simulate continuous speech: new words arrive every 55ms for ~550ms without pausing!
  const phrases = [
    '今天',
    '今天我想',
    '今天我想跟你',
    '今天我想跟你聊一下',
    '今天我想跟你聊一下关于',
    '今天我想跟你聊一下关于我们',
    '今天我想跟你聊一下关于我们实时翻译',
    '今天我想跟你聊一下关于我们实时翻译引擎',
    '今天我想跟你聊一下关于我们实时翻译引擎的架构',
  ];

  let emissionsBeforeSpeechEnded = 0;
  for (let i = 0; i < phrases.length; i++) {
    scheduler.push(phrases[i], 'zh');
    await sleep(55);
    if (i === phrases.length - 1) {
      emissionsBeforeSpeechEnded = emitted.length;
    }
  }

  // CRITICAL ASSERTION: Live translations MUST already be streaming on screen BEFORE speaker stops!
  assert.ok(
    emissionsBeforeSpeechEnded >= 2,
    `Expected >= 2 live translations while still speaking, got ${emissionsBeforeSpeechEnded}`,
  );

  // Wait for trailing catch-up pass to complete after speaker finishes
  await sleep(260);
  scheduler.dispose();

  const last = emitted[emitted.length - 1];
  assert.ok(last, 'Expected final trailing translation emission');
  assert.equal(last.sourceText, phrases[phrases.length - 1]);
  assert.equal(last.translatedText, `TR(${phrases[phrases.length - 1]})`);

  // Verify subsequent passes receive previousTranslation as stability anchor
  assert.ok(startedInputs.length >= 2, `Expected >= 2 translation passes, got ${startedInputs.length}`);
  assert.equal(startedInputs[0].previousTranslation, '');
  assert.ok(
    startedInputs[startedInputs.length - 1].previousTranslation.startsWith('TR('),
    'Subsequent passes should carry previousTranslation for prefix stability',
  );
});

test('preempts a stalled stream so subtitles never freeze', async () => {
  const emitted: string[] = [];
  let attempt = 0;
  let fakeNow = 10_000;

  const scheduler = new SimultaneousPreviewScheduler({
    initialDebounceMs: 10,
    minIntervalMs: 40,
    stallTimeoutMs: 450,
    now: () => fakeNow,
    execute: async (ctx) => {
      attempt += 1;
      if (attempt === 1) {
        // First stream hangs and never emits a token
        await sleep(300);
        if (ctx.shouldAbort()) return;
        ctx.onPartial('STALE_SHOULD_NOT_EMIT', 300);
        return;
      }
      await sleep(20);
      if (ctx.shouldAbort()) return;
      ctx.onPartial(`RECOVERED:${ctx.text}`, 20);
    },
    onEmit: (p) => emitted.push(p.translatedText),
  });

  scheduler.push('hello world', 'en');
  await sleep(40);
  assert.equal(attempt, 1);

  // Advance clock past stallTimeoutMs and push new words -> must preempt stalled pass 1
  fakeNow += 600;
  scheduler.push('hello world how are you', 'en');
  await sleep(80);
  scheduler.dispose();

  assert.equal(attempt, 2);
  assert.ok(emitted.includes('RECOVERED:hello world how are you'));
  assert.ok(!emitted.includes('STALE_SHOULD_NOT_EMIT'));
});

test('reset immediately aborts in-flight preview on authoritative Gemini Live takeover', async () => {
  const emitted: string[] = [];
  let sawAbort = false;

  const scheduler = new SimultaneousPreviewScheduler({
    initialDebounceMs: 10,
    minIntervalMs: 50,
    execute: async (ctx) => {
      await sleep(60);
      if (ctx.shouldAbort()) {
        sawAbort = true;
        return;
      }
      ctx.onPartial('SHOULD_NOT_EMIT_AFTER_TAKEOVER', 60);
    },
    onEmit: (p) => emitted.push(p.translatedText),
  });

  scheduler.push('你好世界', 'zh');
  await sleep(25);
  // Authoritative S2S output arrived -> reset scheduler
  scheduler.reset();
  await sleep(80);
  scheduler.dispose();

  assert.equal(sawAbort, true);
  assert.equal(emitted.length, 0);
});

test('ignores lagging shorter prefix from a slower secondary ASR track', async () => {
  const seenSources: string[] = [];

  const scheduler = new SimultaneousPreviewScheduler({
    initialDebounceMs: 15,
    minIntervalMs: 40,
    execute: async (ctx) => {
      seenSources.push(ctx.text);
      await sleep(15);
      if (ctx.shouldAbort()) return;
      ctx.onPartial(`TR:${ctx.text}`, 15);
    },
    onEmit: () => {},
  });

  scheduler.push('今天天气非常不错', 'zh');
  // Lagging shorter prefix arrives immediately after -> must be ignored
  scheduler.push('今天天气', 'zh');
  await sleep(80);
  scheduler.dispose();

  assert.deepEqual(seenSources, ['今天天气非常不错']);
});
