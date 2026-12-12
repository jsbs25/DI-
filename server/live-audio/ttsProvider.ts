/**
 * ONE LIVE INTELLIGENCE — Milestone 9: TTS Provider + 播放队列
 *
 * 规格：spec-2026-12-12.md 第九部分（语音合成与自动播放）。
 *
 * 架构：Provider 可替换。三种 Provider 并存，默认仍走现有配置：
 *
 *   1. `existing`（默认）—— 现有同声传译 TTS：`synthesizeInterpreterSpeech`
 *      （Gemini 3.8 Flash Lite TTS，默认声 Kore → OpenAI gpt-4o-mini-tts 兜底）。
 *      现有语音配置（全站 Google Charon / 同声传译 Kore）一律不动。
 *      切换条件（满足全部才可切走，见 `resolveProviderKind()`）：
 *        a. 现有云端 TTS 不可用（无 Key / 配额耗尽 / 连续失败），且
 *        b. 目标 Provider 已在服务器上装好（Sherpa 需模型目录 + sherpa-onnx；
 *           system 需浏览器支持 speechSynthesis），且
 *        c. 目标语音已由真人试听接受（音质主观项，OSS 研究报告记为“未测”）。
 *      在此之前，`getDefaultTtsProvider()` 永远返回 `existing`。
 *
 *   2. `sherpa-onnx`（可选，默认关闭）—— 离线免费开源 TTS，统一跑在
 *      Sherpa-ONNX OfflineTts 运行时（OSS 研究报告 §4.2 实测：1 核 RTF 0.12–0.20）：
 *        中文 Matcha zh-baker / 英语 VITS Piper en_US-lessac-medium /
 *        阿语 Piper 原生 ar_JO-kareem-medium（约旦男声，sherpa 2.x 无阿语 lexicon，
 *        故阿语走 piper-tts 原生包兜底，见 sherpaTtsBridge.py）。
 *      开启条件：`ONE_TTS_SHERPA_ENABLED=1` + `ONE_TTS_SHERPA_MODEL_DIR` 指向模型目录
 *      + 服务器装有 sherpa-onnx（Python）。未满足时 `available()` 为 false，
 *      绝不静默降级为别的声音——调用方会收到明确的不可用错误。
 *
 *   3. `system`（可选）—— 系统原生 TTS。服务端不合成音频，只返回一条
 *      `system-tts` 播放指令，由浏览器 `speechSynthesis` 执行（零部署成本、
 *      零服务端内存；发音/音色不可控、无约旦阿语保证，仅作手机端兜底）。
 *
 * 播放队列（TtsPlaybackQueue）：
 *   - 按 segmentId 管理播放状态，串行合成、按序下发，绝不因后续翻译回得慢
 *     而重复播放之前的句子；同一 segmentId / 同一文本只播一次。
 *   - 暂停 / 恢复 / 语速 / 音量 / 语音选择 / 中断当前播放。
 *   - 防回声：播放期间 + 播放结束后的尾随窗口内，`shouldSuppressRecognition()`
 *     为 true——上行识别输入应被暂停/抑制，防止扬声器声音重新进入识别引擎。
 *     这是服务端一半：客户端（audioEngine / wsBridge 集成时）须在播放窗口内
 *     实际停掉上行或提高门限；本模块只提供门控状态与事件，不假装已消除回声。
 *     （审计问题 10：现有缓解只有 echoCancellation + 客户端弱路由，本模块补
 *     服务端播放状态感知；完整闭环需 M9 客户端接线，见阶段报告。）
 *
 * 注意：服务端只负责合成与下发顺序；真正的“出声”在浏览器完成。
 * 客户端须把播放开始/结束回传（`notifyPlaybackStarted/Ended`），回声门才准确；
 * 若客户端不回传，门控退化为“按音频时长估算的播放窗口”（见 EchoGuard）。
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { synthesizeInterpreterSpeech } from '../interpreter/translationEngine';

// ---------------------------------------------------------------------------
// 类型
// ---------------------------------------------------------------------------

export type TtsLanguage = 'zh' | 'en' | 'ar';
export type TtsProviderKind = 'existing' | 'sherpa-onnx' | 'system';

export type TtsPlaybackStatus =
  | 'queued'
  | 'synthesizing'
  | 'playing'
  | 'paused'
  | 'done'
  | 'interrupted'
  | 'failed'
  | 'skipped-duplicate';

/** 音频引用：内联 base64（现有 `session.output_audio.wav` 流程）或 URL 或系统 TTS 指令。 */
export type TtsAudioRef =
  | { kind: 'base64'; mimeType: string; base64: string }
  | { kind: 'url'; url: string }
  | {
      kind: 'system-tts';
      text: string;
      language: string;
      voice?: string;
      rate: number;
      volume: number;
    };

export interface TtsPlaybackItem {
  segmentId: string;
  text: string;
  language: string;
  voice: string;
  rate: number;
  volume: number;
  status: TtsPlaybackStatus;
  /** 合成出的音频；system Provider 下为 system-tts 指令（无音频字节）。 */
  audio?: TtsAudioRef;
  /** audio.kind === 'url' 时才有值；本模块暂不建 HTTP 音频端点，保留字段供后续接线。 */
  audioUrl?: string;
  provider: TtsProviderKind;
  /** 合成耗时（毫秒）；system Provider 为 0（无服务端合成）。 */
  synthesisMs?: number;
  /** 音频时长（毫秒）；WAV 可从文件头算出，MP3 未测时为 undefined，不编造。 */
  audioDurationMs?: number;
  /** 实时因子 = 合成耗时 / 音频时长；<1 表示快于实时。 */
  rtf?: number;
  enqueuedAt: number;
  startedAt?: number;
  finishedAt?: number;
  error?: string;
}

export interface TtsSynthesisResult {
  ok: boolean;
  mimeType?: string;
  base64Audio?: string;
  provider?: string;
  latencyMs: number;
  error?: string;
}

export interface TtsSynthesizeOptions {
  text: string;
  language: string;
  voice?: string;
  /** 语速倍率 0.5–2.0。existing Provider 不原生支持，由客户端 playbackRate 落地。 */
  rate?: number;
  signal?: AbortSignal;
}

export interface TtsProvider {
  readonly kind: TtsProviderKind;
  /** 是否原生支持语速（false 时语速由客户端播放速率实现）。 */
  readonly supportsRate: boolean;
  available(): boolean | Promise<boolean>;
  synthesize(opts: TtsSynthesizeOptions): Promise<TtsSynthesisResult>;
}

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------

export function normalizeLanguage(raw: string): TtsLanguage {
  const l = String(raw || '').toLowerCase().split(/[-_]/)[0];
  if (l === 'zh' || l === 'cn' || l === 'cmn') return 'zh';
  if (l === 'ar') return 'ar';
  return 'en';
}

export function clampRate(rate?: number): number {
  const r = Number(rate);
  if (!Number.isFinite(r)) return 1;
  return Math.min(2, Math.max(0.5, r));
}

export function clampVolume(volume?: number): number {
  const v = Number(volume);
  if (!Number.isFinite(v)) return 1;
  return Math.min(1, Math.max(0, v));
}

/** 从 44 字节 WAV 头解析时长；非 WAV / 解析失败返回 undefined（不编造）。 */
export function parseWavDurationMs(base64: string, mimeType: string): number | undefined {
  if (!/wav/i.test(mimeType)) return undefined;
  try {
    const buf = Buffer.from(base64, 'base64');
    if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF') return undefined;
    const sampleRate = buf.readUInt32LE(24);
    const channels = buf.readUInt16LE(22);
    const bitsPerSample = buf.readUInt16LE(34);
    const dataSize = buf.readUInt32LE(40);
    if (!sampleRate || !channels || !bitsPerSample) return undefined;
    const bytesPerSec = (sampleRate * channels * bitsPerSample) / 8;
    return Math.round((dataSize / bytesPerSec) * 1000);
  } catch {
    return undefined;
  }
}

function hashText(text: string): string {
  let h = 0;
  const s = String(text || '').trim();
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return `${s.length}:${h}`;
}

// ---------------------------------------------------------------------------
// Provider 1：existing（默认）—— 现有同声传译 TTS，不动配置
// ---------------------------------------------------------------------------

/** 默认语音：与现有调用点一致（translationEngine 默认 Kore；不改）。 */
export const EXISTING_DEFAULT_VOICE = 'Kore';

export class ExistingTtsProvider implements TtsProvider {
  readonly kind: TtsProviderKind = 'existing';
  readonly supportsRate = false;

  available(): boolean {
    // 现有链路自带可用性判断（无 Key 时 synthesize 返回 ok:false 并明说原因）。
    return true;
  }

  async synthesize(opts: TtsSynthesizeOptions): Promise<TtsSynthesisResult> {
    const started = Date.now();
    const lang = normalizeLanguage(opts.language);
    const res = await synthesizeInterpreterSpeech({
      text: opts.text,
      targetLanguage: lang,
      voiceName: opts.voice || EXISTING_DEFAULT_VOICE,
    });
    return {
      ok: res.ok,
      mimeType: res.mimeType,
      base64Audio: res.base64Audio,
      provider: res.provider || 'Existing Interpreter TTS',
      latencyMs: Date.now() - started,
      error: res.error,
    };
  }
}

// ---------------------------------------------------------------------------
// Provider 2：sherpa-onnx（可选，默认关闭）—— 离线免费开源 TTS
// ---------------------------------------------------------------------------

/**
 * Sherpa 语音映射（OSS 研究报告 §4.1–4.2；1 核实测 RTF 0.12–0.20）。
 * 注意 matcha-icefall-zh-baker 训练数据标注 non-commercial：商用前复核许可证。
 */
export const SHERPA_VOICE_MAP: Record<TtsLanguage, string> = {
  zh: 'matcha-zh-baker',
  en: 'piper-en_US-lessac-medium',
  ar: 'piper-ar_JO-kareem-medium',
};

export interface SherpaTtsProviderOptions {
  /** 模型根目录（默认取 ONE_TTS_SHERPA_MODEL_DIR）。 */
  modelDir?: string;
  /** Python 解释器（默认 ONE_TTS_SHERPA_PYTHON 或 python3）。 */
  python?: string;
  /** 单次合成超时毫秒，默认 30_000。 */
  timeoutMs?: number;
}

interface BridgeRequest {
  id: string;
  text: string;
  language: TtsLanguage;
  voice: string;
  rate: number;
}

interface BridgeResponse {
  id: string;
  ok: boolean;
  sampleRate?: number;
  wavBase64?: string;
  genMs?: number;
  /** 首用某语言时模型加载耗时（毫秒）；热机时为 0。 */
  loadMs?: number;
  error?: string;
}

export class SherpaOnnxTtsProvider implements TtsProvider {
  readonly kind: TtsProviderKind = 'sherpa-onnx';
  readonly supportsRate = true;

  private readonly modelDir: string;
  private readonly python: string;
  private readonly timeoutMs: number;
  private child: ChildProcessWithoutNullStreams | null = null;
  private startPromise: Promise<void> | null = null;
  private buffer = '';
  private pending = new Map<string, { resolve: (r: BridgeResponse) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private seq = 0;
  private restarts = 0;

  constructor(opts: SherpaTtsProviderOptions = {}) {
    this.modelDir =
      opts.modelDir || process.env.ONE_TTS_SHERPA_MODEL_DIR || '';
    this.python =
      opts.python || process.env.ONE_TTS_SHERPA_PYTHON || 'python3';
    this.timeoutMs = opts.timeoutMs ?? 30_000;
  }

  available(): boolean {
    if (process.env.ONE_TTS_SHERPA_ENABLED !== '1') return false;
    if (!this.modelDir || !existsSync(this.modelDir)) return false;
    return existsSync(join(__dirname, 'sherpaTtsBridge.py'));
  }

  /** 未满足开启条件时给出明确原因（供 Boss/日志使用，不静默降级）。 */
  availabilityReason(): string {
    if (process.env.ONE_TTS_SHERPA_ENABLED !== '1')
      return 'Sherpa TTS 未开启：需设置 ONE_TTS_SHERPA_ENABLED=1';
    if (!this.modelDir) return '未设置 ONE_TTS_SHERPA_MODEL_DIR';
    if (!existsSync(this.modelDir)) return `模型目录不存在：${this.modelDir}`;
    if (!existsSync(join(__dirname, 'sherpaTtsBridge.py')))
      return '缺少 sherpaTtsBridge.py';
    return 'available';
  }

  private async ensureBridge(): Promise<void> {
    if (this.child) return;
    if (this.startPromise) return this.startPromise;
    this.startPromise = (async () => {
      const bridgePath = join(__dirname, 'sherpaTtsBridge.py');
      const child = spawn(this.python, [bridgePath, this.modelDir], {
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      this.child = child;
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => this.onStdout(chunk));
      child.stderr.on('data', () => {
        // 桥接脚本的 stderr 只作诊断，不混入协议流；生产可接 logger。
      });
      child.on('exit', () => {
        this.child = null;
        this.startPromise = null;
        const err = new Error('Sherpa TTS bridge exited');
        for (const [, p] of this.pending) {
          clearTimeout(p.timer);
          p.reject(err);
        }
        this.pending.clear();
      });
      // 等第一条 ready 行：桥接脚本启动后先输出 {"ready":true}。
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('Sherpa TTS bridge start timeout')),
          20_000,
        );
        const onData = (chunk: string) => {
          if (chunk.includes('"ready"')) {
            clearTimeout(timer);
            child.stdout.off('data', onData);
            resolve();
          }
        };
        child.stdout.on('data', onData);
        child.once('error', (e) => {
          clearTimeout(timer);
          reject(e);
        });
      });
    })();
    try {
      await this.startPromise;
    } catch (e) {
      this.startPromise = null;
      this.child = null;
      throw e;
    }
  }

  private onStdout(chunk: string): void {
    this.buffer += chunk;
    let idx: number;
    while ((idx = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line) as BridgeResponse & { ready?: boolean };
        if (msg.ready) continue;
        const p = this.pending.get(msg.id);
        if (p) {
          clearTimeout(p.timer);
          this.pending.delete(msg.id);
          p.resolve(msg);
        }
      } catch {
        // 非协议行（桥接脚本的日志），忽略。
      }
    }
  }

  async synthesize(opts: TtsSynthesizeOptions): Promise<TtsSynthesisResult> {
    const started = Date.now();
    if (!this.available()) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        error: this.availabilityReason(),
      };
    }
    try {
      await this.ensureBridge();
    } catch (e) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        error: `Sherpa bridge 启动失败：${String((e as Error)?.message || e)}`,
      };
    }
    const lang = normalizeLanguage(opts.language);
    const id = `sherpa-${Date.now()}-${++this.seq}`;
    const req: BridgeRequest = {
      id,
      text: String(opts.text || '').slice(0, 1200),
      language: lang,
      voice: opts.voice || SHERPA_VOICE_MAP[lang],
      rate: clampRate(opts.rate),
    };
    if (!req.text.trim()) {
      return { ok: false, latencyMs: Date.now() - started, error: 'Empty text' };
    }
    const res = await new Promise<BridgeResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Sherpa synthesis timeout'));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      opts.signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          this.pending.delete(id);
          reject(new Error('Sherpa synthesis aborted'));
        },
        { once: true },
      );
      this.child?.stdin.write(JSON.stringify(req) + '\n');
    }).catch((e) => ({ id, ok: false, error: String((e as Error)?.message || e) }) as BridgeResponse);

    if (!res.ok || !res.wavBase64) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        error: res.error || 'Sherpa synthesis failed',
      };
    }
    return {
      ok: true,
      mimeType: 'audio/wav',
      base64Audio: res.wavBase64,
      provider: `Sherpa-ONNX OfflineTts (${req.voice})`,
      latencyMs: Date.now() - started,
    };
  }

  /** 停止桥接子进程（服务关闭时调用）。 */
  stop(): void {
    try {
      this.child?.kill();
    } catch {}
    this.child = null;
    this.startPromise = null;
  }
}

// ---------------------------------------------------------------------------
// Provider 3：system（系统原生 TTS，浏览器执行）
// ---------------------------------------------------------------------------

export class SystemTtsProvider implements TtsProvider {
  readonly kind: TtsProviderKind = 'system';
  readonly supportsRate = true;

  available(): boolean {
    // 服务端无法确认浏览器能力；返回指令后由客户端判断 speechSynthesis 是否存在。
    return true;
  }

  async synthesize(opts: TtsSynthesizeOptions): Promise<TtsSynthesisResult> {
    // 不合成音频：结果以 audioRef system-tts 形式由队列拼装；此处只作占位，
    // 队列对 system Provider 走专用分支（见 TtsPlaybackQueue.processNext）。
    return {
      ok: true,
      latencyMs: 0,
      provider: 'System TTS (browser speechSynthesis)',
    };
  }
}

// ---------------------------------------------------------------------------
// 工厂与默认选择
// ---------------------------------------------------------------------------

/**
 * 是否满足“切离 existing”的条件（见文件头）。默认 false。
 * 切换是 Boss/运维的手动决定：设 ONE_TTS_PROVIDER=sherpa-onnx 或 system，
 * 且对应 Provider available() 为 true，否则回落 existing 并记录原因。
 */
export function resolveProviderKind(): { kind: TtsProviderKind; reason: string } {
  const wanted = String(process.env.ONE_TTS_PROVIDER || 'existing').toLowerCase();
  if (wanted === 'sherpa-onnx') {
    const p = new SherpaOnnxTtsProvider();
    if (p.available()) return { kind: 'sherpa-onnx', reason: 'ONE_TTS_PROVIDER=sherpa-onnx 且模型就绪' };
    return {
      kind: 'existing',
      reason: `要求切 sherpa-onnx 但不可用（${p.availabilityReason()}），回落 existing`,
    };
  }
  if (wanted === 'system') {
    return { kind: 'system', reason: 'ONE_TTS_PROVIDER=system（浏览器原生发音，不可控）' };
  }
  return { kind: 'existing', reason: '默认 existing（现有配置不动）' };
}

export function createTtsProvider(kind?: TtsProviderKind): TtsProvider {
  const k = kind || resolveProviderKind().kind;
  if (k === 'sherpa-onnx') return new SherpaOnnxTtsProvider();
  if (k === 'system') return new SystemTtsProvider();
  return new ExistingTtsProvider();
}

/** 默认 Provider：除非运维明确改 ONE_TTS_PROVIDER，否则永远是 existing。 */
export function getDefaultTtsProvider(): TtsProvider {
  return createTtsProvider();
}

// ---------------------------------------------------------------------------
// 防回声门控（EchoGuard）
// ---------------------------------------------------------------------------

export interface EchoGuardOptions {
  /** 播放结束后续保窗口（毫秒），默认 300。窗口内仍抑制识别输入。 */
  tailMs?: number;
}

export class EchoGuard {
  private playing = new Map<string, { untilMs: number | null }>();
  private lastEndAt = 0;
  private readonly tailMs: number;
  private listeners = new Set<(suppress: boolean) => void>();
  private lastSuppress = false;
  private tailTimer: NodeJS.Timeout | null = null;

  constructor(opts: EchoGuardOptions = {}) {
    this.tailMs = opts.tailMs ?? 300;
  }

  onChange(fn: (suppress: boolean) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private emit(): void {
    const s = this.isSuppressing(Date.now());
    if (s !== this.lastSuppress) {
      this.lastSuppress = s;
      for (const fn of this.listeners) fn(s);
    }
  }

  /** 播放开始。estimatedDurationMs 未知时传 null，门控靠显式结束事件关闭。 */
  markPlaying(segmentId: string, estimatedDurationMs?: number | null): void {
    if (this.tailTimer) {
      clearTimeout(this.tailTimer);
      this.tailTimer = null;
    }
    this.playing.set(segmentId, {
      untilMs:
        typeof estimatedDurationMs === 'number'
          ? Date.now() + estimatedDurationMs
          : null,
    });
    this.emit();
  }

  markEnded(segmentId: string): void {
    this.playing.delete(segmentId);
    this.lastEndAt = Date.now();
    this.emit();
    this.armTailTimer();
  }

  markInterrupted(segmentId: string): void {
    this.playing.delete(segmentId);
    this.lastEndAt = Date.now();
    this.emit();
    this.armTailTimer();
  }

  /** 尾随窗口结束后补发一次状态变化，否则监听方永远收不到“恢复识别”的 false。 */
  private armTailTimer(): void {
    if (this.tailTimer) clearTimeout(this.tailTimer);
    this.tailTimer = setTimeout(() => {
      this.tailTimer = null;
      this.emit();
    }, this.tailMs + 10);
    this.tailTimer.unref?.();
  }

  /** 当前是否应抑制识别输入（播放中，或刚播完的尾随窗口内）。 */
  isSuppressing(now = Date.now()): boolean {
    for (const [, v] of this.playing) {
      if (v.untilMs === null || v.untilMs > now) return true;
    }
    if (this.playing.size > 0) {
      // 有播放项但估算时长已过：仍视为播放中，直到客户端显式回传结束。
      return true;
    }
    return now - this.lastEndAt < this.tailMs;
  }

  /** 供上层（wsBridge 集成）直接问的门控答案。 */
  shouldSuppressRecognition(now = Date.now()): { suppress: boolean; reason: string } {
    if (this.playing.size > 0) {
      return { suppress: true, reason: 'playing-translated-audio' };
    }
    if (now - this.lastEndAt < this.tailMs) {
      return { suppress: true, reason: 'playback-tail-guard' };
    }
    return { suppress: false, reason: 'idle' };
  }

  get playingCount(): number {
    return this.playing.size;
  }
}

// ---------------------------------------------------------------------------
// 播放队列（按 segmentId 管理，串行合成、按序下发、防重复、防回声）
// ---------------------------------------------------------------------------

export interface TtsQueueOptions {
  provider?: TtsProvider;
  defaultRate?: number;
  defaultVolume?: number;
  /** 每语言默认语音；未指定时 existing 用 Kore，sherpa 用 SHERPA_VOICE_MAP。 */
  defaultVoices?: Partial<Record<string, string>>;
  echoGuardTailMs?: number;
  /** 状态变化回调（供 wsBridge 下发 WS 消息与落库）。 */
  onItemChange?: (item: TtsPlaybackItem) => void;
  /** 回声门变化回调（true=开始抑制识别输入，false=恢复）。 */
  onEchoGateChange?: (suppress: boolean) => void;
  /** 队列空闲回调。 */
  onDrained?: () => void;
}

export class TtsPlaybackQueue {
  readonly provider: TtsProvider;
  readonly echoGuard: EchoGuard;

  private items: TtsPlaybackItem[] = [];
  private readonly played = new Map<string, string>(); // segmentId -> textHash（已播/已下发）
  private processing = false;
  private currentAbort: AbortController | null = null;
  private current: TtsPlaybackItem | null = null;
  private pausedFlag = false;
  private readonly defaultRate: number;
  private readonly defaultVolume: number;
  private readonly defaultVoices: Partial<Record<string, string>>;
  private readonly onItemChange?: (item: TtsPlaybackItem) => void;
  private readonly onDrained?: () => void;

  constructor(opts: TtsQueueOptions = {}) {
    this.provider = opts.provider || getDefaultTtsProvider();
    this.echoGuard = new EchoGuard({ tailMs: opts.echoGuardTailMs ?? 300 });
    if (opts.onEchoGateChange) this.echoGuard.onChange(opts.onEchoGateChange);
    this.defaultRate = clampRate(opts.defaultRate);
    this.defaultVolume = clampVolume(opts.defaultVolume);
    this.defaultVoices = opts.defaultVoices || {};
    this.onItemChange = opts.onItemChange;
    this.onDrained = opts.onDrained;
  }

  /** 队列长度（含正在播的）。 */
  get length(): number {
    return this.items.length;
  }

  get currentItem(): TtsPlaybackItem | null {
    return this.current;
  }

  get isPaused(): boolean {
    return this.pausedFlag;
  }

  /** 入队。同一 segmentId 或同一文本重复入队时返回 skipped-duplicate，不重新合成、不重新播放。 */
  enqueue(input: {
    segmentId: string;
    text: string;
    language: string;
    voice?: string;
    rate?: number;
    volume?: number;
  }): TtsPlaybackItem {
    const segmentId = String(input.segmentId || '').trim();
    const text = String(input.text || '').trim();
    const lang = normalizeLanguage(input.language);
    const textHash = hashText(text);
    if (!segmentId || !text) {
      const bad: TtsPlaybackItem = {
        segmentId: segmentId || '(empty)',
        text,
        language: lang,
        voice: input.voice || '',
        rate: clampRate(input.rate ?? this.defaultRate),
        volume: clampVolume(input.volume ?? this.defaultVolume),
        status: 'failed',
        provider: this.provider.kind,
        enqueuedAt: Date.now(),
        error: 'segmentId 或 text 为空',
      };
      return bad;
    }
    const prevHash = this.played.get(segmentId);
    if (prevHash === textHash) {
      const dup: TtsPlaybackItem = {
        segmentId,
        text,
        language: lang,
        voice: input.voice || this.resolveVoice(lang),
        rate: clampRate(input.rate ?? this.defaultRate),
        volume: clampVolume(input.volume ?? this.defaultVolume),
        status: 'skipped-duplicate',
        provider: this.provider.kind,
        enqueuedAt: Date.now(),
        error: '同一 segmentId 已播过，不重复播放',
      };
      this.onItemChange?.(dup);
      return dup;
    }
    const existing = this.items.find((i) => i.segmentId === segmentId);
    if (existing) {
      const dup: TtsPlaybackItem = {
        ...existing,
        status: 'skipped-duplicate',
        error: '同一 segmentId 已在队列中，不重复入队',
      };
      this.onItemChange?.(dup);
      return dup;
    }
    const item: TtsPlaybackItem = {
      segmentId,
      text,
      language: lang,
      voice: input.voice || this.resolveVoice(lang),
      rate: clampRate(input.rate ?? this.defaultRate),
      volume: clampVolume(input.volume ?? this.defaultVolume),
      status: 'queued',
      provider: this.provider.kind,
      enqueuedAt: Date.now(),
    };
    this.items.push(item);
    this.onItemChange?.(item);
    void this.process();
    return item;
  }

  resolveVoice(language: string): string {
    const lang = normalizeLanguage(language);
    if (this.defaultVoices[lang]) return this.defaultVoices[lang] as string;
    if (this.provider.kind === 'sherpa-onnx') return SHERPA_VOICE_MAP[lang];
    return EXISTING_DEFAULT_VOICE;
  }

  private setStatus(item: TtsPlaybackItem, status: TtsPlaybackStatus, error?: string): void {
    item.status = status;
    if (error !== undefined) item.error = error;
    if (status === 'playing' && !item.startedAt) item.startedAt = Date.now();
    if (status === 'done' || status === 'failed' || status === 'interrupted') {
      item.finishedAt = Date.now();
    }
    this.onItemChange?.(item);
  }

  private async process(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      while (this.items.length > 0) {
        if (this.pausedFlag) return;
        const item = this.items[0];
        if (item.status === 'queued') {
          await this.synthesizeAndDispatch(item);
        }
        // 合成后等待客户端回传播放结束；若客户端不回传，门控按估算时长关闭。
        // 服务端不阻塞队列去合成下一条（合成与播放解耦），但同一时刻只下发一条。
        this.items.shift();
        if (item.status === 'playing' || item.status === 'paused') {
          // 正在播：继续合成下一条做预热，但不下发，等当前播完由客户端驱动。
          // 简化策略：服务端串行——等当前项结束事件或估算时长后再继续。
          await this.waitForCurrent(item);
        }
      }
      this.onDrained?.();
    } finally {
      this.processing = false;
    }
  }

  private async synthesizeAndDispatch(item: TtsPlaybackItem): Promise<void> {
    this.current = item;
    this.setStatus(item, 'synthesizing');
    const abort = new AbortController();
    this.currentAbort = abort;
    try {
      if (this.provider.kind === 'system') {
        item.audio = {
          kind: 'system-tts',
          text: item.text,
          language: item.language,
          voice: item.voice,
          rate: item.rate,
          volume: item.volume,
        };
        item.synthesisMs = 0;
        this.played.set(item.segmentId, hashText(item.text));
        this.setStatus(item, 'playing');
        // system TTS 时长未知：按语速与字数粗估（中文 ~300字/分，英文 ~150词/分，
        // 阿语 ~130词/分），仅用于回声门估算窗口，明确标注为估算。
        const est = estimateSpeechDurationMs(item.text, item.language, item.rate);
        this.echoGuard.markPlaying(item.segmentId, est);
        return;
      }
      const res = await this.provider.synthesize({
        text: item.text,
        language: item.language,
        voice: item.voice,
        rate: item.rate,
        signal: abort.signal,
      });
      if (abort.signal.aborted) {
        this.setStatus(item, 'interrupted', '合成被中断');
        this.echoGuard.markInterrupted(item.segmentId);
        return;
      }
      if (!res.ok || !res.base64Audio) {
        this.setStatus(item, 'failed', res.error || 'TTS 合成失败');
        return;
      }
      item.audio = {
        kind: 'base64',
        mimeType: res.mimeType || 'audio/wav',
        base64: res.base64Audio,
      };
      item.synthesisMs = res.latencyMs;
      const dur = parseWavDurationMs(res.base64Audio, item.audio.mimeType);
      if (dur !== undefined) {
        item.audioDurationMs = dur;
        if (dur > 0) item.rtf = res.latencyMs / dur;
      }
      this.played.set(item.segmentId, hashText(item.text));
      this.setStatus(item, 'playing');
      // 下发后即开回声门；客户端播完应调 notifyPlaybackEnded 精确关闭。
      this.echoGuard.markPlaying(item.segmentId, item.audioDurationMs ?? null);
    } catch (e) {
      if (abort.signal.aborted) {
        this.setStatus(item, 'interrupted', '合成被中断');
        this.echoGuard.markInterrupted(item.segmentId);
      } else {
        this.setStatus(item, 'failed', String((e as Error)?.message || e));
      }
    } finally {
      if (this.currentAbort === abort) this.currentAbort = null;
    }
  }

  /** 等当前项播完：优先等客户端显式结束；超时按估算时长 + 2s 兜底后放行。 */
  private async waitForCurrent(item: TtsPlaybackItem): Promise<void> {
    const est = item.audioDurationMs ?? estimateSpeechDurationMs(item.text, item.language, item.rate);
    const budget = Math.min(Math.max(est + 2000, 3000), 60_000);
    const started = Date.now();
    while (Date.now() - started < budget) {
      if (item.status === 'done' || item.status === 'interrupted' || item.status === 'failed') {
        return;
      }
      if (this.pausedFlag) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    // 客户端一直没回传：按估算时长放行，避免队列永久卡住；状态仍记 playing→done 补记。
    if (item.status === 'playing') {
      this.echoGuard.markEnded(item.segmentId);
      this.setStatus(item, 'done');
      if (this.current === item) this.current = null;
    }
  }

  /** 客户端回传：某段开始播放（可带实际时长，用于精确回声门）。 */
  notifyPlaybackStarted(segmentId: string, estimatedDurationMs?: number): void {
    const item = this.items.find((i) => i.segmentId === segmentId) || this.current;
    if (item && item.status !== 'playing') this.setStatus(item, 'playing');
    this.echoGuard.markPlaying(segmentId, estimatedDurationMs ?? null);
  }

  /** 客户端回传：某段播完。队列继续下一条。 */
  notifyPlaybackEnded(segmentId: string): void {
    const item = this.items.find((i) => i.segmentId === segmentId) || this.current;
    if (item && item.status === 'playing') this.setStatus(item, 'done');
    if (this.current?.segmentId === segmentId) this.current = null;
    this.echoGuard.markEnded(segmentId);
  }

  /** 客户端回传：某段播放出错。 */
  notifyPlaybackError(segmentId: string, error: string): void {
    const item = this.items.find((i) => i.segmentId === segmentId) || this.current;
    if (item) this.setStatus(item, 'failed', error);
    if (this.current?.segmentId === segmentId) this.current = null;
    this.echoGuard.markEnded(segmentId);
  }

  /** 暂停：停止合成新条；当前正在播的由客户端暂停（下发 pause 指令见报告接线说明）。 */
  pause(): void {
    this.pausedFlag = true;
    if (this.current && this.current.status === 'playing') {
      this.setStatus(this.current, 'paused');
    }
  }

  /** 恢复：继续处理队列；被暂停的当前项恢复为 playing（客户端需同步恢复播放）。 */
  resume(): void {
    this.pausedFlag = false;
    if (this.current && this.current.status === 'paused') {
      this.setStatus(this.current, 'playing');
    }
    void this.process();
  }

  /** 中断当前播放（默认中断正在播的；传 segmentId 则中断指定段并从队列移除）。 */
  interrupt(segmentId?: string): TtsPlaybackItem | null {
    const target =
      (segmentId ? this.items.find((i) => i.segmentId === segmentId) : this.current) ||
      this.current;
    if (!target) return null;
    try {
      this.currentAbort?.abort();
    } catch {}
    if (target.status === 'synthesizing' || target.status === 'queued') {
      this.items = this.items.filter((i) => i.segmentId !== target.segmentId);
    }
    if (target.status === 'playing' || target.status === 'paused' || target.status === 'synthesizing') {
      this.setStatus(target, 'interrupted', '被用户/新输入中断');
      this.echoGuard.markInterrupted(target.segmentId);
    }
    if (this.current?.segmentId === target.segmentId) this.current = null;
    return target;
  }

  /** 清空队列并中断当前播放。 */
  clear(): void {
    try {
      this.currentAbort?.abort();
    } catch {}
    for (const item of this.items) {
      if (item.status === 'queued' || item.status === 'synthesizing' || item.status === 'playing') {
        this.setStatus(item, 'interrupted', '队列已清空');
        this.echoGuard.markInterrupted(item.segmentId);
      }
    }
    this.items = [];
    this.current = null;
  }

  /** 当前是否应抑制识别输入（供 wsBridge / audioEngine 门控查询）。 */
  shouldSuppressRecognition(): { suppress: boolean; reason: string } {
    return this.echoGuard.shouldSuppressRecognition();
  }

  snapshot(): TtsPlaybackItem[] {
    return this.items.map((i) => ({ ...i }));
  }
}

/**
 * 语音时长粗估（仅用于回声门兜底窗口与 system TTS 估算，明确标注为估算值，
 * 不作为计费或字幕对齐依据）。
 * 中文 ~5 字/秒，英文 ~2.5 词/秒，阿语 ~2.2 词/秒；再除以语速倍率。
 */
export function estimateSpeechDurationMs(text: string, language: string, rate = 1): number {
  const lang = normalizeLanguage(language);
  const clean = String(text || '').trim();
  if (!clean) return 0;
  let units: number;
  if (lang === 'zh') {
    units = clean.replace(/\s/g, '').length;
    return Math.round((units / 5 / clampRate(rate)) * 1000);
  }
  units = clean.split(/\s+/).length;
  const perSec = lang === 'ar' ? 2.2 : 2.5;
  return Math.round((units / perSec / clampRate(rate)) * 1000);
}
