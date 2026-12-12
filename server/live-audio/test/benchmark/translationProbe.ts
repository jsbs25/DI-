/**
 * ONE LIVE INTELLIGENCE — Milestone 15 翻译探针（现有兜底链路，非 B 组新引擎）
 * server/live-audio/test/benchmark/translationProbe.ts
 *
 * 运行：node_modules/.bin/tsx server/live-audio/test/benchmark/translationProbe.ts
 *
 * 测的是现有 `translateTextUniversal`（免费 Google 竞速 → Gemini → Router），
 * 不是 B 组 M5 新翻译引擎（M5 未验证，其 T7 测试计划未执行）。
 * 本 VM 上 gtx 通道回 Sorry 页（机房 IP 被限），dict-chrome-ex 通道可用；
 * 审计 F1 指出所谓“竞速”实为顺序等待，gtx 超时约 2.6s 会拖慢每句。
 * 输出写 server/live-audio/test/benchmark/translation-probe-2026-12-12.json。
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { translateTextUniversal } from '../../../interpreter/translationEngine.ts';

const OUT_FILE = path.join(import.meta.dirname, 'translation-probe-2026-12-12.json');

const CASES = [
  { id: 'T-zh-ar', source: 'zh', target: 'ar', text: '同学们好，今天我们讲第一章。' },
  { id: 'T-ar-zh', source: 'ar', target: 'zh', text: 'أريد أن أذهب إلى الجامعة غدًا.' },
  { id: 'T-zh-en', source: 'zh', target: 'en', text: '请把课本翻到第十二页。' },
  { id: 'T-en-zh', source: 'en', target: 'zh', text: 'Please open your textbook to page twelve.' },
  { id: 'T-en-ar', source: 'en', target: 'ar', text: 'Who can answer this question?' },
  { id: 'T-ar-en', source: 'ar', target: 'en', text: 'السلام عليكم ورحمة الله.' },
];

async function main(): Promise<void> {
  const results = [];
  for (const c of CASES) {
    const t0 = Date.now();
    try {
      const r = await translateTextUniversal({
        text: c.text,
        sourceLanguage: c.source,
        targetLanguage: c.target,
      });
      const wallMs = Date.now() - t0;
      results.push({ ...c, ok: r.ok, translatedText: r.translatedText, provider: r.provider, latencyMs: r.latencyMs, wallMs, error: r.error ?? null });
      console.log(`${c.id}: ok=${r.ok} provider=${r.provider} latencyMs=${r.latencyMs} wallMs=${wallMs} out=${JSON.stringify(r.translatedText)}${r.error ? ` err=${r.error}` : ''}`);
    } catch (e) {
      results.push({ ...c, ok: false, translatedText: '', provider: 'error', latencyMs: null, wallMs: Date.now() - t0, error: String(e) });
      console.log(`${c.id}: EXCEPTION ${String(e)}`);
    }
  }
  const latencies = results.filter((r) => r.ok && typeof r.latencyMs === 'number').map((r) => r.latencyMs as number).sort((a, b) => a - b);
  const summary = {
    generatedAt: new Date().toISOString(),
    note: '现有兜底翻译链路探针，非 B 组 M5 新引擎。人工评分由本次执行者单人打分（1-5，语义准确性为主），非独立评审；见 final-acceptance 报告。',
    cases: results,
    aggregates: {
      okCount: results.filter((r) => r.ok).length,
      total: results.length,
      medianLatencyMs: latencies.length ? latencies[Math.floor(latencies.length / 2)] : null,
      maxLatencyMs: latencies.length ? latencies[latencies.length - 1] : null,
    },
  };
  fs.writeFileSync(OUT_FILE, JSON.stringify(summary, null, 2));
  console.log(`\n结果已写 ${OUT_FILE}`);
}

main().catch((error: unknown) => {
  console.error('Translation probe FAILED:', error);
  process.exit(1);
});
