/**
 * ONE-ULI Layer 2: Streaming Cognition & Incremental ASR Coordinator
 *
 * Explicitly implements BOTH chunking strategies required by ONE-ULI:
 * 1. `fixed`: deterministic fixed-window chunking with configurable overlap context.
 * 2. `dynamic`: VAD-driven acoustic valley + overlap + max-duration anti-starvation chunking.
 *
 * Manages overlap context buffers, incremental ASR calls, and clean stage timing.
 */
import type { SpeechRecognitionAdapter, SpeechRecognitionResponse } from '../adapters/contracts.ts';
import { AudioPerceptionPipeline } from '../perception/audioPerception.ts';
import { AudioBackpressureRingBuffer } from '../audio-stream/ringBuffer.ts';
import type {
  ArabicDialectVariant,
  AudioFramePacket,
  AudioQualityReport,
  UliExecutionContext,
  UliLanguageCode,
} from '../types.ts';

export type ChunkingStrategy = 'fixed' | 'dynamic';

export interface StreamingAsrConfig {
  strategy: ChunkingStrategy;
  sampleRate: number;
  /** Fixed mode: emit every N ms of audio. Dynamic mode: minimum speech window before emit. */
  minChunkMs: number;
  /** Hard maximum window so continuous rapid speech never starves output. */
  maxChunkMs: number;
  /** Overlap audio carried from previous chunk for seamless word-boundary recognition. */
  overlapMs: number;
  /** Dynamic mode: silence duration triggering an utterance endpoint flush. */
  endpointSilenceMs: number;
}

export interface AsrChunkEmission {
  chunkId: string;
  strategyUsed: ChunkingStrategy;
  isFinalEndpoint: boolean;
  audioDurationMs: number;
  overlapMs: number;
  queueWaitMs: number;
  asrInferenceMs: number;
  quality: AudioQualityReport;
  speakerClusterId: string;
  asr: SpeechRecognitionResponse;
}

export class StreamingAsrCoordinator {
  private readonly cfg: StreamingAsrConfig;
  private readonly perception: AudioPerceptionPipeline;
  private readonly ringBuffer: AudioBackpressureRingBuffer;
  private readonly activeChunks: Buffer[] = [];
  private activeBytes = 0;
  private overlapTail: Buffer = Buffer.alloc(0);
  private speechAccumulatedMs = 0;
  private trailingSilenceMs = 0;
  private chunkCounter = 0;
  private firstSpeechTimestampMs = 0;
  private lastQuality: AudioQualityReport | null = null;
  private lastSpeakerClusterId = 'spk_1';

  constructor(config?: Partial<StreamingAsrConfig>) {
    this.cfg = {
      strategy: config?.strategy ?? 'dynamic',
      sampleRate: config?.sampleRate ?? 16000,
      minChunkMs: config?.minChunkMs ?? 480,
      maxChunkMs: config?.maxChunkMs ?? 2400,
      overlapMs: config?.overlapMs ?? 200,
      endpointSilenceMs: config?.endpointSilenceMs ?? 650,
    };
    this.perception = new AudioPerceptionPipeline({ targetSampleRate: this.cfg.sampleRate });
    this.ringBuffer = new AudioBackpressureRingBuffer();
  }

  private bytesPerMs(): number {
    return (this.cfg.sampleRate * 2) / 1000;
  }

  /**
   * Pushes one real PCM16 frame through perception -> backpressure buffer -> chunking policy.
   * When chunk policy triggers, invokes the provided SpeechRecognitionAdapter cleanly.
   */
  async ingestFrame(
    frame: AudioFramePacket,
    asrAdapter: SpeechRecognitionAdapter,
    opts: {
      languageHint?: UliLanguageCode;
      dialectHint?: ArabicDialectVariant;
      promptBiasTerms?: string[];
      context: UliExecutionContext;
    },
  ): Promise<AsrChunkEmission | null> {
    this.ringBuffer.push(frame, frame.receivedAtMs);
    const readyFrames = this.ringBuffer.drainFresh(frame.receivedAtMs);
    if (readyFrames.length === 0) return null;

    let shouldEmit = false;
    let isEndpoint = false;
    let queueWaitMs = 0;

    for (const pkt of readyFrames) {
      const processed = this.perception.processFrame(
        pkt.pcm16,
        pkt.sampleRate,
        pkt.channels,
        pkt.receivedAtMs,
      );
      this.lastQuality = processed.quality;
      this.lastSpeakerClusterId = processed.speakerClusterId;
      queueWaitMs = Math.max(0, Date.now() - pkt.receivedAtMs);

      const frameMs = processed.denoisedPcm16.length / this.bytesPerMs();
      if (this.cfg.strategy === 'fixed') {
        this.activeChunks.push(processed.denoisedPcm16);
        this.activeBytes += processed.denoisedPcm16.length;
        this.speechAccumulatedMs += frameMs;
        if (this.speechAccumulatedMs >= this.cfg.minChunkMs) {
          shouldEmit = true;
          isEndpoint = !processed.vadActive && this.trailingSilenceMs >= this.cfg.endpointSilenceMs;
        }
      } else {
        // Dynamic VAD + semantic-safe overlap chunking
        if (processed.vadActive) {
          if (this.firstSpeechTimestampMs === 0) {
            this.firstSpeechTimestampMs = pkt.capturedAtMs;
          }
          this.activeChunks.push(processed.denoisedPcm16);
          this.activeBytes += processed.denoisedPcm16.length;
          this.speechAccumulatedMs += frameMs;
          this.trailingSilenceMs = 0;

          if (this.speechAccumulatedMs >= this.cfg.maxChunkMs) {
            shouldEmit = true;
            isEndpoint = false;
          }
        } else if (this.activeBytes > 0) {
          this.activeChunks.push(processed.denoisedPcm16);
          this.activeBytes += processed.denoisedPcm16.length;
          this.trailingSilenceMs += frameMs;
          if (this.trailingSilenceMs >= this.cfg.endpointSilenceMs) {
            shouldEmit = true;
            isEndpoint = true;
          } else if (
            this.speechAccumulatedMs >= this.cfg.minChunkMs &&
            this.trailingSilenceMs >= 160
          ) {
            // Natural micro-pause valley: emit incremental partial without cutting final utterance
            shouldEmit = true;
            isEndpoint = false;
          }
        }
      }
    }

    if (!shouldEmit || this.activeBytes === 0) {
      return null;
    }

    return await this.emitChunk(asrAdapter, isEndpoint, queueWaitMs, opts);
  }

  async flush(
    asrAdapter: SpeechRecognitionAdapter,
    opts: {
      languageHint?: UliLanguageCode;
      dialectHint?: ArabicDialectVariant;
      promptBiasTerms?: string[];
      context: UliExecutionContext;
    },
  ): Promise<AsrChunkEmission | null> {
    if (this.activeBytes === 0) return null;
    return await this.emitChunk(asrAdapter, true, 0, opts);
  }

  getBufferStats() {
    return this.ringBuffer.getStats();
  }

  reset(): void {
    this.activeChunks.length = 0;
    this.activeBytes = 0;
    this.overlapTail = Buffer.alloc(0);
    this.speechAccumulatedMs = 0;
    this.trailingSilenceMs = 0;
    this.firstSpeechTimestampMs = 0;
    this.perception.reset();
    this.ringBuffer.clear();
  }

  private async emitChunk(
    asrAdapter: SpeechRecognitionAdapter,
    isFinalEndpoint: boolean,
    queueWaitMs: number,
    opts: {
      languageHint?: UliLanguageCode;
      dialectHint?: ArabicDialectVariant;
      promptBiasTerms?: string[];
      context: UliExecutionContext;
    },
  ): Promise<AsrChunkEmission> {
    const body = Buffer.concat(this.activeChunks);
    const payload = this.overlapTail.length > 0 ? Buffer.concat([this.overlapTail, body]) : body;
    const overlapBytes = Math.min(body.length, Math.floor(this.cfg.overlapMs * this.bytesPerMs()));
    const appliedOverlapMs = Math.round(this.overlapTail.length / this.bytesPerMs());

    // Keep overlap tail for continuity unless this is a completed utterance endpoint
    if (isFinalEndpoint) {
      this.overlapTail = Buffer.alloc(0);
      this.firstSpeechTimestampMs = 0;
    } else if (overlapBytes > 0) {
      this.overlapTail = Buffer.from(body.subarray(body.length - overlapBytes));
    }

    this.activeChunks.length = 0;
    this.activeBytes = 0;
    this.speechAccumulatedMs = 0;
    this.trailingSilenceMs = 0;

    const started = performance.now();
    const asr = await asrAdapter.transcribe({
      pcm16: payload,
      sampleRate: this.cfg.sampleRate,
      languageHint: opts.languageHint,
      dialectHint: opts.dialectHint,
      promptBiasTerms: opts.promptBiasTerms,
      isFinalChunk: isFinalEndpoint,
      context: opts.context,
    });
    const asrInferenceMs = Number((performance.now() - started).toFixed(3));
    const chunkId = `chk_${++this.chunkCounter}`;

    return {
      chunkId,
      strategyUsed: this.cfg.strategy,
      isFinalEndpoint,
      audioDurationMs: Math.round(payload.length / this.bytesPerMs()),
      overlapMs: appliedOverlapMs,
      queueWaitMs,
      asrInferenceMs,
      quality: this.lastQuality ?? {
        rms: 0,
        peak: 0,
        dcOffset: 0,
        zeroCrossingRate: 0,
        estimatedNoiseFloorRms: 0.002,
        estimatedSnrDb: 0,
        clippingRatio: 0,
        speechDetected: true,
        qualityGrade: 'good',
      },
      speakerClusterId: this.lastSpeakerClusterId,
      asr,
    };
  }
}
