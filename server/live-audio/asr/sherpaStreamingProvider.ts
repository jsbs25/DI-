/**
 * ONE LIVE INTELLIGENCE — Milestone 3: Sherpa-ONNX 流式 ASR Provider。
 *
 * 主路（实时 partial）：流式 Zipformer small bilingual zh-en int8
 * + Silero VAD。1 核 RTF ~0.04、内存 ~160MB、Apache-2.0、无钥匙。
 * 覆盖中文与英语；阿语不在此模型范围，走 `FasterWhisperProvider`。
 *
 * 实现：每个会话一个 sidecar 进程（`sherpaSidecar.py`）。
 * 进程异常退出时：上报 onError，不静默重启、不伪造识别结果——
 * 审计 F2 的教训：没有模型时宁可明确报错，也不要假装已连接。
 */

import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSidecar, type SidecarHandle } from './sidecarProcess.ts';
import { decideCorrection, trimCorrectionOverlap } from './correction.ts';
import type {
  AsrEventHandler,
  AsrErrorHandler,
  AsrProvider,
  AsrProviderInfo,
  AsrSessionConfig,
} from './types.ts';
import type { RecognitionEvent } from './types.ts';

const SIDECAR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sherpaSidecar.py');
const MODEL_FILES = [
  'tokens.txt',
  'encoder-epoch-99-avg-1.int8.onnx',
  'decoder-epoch-99-avg-1.int8.onnx',
  'joiner-epoch-99-avg-1.int8.onnx',
];

export interface SherpaStreamingProviderOptions {
  pythonBin?: string;
  /** int8 三件套 + tokens.txt 所在目录（约 50MB）。 */
  modelDir: string;
  /** silero_vad.onnx 路径（约 1.2MB）。 */
  vadModel: string;
  numThreads?: number;
  vadThreshold?: number;
  /** 静音满此值即定稿一段（ms）；阿语建议 500–900，中/英默认 500。 */
  silenceMs?: number;
  minSpeechMs?: number;
  chunkMs?: number;
  /**
   * CORRECTION 第二遍离线复核（补瞬时跳词，见 correction.ts）：
   * FINAL 后把该段音频交给离线模型整段重解，判定采纳才发
   * CORRECTION 事件（同 segmentId、序号更大）。不传=关闭，
   * 行为与旧版完全一致。复核失败/超时只丢修订，FINAL 不受影响。
   */
  corrector?: (pcm: Int16Array, language: string | null) => Promise<string>;
  /** CORRECTION 判定观测（采纳/拒绝原因），供 metrics 与量测。 */
  onCorrectionDecision?: (info: {
    segmentId: string;
    adopt: boolean;
    reason: string;
    similarity: number;
    streamingText: string;
    redecodeText: string;
  }) => void;
}

interface SessionState {
  config: AsrSessionConfig;
  sidecar: SidecarHandle;
  sequenceNumber: number;
  closed: boolean;
  /** endSession 已发起关闭：等 sidecar 退出期间继续收 flush 的尾巴 FINAL。 */
  closing: boolean;
  /** CORRECTION 复核用的会话音频缓冲（环形上限见 MAX_BUFFER_SAMPLES）。 */
  audioChunks: Int16Array[];
  audioSamples: number;
  /** 缓冲首样本在会话流中的绝对位置（丢弃旧块时推进）。 */
  audioBaseSample: number;
  pendingCorrections: Set<Promise<void>>;
  /** 已定稿段文本（CORRECTION 重叠修剪用相邻段）。 */
  finalOrder: string[];
  finalTexts: Map<string, string>;
  nextFinalWaiters: Array<() => void>;
}

/** 复核缓冲上限：180 秒 @16kHz PCM16 ≈ 5.8MB/会话，1G 内存可承受。 */
const MAX_BUFFER_SAMPLES = 180 * 16000;

export class SherpaStreamingProvider implements AsrProvider {
  readonly info: AsrProviderInfo = {
    name: 'sherpa-zipformer-zh-en',
    kind: 'streaming',
    locality: 'local',
    languages: ['zh', 'en'],
    requiresApiKey: false,
    notes:
      'Sherpa-ONNX streaming Zipformer small bilingual zh-en int8 + Silero VAD; ' +
      '1 core RTF ~0.04, RSS ~160MB, Apache-2.0, offline, no API key.',
  };

  private readonly opts: Required<
    Omit<
      SherpaStreamingProviderOptions,
      'modelDir' | 'vadModel' | 'corrector' | 'onCorrectionDecision'
    >
  > &
    Pick<
      SherpaStreamingProviderOptions,
      'modelDir' | 'vadModel' | 'corrector' | 'onCorrectionDecision'
    >;
  private readonly sessions = new Map<string, SessionState>();
  private readonly eventHandlers = new Set<AsrEventHandler>();
  private readonly errorHandlers = new Set<AsrErrorHandler>();
  private availability: boolean | null = null;

  constructor(options: SherpaStreamingProviderOptions) {
    this.opts = {
      pythonBin: options.pythonBin ?? 'python3',
      modelDir: options.modelDir,
      vadModel: options.vadModel,
      numThreads: options.numThreads ?? 1,
      vadThreshold: options.vadThreshold ?? 0.5,
      silenceMs: options.silenceMs ?? 500,
      minSpeechMs: options.minSpeechMs ?? 250,
      chunkMs: options.chunkMs ?? 100,
      corrector: options.corrector,
      onCorrectionDecision: options.onCorrectionDecision,
    };
  }

  async available(): Promise<boolean> {
    if (this.availability !== null) return this.availability;
    const missing = MODEL_FILES.filter((f) => !fs.existsSync(path.join(this.opts.modelDir, f)));
    if (missing.length > 0 || !fs.existsSync(this.opts.vadModel)) {
      this.availability = false;
      return false;
    }
    this.availability = await new Promise<boolean>((resolve) => {
      execFile(
        this.opts.pythonBin,
        ['-c', 'import sherpa_onnx; print(sherpa_onnx.__version__)'],
        { timeout: 20000 },
        (error) => resolve(!error),
      );
    });
    return this.availability;
  }

  async startSession(config: AsrSessionConfig): Promise<void> {
    if (this.sessions.has(config.sessionId)) return;
    if (!(await this.available())) {
      const error = new Error(
        'sherpa-zipformer unavailable: model files or sherpa_onnx runtime missing ' +
          `(modelDir=${this.opts.modelDir}). No fake ASR session created.`,
      );
      this.reportError(error);
      throw error;
    }
    const sidecar = await spawnSidecar(this.opts.pythonBin, SIDECAR, [
      '--model-dir',
      this.opts.modelDir,
      '--vad-model',
      this.opts.vadModel,
      '--num-threads',
      String(this.opts.numThreads),
      '--vad-threshold',
      String(this.opts.vadThreshold),
      '--silence-ms',
      String(this.opts.silenceMs),
      '--min-speech-ms',
      String(this.opts.minSpeechMs),
      '--chunk-ms',
      String(this.opts.chunkMs),
    ]);
    const state: SessionState = {
      config,
      sidecar,
      sequenceNumber: 0,
      closed: false,
      closing: false,
      audioChunks: [],
      audioSamples: 0,
      audioBaseSample: 0,
      pendingCorrections: new Set(),
      finalOrder: [],
      finalTexts: new Map(),
      nextFinalWaiters: [],
    };
    this.sessions.set(config.sessionId, state);
    sidecar.onMessage((message) => this.handleSidecarMessage(state, message));
    sidecar.onExit((code) => {
      if (state.closed || state.closing) return;
      state.closed = true;
      this.sessions.delete(config.sessionId);
      this.reportError(
        new Error(
          `sherpa sidecar exited (session=${config.sessionId}, code=${code}). ` +
            'Recognition stopped; no results fabricated.',
        ),
      );
    });
  }

  private handleSidecarMessage(state: SessionState, message: Record<string, unknown>): void {
    if (state.closed) return;
    const type = message.type;
    if (type === 'error') {
      this.reportError(new Error(`sherpa sidecar: ${String(message.message ?? 'unknown error')}`));
      return;
    }
    if (type !== 'partial' && type !== 'final') return;
    const text = String(message.text ?? '').trim();
    if (!text) return;
    const event: RecognitionEvent = {
      sessionId: state.config.sessionId,
      segmentId: `seg-${Number(message.segment ?? 0)}`,
      sequenceNumber: state.sequenceNumber++,
      speakerId: state.config.speakerId,
      sourceLanguage: state.config.sourceLanguage ?? 'auto',
      text,
      timestamp: Date.now(),
      // Zipformer greedy 解码不提供置信度：绝不虚构，字段省略。
      status: type === 'partial' ? 'PARTIAL' : 'FINAL',
      provider: this.info.name,
    };
    for (const handler of this.eventHandlers) handler(event);
    if (type === 'final') {
      if (!state.finalTexts.has(event.segmentId)) state.finalOrder.push(event.segmentId);
      state.finalTexts.set(event.segmentId, event.text);
      const waiters = state.nextFinalWaiters.splice(0);
      for (const wake of waiters) wake();
      if (this.opts.corrector && !message.rescue) {
        this.scheduleCorrection(state, event, message);
      }
    }
  }

  /** 切出该段音频异步离线复核；采纳才发 CORRECTION，失败静默丢修订。 */
  private scheduleCorrection(
    state: SessionState,
    finalEvent: RecognitionEvent,
    message: Record<string, unknown>,
  ): void {
    const start = Number(message.start_sample);
    const end = Number(message.end_sample);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return;
    // 段首留 0.3 秒裕量（VAD 起点滞后）；太短/太长的段不复核。
    const from = Math.max(state.audioBaseSample, start - 4800);
    const to = Math.min(state.audioBaseSample + state.audioSamples, end);
    if (to - from < 6400 || to - from > 60 * 16000) return;
    const pcm = new Int16Array(to - from);
    let offset = state.audioBaseSample;
    for (const chunk of state.audioChunks) {
      const chunkEnd = offset + chunk.length;
      if (chunkEnd > from && offset < to) {
        const s = Math.max(0, from - offset);
        const e = Math.min(chunk.length, to - offset);
        pcm.set(chunk.subarray(s, e), offset + s - from);
      }
      offset = chunkEnd;
    }
    const configured = (state.config.sourceLanguage ?? 'auto').toLowerCase();
    const language = configured.startsWith('zh')
      ? 'zh'
      : configured.startsWith('en')
        ? 'en'
        : /[㐀-鿿]/.test(finalEvent.text)
          ? 'zh'
          : /[a-zA-Z]/.test(finalEvent.text)
            ? 'en'
            : null;
    const task = (async () => {
      try {
        const redecode = await this.opts.corrector!(pcm, language);
        const decision = decideCorrection(finalEvent.text, redecode, undefined, {
          durationSec: pcm.length / 16000,
          language,
        });
        this.opts.onCorrectionDecision?.({
          segmentId: finalEvent.segmentId,
          adopt: decision.adopt,
          reason: decision.reason,
          similarity: decision.similarity,
          streamingText: finalEvent.text,
          redecodeText: redecode,
        });
        if (!decision.adopt || state.closed) return;
        // 等下一段 FINAL（最多 1.2 秒）做重叠修剪：切片裕量会让
        // 复核文本带下一句开头，不剪会重复。会话关闭中不等。
        const idx = state.finalOrder.indexOf(finalEvent.segmentId);
        if (!state.closing && idx === state.finalOrder.length - 1) {
          await Promise.race([
            new Promise<void>((resolve) => state.nextFinalWaiters.push(resolve)),
            new Promise((resolve) => setTimeout(resolve, 1200)),
          ]);
        }
        if (state.closed) return;
        const at = state.finalOrder.indexOf(finalEvent.segmentId);
        const prevText =
          at > 0 ? (state.finalTexts.get(state.finalOrder[at - 1]) ?? null) : null;
        const nextText =
          at >= 0 && at < state.finalOrder.length - 1
            ? (state.finalTexts.get(state.finalOrder[at + 1]) ?? null)
            : null;
        const event: RecognitionEvent = {
          ...finalEvent,
          sequenceNumber: state.sequenceNumber++,
          text: trimCorrectionOverlap(decision.text, prevText, nextText),
          timestamp: Date.now(),
          status: 'CORRECTION',
          provider: `${this.info.name}+correction`,
        };
        for (const handler of this.eventHandlers) handler(event);
      } catch {
        // 复核路不可用（模型缺失/超时）：FINAL 原样保留，不上报
        // 识别错误——主路结果没错，错的只是没补上跳词。
      }
    })();
    state.pendingCorrections.add(task);
    void task.finally(() => state.pendingCorrections.delete(task));
  }

  async pushAudio(sessionId: string, pcm: Int16Array): Promise<void> {
    const state = this.sessions.get(sessionId);
    if (!state || state.closed) return;
    if (this.opts.corrector) {
      state.audioChunks.push(pcm.slice());
      state.audioSamples += pcm.length;
      while (state.audioSamples > MAX_BUFFER_SAMPLES && state.audioChunks.length > 1) {
        const dropped = state.audioChunks.shift()!;
        state.audioSamples -= dropped.length;
        state.audioBaseSample += dropped.length;
      }
    }
    const data = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString('base64');
    state.sidecar.send({ type: 'audio', data });
  }

  async endSegment(sessionId: string): Promise<void> {
    const state = this.sessions.get(sessionId);
    if (!state || state.closed) return;
    state.sidecar.send({ type: 'flush' });
  }

  async endSession(sessionId: string): Promise<void> {
    const state = this.sessions.get(sessionId);
    if (!state) return;
    this.sessions.delete(sessionId);
    // 先发 flush(final=True) 并等 sidecar 把尾巴 FINAL 发完再关闭：
    // 最后一段的定稿、尾巴抢救结果都在这次 flush 里。旧顺序先置
    // closed=true 再发 flush，handleSidecarMessage 开头的
    // `if (state.closed) return` 会把这些 FINAL 全部丢掉（实测
    // 0.wav 尾字抢救结果到不了消费者）。closing 期间继续收事件，
    // onExit 不把这次预期退出当异常上报。
    state.closing = true;
    const exited = new Promise<void>((resolve) => {
      state.sidecar.onExit(() => resolve());
    });
    try {
      state.sidecar.send({ type: 'flush', final: true });
      state.sidecar.send({ type: 'shutdown' });
    } catch {
      // ignore — kill anyway
    }
    // sidecar 处理完 flush（尾巴抢救最坏要多窗口重解码）才读 shutdown
    // 退出；等它退出，2s 上限兜底（进程已死等不到退出事件时）。
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 2000))]);
    // 等 CORRECTION 复核收尾（最后一句的跳词也要补）；30 秒上限，
    // 超时丢修订不堵会话关闭。
    if (state.pendingCorrections.size > 0) {
      await Promise.race([
        Promise.allSettled([...state.pendingCorrections]),
        new Promise((resolve) => setTimeout(resolve, 30000)),
      ]);
    }
    state.closed = true;
    state.sidecar.kill();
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
    for (const sessionId of [...this.sessions.keys()]) {
      await this.endSession(sessionId);
    }
  }
}
