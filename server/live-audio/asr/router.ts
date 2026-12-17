/**
 * ONE LIVE INTELLIGENCE — Milestone 3: ASR 路由器。
 *
 * 路由规则（先按语言分流，M4 断句器与 M5 翻译引擎再叠加上去）：
 * - `ar*`（阿拉伯语，含 `ar-JO` 约旦口语标注）→ faster-whisper 整句路
 *   （VAD 切句 + FINAL only；阿语无小体积真流式模型，见研究报告 §1.1）。
 * - `zh` / `en` / `auto` → Sherpa 流式 Zipformer 主路（PARTIAL + FINAL）。
 * - 其它语言 → 流式主路（双语模型会尽力识别；识别不出时出空结果，
 *   不伪造、不 fallback 到付费云 ASR）。
 *
 * 所有出站事件先过 `SegmentLedger`：FINAL 落账后 PARTIAL 再来一律
 * 拒绝，CORRECTION 只有序号更大才采纳。路由器是“最终确认文本绝不
 * 被临时结果覆盖”这条硬规则的唯一出口。
 */

import type { AsrProvider, AsrSessionConfig, RecognitionEvent } from './types.ts';
import { languageMatches } from './types.ts';
import { SegmentLedger, type LedgerResult } from './segmentLedger.ts';

export interface AsrRouterOptions {
  streaming: AsrProvider;
  segment: AsrProvider;
  /** 阿语是否走整句路（默认 true；设 false 则全部走流式主路）。 */
  arabicToSegment?: boolean;
}

export interface RouterStats {
  eventsAccepted: number;
  eventsRejected: number;
  rejectedByReason: Record<string, number>;
}

export class AsrRouter {
  private readonly streaming: AsrProvider;
  private readonly segment: AsrProvider;
  private readonly arabicToSegment: boolean;
  private readonly ledger = new SegmentLedger();
  private readonly routes = new Map<string, AsrProvider>();
  private readonly configs = new Map<string, AsrSessionConfig>();
  /** Provider switches must not reuse provider-local segment IDs or sequence numbers. */
  private readonly routeEpochs = new Map<string, number>();
  private readonly sessionSequences = new Map<string, number>();
  private readonly eventHandlers = new Set<(event: RecognitionEvent) => void>();
  private readonly errorHandlers = new Set<(error: Error) => void>();
  private readonly stats: RouterStats = { eventsAccepted: 0, eventsRejected: 0, rejectedByReason: {} };

  constructor(options: AsrRouterOptions) {
    this.streaming = options.streaming;
    this.segment = options.segment;
    this.arabicToSegment = options.arabicToSegment ?? true;
    const forward = (event: RecognitionEvent) => this.accept(event);
    this.streaming.onEvent(forward);
    this.segment.onEvent(forward);
    const report = (error: Error) => this.reportError(error);
    this.streaming.onError(report);
    this.segment.onError(report);
  }

  private pickProvider(language: string | undefined): AsrProvider {
    const lang = (language ?? 'auto').toLowerCase();
    if (this.arabicToSegment && languageMatches(['ar'], lang)) return this.segment;
    return this.streaming;
  }

  /**
   * 某源语言实际会走的 Provider 是否可用（模型/运行时齐全）。
   * 2026-12-12 shadow 核验：阿语整句路 startSession 不验可用性、
   * 不预热，模型缺失时要等第一句说完冲刷才报错，用户白等一句；
   * 接线层 start 时先查这里，不可用当场回退旧路。
   */
  async availableFor(language: string | undefined): Promise<boolean> {
    return this.pickProvider(language).available();
  }

  private accept(event: RecognitionEvent): void {
    const active = this.routes.get(event.sessionId);
    if (!active || !event.provider.startsWith(active.info.name)) {
      this.stats.eventsRejected += 1;
      this.stats.rejectedByReason['stale-provider-event'] =
        (this.stats.rejectedByReason['stale-provider-event'] ?? 0) + 1;
      return;
    }
    const epoch = this.routeEpochs.get(event.sessionId) ?? 0;
    const sequenceNumber = this.sessionSequences.get(event.sessionId) ?? 0;
    this.sessionSequences.set(event.sessionId, sequenceNumber + 1);
    const normalized: RecognitionEvent = {
      ...event,
      segmentId: `route-${epoch}-${event.segmentId}`,
      sequenceNumber,
    };
    const result: LedgerResult = this.ledger.apply(normalized);
    if (!result.accepted) {
      this.stats.eventsRejected += 1;
      this.stats.rejectedByReason[result.reason] = (this.stats.rejectedByReason[result.reason] ?? 0) + 1;
      return;
    }
    this.stats.eventsAccepted += 1;
    for (const handler of this.eventHandlers) handler(normalized);
  }

  async startSession(config: AsrSessionConfig): Promise<void> {
    const provider = this.pickProvider(config.sourceLanguage);
    this.routes.set(config.sessionId, provider);
    this.configs.set(config.sessionId, config);
    this.routeEpochs.set(config.sessionId, 0);
    this.sessionSequences.set(config.sessionId, 0);
    await provider.startSession(config);
  }

  /**
   * 会话中途改源语言：旧路先 flush/结束，再提升 route epoch。
   * 各 Provider 的本地 seg-0 会被命名空间化，且旧 Provider 的迟到事件会被拒绝。
   */
  async setSourceLanguage(sessionId: string, language: string): Promise<void> {
    const config = this.configs.get(sessionId);
    if (!config) return;
    const next = this.pickProvider(language);
    const current = this.routes.get(sessionId);
    if (next === current) {
      this.configs.set(sessionId, { ...config, sourceLanguage: language });
      return;
    }
    await current?.endSession(sessionId);
    const nextConfig = { ...config, sourceLanguage: language };
    const nextEpoch = (this.routeEpochs.get(sessionId) ?? 0) + 1;
    this.routeEpochs.set(sessionId, nextEpoch);
    this.configs.set(sessionId, nextConfig);
    this.routes.set(sessionId, next);
    await next.startSession(nextConfig);
  }

  async pushAudio(sessionId: string, pcm: Int16Array): Promise<void> {
    await this.routes.get(sessionId)?.pushAudio(sessionId, pcm);
  }

  async endSegment(sessionId: string): Promise<void> {
    await this.routes.get(sessionId)?.endSegment(sessionId);
  }

  async endSession(sessionId: string): Promise<void> {
    await this.routes.get(sessionId)?.endSession(sessionId);
    this.routes.delete(sessionId);
    this.configs.delete(sessionId);
    this.routeEpochs.delete(sessionId);
    this.sessionSequences.delete(sessionId);
    this.ledger.clearSession(sessionId);
  }

  onEvent(handler: (event: RecognitionEvent) => void): () => void {
    this.eventHandlers.add(handler);
    return () => {
      this.eventHandlers.delete(handler);
    };
  }

  onError(handler: (error: Error) => void): () => void {
    this.errorHandlers.add(handler);
    return () => {
      this.errorHandlers.delete(handler);
    };
  }

  private reportError(error: Error): void {
    for (const handler of this.errorHandlers) handler(error);
  }

  getStats(): RouterStats {
    return {
      eventsAccepted: this.stats.eventsAccepted,
      eventsRejected: this.stats.eventsRejected,
      rejectedByReason: { ...this.stats.rejectedByReason },
    };
  }

  async close(): Promise<void> {
    await this.streaming.close();
    await this.segment.close();
    this.ledger.clearAll();
  }
}
