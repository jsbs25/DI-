/**
 * 第 3 批：语音体验与定版对齐 — 本地测试
 * 覆盖：陪练口音/语速指令注入、看视频安静形态上下文、Aoede 白名单、
 * WS 冒烟（init/context 带 watchingVideo/tutorAccent/clientGreeted 不崩、兜底轮次正常）。
 * 沉默问候 14–26 秒随机间隔与看视频不主动续说为定时器逻辑，本地以代码路径+
 * 短窗口无误发断言覆盖，长窗口行为以 Boss 真机验收为准。
 */
import http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import {
  buildTutorAccentSpeedDirective,
  buildWorldLanguageVoiceTutorSystemInstruction,
  formatPageContextForModel,
} from '../server/aiLiveTools.ts';
import { ALLOWED_EXPRESSIVE_VOICES } from '../server/oneAi/moduleAiConfig.ts';
import { attachAiLiveWs } from '../server/aiLiveWs.ts';

let passed = 0;
let failed = 0;
const check = (name: string, cond: boolean) => {
  if (cond) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failed += 1;
    console.log(`  ✗ ${name}`);
  }
};

console.log('— 陪练口音/语速指令 —');
check('en-GB+slow 含 British English 与 slower', (() => {
  const d = buildTutorAccentSpeedDirective('en-GB', 'slow');
  return d.includes('British English') && d.includes('slower');
})());
check('en-US+fast 含 American English 与 brisk', (() => {
  const d = buildTutorAccentSpeedDirective('en-US', 'fast');
  return d.includes('American English') && d.includes('brisk');
})());
check('无口音+normal 返回空（不注入）', buildTutorAccentSpeedDirective('', 'normal') === '');
check('未知 locale 不注入假口音', buildTutorAccentSpeedDirective('xx-YY', 'normal') === '');
check('陪练系统指令含口音要求', buildWorldLanguageVoiceTutorSystemInstruction('en', 'beginner', '日常聊天', 'en-GB', 'slow').includes('British English'));
check('陪练系统指令无偏好时不含 PRONUNCIATION 段', !buildWorldLanguageVoiceTutorSystemInstruction('en', 'beginner', '日常聊天').includes('PRONUNCIATION & PACE'));

console.log('— 看视频安静形态上下文 —');
check('watchingVideo=true 时上下文含安静陪看', formatPageContextForModel({ currentTab: 'aihub', watchingVideo: true }).includes('WATCHING A VIDEO'));
check('watchingVideo=false 时不含安静陪看', !formatPageContextForModel({ currentTab: 'aihub', watchingVideo: false }).includes('WATCHING A VIDEO'));
check('未上报 watchingVideo 时不含安静陪看', !formatPageContextForModel({ currentTab: 'aihub' }).includes('WATCHING A VIDEO'));

console.log('— Aoede 白名单 —');
check('ALLOWED_EXPRESSIVE_VOICES 含 Aoede', ALLOWED_EXPRESSIVE_VOICES.has('Aoede' as any));

console.log('— WS 冒烟 —');
const server = http.createServer();
const wss = new WebSocketServer({ server, path: '/ws/ai-live' });
attachAiLiveWs(wss, () => undefined);
await new Promise<void>((resolve) => server.listen(0, resolve));
const port = (server.address() as any).port;

const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/ai-live`);
const received: any[] = [];
ws.on('message', (raw) => {
  try {
    received.push(JSON.parse(raw.toString()));
  } catch {}
});
await new Promise<void>((resolve, reject) => {
  ws.on('open', () => resolve());
  ws.on('error', reject);
});
const waitFor = async (pred: (m: any) => boolean, timeoutMs: number) => {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const hit = received.find(pred);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 100));
  }
  return null;
};

// init 带 watchingVideo + tutorAccent/tutorSpeed + clientGreeted：不应崩，应回 ready/live_unavailable
ws.send(JSON.stringify({
  type: 'init',
  lang: 'zh',
  aiName: 'ONE',
  voiceName: 'Aoede',
  sessionMode: 'companion',
  watchingVideo: true,
  clientGreeted: true,
  tutorAccent: 'en-GB',
  tutorSpeed: 'slow',
  pageContext: { currentTab: 'aihub', lang: 'zh' },
}));
const initResp = await waitFor((m) => m.type === 'live_unavailable' || (m.type === 'ready' && m.engine), 8000);
check('init 带新字段正常响应（无崩溃）', !!initResp);

// context 翻转 watchingVideo：不应崩
ws.send(JSON.stringify({ type: 'context', watchingVideo: false }));
ws.send(JSON.stringify({ type: 'context', watchingVideo: true, clientGreeted: true }));
await new Promise((r) => setTimeout(r, 500));
check('context 翻转 watchingVideo 后连接仍存活', ws.readyState === WebSocket.OPEN);

// 兜底轮次：user_turn 应正常 done；看视频状态下短窗口内不应有 proactive_line 误发
received.length = 0;
ws.send(JSON.stringify({ type: 'user_turn', turnId: 't1', prompt: '你好', mode: 'voice-agent', channel: 'voice' }));
const done = await waitFor((m) => m.type === 'done' && m.turnId === 't1', 20000);
check('兜底 user_turn 正常完成', !!done && typeof done.reply === 'string');
await new Promise((r) => setTimeout(r, 2000));
check('看视频时短窗口无 proactive_line 误发', !received.some((m) => m.type === 'proactive_line'));

// ping 仍可用（连接健康）
ws.send(JSON.stringify({ type: 'ping' }));
const pong = await waitFor((m) => m.type === 'pong', 5000);
check('ping/pong 正常', !!pong);

ws.close();
wss.close();
server.close();

console.log(`\n结果：${passed} 通过，${failed} 失败`);
process.exit(failed > 0 ? 1 : 0);
