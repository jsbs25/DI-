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
}

interface SessionState {
  config: AsrSessionConfig;
  sidecar: SidecarHandle;
  sequenceNumber: number;
  closed: boolean;
  /** endSession 已发起关闭：等 sidecar 退出期间继续收 flush 的尾巴 FINAL。 */
  closing: boolean;
}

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

  private readonly opts: Required<Omit<SherpaStreamingProviderOptions, 'modelDir' | 'vadModel'>> &
    Pick<SherpaStreamingProviderOptions, 'modelDir' | 'vadModel'>;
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
    const state: SessionState = { config, sidecar, sequenceNumber: 0, closed: false, closing: false };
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
  }

  async pushAudio(sessionId: string, pcm: Int16Array): Promise<void> {
    const state = this.sessions.get(sessionId);
    if (!state || state.closed) return;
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
