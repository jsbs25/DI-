import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyGeminiModelError,
  recordGeminiModelFailure,
  isGeminiModelInCooldown,
  isGeminiModelDailyExhausted,
  getGeminiModelHealthSnapshot,
  __resetGeminiModelHealthForTests,
} from './geminiModelHealth.ts';

test('404 NOT_FOUND is model-unavailable with 12h cooldown', () => {
  const f = classifyGeminiModelError({ status: 404, message: 'NOT_FOUND' });
  assert.equal(f.kind, 'model_unavailable');
  assert.equal(f.isModelUnavailable, true);
  assert.equal(f.isNotFound, true);
  assert.equal(f.cooldownSec, 12 * 3600);
});

test('400 model-not-found-for-API-version is model-unavailable (previously retried forever)', () => {
  const f = classifyGeminiModelError({
    status: 400,
    message:
      'models/gemini-9.9-flash-lite is not found for API version v1beta, or is not supported for generateContent',
  });
  assert.equal(f.kind, 'model_unavailable');
  assert.equal(f.cooldownSec, 12 * 3600);
});

test('403 about model access is model-unavailable', () => {
  const f = classifyGeminiModelError({
    status: 403,
    message: 'PERMISSION_DENIED: model gemini-4-hydrogen is not enabled for this project',
  });
  assert.equal(f.kind, 'model_unavailable');
});

test('generic 400 bad request does NOT cool the model down', () => {
  const f = classifyGeminiModelError({
    status: 400,
    message: 'INVALID_ARGUMENT: prompt exceeds maximum length',
  });
  assert.equal(f.kind, 'other');
  assert.equal(f.cooldownSec, 0);
});

test('403 about API key does NOT cool the model down', () => {
  const f = classifyGeminiModelError({
    status: 403,
    message: 'PERMISSION_DENIED: API key not valid',
  });
  assert.equal(f.kind, 'other');
  assert.equal(f.cooldownSec, 0);
});

test('429 rpm quota keeps old behaviour', () => {
  const f = classifyGeminiModelError({
    status: 429,
    message: 'RESOURCE_EXHAUSTED quota exceeded "retryDelay": "45s"',
  });
  assert.equal(f.kind, 'rpm_quota');
  assert.equal(f.isQuotaError, true);
  assert.equal(f.isDailyQuota, false);
  assert.equal(f.cooldownSec, 45);
});

test('429 daily quota keeps old behaviour', () => {
  const f = classifyGeminiModelError({
    status: 429,
    message: 'RESOURCE_EXHAUSTED PerDay quota exceeded',
  });
  assert.equal(f.kind, 'daily_quota');
  assert.equal(f.isDailyQuota, true);
  assert.ok(f.cooldownSec >= 1800);
});

test('503 transient keeps old behaviour', () => {
  const f = classifyGeminiModelError({ status: 503, message: 'UNAVAILABLE' });
  assert.equal(f.kind, 'transient');
  assert.equal(f.cooldownSec, 90);
});

test('recorded model-unavailable enters cooldown and snapshot, other models unaffected', () => {
  __resetGeminiModelHealthForTests();
  recordGeminiModelFailure('gemini-dead-model', { status: 404, message: 'NOT_FOUND' });
  assert.equal(isGeminiModelInCooldown('gemini-dead-model'), true);
  assert.equal(isGeminiModelDailyExhausted('gemini-dead-model'), true);
  assert.equal(isGeminiModelInCooldown('gemini-3.5-flash-lite'), false);
  const snap = getGeminiModelHealthSnapshot();
  assert.equal(snap.length, 1);
  assert.equal(snap[0].model, 'gemini-dead-model');
  assert.equal(snap[0].reason, 'model_unavailable');
  assert.ok(snap[0].cooldownRemainingSec > 0);
  __resetGeminiModelHealthForTests();
  assert.equal(getGeminiModelHealthSnapshot().length, 0);
});
