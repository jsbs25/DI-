import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AdaptiveQuietSpeechController,
  IDLE_STANDBY_GAIN,
  MAX_ADAPTIVE_GAIN,
} from './adaptiveSpeechFrontEnd.ts';

test('lifts quiet whisper speech cleanly without pumping silence', () => {
  const ctrl = new AdaptiveQuietSpeechController();
  let t = 1000;
  // 1. Quiet room baseline (~ -54dBFS raw)
  for (let i = 0; i < 25; i++) {
    t += 32;
    ctrl.stepFromPostGainRms(0.0018 * ctrl.getCurrentGain(), t);
  }
  const idleGain = ctrl.getCurrentGain();
  assert.ok(idleGain <= IDLE_STANDBY_GAIN + 0.25, `idle gain should stay near standby, got ${idleGain}`);

  // 2. User speaks very softly (~ -40dBFS raw = 0.01 RMS)
  let last = ctrl.stepFromPostGainRms(0.01 * ctrl.getCurrentGain(), t + 32);
  for (let i = 0; i < 20; i++) {
    t += 32;
    last = ctrl.stepFromPostGainRms(0.01 * ctrl.getCurrentGain(), t);
  }
  assert.equal(last.telemetry.speechActive, true);
  assert.ok(last.nextGain > 4.5, `whisper should receive substantial adaptive gain lift, got ${last.nextGain}`);
  assert.ok(last.nextGain <= MAX_ADAPTIVE_GAIN + 0.01);
  assert.ok(last.telemetry.dbFs > -26, `lifted whisper should reach clear ASR zone, got ${last.telemetry.dbFs} dBFS`);

  // 3. User suddenly speaks loudly (~ -8dBFS raw = 0.4 RMS) -> gain drops rapidly to avoid clipping
  for (let i = 0; i < 8; i++) {
    t += 32;
    last = ctrl.stepFromPostGainRms(0.4 * ctrl.getCurrentGain(), t);
  }
  assert.ok(last.nextGain < 1.3, `loud speech must duck quickly, got ${last.nextGain}`);
});
