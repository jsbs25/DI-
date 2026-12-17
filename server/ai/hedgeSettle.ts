/**
 * 对冲双路收尾裁决（2026-12-17 计时瓶颈修复）。
 *
 * 旧口径 `await Promise.allSettled([laneA, laneB])`：赢家已经出字并完整
 * 生成后，仍要等输家一路 settle 才返回。输家虽已被意图性 abort，但上游
 * 若不响应取消（流挂起、无新 chunk），就要等它自己的空闲/硬超时
 * （Gemini 快档 5s 空闲 / 14s 硬顶、路由车道 14s）才放行 done 载荷——
 * 用户字都看完了，回复还迟迟不收尾，totalMs 与下一轮都被拖住。
 *
 * 新口径：赢家（先出首字的一路）完整成功即立刻返回，不等输家；
 * 无赢家时先完整成功的一路直接返回（此时两路都还没向用户转发过字）；
 * 赢家失败时仍等另一路，另一路成功就用它（与旧口径的兜底语义一致）；
 * 两路都失败才把 settled 结果交回调用方走剩余模型串行兜底。
 *
 * onEarlySettle 在提前返回前回调一次，调用方据此关闭转发门并意图性
 * 取消输家，防止提前返回后输家的迟到首字再被转发给用户。
 */
export type HedgeLane = 'A' | 'B';

export interface HedgeSettleOutcome<T> {
  /** 可直接采用的完整结果（赢家成功，或无赢家时先成功的一路，或赢家失败后的另一路） */
  early: { lane: HedgeLane; value: T } | null;
  /** 两路都失败时才有值，调用方据此走串行兜底 */
  settled: [PromiseSettledResult<T>, PromiseSettledResult<T>] | null;
}

export async function settleHedgeLanes<T>(
  lanes: { A: Promise<T>; B: Promise<T> },
  getWinner: () => HedgeLane | null,
  onEarlySettle?: () => void
): Promise<HedgeSettleOutcome<T>> {
  type Tagged =
    | { lane: HedgeLane; ok: true; value: T }
    | { lane: HedgeLane; ok: false; reason: unknown };
  const tag = (lane: HedgeLane, p: Promise<T>): Promise<Tagged> =>
    p.then(
      (value) => ({ lane, ok: true as const, value }),
      (reason) => ({ lane, ok: false as const, reason })
    );
  const taggedA = tag('A', lanes.A);
  const taggedB = tag('B', lanes.B);

  const first = await Promise.race([taggedA, taggedB]);
  const winnerAtFirst = getWinner();

  // 先完成的一路就是赢家，或尚无赢家（两路都没转发过字）：立刻采用。
  if (first.ok && (winnerAtFirst === null || winnerAtFirst === first.lane)) {
    onEarlySettle?.();
    return { early: { lane: first.lane, value: first.value }, settled: null };
  }

  // 其余情形等另一路：赢家还在生成（先成功的是输家，不能抢答）、
  // 或先完成的一路失败了（等另一路兜底）。
  const second = await (first.lane === 'A' ? taggedB : taggedA);
  const toSettled = (t: Tagged): PromiseSettledResult<T> =>
    t.ok ? { status: 'fulfilled', value: t.value } : { status: 'rejected', reason: t.reason };
  const settled: [PromiseSettledResult<T>, PromiseSettledResult<T>] =
    first.lane === 'A' ? [toSettled(first), toSettled(second)] : [toSettled(second), toSettled(first)];
  if (second.ok) {
    onEarlySettle?.();
    return { early: { lane: second.lane, value: second.value }, settled: null };
  }
  if (first.ok) {
    // 赢家失败、输家此前已完整成功：采用输家结果（旧口径同语义）。
    onEarlySettle?.();
    return { early: { lane: first.lane, value: first.value }, settled: null };
  }
  return { early: null, settled };
}
