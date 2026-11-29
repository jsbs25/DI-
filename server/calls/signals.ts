export interface CallSignalEntry {
  seq: number;
  callId: string;
  fromUserId: string;
  toUserId?: string;
  signal: {
    type: 'offer' | 'answer' | 'candidate' | 'ready' | 'renegotiate';
    sdp?: any;
    candidate?: any;
  };
  at: string;
}

const MAX_SIGNALS_PER_CALL = 240;
const signalsByCall = new Map<string, CallSignalEntry[]>();
let globalSeq = 0;

export function pushCallSignal(
  callId: string,
  fromUserId: string,
  toUserId: string | undefined,
  signal: CallSignalEntry['signal']
): CallSignalEntry {
  const entry: CallSignalEntry = {
    seq: ++globalSeq,
    callId,
    fromUserId,
    toUserId: toUserId || undefined,
    signal,
    at: new Date().toISOString(),
  };
  const list = signalsByCall.get(callId) || [];
  list.push(entry);
  if (list.length > MAX_SIGNALS_PER_CALL) {
    list.splice(0, list.length - MAX_SIGNALS_PER_CALL);
  }
  signalsByCall.set(callId, list);
  return entry;
}

export function listCallSignalsForUser(
  callId: string,
  userId: string,
  afterSeq = 0
): { signals: CallSignalEntry[]; lastSeq: number } {
  const list = signalsByCall.get(callId) || [];
  const signals = list.filter(
    (s) =>
      s.seq > afterSeq &&
      s.fromUserId !== userId &&
      (!s.toUserId || s.toUserId === userId)
  );
  const lastSeq = list.length ? list[list.length - 1].seq : afterSeq;
  return { signals, lastSeq };
}

export function clearCallSignals(callId: string) {
  signalsByCall.delete(callId);
}

// 审查第 5 批⑤：signalsByCall 的 key 只增不删（通话异常结束未走 clear 时残留）。
// 周期清扫：最后一条信令超过 2 小时的通话直接丢弃；总量超 500 个通话时按最旧淘汰。
const SIGNAL_RETENTION_MS = 2 * 60 * 60 * 1000;
const MAX_TRACKED_CALLS = 500;
export function sweepCallSignals(now = Date.now()): number {
  let removed = 0;
  for (const [callId, list] of signalsByCall) {
    const lastAt = list.length ? Date.parse(list[list.length - 1].at) : 0;
    if (!lastAt || now - lastAt > SIGNAL_RETENTION_MS) {
      signalsByCall.delete(callId);
      removed += 1;
    }
  }
  if (signalsByCall.size > MAX_TRACKED_CALLS) {
    const sorted = [...signalsByCall.entries()].sort((a, b) => {
      const at = a[1].length ? Date.parse(a[1][a[1].length - 1].at) : 0;
      const bt = b[1].length ? Date.parse(b[1][b[1].length - 1].at) : 0;
      return at - bt;
    });
    for (const [callId] of sorted.slice(0, signalsByCall.size - MAX_TRACKED_CALLS)) {
      signalsByCall.delete(callId);
      removed += 1;
    }
  }
  return removed;
}

const signalSweepTimer = setInterval(() => {
  try { sweepCallSignals(); } catch {}
}, 10 * 60 * 1000);
signalSweepTimer.unref?.();
