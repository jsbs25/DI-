import assert from 'node:assert/strict';
import test from 'node:test';
import { AdaptiveNoiseGate } from './adaptiveNoiseGate.ts';

test('sustained low-volume speech never raises the learned noise floor into the voice band', () => {
  const gate = new AdaptiveNoiseGate();
  let last = gate.evaluateFrame(0.003, 0, false, 0.12);
  for (let i = 1; i <= 750; i++) last = gate.evaluateFrame(0.012, i * 20, false, 0.12);
  assert.ok(gate.getNoiseFloor() <= 0.0041, 'noise floor rose into the speech range');
  assert.equal(last.isSpeechActive, true);
});

test('quiet speech opens the diagnostic detector after two frames', () => {
  const gate = new AdaptiveNoiseGate();
  gate.evaluateFrame(0.002, 0, false, 0.1);
  const first = gate.evaluateFrame(0.007, 20, false, 0.1);
  assert.equal(first.isSpeechActive, false);
  const second = gate.evaluateFrame(0.007, 40, false, 0.1);
  assert.equal(second.isSpeechActive, true);
  assert.equal(second.justOpenedSpeech, true);
});

test('unvoiced fricatives and sibilants are not rejected only for a high zero-crossing rate', () => {
  const gate = new AdaptiveNoiseGate();
  const opened = gate.evaluateFrame(0.02, 20, false, 0.48);
  assert.equal(opened.isSpeechActive, true);
});

test('ambient silence adapts slowly but never below the hard safety floor', () => {
  const gate = new AdaptiveNoiseGate();
  for (let i = 0; i < 500; i++) gate.evaluateFrame(0.001, i * 20, false, 0.004);
  assert.ok(gate.getNoiseFloor() >= 0.002);
  assert.ok(Number.isFinite(gate.getNoiseFloor()));
});

test('noisy-room mode changes detection sensitivity without requesting PCM attenuation', () => {
  const quiet = new AdaptiveNoiseGate();
  const noisy = new AdaptiveNoiseGate();
  noisy.configure({ noisyRoomMode: true });
  const quietResult = quiet.evaluateFrame(0.008, 20, false, 0.12);
  const noisyResult = noisy.evaluateFrame(0.008, 20, false, 0.12);
  assert.equal(quietResult.shouldAttenuate, false);
  assert.equal(noisyResult.shouldAttenuate, false);
});

test('barge-in is detected over consecutive speech frames during translated playback', () => {
  const gate = new AdaptiveNoiseGate();
  gate.evaluateFrame(0.002, 0, false, 0.12);
  gate.evaluateFrame(0.025, 20, true, 0.12);
  gate.evaluateFrame(0.025, 40, true, 0.12);
  const decision = gate.evaluateFrame(0.025, 60, true, 0.12);
  assert.equal(decision.shouldBargeIn, true);
});
