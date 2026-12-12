/**
 * ONE LIVE INTELLIGENCE — Milestone 11 自测
 * server/live-audio/test/perfMonitor.test.ts
 *
 * 运行：npx tsx server/live-audio/test/perfMonitor.test.ts
 * 纯逻辑测试，不联网、不调模型、不碰音频硬件。
 */
import {
  BoundedAudioBuffer,
  PerfMonitor,
  RequestRegistry,
  WsLinkManager,
  summarizeHealth,
} from '../perfMonitor.ts';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    passed += 1;
    console.log(`  PASS ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

// --- PerfMonitor：分项统计与 p50/p95 ---
{
  const m = new PerfMonitor();
  const empty = m.stats('translationFirstOutput');
  check('无样本时指标为 null 不编造', empty.count === 0 && empty.p50 === null && empty.p95 === null);
  for (let i = 1; i <= 10; i++) m.record('translationFirstOutput', i * 100);
  const s = m.stats('translationFirstOutput');
  check('p50/p95 计算正确', s.p50 === 600 && s.p95 === 1000, `p50=${s.p50} p95=${s.p95}`);
  check('mean 计算正确', s.mean === 550, `mean=${s.mean}`);
  const few = new PerfMonitor();
  few.record('asrFinal', 100);
  few.record('asrFinal', 200);
  check('样本 <5 时 p50/p95 仍为 null', few.stats('asrFinal').p50 === null);
  const bad = new PerfMonitor();
  bad.record('asrFinal', -5);
  bad.record('asrFinal', Number.NaN);
  check('负值/NaN 样本被拒绝', bad.stats('asrFinal').count === 0);
  const over = new PerfMonitor();
  over.record('translationFirstOutput', 99999);
  check('超预算计数', over.stats('translationFirstOutput').overBudgetCount === 1);
  const acc = over.acceptanceCheck();
  check('样本不足时验收判未验证', acc[0].verdict === 'unverified');
}

// --- BoundedAudioBuffer：满了丢最旧且计数上报 ---
{
  const drops: Array<{ reason: string; frames: number }> = [];
  const buf = new BoundedAudioBuffer<number>({ maxFrames: 3 }, (r) => drops.push(r));
  buf.push(1);
  buf.push(2);
  buf.push(3);
  const r = buf.push(4);
  check('满缓冲丢最旧一帧', r.dropped === 1 && buf.length === 3 && buf.shift() === 2);
  check('丢弃被计数', buf.droppedFramesTotal === 1);
  check('丢弃触发回调', drops.length === 1 && drops[0].reason === 'overflow');
  check('积压比例正确', Math.abs(buf.pressure - 2 / 3) < 1e-9, `pressure=${buf.pressure}`);
  buf.dropExpired(2);
  check('过期丢弃计数', buf.droppedFramesTotal === 3 && buf.length === 0);
}

// --- RequestRegistry：序号、超时、取消 ---
{
  const reg = new RequestRegistry();
  const a = reg.register('translate', 60_000, 'seg-1');
  const b = reg.register('translate', 60_000, 'seg-1');
  check('序号单调递增', b.seq === a.seq + 1);
  check('正常完成', reg.complete(a.seq).ok === true);
  check('重复完成被拒绝', reg.complete(a.seq).ok === false);
  check('取消旧版本', reg.cancel(b.seq) === true);
  check('取消后返回被拒绝', reg.complete(b.seq).ok === false);
  const c = reg.register('translate', 60_000, 'seg-2');
  const d = reg.register('translate', 60_000, 'seg-2');
  check('按段取消', reg.cancelSegment('seg-2') === 2);
  void c;
  void d;
  check('全部取消后无待处理', reg.pendingCount === 0);
  const t = reg.register('translate', 30, 'seg-3');
  await new Promise((r) => setTimeout(r, 60));
  check('超时后状态为 timeout', reg.complete(t.seq).ok === false && reg.timedOutCount === 1);
}

// --- WsLinkManager：心跳、degraded、重连退避 ---
{
  const states: string[] = [];
  const link = new WsLinkManager({}, (s) => states.push(s));
  link.onConnected();
  check('连接后为 open', link.currentState === 'open');
  link.onPingSent(1000);
  link.onPong(1120);
  check('RTT 计算正确', link.health(2000).lastRttMs === 120);
  // 两次心跳无 pong → degraded（每次 tick 时距上次 pong 均超一个心跳间隔 20s）
  link.tick(22000);
  link.tick(43000);
  check('连续心跳丢失判 degraded', link.currentState === 'degraded');
  link.onPong(43000);
  check('收到 pong 恢复 open', link.currentState === 'open');
  const first = link.onDisconnected();
  check('首次重连退避 700ms', first.shouldRetry === true && first.backoffMs === 700, `backoff=${first.backoffMs}`);
  const second = link.onDisconnected();
  check('退避指数增长', second.backoffMs > first.backoffMs, `backoff=${second.backoffMs}`);
  link.onReconnected();
  check('重连成功恢复 open', link.currentState === 'open');
}

// --- summarizeHealth：状态判定与文案 ---
{
  const m = new PerfMonitor();
  const link = new WsLinkManager();
  link.onConnected();
  const buf = new BoundedAudioBuffer<number>({ maxFrames: 5 });
  const req = new RequestRegistry();
  const h1 = summarizeHealth({ monitor: m, link, audioBuffer: buf, requests: req });
  check('正常时 healthy', h1.status === 'healthy' && h1.message === '运行正常');
  m.record('translationFirstOutput', 99999);
  const h2 = summarizeHealth({ monitor: m, link, audioBuffer: buf, requests: req });
  check('超预算时 slow 且有文案', h2.status === 'slow' && h2.message.length > 0);
  buf.push(1);
  buf.push(2);
  buf.push(3);
  buf.push(4);
  buf.push(5);
  buf.push(6); // 丢 1 帧
  const h3 = summarizeHealth({ monitor: m, link, audioBuffer: buf, requests: req });
  check('丢帧时 backpressured 且文案含丢帧数', h3.status === 'backpressured' && h3.message.includes('1'));
}

console.log(`\nperfMonitor.test: 通过 ${passed}，失败 ${failed}`);
if (failed > 0) process.exit(1);
