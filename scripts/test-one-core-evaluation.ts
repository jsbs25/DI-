import assert from 'node:assert/strict';
import type { EvaluationRunRecord } from '../server/oneAi/types.ts';
import { getCapabilityScore, getTaskEvaluationScore } from '../server/oneAi/coreScoring.ts';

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

assert.equal(getTaskEvaluationScore(evaluation, 'D'), 92);
assert.equal(getTaskEvaluationScore(evaluation, 'C'), 88);
assert.equal(getTaskEvaluationScore(evaluation, 'M'), 88);
assert.equal(getTaskEvaluationScore(evaluation, 'E'), 100);
assert.equal(getTaskEvaluationScore(evaluation, 'F'), 100);
assert.equal(getTaskEvaluationScore(evaluation, 'K'), 76);
assert.equal(getTaskEvaluationScore(evaluation, 'A'), 84);
assert.equal(getCapabilityScore(evaluation, 'coding'), 92);
assert.equal(getCapabilityScore(undefined, 'coding'), null);
assert.equal(getTaskEvaluationScore(undefined, 'D'), null);

console.log('ONE CORE capability-score mapping: 10 assertions passed.');
