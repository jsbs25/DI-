/**
 * ONE LIVE INTELLIGENCE — Milestone 3: faster-whisper 整句 ASR Provider。
 *
 * 阿语路（按 VAD 切句、整句识别，非流式）：faster-whisper tiny int8。
 * 1 核 RTF 0.07–0.29、内存 ~277MB、MIT、无钥匙。
 * 只出 FINAL，不出 PARTIAL——Whisper 类模型本质非流式，不假装流式。
 * 切句在 sidecar 里用 Silero VAD 做（`fasterWhisperSidecar.py`）。
 *
 * 延迟诚实说明：延迟 = 切句长度 + 解码时间，通常 1–3 秒/句。
 * 阿语流式缺口待 2G 内存机器或更小阿语流式模型出现后再升级（见研究报告 §7）。
 */

import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSidecar, type SidecarHandle } from './sidecarProcess.ts';
import type {
  AsrEventHandler,
  AsrErrorHandler,
  AsrProvider,
  AsrProviderInfo,
  AsrSessionConfig,
} from './types.ts';
import type { RecognitionEvent } from './types.ts';

const SIDECAR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fasterWhisperSidecar.py');

export interface FasterWhisperProviderOptions {
  pythonBin?: string;
  model?: string;
  computeType?: string;
  /** silero_vad.onnx 路径（约 1.2MB）。 */
  vadModel: string;
  vadThreshold?: number;
  minSpeechMs?: number;
  minSilenceMs?: number;
}

interface SessionState {
  config: AsrSessionConfig;
  buffered: Int16Array[];
  bufferedSamples: number;
  segmentCounter: number;
  sequenceNumber: number;
  closed: boolean;
}

export class FasterWhisperProvider implements AsrProvider {
  readonly info: AsrProviderInfo = {
    name: 'faster-whisper-tiny',
    kind: 'non-streaming',
    locality: 'local',
    languages: ['ar', 'zh', 'en'],
    requiresApiKey: false,
    notes:
      'faster-whisper tiny int8, VAD-segmented utterance recognition; ' +
      'FINAL only (no PARTIAL — Whisper is non-streaming by nature); ' +
      '1 core RTF 0.07-0.29, RSS ~277MB, MIT, offline, no API key.',
  };

  private readonly opts: Required<Omit<FasterWhisperProviderOptions, 'vadModel'>> &
    Pick<FasterWhisperProviderOptions, 'vadModel'>;
  private readonly sessions = new Map<string, SessionState>();
  private readonly eventHandlers = new Set<AsrEventHandler>();
  private readonly errorHandlers = new Set<AsrErrorHandler>();
  private availability: boolean | null = null;
  private sidecar: SidecarHandle | null = null;
  private sidecarReady: Promise<SidecarHandle> | null = null;
  private closing = false;
  private requestCounter = 0;
  private readonly pending = new Map<
    number,
    {
      resolve: (text: string) => void;
      reject: (error: Error) => void;
      /** 会话整句路带 state 并发 FINAL 事件；CORRECTION 复核路为 null，只回文本。 */
      state: SessionState | null;
    }
  >();

  constructor(options: FasterWhisperProviderOptions) {
    this.opts = {
      pythonBin: options.pythonBin ?? 'python3',
      model: options.model ?? 'tiny',
      computeType: options.computeType ?? 'int8',
      vadModel: options.vadModel,
      vadThreshold: options.vadThreshold ?? 0.5,
      minSpeechMs: options.minSpeechMs ?? 250,
      minSilenceMs: options.minSilenceMs ?? 500,
    };
  }

  async available(): Promise<boolean> {
    if (this.availability !== null) return this.availability;
    if (!fs.existsSync(this.opts.vadModel)) {
      this.availability = false;
      return false;
    }
    this.availability = await new Promise<boolean>((resolve) => {
      execFile(
        this.opts.pythonBin,
        ['-c', 'import faster_whisper; print("ok")'],
        { timeout: 30000 },
        (error) => resolve(!error),
      );
    });
    return this.availability;
  }

  private async ensureSidecar(): Promise<SidecarHandle> {
    if (this.sidecar) return this.sidecar;
    if (this.sidecarReady) return this.sidecarReady;
    // 同步占位再 await：并发 CORRECTION 复核同时进来时，旧写法
    // 在 await available() 处让出，每个调用者都新起一个 sidecar
    // 进程（实测 4 路并发漏出 4 个 fw 进程各 ~195MB，1G 直接爆）。
    this.sidecarReady = (async () => {
      if (!(await this.available())) {
        this.sidecarReady = null;
        throw new Error(
          'faster-whisper unavailable: faster_whisper runtime or VAD model missing ' +
            `(vadModel=${this.opts.vadModel}). No fake ASR session created.`,
        );
      }
      return this.spawnFwSidecar();
    })();
    return this.sidecarReady;
  }

  private spawnFwSidecar(): Promise<SidecarHandle> {
    return spawnSidecar(this.opts.pythonBin, SIDECAR, [
      '--model',
      this.opts.model,
      '--compute-type',
      this.opts.computeType,
      '--vad-model',
      this.opts.vadModel,
      '--vad-threshold',
      String(this.opts.vadThreshold),
      '--min-speech-ms',
      String(this.opts.minSpeechMs),
      '--min-silence-ms',
      String(this.opts.minSilenceMs),
    ])
      .then((handle) => {
        this.sidecar = handle;
        handle.onMessage((message) => this.handleSidecarMessage(message));
        handle.onExit((code) => {
          this.sidecar = null;
          this.sidecarReady = null;
          if (this.closing) return; // 正常 close() 关掉的不算错
          const error = new Error(`faster-whisper sidecar exited (code=${code}). Recognition stopped.`);
          for (const [, pending] of this.pending) pending.reject(error);
          this.pending.clear();
          this.reportError(error);
        });
        return handle;
      })
      .catch((error: unknown) => {
        this.sidecarReady = null;
        throw error;
      });
  }

  private handleSidecarMessage(message: Record<string, unknown>): void {
    if (message.type === 'error') {
      this.reportError(new Error(`faster-whisper sidecar: ${String(message.message ?? 'unknown error')}`));
      return;
    }
    if (message.type !== 'result') return;
    const id = Number(message.id);
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    const { state } = pending;
    const segments = Array.isArray(message.segments)
      ? (message.segments as Array<{ text?: unknown }>)
      : [];
    const language = typeof message.language === 'string' ? message.language : null;
    const joined = segments
      .map((s) => String(s.text ?? '').trim())
      .filter(Boolean)
      .join(' ');
    if (!state) {
      // CORRECTION 复核路：只回整段文本，不发事件（事件由流式路发）。
      pending.resolve(joined);
      return;
    }
    if (segments.length === 0) {
      // VAD 没切出语音段：静音，不出事件（不出空 FINAL）。
      pending.resolve('');
      return;
    }
    for (const segment of segments) {
      const text = String(segment.text ?? '').trim();
      if (!text) continue;
      const event: RecognitionEvent = {
        sessionId: state.config.sessionId,
        segmentId: `seg-${state.segmentCounter++}`,
        sequenceNumber: state.sequenceNumber++,
        speakerId: state.config.speakerId,
        sourceLanguage: language ?? state.config.sourceLanguage ?? 'auto',
        text,
        timestamp: Date.now(),
        // faster-whisper 只有 avg_logprob（解码分数），不是校准置信度：省略。
        status: 'FINAL',
        provider: this.info.name,
      };
      for (const handler of this.eventHandlers) handler(event);
    }
    pending.resolve(joined);
  }

  /**
   * 离线整段复核（CORRECTION 第二遍）：给一段已定稿音频，同步回
   * 复核文本，不发识别事件。与阿语整句路共用同一 sidecar 进程
   * （1G 内存下不多起进程）。language 传 'zh'/'en'/'ar'，null=自检。
   */
  async transcribeAudio(pcm: Int16Array, language: string | null): Promise<string> {
    const sidecar = await this.ensureSidecar();
    const id = ++this.requestCounter;
    const data = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString('base64');
    return new Promise<string>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, state: null });
      try {
        sidecar.send({ type: 'transcribe', id, data, language });
      } catch (error) {
        this.pending.delete(id);
        reject(error as Error);
      }
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error('faster-whisper correction transcribe timed out after 60s'));
        }
      }, 60000).unref?.();
    });
  }

  async startSession(config: AsrSessionConfig): Promise<void> {
    if (this.sessions.has(config.sessionId)) return;
    this.sessions.set(config.sessionId, {
      config,
      buffered: [],
      bufferedSamples: 0,
      segmentCounter: 0,
      sequenceNumber: 0,
      closed: false,
    });
    // 后台预热 sidecar（进程+模型加载）：此前等第一句 endSegment 才
    // 冷启动，2026-12-12 shadow 核验实测阿语首定稿 48.7 秒。
    // 预热失败经 onError 上报（接线层 new 模式据此切回旧路），不静默。
    void this.ensureSidecar().catch((error: unknown) => {
      this.reportError(error instanceof Error ? error : new Error(String(error)));
    });
  }

  async pushAudio(sessionId: string, pcm: Int16Array): Promise<void> {
    const state = this.sessions.get(sessionId);
    if (!state || state.closed) return;
    state.buffered.push(pcm.slice());
    state.bufferedSamples += pcm.length;
  }

  async endSegment(sessionId: string): Promise<void> {
    const state = this.sessions.get(sessionId);
    if (!state || state.closed || state.bufferedSamples === 0) return;
    const merged = new Int16Array(state.bufferedSamples);
    let offset = 0;
    for (const chunk of state.buffered) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    state.buffered = [];
    state.bufferedSamples = 0;
    const sidecar = await this.ensureSidecar();
    const id = ++this.requestCounter;
    const data = Buffer.from(merged.buffer, merged.byteOffset, merged.byteLength).toString('base64');
    await new Promise<string>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, state });
      try {
        sidecar.send({ type: 'transcribe', id, data, language: state.config.sourceLanguage ?? null });
      } catch (error) {
        this.pending.delete(id);
        reject(error as Error);
      }
      // 单句识别无总超时会无限挂起：120 秒兜底（tiny 1 核上 30 秒音频约 9 秒）。
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error('faster-whisper transcribe timed out after 120s'));
        }
      }, 120000).unref?.();
    });
  }

  async endSession(sessionId: string): Promise<void> {
    const state = this.sessions.get(sessionId);
    if (!state) return;
    // 先把剩余缓冲识别完（endSegment 要求会话未关闭），再标记关闭。
    try {
      await this.endSegment(sessionId);
    } catch {
      this.reportError(new Error(`final segment transcribe failed (session=${sessionId})`));
    }
    state.closed = true;
    this.sessions.delete(sessionId);
  }

  onEvent(handler: AsrEventHandler): () => void {
    this.eventHandlers.add(handler);
    return () => {
      this.eventHandlers.delete(handler);
    };
  }

  onError(handler: AsrErrorHandler): () => void {
    this.errorHandlers.add(handler);
    return () => {
      this.errorHandlers.delete(handler);
    };
  }

  private reportError(error: Error): void {
    for (const handler of this.errorHandlers) handler(error);
  }

  async close(): Promise<void> {
    this.closing = true;
    for (const sessionId of [...this.sessions.keys()]) {
      await this.endSession(sessionId);
    }
    // 注意：onExit 回调会在 sidecar 退出时把 this.sidecar 置 null，
    // 所以先取本地引用再操作，不能事后读 this.sidecar.kill()。
    const sidecar = this.sidecar;
    this.sidecar = null;
    this.sidecarReady = null;
    if (sidecar) {
      try {
        sidecar.send({ type: 'shutdown' });
      } catch {
        // ignore
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
      sidecar.kill();
    }
  }
}
