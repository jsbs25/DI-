/**
 * Content-free diagnostics for the speech-to-speech output stream.
 * PCM16 mono duration is derived from bytes and sample rate; only counts and
 * timings are emitted, never transcript contents or audio payloads.
 */
export interface LiveAudioOutputDiagnostics {
  audioDurationMs: number;
  audioChunkCount: number;
  transcriptCharacterCount: number;
  audioMsPerTranscriptCharacter: number | null;
  estimatedSpeechDurationMs: number | null;
  potentialAudioOverrun: boolean;
}

export function calculateLiveAudioOutputDiagnostics(opts: {
  audioByteLength: number;
  audioChunkCount: number;
  transcript?: string;
  transcriptCharacterCount?: number;
  transcriptWordCount?: number;
  targetLanguage?: string;
  sampleRate?: number;
}): LiveAudioOutputDiagnostics {
  const sampleRate = Number(opts.sampleRate ?? 24_000);
  const byteLength = Math.max(0, Math.floor(Number(opts.audioByteLength) || 0));
  const audioChunkCount = Math.max(0, Math.floor(Number(opts.audioChunkCount) || 0));
  const suppliedCharacterCount = Number(opts.transcriptCharacterCount);
  const transcriptCharacterCount =
    Number.isFinite(suppliedCharacterCount) && suppliedCharacterCount >= 0
      ? Math.floor(suppliedCharacterCount)
      : Array.from(String(opts.transcript || '').trim()).length;
  const audioDurationMs =
    Number.isFinite(sampleRate) && sampleRate > 0
      ? Math.round((byteLength * 1000) / (sampleRate * 2))
      : 0;
  const targetBase = String(opts.targetLanguage || 'en').toLowerCase().split(/[-_]/)[0];
  const isCharacterTimedLanguage = targetBase === 'zh' || targetBase === 'ja' || targetBase === 'ko';
  const speechUnits = isCharacterTimedLanguage
    ? transcriptCharacterCount
    : Math.max(0, Math.floor(Number(opts.transcriptWordCount) || 0));
  const estimatedSpeechDurationMs =
    transcriptCharacterCount > 0
      ? Math.max(
          500,
          Math.round((speechUnits / (isCharacterTimedLanguage ? 4.5 : 2.8)) * 1000),
        )
      : null;
  // Broad guard band: diagnostics only. Never cut audio automatically from this estimate.
  const overrunThresholdMs =
    estimatedSpeechDurationMs === null
      ? Number.POSITIVE_INFINITY
      : Math.max(2_800, estimatedSpeechDurationMs * 2.5 + 900);

  return {
    audioDurationMs,
    audioChunkCount,
    transcriptCharacterCount,
    audioMsPerTranscriptCharacter:
      transcriptCharacterCount > 0
        ? Math.round((audioDurationMs / transcriptCharacterCount) * 10) / 10
        : null,
    estimatedSpeechDurationMs,
    potentialAudioOverrun:
      estimatedSpeechDurationMs !== null && audioDurationMs > overrunThresholdMs,
  };
}
