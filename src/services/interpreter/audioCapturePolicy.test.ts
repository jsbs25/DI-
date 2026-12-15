import assert from 'node:assert/strict';
import test from 'node:test';
import { buildInterpreterMicrophoneConstraints, isMicrophonePermissionError, shouldMuteMicrophoneDuringPlayback } from './audioCapturePolicy.ts';

test('microphone capture avoids browser denoising that can erase quiet speech', () => {
  const constraints = buildInterpreterMicrophoneConstraints();
  assert.equal(constraints.video, false);
  assert.equal(typeof constraints.audio, 'object');
  const audio = constraints.audio as MediaTrackConstraints;
  assert.deepEqual(audio.echoCancellation, { ideal: true });
  assert.deepEqual(audio.noiseSuppression, { ideal: false });
  assert.deepEqual(audio.autoGainControl, { ideal: true });
  assert.deepEqual(audio.channelCount, { ideal: 1 });
  assert.equal('sampleRate' in audio, false);
});

test('an explicitly selected microphone is requested exactly instead of silently switching devices', () => {
  const audio = buildInterpreterMicrophoneConstraints('device-123').audio as MediaTrackConstraints;
  assert.deepEqual(audio.deviceId, { exact: 'device-123' });
});

test('speaker playback does not mute the microphone when automatic barge-in is enabled', () => {
  assert.equal(shouldMuteMicrophoneDuringPlayback('speaker', true, true), false);
  assert.equal(shouldMuteMicrophoneDuringPlayback('headphones', true, true), false);
});

test('half-duplex muting requires an explicit user opt-out of barge-in', () => {
  assert.equal(shouldMuteMicrophoneDuringPlayback('speaker', true, false), true);
  assert.equal(shouldMuteMicrophoneDuringPlayback('speaker', false, false), false);
  assert.equal(shouldMuteMicrophoneDuringPlayback('headphones', true, false), false);
});


test('permission failures are never eligible for automatic microphone fallback', () => {
  assert.equal(isMicrophonePermissionError('NotAllowedError'), true);
  assert.equal(isMicrophonePermissionError('SecurityError'), true);
  assert.equal(isMicrophonePermissionError('OverconstrainedError'), false);
  assert.equal(isMicrophonePermissionError('NotFoundError'), false);
  assert.equal(isMicrophonePermissionError('NotReadableError'), false);
  assert.equal(isMicrophonePermissionError(undefined), false);
});
