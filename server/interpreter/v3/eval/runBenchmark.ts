/**
 * CLI Runner for ONE Interpreter V3 Synthetic Benchmark Suite.
 * Executes all 8 language directions x 9 scenarios and saves JSON artifact.
 */
import fs from 'node:fs';
import path from 'node:path';
import { compareAudioFrameStrategies } from '../adaptiveAudioQueue.ts';
import { runSyntheticBenchmarkSuite } from './benchmarkSuite.ts';

async function main() {
  const report = await runSyntheticBenchmarkSuite();
  const audioFrameComparison = compareAudioFrameStrategies();

  const outPath = path.resolve(
    process.cwd(),
    'server/interpreter/v3/eval/latest-synthetic-benchmark.json',
  );
  fs.writeFileSync(
    outPath,
    JSON.stringify({ report, audioFrameComparison }, null, 2),
    'utf-8',
  );

  console.log('\n=== ONE Interpreter V3 Benchmark Report ===');
  console.log(`Dataset Kind     : ${report.datasetKind}`);
  console.log(`Real Audio Verif : ${report.realAudioVerified}`);
  console.log(`Scenarios Passed : ${report.passedCount}/${report.scenarioCount}`);
  console.log(`Directions (${report.directionsCovered.length})  : ${report.directionsCovered.join(', ')}`);
  console.log(`Categories (${report.categoriesCovered.length})  : ${report.categoriesCovered.join(', ')}`);
  console.log(`First Source ms  : p50=${report.latencies.firstSourceMs.p50} p90=${report.latencies.firstSourceMs.p90} p95=${report.latencies.firstSourceMs.p95}`);
  console.log(`First Trans ms   : p50=${report.latencies.firstTranslationMs.p50} p90=${report.latencies.firstTranslationMs.p90} p95=${report.latencies.firstTranslationMs.p95}`);
  console.log(`Stable Sub ms    : p50=${report.latencies.stableSubtitleMs.p50} p90=${report.latencies.stableSubtitleMs.p90} p95=${report.latencies.stableSubtitleMs.p95}`);
  console.log(`Final Result ms  : p50=${report.latencies.finalResultMs.p50} p90=${report.latencies.finalResultMs.p90} p95=${report.latencies.finalResultMs.p95}`);
  console.log(`Avg WER / CER    : ${(report.quality.avgWer * 100).toFixed(2)}% / ${(report.quality.avgCer * 100).toFixed(2)}%`);
  console.log(`Translation Acc  : ${(report.quality.avgTranslationAccuracy * 100).toFixed(2)}%`);
  console.log(`Omission / Dup   : ${(report.quality.avgOmissionRate * 100).toFixed(2)}% / ${(report.quality.avgDuplicateSubtitleRate * 100).toFixed(2)}%`);
  console.log(`Terminology Acc  : ${(report.quality.avgTerminologyAccuracy * 100).toFixed(2)}%`);
  console.log(`Net Recovery     : ${(report.quality.avgNetworkRecoverySuccessRate * 100).toFixed(2)}%`);
  console.log(`Memory Heap/RSS  : ${report.resources.heapUsedMb} MB / ${report.resources.rssMb} MB`);
  console.log(`Est. Cost / Hr   : $${report.resources.estimatedCostPerClassroomHourUsd}/classroom-hr`);
  if (report.shadowDeltaVsLegacy) {
    console.log('--- Shadow Delta vs Legacy ---');
    console.log(
      `Duplicate Rate   : Legacy ${(report.shadowDeltaVsLegacy.legacyDuplicateRate * 100).toFixed(1)}% -> V3 ${(report.shadowDeltaVsLegacy.v3DuplicateRate * 100).toFixed(1)}%`,
    );
    console.log(
      `Flicker Events   : Legacy ${report.shadowDeltaVsLegacy.legacyFlickerEvents} -> V3 ${report.shadowDeltaVsLegacy.v3FlickerEvents}`,
    );
    console.log(
      `Terminology Acc  : Legacy ${(report.shadowDeltaVsLegacy.legacyTerminologyAccuracy * 100).toFixed(1)}% -> V3 ${(report.shadowDeltaVsLegacy.v3TerminologyAccuracy * 100).toFixed(1)}%`,
    );
  }
  console.log(`Saved JSON       : ${outPath}\n`);

  if (report.passedCount !== report.scenarioCount) {
    process.exitCode = 1;
  }
}

void main();
