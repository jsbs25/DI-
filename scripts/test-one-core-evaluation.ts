import assert from 'node:assert/strict';
import type { EvaluationRunRecord } from '../server/oneAi/types.ts';
import { getCapabilityScore, getModelCapabilities, getTaskEvaluationScore } from '../server/oneAi/coreScoring.ts';

const evaluation: EvaluationRunRecord = {
  id: 'eval-fixture',
  endpointId: 'fixture-endpoint',
  suiteVersion: 'one-eval-test',
  overallScore: 84,
  codingScore: 92,
  reasoningScore: 88,
  jsonSchemaScore: 76,
  multilingualScore: 100,
  avgTtftMs: 650,
  passedCases: 4,
  totalCases: 5,
  runAt: '2026-12-19T00:00:00.000Z',
  reportJson: '[]',
};

assert.equal(getTaskEvaluationScore(evaluation, 'D'), null); // 5-case sample is display-only
const qualifiedEvaluation: EvaluationRunRecord = {
  ...evaluation,
  passedCases: 10,
  totalCases: 12,
  reportJson: "[{\"dimension\":\"reasoning\",\"passed\":true},{\"dimension\":\"reasoning\",\"passed\":true},{\"dimension\":\"reasoning\",\"passed\":true},{\"dimension\":\"coding\",\"passed\":true},{\"dimension\":\"coding\",\"passed\":true},{\"dimension\":\"coding\",\"passed\":true},{\"dimension\":\"multilingual\",\"passed\":true},{\"dimension\":\"multilingual\",\"passed\":true},{\"dimension\":\"multilingual\",\"passed\":true},{\"dimension\":\"json\",\"passed\":true},{\"dimension\":\"json\",\"passed\":true},{\"dimension\":\"json\",\"passed\":true}]",
};
assert.equal(getTaskEvaluationScore(qualifiedEvaluation, 'D'), 92);
assert.equal(getTaskEvaluationScore(qualifiedEvaluation, 'C'), 88);
assert.equal(getTaskEvaluationScore(qualifiedEvaluation, 'M'), 88);
assert.equal(getTaskEvaluationScore(qualifiedEvaluation, 'E'), 100);
assert.equal(getTaskEvaluationScore(qualifiedEvaluation, 'F'), 100);
assert.equal(getTaskEvaluationScore(qualifiedEvaluation, 'K'), 76);
assert.equal(getTaskEvaluationScore(qualifiedEvaluation, 'A'), 84);
assert.equal(getCapabilityScore(evaluation, 'coding'), 92);
assert.equal(getCapabilityScore(undefined, 'coding'), null);
assert.equal(getTaskEvaluationScore(undefined, 'D'), null);
assert.equal(getTaskEvaluationScore({ ...qualifiedEvaluation, reportJson: '[]' }, 'D'), null);


const capabilities = getModelCapabilities({
  supportsImages: true,
  supportsAudio: false,
  supportsVideo: true,
  supportsStreaming: true,
  supportsTools: true,
  supportsStructuredOutput: false,
  supportsCode: true,
  contextLength: 128000,
  supportedLanguages: ['zh', 'ar', 'en'],
});
assert.equal(capabilities.images, true);
assert.equal(capabilities.audio, false);
assert.equal(capabilities.video, true);
assert.equal(capabilities.streaming, true);
assert.equal(capabilities.tools, true);
assert.equal(capabilities.structuredOutput, false);
assert.equal(capabilities.code, true);
assert.equal(capabilities.contextLength, 128000);
assert.deepEqual(capabilities.languages, ['zh', 'ar', 'en']);
assert.deepEqual(getModelCapabilities(undefined), {
  images: false,
  audio: false,
  video: false,
  streaming: false,
  tools: false,
  structuredOutput: false,
  code: false,
  contextLength: 0,
  languages: [],
});

console.log('ONE CORE capability-score and modality mapping: 22 assertions passed.');
