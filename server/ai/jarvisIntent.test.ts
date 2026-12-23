import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildJarvisRouteToolSpecs, matchDeterministicJarvisTool } from './jarvisSuperBrain.ts';

describe('jarvis intent routing (2026-12-23 WeChat bug)', () => {
  it('inquiry about why WeChat send fails must not send WeChat', () => {
    const r = matchDeterministicJarvisTool(
      '打开电脑里面的GitHub，整个查一下我的仓库，查找为什么我给你下指令去打开微信给我老婆发消息，你做不到。把原因查清楚告诉我。',
    );
    assert.equal(r?.toolName, 'autonomous_desktop_task');
  });
  it('direct send to wife parses contact and message', () => {
    const r = matchDeterministicJarvisTool('去我的微信给我老婆发一个我爱你');
    assert.equal(r?.toolName, 'desktop_control');
    assert.equal(r?.args.action, 'send_wechat_message');
    assert.equal(r?.args.contact, '老婆');
    assert.equal(r?.args.message, '我爱你');
    assert.equal(r?.args.autoSend, true);
  });
  it('watch mode covers all incoming messages', () => {
    const r = matchDeterministicJarvisTool('现在你全程操作我的电脑，只要来消息，你自己去看，自己处理');
    assert.equal(r?.args.action, 'watch_wechat_messages');
  });
  it('stop watch', () => {
    const r = matchDeterministicJarvisTool('停止守微信');
    assert.equal(r?.args.action, 'stop_wechat_watch');
  });
});


describe('jarvis free-model tool planning contract', () => {
  it('exports portable JSON-schema tools for ONE AI providers', () => {
    const tools = buildJarvisRouteToolSpecs();
    assert.ok(tools.length >= 8);
    const send = tools.find((tool) => tool.name === 'desktop_control');
    assert.ok(send);
    assert.equal(send.parameters.type, 'object');
    const action = (send.parameters.properties as Record<string, any>).action;
    assert.equal(action.type, 'string');
    assert.ok(Array.isArray(action.enum));
  });

  it('keeps tool names explicit and unique for model routing', () => {
    const tools = buildJarvisRouteToolSpecs();
    const names = tools.map((tool) => tool.name);
    assert.equal(new Set(names).size, names.length);
    assert.ok(names.includes('autonomous_desktop_task'));
    assert.ok(names.includes('platform_control'));
  });
});
