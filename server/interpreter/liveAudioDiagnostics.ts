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
}

export function calculateLiveAudioOutputDiagnostics(opts: {
  audioByteLength: number;
  audioChunkCount: number;
  transcript?: string;
  transcriptCharacterCount?: number;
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

  return {
    audioDurationMs,
    audioChunkCount,
    transcriptCharacterCount,
    audioMsPerTranscriptCharacter:
      transcriptCharacterCount > 0
        ? Math.round((audioDurationMs / transcriptCharacterCount) * 10) / 10
        : null,
  };
}
