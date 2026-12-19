import type { Request, Response } from 'express';

export type SseEventType = 'delta' | 'tool_call' | 'tool_result' | 'citation' | 'error' | 'done';

export interface SseEventEnvelope {
  id: number;
  event: SseEventType;
  data: Record<string, unknown>;
  timestamp: number;
}

interface ReplayStreamRecord {
  userId: string;
  events: SseEventEnvelope[];
  completed: boolean;
  expiresAt: number;
}

const STREAM_REPLAY_TTL_MS = 5 * 60_000;
const MAX_REPLAY_STREAMS = 128;
const replayStore = new Map<string, ReplayStreamRecord>();

function pruneReplayStore(): void {
  const now = Date.now();
  for (const [streamId, rec] of replayStore) {
    if (rec.expiresAt <= now) replayStore.delete(streamId);
  }
  while (replayStore.size > MAX_REPLAY_STREAMS) {
    const oldest = replayStore.keys().next().value;
    if (!oldest) break;
    replayStore.delete(oldest);
  }
}

export function getReplayEvents(
  streamId: string,
  userId: string,
  lastEventId: number,
): { found: boolean; forbidden?: boolean; events: SseEventEnvelope[]; completed: boolean } {
  pruneReplayStore();
  const rec = replayStore.get(streamId);
  if (!rec) return { found: false, events: [], completed: true };
  if (rec.userId !== userId) return { found: true, forbidden: true, events: [], completed: true };
  return {
    found: true,
    events: rec.events.filter((e) => e.id > lastEventId),
    completed: rec.completed,
  };
}

export class AiSseWriter {
  private seq = 0;
  private closed = false;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private readonly streamId: string;
  private readonly record: ReplayStreamRecord;

  constructor(
    private readonly req: Request,
    private readonly res: Response,
    streamId: string,
    userId: string,
  ) {
    pruneReplayStore();
    this.streamId = streamId;
    this.record = {
      userId,
      events: [],
      completed: false,
      expiresAt: Date.now() + STREAM_REPLAY_TTL_MS,
    };
    replayStore.set(streamId, this.record);

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('X-AI-Stream-Id', streamId);
    res.flushHeaders();

    res.write(`retry: 1500\n\n`);

    this.heartbeatTimer = setInterval(() => {
      if (!this.closed && !this.res.writableEnded) {
        this.res.write(`: ping ${Date.now()}\n\n`);
      }
    }, 15_000);

    const onDisconnect = () => {
      this.closed = true;
      this.stopHeartbeat();
    };
    req.on('close', onDisconnect);
    res.on('close', onDisconnect);
  }

  get isClosed(): boolean {
    return this.closed || this.res.writableEnded;
  }

  send(event: SseEventType, data: Record<string, unknown>): number {
    this.seq += 1;
    const envelope: SseEventEnvelope = {
      id: this.seq,
      event,
      data: { ...data, stream_id: this.streamId },
      timestamp: Date.now(),
    };
    this.record.events.push(envelope);
    this.record.expiresAt = Date.now() + STREAM_REPLAY_TTL_MS;

    if (!this.closed && !this.res.writableEnded) {
      const payload = `id: ${envelope.id}\nevent: ${envelope.event}\ndata: ${JSON.stringify(envelope.data)}\n\n`;
      this.res.write(payload);
    }
    return envelope.id;
  }

  complete(donePayload: Record<string, unknown> = {}): void {
    if (this.record.completed) return;
    this.record.completed = true;
    this.send('done', donePayload);
    this.close();
  }

  fail(code: string, message: string): void {
    this.record.completed = true;
    this.send('error', { code, message });
    this.close();
  }

  close(): void {
    this.closed = true;
    this.stopHeartbeat();
    if (!this.res.writableEnded) {
      this.res.end();
    }
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }
}
