import { compileTaskContract, isNonWeChatMessageTarget } from './jarvisTaskContract.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  attachJarvisDesktopRelayWs,
  clearEphemeralDesktopFrame,
  execDesktopRelayAction,
  getFreshDesktopFrame,
  getIsolatedBridgeUserId,
  isVerifiedBridgeToken,
  onDesktopHumanTakeover,
  registerIssuedBridgeToken,
} from './jarvisDesktopRelay.ts';

class MockWss extends EventEmitter {}
class MockWs extends EventEmitter {
  readyState = 1;
  sent: string[] = [];
  send(data: string) { this.sent.push(String(data)); }
  close() { this.readyState = 3; this.emit('close'); }
  terminate() { this.readyState = 3; this.emit('close'); }
}

test('P0-1 & Upgrades A/B: relay accepts >16KB screenshot exec_result, ephemeral frame stream, and human_takeover', async () => {
  const wss = new MockWss();
  attachJarvisDesktopRelayWs(wss as any);

  const token = 'test_verified_bridge_token_1234567890';
  const ws = new MockWs();
  wss.emit('connection', ws, {
    url: '/ws/jarvis-desktop',
    headers: { authorization: `Bearer ${token}` },
  });

  // 1) Header-based WS auth registers active connection; forged tokens are rejected
  assert.equal(isVerifiedBridgeToken(token), true);
  assert.equal(isVerifiedBridgeToken('forged_random_token_123456'), false);

  // 2) Tenant isolation: distinct paired tokens get distinct isolated userIds (never shared 'bridge_paired')
  const tokenB = 'another_verified_bridge_token_987654';
  registerIssuedBridgeToken(tokenB);
  assert.equal(isVerifiedBridgeToken(tokenB), true);
  assert.notEqual(getIsolatedBridgeUserId(token), getIsolatedBridgeUserId(tokenB));
  assert.notEqual(getIsolatedBridgeUserId(token), 'bridge_paired');

  // 3) >16KB exec_result (120KB screenshot payload) is NOT dropped
  const bigScreenshot = 'A'.repeat(120_000);
  const execPromise = execDesktopRelayAction([token], 'observe_computer', { includeScreenshot: true }, 5000);
  assert.equal(ws.sent.length >= 1, true);
  const reqMsg = JSON.parse(ws.sent[ws.sent.length - 1]);
  ws.emit('message', JSON.stringify({
    type: 'exec_result',
    reqId: reqMsg.reqId,
    result: { ok: true, screenshotBase64: bigScreenshot, summary: 'ok' },
  }));
  const res = await execPromise;
  assert.equal(res?.ok, true);
  assert.equal(String(res?.screenshotBase64).length, 120_000);

  // 4) screen_frame_update >16KB populates ephemeral in-memory frame and clears cleanly
  const streamFrame = 'B'.repeat(50_000);
  ws.emit('message', JSON.stringify({
    type: 'screen_frame_update',
    data: streamFrame,
    mimeType: 'image/jpeg',
    hash: 'abc12345',
  }));
  const fresh = getFreshDesktopFrame([token], 5000);
  assert.ok(fresh);
  assert.equal(fresh.data.length, 50_000);
  clearEphemeralDesktopFrame([token]);
  assert.equal(getFreshDesktopFrame([token], 5000), null);

  // 5) human_takeover fires listener immediately
  let takeoverSeen: { channelId: string; reason: string; ts: number } | null = null;
  const unsub = onDesktopHumanTakeover((ev) => { takeoverSeen = ev; });
  ws.emit('message', JSON.stringify({
    type: 'human_takeover',
    reason: '检测到鼠标移动',
    ts: Date.now(),
  }));
  unsub();
  assert.ok(takeoverSeen);
  assert.equal((takeoverSeen as any).reason, '检测到鼠标移动');

  ws.close();
});

test('Universal web/AI messaging is never misclassified as WeChat', () => {
  assert.equal(isNonWeChatMessageTarget('Google AI', '你给这个 Google AI 发个消息'), true);
  assert.equal(isNonWeChatMessageTarget('GoogleAI', '给GoogleAI发个消息说你好'), true);
  assert.equal(isNonWeChatMessageTarget('老婆', '给老婆发消息说我到了'), false);
  assert.equal(isNonWeChatMessageTarget('Google AI', '在微信里给Google AI发消息'), false);

  const c1 = compileTaskContract('你给这个 Google AI 发个消息');
  assert.equal(c1.intentCategory, 'web_or_app_message');
  assert.equal(c1.expectsMessageSend, false);

  const c2 = compileTaskContract('给GoogleAI发个消息说你好');
  assert.equal(c2.intentCategory, 'web_or_app_message');
  assert.equal(c2.expectsMessageSend, true);

  const c3 = compileTaskContract('给 Gemini 发个消息问今天天气');
  assert.equal(c3.intentCategory, 'web_or_app_message');
  assert.equal(c3.expectsMessageSend, true);

  const c4 = compileTaskContract('打开微信给我老婆发消息说我晚上回来');
  assert.equal(c4.intentCategory, 'wechat_message');
  assert.equal(c4.expectsMessageSend, true);

  const c5 = compileTaskContract('给老婆发消息说我到了');
  assert.equal(c5.intentCategory, 'wechat_message');
  assert.equal(c5.expectsMessageSend, true);
});
