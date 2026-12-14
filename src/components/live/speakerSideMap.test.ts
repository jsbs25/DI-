import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSpeakerSideMap } from './speakerSideMap.ts';
import type { SubtitleLine } from '../../../server/live-audio/subtitleManager.ts';

function line(id: string, speakerId: string): SubtitleLine {
  return { id, sequenceNumber: Number(id), sourceText: '', targetText: '', version: 1,
    status: 'Recognizing', speakerId, speakerLabel: speakerId, sourceLanguage: 'zh',
    targetLanguage: 'ar', createdAt: 0, updatedAt: 0, correctedCount: 0 };
}

test('chat lanes stay stable across partial and final updates from the same speaker', () => {
  const lanes = buildSpeakerSideMap([line('1', 'vp_a'), line('2', 'vp_a'), line('3', 'vp_b'), line('4', 'vp_a')]);
  assert.deepEqual(lanes, { vp_a: 'right', vp_b: 'left' });
});

test('chat lanes are deterministic for first-seen speakers and tolerate missing ids', () => {
  const lanes = buildSpeakerSideMap([line('1', ''), line('2', 'vp_b'), line('3', 'vp_c')]);
  assert.equal(lanes.unknown, 'right');
  assert.equal(lanes.vp_b, 'left');
  assert.equal(lanes.vp_c, 'right');
});
