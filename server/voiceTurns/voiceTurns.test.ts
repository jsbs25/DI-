import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VoiceTurnController,
  asyncDelegationManager,
  isBackchannelUtterance,
  pageStateEventBus,
} from './index.ts';

test('distinguishes backchannels from genuine 4-step interruptions with context truncation', () => {
  assert.equal(isBackchannelUtterance('嗯嗯'), true);
  assert.equal(isBackchannelUtterance('好的'), true);
  assert.equal(isBackchannelUtterance('uh-huh'), true);
  assert.equal(isBackchannelUtterance('等一下我想查北京天气'), false);

  const ctrl = new VoiceTurnController();
  ctrl.markAssistantSpeechStart('这是一段很长的回答内容，用来测试用户中途打断时的截断对齐逻辑。', 4000);

  // Backchannel does not interrupt
  const bc = ctrl.handleUserSpeech('嗯', Date.now() + 500);
  assert.equal(bc.kind, 'backchannel_ignore');
  assert.equal(bc.stopPlayback, false);

  // Real user interruption stops playback & aligns heard text
  const intr = ctrl.handleUserSpeech('停一下，先查天气', Date.now() + 1000);
  assert.equal(intr.kind, 'interrupt_and_truncate');
  assert.equal(intr.stopPlayback, true);
  assert.ok(intr.alignedPreviousText && intr.alignedPreviousText.endsWith('…'));
});

test('async delegation acknowledges immediately, runs in background, and blocks voice high-risk writes', async () => {
  const blocked = asyncDelegationManager.delegate({
    userId: 'u1',
    toolName: 'github_write',
    runner: async () => 'should not run',
    summarize: (s) => s,
  });
  assert.equal(blocked.status, 'requires_screen_confirm');

  const donePromise = new Promise<string>((resolve) => {
    const unsub = asyncDelegationManager.onJobDone('u1', (job) => {
      if (job.toolName === 'weather_lookup') {
        unsub();
        resolve(job.resultText || '');
      }
    });
  });

  const job = asyncDelegationManager.delegate({
    userId: 'u1',
    toolName: 'weather_lookup',
    fastAckText: '我这就后台查天气',
    runner: async () => ({ city: 'Amman', temp: 22 }),
    summarize: (r) => `${r.city} ${r.temp}°C`,
  });
  assert.equal(job.status, 'running');
  assert.equal(job.fastAckText, '我这就后台查天气');
  const summary = await donePromise;
  assert.equal(summary, 'Amman 22°C');
});

test('page state event bus isolates users and stores latest state', () => {
  pageStateEventBus.publish({ userId: 'u1', route: '/library', title: '阿拉伯语精读', activeModule: 'library' });
  pageStateEventBus.publish({ userId: 'u2', route: '/ai', title: '其他用户', activeModule: 'ai' });
  assert.equal(pageStateEventBus.getLatest('u1')?.route, '/library');
  assert.equal(pageStateEventBus.getLatest('u2')?.route, '/ai');
});
