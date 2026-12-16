import assert from 'node:assert/strict';
import test from 'node:test';
import { canRelaxPrivacyFallback } from './router.ts';

test('automatic no-training turns may use the standard fallback only when non-sensitive and context-free', () => {
  assert.equal(
    canRelaxPrivacyFallback({
      candidateCount: 0,
      forceEndpoint: false,
      prompt: 'Summarize this public topic',
      privacyMode: 'no_training',
      hasImages: false,
    }),
    true,
  );
});

test('an explicit no-training selection never relaxes to a may-train standard pool', () => {
  assert.equal(
    canRelaxPrivacyFallback({
      candidateCount: 0,
      forceEndpoint: false,
      explicitPrivacyMode: 'no_training',
      prompt: 'Explain this',
      privacyMode: 'no_training',
      hasImages: false,
    }),
    false,
  );
});

test('an explicit strict ZDR selection never relaxes', () => {
  assert.equal(
    canRelaxPrivacyFallback({
      candidateCount: 0,
      forceEndpoint: false,
      explicitPrivacyMode: 'strict_zdr',
      prompt: 'Explain this',
      privacyMode: 'strict_zdr',
      hasImages: true,
    }),
    false,
  );
});

test('private memory context, sensitive content, paid test override, or available candidates prevent fallback', () => {
  const base = {
    candidateCount: 0,
    forceEndpoint: false,
    prompt: 'Explain this public image',
    privacyMode: 'no_training' as const,
    hasImages: true,
  };
  assert.equal(canRelaxPrivacyFallback({ ...base, hasPrivateMemoryContext: true }), false);
  assert.equal(canRelaxPrivacyFallback({ ...base, prompt: 'This contains a secret token' }), false);
  assert.equal(canRelaxPrivacyFallback({ ...base, forceEndpoint: true }), false);
  assert.equal(canRelaxPrivacyFallback({ ...base, candidateCount: 1 }), false);
});

test('an explicit standard privacy choice is not silently rewritten by automatic fallback', () => {
  assert.equal(
    canRelaxPrivacyFallback({
      candidateCount: 0,
      forceEndpoint: false,
      explicitPrivacyMode: 'standard',
      prompt: 'Explain this',
      privacyMode: 'no_training',
      hasImages: false,
    }),
    false,
  );
});
