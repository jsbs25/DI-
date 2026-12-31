import { performance } from 'node:perf_hooks';
import { stitchSemanticParagraphs } from '../src/components/interpreter/sovereign/semanticStitch.ts';
import type { SovereignCaptionItem } from '../src/components/interpreter/sovereign/types.ts';

const count = Number(process.env.INTERPRETER_BENCH_SEGMENTS || 4_000);
if (!Number.isSafeInteger(count) || count < 100 || count > 20_000) {
  throw new Error('INTERPRETER_BENCH_SEGMENTS must be an integer from 100 to 20000');
}
function item(id: string, startMs: number, speakerId: string, revision: boolean): SovereignCaptionItem {
  return {
    id, direction: 'A', speakerId, speakerLabel: speakerId,
    speakerRole: speakerId === 'teacher' ? 'teacher' : 'student',
    sourceLanguage: 'ar', targetLanguage: 'zh',
    sourceText: revision ? 'النص المصحح' : 'النص الأصلي',
    translatedText: revision ? '修正译文' : '原始译文',
    startMs, endMs: startMs + 700, status: 'finalized',
    provider: 'semantic-stitch-benchmark',
  };
}
const initial = Array.from({ length: count }, (_, i) => item(`seg-${i}`, i * 1_000, i % 2 ? 'student' : 'teacher', false));
const revisions = Array.from({ length: count }, (_, i) => item(`seg-${i}`, count * 1_000 + i, i % 2 ? 'student' : 'teacher', true));
const input = [...initial, ...revisions];
const started = performance.now();
const paragraphs = stitchSemanticParagraphs(input);
const elapsedMs = performance.now() - started;
const revised = paragraphs.reduce((sum, paragraph) => sum + paragraph.sourceRuns.filter(run => run.text === 'النص المصحح').length, 0);
if (revised !== count) throw new Error(`Expected ${count} revisions, observed ${revised}`);
console.log(JSON.stringify({
  benchmark: 'semantic-stitch-late-revision-owner-index',
  segments: count,
  revisions: count,
  paragraphs: paragraphs.length,
  verifiedRevisions: revised,
  elapsedMs: Number(elapsedMs.toFixed(2)),
  runtime: process.version,
}, null, 2));
