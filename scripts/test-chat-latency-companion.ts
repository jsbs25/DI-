/**
 * AI 中心普通对话延迟修复接线测试（2026-11-30）。
 * 背景：Boss 实测一句「你好」15–20 秒。根因之一：伙伴接口（voice-agent HTTP）
 * 没有纯聊天快速通道，问候也要进自主执行引擎（全量工具+多轮决策+候选串行重试）。
 * 本测试断言接线存在（源码级），判定逻辑本身由 test-plain-chat-fastlane.ts 覆盖。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const serverTs = readFileSync(join(root, 'server.ts'), 'utf8');
const gatewayTs = readFileSync(join(root, 'server/aiGateway.ts'), 'utf8');
const liveWsTs = readFileSync(join(root, 'server/aiLiveWs.ts'), 'utf8');

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean) {
  if (ok) {
    passed += 1;
  } else {
    failed += 1;
    console.error(`FAIL ${name}`);
  }
}

// 伙伴接口：快速通道判定 + 执行引擎门控 + 问候即时答
check('companion fastlane const', serverTs.includes('const plainChatFastLane =\n    !requestedTaskId &&'));
check('companion agent gate skips fastlane', serverTs.includes('!plainChatFastLane && !(detTools.length === 1 && instantReply)'));
check('companion banter instant', serverTs.includes("model: 'one-instant-companion'"));
// 伙伴接口 Gemini 链：快速通道单候选 4 秒 + 候选收紧到 2 + lite 优先
check('companion fastlane abort 4000', serverTs.includes('plainChatFastLane ? 4000 : 8500'));
check('companion fastlane candidates cap 2', serverTs.includes('plainChatFastLane ? 2 : undefined'));
// 分段计时日志
check('companion latency log', serverTs.includes("tag: 'chat-latency', path: 'companion'"));
check('voice ws latency log', liveWsTs.includes("tag: 'chat-latency', path: 'voice-ws-fallback'"));
// 网关：流式调用跳过非流式 OpenRouter（首字不再等于全文生成时间）
check('gateway streaming skips openrouter', gatewayTs.includes("if (!onToken && !modelId.startsWith('ollama:') && modelId !== 'custom')"));
// 费用防线未动：本包不引入付费开关改动
check('no paid switch flip in gateway', !gatewayTs.includes('ONE_AI_ALLOW_PAID'));

console.log(`chat-latency-companion: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
