/**
 * ONE LIVE INTELLIGENCE — Milestone 3: ASR Provider 架构（统一事件与接口）。
 *
 * 规格第三部分：可替换的 ASR Provider 架构，支持 Streaming / Non-streaming /
 * Local / Remote；识别事件统一形状；confidence 仅在模型实际提供时才带，
 * 绝不虚构；最终确认文本绝不被临时结果覆盖（执行层见 `segmentLedger.ts`）。
 *
 * 选型结论（见 oss-research-2026-12-12.md）：
 * - 流式主路：Sherpa-ONNX 流式 Zipformer small bilingual zh-en int8
 *   （真流式、1 核 RTF ~0.04、内存 ~160MB、Apache-2.0、无钥匙）。
 * - 阿语路：faster-whisper tiny 按 VAD 切句做整句识别（非流式，1 核
 *   RTF 0.07–0.29、内存 ~277MB）；阿语没有“小体积 + 真流式”兼得的
 *   官方模型，这是现状，不是选型失误。
 * - Whisper 类只做整句复核，不当主路流式方案。
 * - 付费/要钥匙的云端 ASR（Deepgram / AssemblyAI / ElevenLabs /
 *   Google Cloud 等）一律不接。
 *
 * 注意：Sherpa-ONNX 与 faster-whisper 都不提供逐词/逐句置信度
 * （Zipformer greedy 解码无 confidence 输出；faster-whisper 只有
 * `avg_logprob`，那是解码分数不是校准置信度），所以本架构下
 * `RecognitionEvent.confidence` 一律不填。哪天换了提供置信度的
 * 模型，再由该 Provider 如实填写。
 */

export type RecognitionStatus = 'PARTIAL' | 'FINAL' | 'CORRECTION';

export interface RecognitionEvent {
  /** 贯穿网络中断与设备切换的会话标识（不断会话就不变）。 */
  sessionId: string;
  /** 同一句话/语义段的唯一标识；PARTIAL 与 FINAL 同段共享此 ID。 */
  segmentId: string;
  /** 会话内全局递增：排序、排重、CORRECTION 是否采纳都以它为准。 */
  sequenceNumber: number;
  /** 说话人标识（声纹聚类给，如 `vp_a`）；未知时省略。 */
  speakerId?: string;
  /** 识别出的源语言（BCP 47，如 `zh` / `en` / `ar`）；未知时为 `auto`。 */
  sourceLanguage: string;
  /** 识别文本。PARTIAL 是临时文本，FINAL 是确认文本。 */
  text: string;
  /** 事件产生时间（ms epoch）。 */
  timestamp: number;
  /**
   * 仅在模型实际提供时填写。Sherpa Zipformer / faster-whisper
   * tiny 均不提供校准置信度，故本架构下通常省略——绝不虚构。
   */
  confidence?: number;
  status: RecognitionStatus;
  /** 产出该事件的 Provider 名（如 `sherpa-zipformer-zh-en`）。 */
  provider: string;
}

export type AsrKind = 'streaming' | 'non-streaming';
export type AsrLocality = 'local' | 'remote';

export interface AsrSessionConfig {
  sessionId: string;
  /** 期望源语言：`zh` / `en` / `ar` / `auto`。`auto` 走流式双语模型。 */
  sourceLanguage?: string;
  /** 说话人标识（已知时传入；未知时由声纹层后续补）。 */
  speakerId?: string;
  /** 静音超过它即判段落结束（ms）。阿语建议 500–900（自然停顿长），
   *  中/英默认 500。只是初始值，最终由 M4 断句器定。 */
  silenceMs?: number;
}

export interface AsrProviderInfo {
  name: string;
  kind: AsrKind;
  locality: AsrLocality;
  /** 该 Provider 能识别的语言（BCP 47 前缀匹配，如 `zh` 覆盖 `zh-CN`）。 */
  languages: string[];
  /** 是否需要 API Key：本架构只接 `false`（免费免钥匙）。 */
  requiresApiKey: boolean;
  /** 模型体积/内存等部署说明（供 Boss 侧展示，不做运行时判断）。 */
  notes: string;
}

export type AsrEventHandler = (event: RecognitionEvent) => void;
export type AsrErrorHandler = (error: Error) => void;

export interface AsrProvider {
  readonly info: AsrProviderInfo;
  /** 该 Provider 在当前机器上是否真实可用（模型文件 + 运行时齐全）。 */
  available(): Promise<boolean>;
  startSession(config: AsrSessionConfig): Promise<void>;
  /** 喂 16kHz PCM16 音频。流式 Provider 边喂边出 PARTIAL；非流式
   *  Provider 只缓冲，`endSegment` / `endSession` 时才出 FINAL。 */
  pushAudio(sessionId: string, pcm: Int16Array): Promise<void>;
  /** 非流式 Provider：把当前缓冲切成一段并识别（VAD 切句的触发点）。 */
  endSegment(sessionId: string): Promise<void>;
  endSession(sessionId: string): Promise<void>;
  onEvent(handler: AsrEventHandler): () => void;
  onError(handler: AsrErrorHandler): () => void;
  close(): Promise<void>;
}

/** 语言前缀匹配：`ar` 匹配 `ar` / `ar-JO` / `ar-EG` 等。 */
export function languageMatches(providerLanguages: string[], language: string): boolean {
  const lang = language.toLowerCase();
  return providerLanguages.some((candidate) => {
    const c = candidate.toLowerCase();
    return lang === c || lang.startsWith(`${c}-`);
  });
}
