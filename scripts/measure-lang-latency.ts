/**
 * 语言中心实时对话延迟账实测（2026-11-30）
 *
 * 沙箱无模型密钥，真实模型生成耗时量不了（不编造秒数）。这里量三件能量的：
 * 1. 建议句缓存命中路径的服务端开销（键计算 + 过滤 + JSON 序列化）；
 * 2. 语言基础课程缓存命中路径耗时；
 * 3. 五个生成函数的输出 token 上限改前/改后对照（生成耗时与输出长度成正比）。
 *
 * 真实模型段的秒数靠已埋的实测点在 Boss 真机上收：
 * - 服务端：fast-next/coach 响应带 timingMs + cacheHit；
 * - 前端：window.__oneLangLatency 记录「陪练说完→建议句上屏」毫秒数。
 *
 * 运行：npx tsx scripts/measure-lang-latency.ts
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

async function main(): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'one-latency-measure-'));
  process.env.EARTH_ONE_DATA_DIR = tmpDir;

  const coach = await import('../server/languageCoach.ts');
  const basics = await import('../server/languageBasics.ts');

  console.log('=== 1. 建议句缓存命中路径开销（1000 次平均） ===');
  const sug = (t: string) => ({
    targetText: t,
    vocalizedText: t,
    romanization: 'romanization guide',
    translationZh: '中文翻译示例',
    toneTagZh: '直接回答',
  });
  const three = [sug('أهلا بك'), sug('كيف حالك'), sug('شكرا لك')];
  const N = 1000;
  let t0 = performance.now();
  for (let i = 0; i < N; i++) {
    const key = coach.suggestionCacheKey(['ar', 'beginner', 'السلام عليكم، كيف حالك اليوم؟', 'أهلا']);
    const fresh = coach.filterFreshSuggestions(three, ['old one']);
    JSON.stringify({ key, fresh });
  }
  const perHit = (performance.now() - t0) / N;
  console.log(`缓存命中单次开销 ≈ ${perHit.toFixed(3)} ms（不含 HTTP 往返；命中时整段生成耗时归零）`);

  console.log('\n=== 2. 语言基础课程缓存命中路径（100 次平均） ===');
  const fakeGen = async () => ({
    introZh: '测试',
    items: Array.from({ length: 10 }, (_, i) => ({
      targetText: `w${i}`,
      vocalizedText: `w${i}`,
      romanization: '',
      translationZh: `词${i}`,
      noteZh: '',
    })),
  });
  await basics.getBasicsUnit('ar', 'ar-words-1', fakeGen); // 预热（生成+落盘）
  t0 = performance.now();
  for (let i = 0; i < 100; i++) {
    await basics.getBasicsUnit('ar', 'ar-words-1', fakeGen);
  }
  console.log(`课程缓存命中单次 ≈ ${((performance.now() - t0) / 100).toFixed(3)} ms`);

  console.log('\n=== 3. 输出 token 上限改前 → 改后（生成耗时与输出长度成正比） ===');
  const src = fs.readFileSync(path.join(process.cwd(), 'server/languageCoach.ts'), 'utf-8');
  const current: Record<string, number> = {};
  for (const m of src.matchAll(/maxTokens: (\d+),\s*\n\s*timeoutMs: ([\d_]+)(?:,\s*\n\s*hedgeAfterMs: (\d+))?/g)) {
    current[m[2]] = Number(m[1]);
  }
  // coach 与 analyze 同为 22_000 超时，单独按函数名定位 coach 的上限
  const coachFn = src.slice(src.indexOf('export async function coachWorldTutorUtterance'));
  const coachMax = Number(coachFn.match(/maxTokens: (\d+)/)?.[1] || 0);
  const table: Array<[string, number, number, number]> = [
    ['fast-next（陪练说话中并行备句）', 900, current['20_000'] ?? -1, 1000],
    ['coach（陪练说完补翻译+建议）', 1024, coachMax, 1500],
    ['analyze（学员说完纠错+建议）', 1100, current['22_000'] ?? -1, 1500],
    ['fallback turn（HTTP 兜底整轮）', 1400, current['24_000'] ?? -1, 2000],
    ['enrich（预测通道伴随生成）', 1250, current['18_000'] ?? -1, 1500],
  ];
  for (const [name, before, after, hedge] of table) {
    const pct = after > 0 ? Math.round(((before - after) / before) * 100) : 0;
    console.log(`${name}: ${before} → ${after} tokens（-${pct}%），竞速对冲 ${hedge}ms`);
  }

  console.log('\n=== 4. 前端触发时机改前 → 改后 ===');
  console.log('改前：草稿 ≥12 字或分句符（≥8 字）触发，兜底定时器 240ms');
  console.log('改后：草稿 ≥9 字或分句符（≥6 字）触发，兜底定时器 150ms');
  console.log('（转写速度约 10–14 字/秒时，触发点约提前 0.25–0.3 秒；分句符触发更早）');

  fs.rmSync(tmpDir, { recursive: true, force: true });
}

main().catch((err) => {
  console.error('实测失败：', err);
  process.exit(1);
});
