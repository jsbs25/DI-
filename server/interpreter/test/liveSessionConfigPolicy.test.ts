import assert from 'node:assert/strict';
import test from 'node:test';
import {
  hasLiveTranslationGuidanceChanged,
  resolveLiveGuidanceUpdateTiming,
} from '../liveSessionConfigPolicy.ts';

const base = {
  tone: 'natural' as const,
  glossary: [{ source: 'University of Jordan', target: 'الجامعة الأردنية' }],
};

test('unchanged guidance does not require a Live Translate reconnect', () => {
  assert.equal(hasLiveTranslationGuidanceChanged(base, {
    tone: 'natural',
    glossary: [{ source: 'University of Jordan', target: 'الجامعة الأردنية' }],
  }), false);
});

test('tone changes require a new initial Live Translate setup', () => {
  assert.equal(hasLiveTranslationGuidanceChanged(base, {
    tone: 'formal',
    glossary: base.glossary,
  }), true);
});

test('glossary additions, removals, and changed target forms require a new setup', () => {
  assert.equal(hasLiveTranslationGuidanceChanged(base, {
    tone: 'natural',
    glossary: [
      ...base.glossary,
      { source: 'Jordan', target: 'الأردن' },
    ],
  }), true);
  assert.equal(hasLiveTranslationGuidanceChanged(base, {
    tone: 'natural',
    glossary: [{ source: 'University of Jordan', target: 'جامعة الأردن' }],
  }), true);
  assert.equal(hasLiveTranslationGuidanceChanged(base, {
    tone: 'natural',
    glossary: [],
  }), true);
});

test('guidance changes reconnect immediately only when a channel is idle', () => {
  assert.equal(resolveLiveGuidanceUpdateTiming(false), 'immediate');
  assert.equal(resolveLiveGuidanceUpdateTiming(true), 'next_reconnect');
});
