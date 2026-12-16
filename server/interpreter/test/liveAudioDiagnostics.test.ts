import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateLiveAudioOutputDiagnostics } from '../liveAudioDiagnostics.ts';

test('PCM16 24kHz mono output duration is measured from actual audio bytes', () => {
  const result = calculateLiveAudioOutputDiagnostics({
    audioByteLength: 48_000,
    audioChunkCount: 5,
    transcript: 'Hello world',
  });
  assert.equal(result.audioDurationMs, 1_000);
  assert.equal(result.audioChunkCount, 5);
  assert.equal(result.transcriptCharacterCount, 11);
  assert.equal(result.audioMsPerTranscriptCharacter, 90.9);
});

test('diagnostics handle Unicode transcript length by code point, not UTF-16 code units', () => {
  const result = calculateLiveAudioOutputDiagnostics({
    audioByteLength: 24_000,
    audioChunkCount: 3,
    transcript: '你好مرحبا',
  });
  assert.equal(result.audioDurationMs, 500);
  assert.equal(result.transcriptCharacterCount, 7);
});

test('missing transcription does not invent a text/audio consistency ratio', () => {
  const result = calculateLiveAudioOutputDiagnostics({
    audioByteLength: 96_000,
    audioChunkCount: 8,
    transcript: '',
  });
  assert.equal(result.audioDurationMs, 2_000);
  assert.equal(result.transcriptCharacterCount, 0);
  assert.equal(result.audioMsPerTranscriptCharacter, null);
});

test('diagnostics flag an unusually long audio stream without cutting or rewriting it', () => {
  const result = calculateLiveAudioOutputDiagnostics({
    audioByteLength: 273_600,
    audioChunkCount: 24,
    transcriptCharacterCount: 14,
    transcriptWordCount: 3,
    targetLanguage: 'es',
  });
  assert.equal(result.audioDurationMs, 5_700);
  assert.equal(result.potentialAudioOverrun, true);
});

test('normal slow speech is not flagged for an ordinary short translated sentence', () => {
  const result = calculateLiveAudioOutputDiagnostics({
    audioByteLength: 96_000,
    audioChunkCount: 8,
    transcriptCharacterCount: 24,
    transcriptWordCount: 5,
    targetLanguage: 'ar',
  });
  assert.equal(result.audioDurationMs, 2_000);
  assert.equal(result.potentialAudioOverrun, false);
});
