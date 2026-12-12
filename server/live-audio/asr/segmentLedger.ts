/**
 * ONE LIVE INTELLIGENCE — Milestone 3: SegmentLedger（定稿保护）。
 *
 * 规格第三部分硬规则：最终确认文本绝不被临时结果覆盖。
 * 审计发现的同类残留（wsBridge 兜底路整段覆盖、乱序 finalize）在这里
 * 用序号一次性堵死：所有 ASR 事件出路由器之前都先过账本。
 *
 * 规则：
 * 1. 同一 segmentId：PARTIAL 只能更新“未定稿”视图；一旦 FINAL 落账，
 *    之后任何 PARTIAL（无论序号）一律拒绝。
 * 2. FINAL 落账后，只有 status=CORRECTION 且 sequenceNumber 更大的
 *    事件才能改写文本（受控修正）；序号更小或相等的 CORRECTION 拒绝。
 * 3. FINAL 本身只接受一次：重复/乱序到达的第二个 FINAL 拒绝
 *    （先到的赢，序号不作为 FINAL 的先后依据——FINAL 一旦落账即冻结）。
 * 4. 空文本 PARTIAL 不覆盖已有 PARTIAL（客户端合并时同理，审计 §3.5）。
 */

import type { RecognitionEvent } from './types.ts';

export interface LedgerResult {
  accepted: boolean;
  reason: string;
}

interface SegmentState {
  finalized: boolean;
  finalSequenceNumber: number;
  text: string;
  lastPartialSequenceNumber: number;
  lastSequenceNumber: number;
}

export class SegmentLedger {
  private readonly segments = new Map<string, SegmentState>();

  apply(event: RecognitionEvent): LedgerResult {
    const key = `${event.sessionId}:${event.segmentId}`;
    let state = this.segments.get(key);
    if (!state) {
      state = {
        finalized: false,
        finalSequenceNumber: -1,
        text: '',
        lastPartialSequenceNumber: -1,
        lastSequenceNumber: -1,
      };
      this.segments.set(key, state);
    }

    if (event.status === 'FINAL') {
      if (state.finalized) {
        return { accepted: false, reason: 'duplicate-final' };
      }
      state.finalized = true;
      state.finalSequenceNumber = event.sequenceNumber;
      state.text = event.text;
      state.lastSequenceNumber = event.sequenceNumber;
      return { accepted: true, reason: 'final' };
    }

    if (event.status === 'CORRECTION') {
      if (!state.finalized) {
        return { accepted: false, reason: 'correction-before-final' };
      }
      if (event.sequenceNumber <= state.finalSequenceNumber) {
        return { accepted: false, reason: 'stale-correction' };
      }
      state.finalSequenceNumber = event.sequenceNumber;
      state.text = event.text;
      state.lastSequenceNumber = event.sequenceNumber;
      return { accepted: true, reason: 'correction' };
    }

    // PARTIAL
    if (state.finalized) {
      return { accepted: false, reason: 'partial-after-final' };
    }
    if (event.text === '' && state.text !== '') {
      return { accepted: false, reason: 'empty-partial' };
    }
    if (event.sequenceNumber <= state.lastPartialSequenceNumber && state.text !== '') {
      return { accepted: false, reason: 'stale-partial' };
    }
    state.lastPartialSequenceNumber = event.sequenceNumber;
    state.text = event.text;
    state.lastSequenceNumber = event.sequenceNumber;
    return { accepted: true, reason: 'partial' };
  }

  /** 已定稿文本（FINAL 或后续 CORRECTION）；未定稿返回当前 PARTIAL。 */
  getText(sessionId: string, segmentId: string): string | null {
    return this.segments.get(`${sessionId}:${segmentId}`)?.text ?? null;
  }

  isFinalized(sessionId: string, segmentId: string): boolean {
    return this.segments.get(`${sessionId}:${segmentId}`)?.finalized ?? false;
  }

  /** 会话结束时清账本（内存不跨会话；游客无档案，见规格第十二部分）。 */
  clearSession(sessionId: string): void {
    for (const key of [...this.segments.keys()]) {
      if (key.startsWith(`${sessionId}:`)) this.segments.delete(key);
    }
  }

  clearAll(): void {
    this.segments.clear();
  }
}
