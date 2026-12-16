import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { draftInstantNextSuggestions, filterFreshSuggestions } from '../server/languageCoach.ts';

const serverSource = fs.readFileSync(fileURLToPath(new URL('../server.ts', import.meta.url)), 'utf8');
const coachSource = fs.readFileSync(fileURLToPath(new URL('../server/languageCoach.ts', import.meta.url)), 'utf8');
const tutorSource = fs.readFileSync(fileURLToPath(new URL('../src/components/learning/RealtimeArabicVoiceTutor.tsx', import.meta.url)), 'utf8');

// 20 rounds × 3 cards: no suggestion can repeat inside the rolling 60-card window.
let shown: string[] = [];
for (let round = 0; round < 20; round += 1) {
  const batch = [0, 1, 2].map((slot) => ({
    targetText: `regression-round-${round}-slot-${slot}`,
    vocalizedText: '',
    romanization: '',
    translationZh: '',
    toneTagZh: 'test',
  }));
  const fresh = filterFreshSuggestions(batch, shown);
  assert.ok(fresh, `round ${round + 1} must retain three fresh cards`);
  assert.equal(fresh.length, 3);
  for (const item of fresh) assert.ok(!shown.includes(item.targetText), 'a recent suggestion was repeated');
  shown = [...shown, ...fresh.map((item) => item.targetText)].slice(-60);
}
assert.equal(new Set(shown).size, 60, 'all 60 suggestions across 20 rounds must be unique');

// Repeats are removed even when the model ignores the DO_NOT_REPEAT instruction.
const guarded = filterFreshSuggestions([
  { targetText: shown[59], vocalizedText: '', romanization: '', translationZh: '', toneTagZh: 'test' },
  { targetText: 'new-card-a', vocalizedText: '', romanization: '', translationZh: '', toneTagZh: 'test' },
  { targetText: 'new-card-b', vocalizedText: '', romanization: '', translationZh: '', toneTagZh: 'test' },
], shown);
assert.deepEqual(guarded?.map((item) => item.targetText), ['new-card-a', 'new-card-b']);

// Instant/local fallback must never return an empty suggestion list.
const instant = draftInstantNextSuggestions({
  targetLang: 'en',
  level: 'beginner',
  tutorDraftText: 'What do you like to do on weekends?',
  lastUserText: 'I like reading.',
  history: [{ role: 'user', text: 'I like reading.' }],
  previousSuggestions: [],
});
assert.ok(instant.nextReplySuggestions.length > 0, 'instant fallback must return usable cards');

// Three explicit learner levels are present in both fast-next and completed-turn coach prompts.
for (const level of ['beginner', 'intermediate', 'advanced']) {
  assert.ok(coachSource.includes(`${level} =`), `missing ${level} difficulty guidance`);
}
assert.ok(serverSource.includes('.slice(-60)'), 'server must keep 60 recent suggestions');
assert.ok(tutorSource.includes('.slice(-60)'), 'client must keep 60 recent suggestions');

console.log('PASS: 20-round / 60-card no-repeat window');
console.log('PASS: model duplicate filtering');
console.log('PASS: instant fallback never blank');
console.log('PASS: beginner / intermediate / advanced prompt guidance');
console.log('PASS: client/server share the 20-round history window');
