/**
 * ONE INTERPRETER — Server-Authoritative WebSocket QR Companion Room Hub
 *
 * Powers real-time, zero-login cross-device collaboration over `/ws/interpreter-companion`:
 *  - Mode 1 (`pair_bidirectional`): 1-on-1 Face-to-Face Bi-Directional Translation
 *      Host speaks -> guest phone sees & hears translated speech in <150ms.
 *      Guest speaks/types -> server translates with session glossary & Simplified Chinese guard,
 *      persists to SQLite, broadcasts to room AND pushes immediately to host's `/ws/interpreter` live feed!
 *  - Mode 2 (`broadcast_multilingual`): 1-to-N Multi-Language Simultaneous Broadcast (Wordly-grade)
 *      Each guest picks their own mother tongue on their phone (`room.set_language`).
 *      Server maintains a bounded `(segmentId, targetLang)` translation cache so 50 guests listening
 *      in Arabic or French only trigger ONE translation API call per segment!
 *  - Full reconnect idempotency (`room.sync` snapshot + deduped `segmentId`), live presence count,
 *    CSWSH origin guard, HMAC companion token validation, and heartbeat reaper.
 */
import crypto from 'node:crypto';
import type http from 'node:http';
import type { RawData, WebSocket, WebSocketServer } from 'ws';
import {
  interpreterDb,
  verifyCompanionShareToken,
  type InterpreterTranscriptSegmentRow,
} from './db.ts';
import { normalizeLangCode } from './languages.ts';
import {
  translateTextUniversal,
  type InterpreterGlossaryEntry,
  type InterpreterTone,
} from './translationEngine.ts';
import { isAllowedInterpreterWsOrigin } from './wsBridge.ts';

export type CompanionRoomMode = 'pair_bidirectional' | 'broadcast_multilingual';

interface CompanionGuestClient {
  id: string;
  ws: WebSocket;
  preferredLanguage: string; // 'auto' means follow session's native targetLanguage
  guestLabel: string;
  isAlive: boolean;
  joinedAt: number;
}

interface CompanionRoomState {
  sessionId: string;
  roomMode: CompanionRoomMode;
  guests: Map<string, CompanionGuestClient>;
  hostSockets: Set<WebSocket>;
  tone: InterpreterTone;
  glossary: InterpreterGlossaryEntry[];
  contextSummary: string;
  /** Bounded cache: `${segmentId}::${targetLang}` -> translatedText */
  localizedCache: Map<string, string>;
  /** Deduplicate concurrent translations for the same (segmentId, targetLang) */
  inflightLocalized: Map<string, Promise<string | null>>;
  updatedAt: number;
}

export interface CompanionPartialPayload {
  segmentId: string;
  channel: 'A' | 'B';
  speakerLabel: string;
  sourceLanguage: string;
  targetLanguage: string;
  sourceText: string;
  translatedText: string;
}

function safeJsonSend(ws: WebSocket, payload: Record<string, unknown>) {
  try {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(payload));
    }
  } catch {}
}

function isSameBaseLang(a?: string, b?: string): boolean {
  const na = normalizeLangCode(a || '').split('-')[0];
  const nb = normalizeLangCode(b || '').split('-')[0];
  return Boolean(na && nb && na === nb);
}

class CompanionRoomHub {
  private rooms = new Map<string, CompanionRoomState>();
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    this.cleanupTimer = setInterval(() => this.pruneIdleRooms(), 5 * 60 * 1000);
    if (typeof this.cleanupTimer.unref === 'function') this.cleanupTimer.unref();
  }

  private getOrCreateRoom(sessionId: string): CompanionRoomState {
    let room = this.rooms.get(sessionId);
    if (!room) {
      room = {
        sessionId,
        roomMode: 'pair_bidirectional',
        guests: new Map(),
        hostSockets: new Set(),
        tone: 'natural',
        glossary: [],
        contextSummary: '',
        localizedCache: new Map(),
        inflightLocalized: new Map(),
        updatedAt: Date.now(),
      };
      this.rooms.set(sessionId, room);
    }
    room.updatedAt = Date.now();
    return room;
  }

  private pruneIdleRooms() {
    const cutoff = Date.now() - 2 * 60 * 60 * 1000;
    for (const [sid, room] of this.rooms) {
      if (room.guests.size === 0 && room.hostSockets.size === 0 && room.updatedAt < cutoff) {
        this.rooms.delete(sid);
      }
    }
  }

  private setCacheEntry(room: CompanionRoomState, key: string, value: string) {
    room.localizedCache.set(key, value);
    if (room.localizedCache.size > 400) {
      const firstKey = room.localizedCache.keys().next().value;
      if (firstKey) room.localizedCache.delete(firstKey);
    }
  }

  public registerHostSocket(sessionId: string, ws: WebSocket) {
    if (!sessionId) return;
    const room = this.getOrCreateRoom(sessionId);
    room.hostSockets.add(ws);
    this.broadcastPresence(room);
  }

  public unregisterHostSocket(sessionId: string | null, ws: WebSocket) {
    if (!sessionId) return;
    const room = this.rooms.get(sessionId);
    if (!room) return;
    room.hostSockets.delete(ws);
  }

  public updateRoomPreferences(
    sessionId: string,
    opts: { tone?: InterpreterTone; glossary?: InterpreterGlossaryEntry[]; contextSummary?: string },
  ) {
    if (!sessionId) return;
    const room = this.getOrCreateRoom(sessionId);
    if (opts.tone) room.tone = opts.tone;
    if (Array.isArray(opts.glossary)) room.glossary = opts.glossary.slice(0, 32);
    if (typeof opts.contextSummary === 'string') room.contextSummary = opts.contextSummary.slice(0, 500);
  }

  public getRoomMode(sessionId: string): CompanionRoomMode {
    return this.rooms.get(sessionId)?.roomMode || 'pair_bidirectional';
  }

  public setRoomMode(sessionId: string, mode: CompanionRoomMode): { roomMode: CompanionRoomMode; guestCount: number } {
    const room = this.getOrCreateRoom(sessionId);
    room.roomMode = mode;
    for (const guest of room.guests.values()) {
      safeJsonSend(guest.ws, {
        type: 'room.mode_changed',
        roomMode: mode,
        guestCount: room.guests.size,
      });
    }
    for (const hostWs of room.hostSockets) {
      safeJsonSend(hostWs, {
        type: 'companion.presence',
        roomMode: mode,
        guestCount: room.guests.size,
      });
    }
    return { roomMode: mode, guestCount: room.guests.size };
  }

  public getRoomPresence(sessionId: string): {
    roomMode: CompanionRoomMode;
    guestCount: number;
    languages: string[];
  } {
    const room = this.rooms.get(sessionId);
    if (!room) {
      return { roomMode: 'pair_bidirectional', guestCount: 0, languages: [] };
    }
    const langs = Array.from(
      new Set(
        [...room.guests.values()]
          .map((g) => g.preferredLanguage)
          .filter((l) => l && l !== 'auto'),
      ),
    );
    return {
      roomMode: room.roomMode,
      guestCount: room.guests.size,
      languages: langs,
    };
  }

  private broadcastPresence(room: CompanionRoomState) {
    const presence = this.getRoomPresence(room.sessionId);
    const payload = {
      type: 'room.presence',
      roomMode: presence.roomMode,
      guestCount: presence.guestCount,
      languages: presence.languages,
    };
    for (const guest of room.guests.values()) {
      safeJsonSend(guest.ws, payload);
    }
    for (const hostWs of room.hostSockets) {
      safeJsonSend(hostWs, {
        type: 'companion.presence',
        roomMode: presence.roomMode,
        guestCount: presence.guestCount,
        languages: presence.languages,
      });
    }
  }

  /**
   * Translates a segment into a requested listener language with bounded per-room caching
   * and concurrent-request deduplication (1-to-N fan-out optimization).
   */
  public async getLocalizedTranslation(
    sessionId: string,
    segment: InterpreterTranscriptSegmentRow,
    requestedLang: string,
  ): Promise<string> {
    const targetLang = normalizeLangCode(requestedLang || 'auto');
    if (!targetLang || targetLang === 'auto') return segment.translatedText;
    if (isSameBaseLang(targetLang, segment.targetLanguage)) return segment.translatedText;
    if (isSameBaseLang(targetLang, segment.sourceLanguage)) return segment.sourceText;

    const room = this.getOrCreateRoom(sessionId);
    const cacheKey = `${segment.id}::${targetLang}`;
    const cached = room.localizedCache.get(cacheKey);
    if (cached) return cached;

    let inflight = room.inflightLocalized.get(cacheKey);
    if (!inflight) {
      inflight = (async () => {
        try {
          const baseText = (segment.sourceText || segment.translatedText || '').trim();
          if (!baseText) return null;
          const tr = await translateTextUniversal({
            text: baseText,
            sourceLanguage: segment.sourceLanguage || 'auto',
            targetLanguage: targetLang,
            contextHint: room.contextSummary || undefined,
            tone: room.tone,
            glossary: room.glossary,
          });
          if (tr.ok && tr.translatedText.trim()) {
            this.setCacheEntry(room, cacheKey, tr.translatedText.trim());
            return tr.translatedText.trim();
          }
          return null;
        } catch {
          return null;
        } finally {
          room.inflightLocalized.delete(cacheKey);
        }
      })();
      room.inflightLocalized.set(cacheKey, inflight);
    }

    const translated = await inflight;
    return translated || segment.translatedText;
  }

  /**
   * Pushes a live partial caption from host to all connected companion guests (<100ms).
   */
  public broadcastHostPartial(sessionId: string, partial: CompanionPartialPayload) {
    const room = this.rooms.get(sessionId);
    if (!room || room.guests.size === 0) return;
    const payload = {
      type: 'room.partial',
      partial,
    };
    for (const guest of room.guests.values()) {
      safeJsonSend(guest.ws, payload);
    }
  }

  /**
   * Pushes a finalized or polished segment to all connected guests.
   * For multi-language broadcast guests listening in another language, fans out
   * cached per-language translations asynchronously without blocking native delivery.
   */
  public broadcastHostSegment(
    sessionId: string,
    segment: InterpreterTranscriptSegmentRow,
    opts?: { isRevision?: boolean; fromCompanion?: boolean },
  ) {
    const room = this.rooms.get(sessionId);
    if (!room) return;

    // 1. Send immediate segment event to all guests
    for (const guest of room.guests.values()) {
      safeJsonSend(guest.ws, {
        type: 'room.segment',
        segment,
        isRevision: Boolean(opts?.isRevision),
        fromCompanion: Boolean(opts?.fromCompanion),
      });
    }

    // 2. If broadcast guests chose custom target languages, translate once per distinct language & push patch
    if (room.guests.size > 0) {
      const neededLangs = new Set<string>();
      for (const guest of room.guests.values()) {
        const pref = guest.preferredLanguage;
        if (
          pref &&
          pref !== 'auto' &&
          !isSameBaseLang(pref, segment.targetLanguage) &&
          !isSameBaseLang(pref, segment.sourceLanguage)
        ) {
          neededLangs.add(pref);
        }
      }
      for (const lang of neededLangs) {
        void this.getLocalizedTranslation(sessionId, segment, lang).then((localizedText) => {
          if (!localizedText) return;
          for (const guest of room.guests.values()) {
            if (guest.preferredLanguage === lang) {
              safeJsonSend(guest.ws, {
                type: 'room.segment.localized',
                segmentId: segment.id,
                targetLanguage: lang,
                translatedText: localizedText,
              });
            }
          }
        });
      }
    }
  }

  /**
   * Handles a bi-directional guest reply (voice transcript or typed message) in `pair_bidirectional` mode.
   * Translates into host's language using session glossary + Simplified Chinese guard, persists in DB,
   * and pushes in real time to BOTH host's live console AND all companion room guests!
   */
  public async handleGuestUtterance(opts: {
    sessionId: string;
    sourceText: string;
    sourceLanguage?: string;
    guestLabel?: string;
  }): Promise<{ ok: boolean; segment?: InterpreterTranscriptSegmentRow; error?: string }> {
    const session = interpreterDb.getSessionById(opts.sessionId);
    if (!session) return { ok: false, error: '会话不存在或已过期。' };

    const room = this.getOrCreateRoom(opts.sessionId);
    if (room.roomMode !== 'pair_bidirectional') {
      return { ok: false, error: '当前为多人广播模式，仅支持收听字幕。' };
    }

    const cleanText = String(opts.sourceText || '').trim().slice(0, 2000);
    if (!cleanText) return { ok: false, error: '请输入或说出要翻译的内容。' };

    const srcLang = normalizeLangCode(opts.sourceLanguage || session.otherLanguage || 'auto');
    const targetLang = isSameBaseLang(srcLang, session.myLanguage)
      ? normalizeLangCode(session.otherLanguage || 'en')
      : normalizeLangCode(session.myLanguage || 'zh');

    const tr = await translateTextUniversal({
      text: cleanText,
      sourceLanguage: srcLang,
      targetLanguage: targetLang,
      contextHint: room.contextSummary || undefined,
      tone: room.tone,
      glossary: room.glossary,
    });

    if (!tr.ok || !tr.translatedText.trim()) {
      return { ok: false, error: tr.error || '翻译服务暂时繁忙，请重试。' };
    }

    const existingSegs = interpreterDb.listSegments(session.id);
    const lastEndMs = existingSegs.length > 0 ? existingSegs[existingSegs.length - 1].endMs : 0;
    const startMs = Math.max(lastEndMs + 300, Math.max(0, Date.now() - Date.parse(session.startedAt)));

    const saved = interpreterDb.appendTranscriptSegment({
      sessionId: session.id,
      direction: 'B',
      speakerId: 'spk_companion',
      speakerLabel: String(opts.guestLabel || '对方扫码端').trim().slice(0, 40) || '对方扫码端',
      sourceLanguage: tr.detectedSourceLanguage || srcLang,
      targetLanguage: targetLang,
      sourceText: cleanText,
      translatedText: tr.translatedText.trim(),
      startMs,
      endMs: startMs + 1500,
      status: 'finalized',
      provider: `${tr.provider} · companion`,
    });

    // Notify host sockets immediately so host sees & optionally hears guest reply!
    for (const hostWs of room.hostSockets) {
      safeJsonSend(hostWs, {
        type: 'session.segment.finalized',
        channel: 'B',
        segment: saved,
        reason: 'companion_reply',
        fromCompanion: true,
      });
    }

    // Notify all room guests (idempotent by segment.id)
    this.broadcastHostSegment(session.id, saved, { fromCompanion: true });
    return { ok: true, segment: saved };
  }

  /**
   * Attaches the WebSocketServer mounted at `/ws/interpreter-companion`.
   */
  public attachCompanionWs(wss: WebSocketServer) {
    wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
      try {
        (ws as any)?._socket?.setNoDelay?.(true);
      } catch {}

      if (!isAllowedInterpreterWsOrigin(req)) {
        safeJsonSend(ws, { type: 'room.error', code: 'forbidden_origin', message: 'Invalid WebSocket origin.' });
        ws.close(4403, 'Forbidden Origin');
        return;
      }

      const parsedUrl = new URL(req.url || '/', 'http://localhost');
      const token = String(parsedUrl.searchParams.get('token') || '').trim();
      const verified = verifyCompanionShareToken(token);
      if (!verified.valid || !verified.sessionId) {
        safeJsonSend(ws, { type: 'room.error', code: 'invalid_token', message: '扫码链接已过期或无效，请重新扫码。' });
        ws.close(4401, 'Invalid token');
        return;
      }

      const session = interpreterDb.getSessionById(verified.sessionId);
      if (!session) {
        safeJsonSend(ws, { type: 'room.error', code: 'not_found', message: '当前翻译会话已结束。' });
        ws.close(4404, 'Session not found');
        return;
      }

      const sessionId = session.id;
      const room = this.getOrCreateRoom(sessionId);
      const clientId = `guest_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      const requestedLang = normalizeLangCode(parsedUrl.searchParams.get('lang') || 'auto');
      const client: CompanionGuestClient = {
        id: clientId,
        ws,
        preferredLanguage: requestedLang || 'auto',
        guestLabel: String(parsedUrl.searchParams.get('name') || '对方扫码端').slice(0, 32),
        isAlive: true,
        joinedAt: Date.now(),
      };
      room.guests.set(clientId, client);

      // Push initial authoritative snapshot (`room.sync`)
      const recentSegments = interpreterDb.listSegments(sessionId).slice(-80);
      safeJsonSend(ws, {
        type: 'room.sync',
        clientId,
        roomMode: room.roomMode,
        guestCount: room.guests.size,
        session: {
          id: session.id,
          title: session.title,
          myLanguage: session.myLanguage,
          otherLanguage: session.otherLanguage,
          status: session.status,
          updatedAt: session.updatedAt,
        },
        segments: recentSegments,
      });
      this.broadcastPresence(room);

      ws.on('pong', () => {
        client.isAlive = true;
      });

      const heartbeat = setInterval(() => {
        if (ws.readyState !== 1) return;
        if (!client.isAlive) {
          try {
            ws.terminate();
          } catch {}
          return;
        }
        client.isAlive = false;
        try {
          ws.ping();
        } catch {}
      }, 25_000);

      let msgCount = 0;
      let msgWindowStart = Date.now();

      ws.on('message', (raw: RawData) => {
        client.isAlive = true;
        const now = Date.now();
        if (now - msgWindowStart > 1000) {
          msgWindowStart = now;
          msgCount = 0;
        }
        if (++msgCount > 25) return;

        let pkt: any;
        try {
          pkt = JSON.parse(raw.toString());
        } catch {
          return;
        }

        if (pkt?.type === 'ping') {
          safeJsonSend(ws, { type: 'pong', ts: Date.now() });
          return;
        }

        if (pkt?.type === 'room.set_language') {
          const nextLang = pkt.language === 'auto' ? 'auto' : normalizeLangCode(String(pkt.language || 'auto'));
          client.preferredLanguage = nextLang || 'auto';
          this.broadcastPresence(room);
          safeJsonSend(ws, {
            type: 'room.language_updated',
            language: client.preferredLanguage,
          });

          // Immediately localize the latest 12 segments into the listener's newly chosen mother tongue
          if (client.preferredLanguage !== 'auto') {
            const latest = interpreterDb.listSegments(sessionId).slice(-12);
            void Promise.all(
              latest.map(async (seg) => {
                const localizedText = await this.getLocalizedTranslation(sessionId, seg, client.preferredLanguage);
                if (localizedText && ws.readyState === 1) {
                  safeJsonSend(ws, {
                    type: 'room.segment.localized',
                    segmentId: seg.id,
                    targetLanguage: client.preferredLanguage,
                    translatedText: localizedText,
                  });
                }
              }),
            );
          }
          return;
        }

        if (pkt?.type === 'room.set_name' && typeof pkt.name === 'string') {
          const cleanName = pkt.name.trim().slice(0, 32);
          if (cleanName) client.guestLabel = cleanName;
          return;
        }

        if (pkt?.type === 'room.guest_message' && typeof pkt.text === 'string') {
          const text = pkt.text.trim();
          if (!text) return;
          const clientMsgId = typeof pkt.clientMsgId === 'string' ? pkt.clientMsgId.slice(0, 64) : undefined;
          void this.handleGuestUtterance({
            sessionId,
            sourceText: text,
            sourceLanguage: typeof pkt.sourceLanguage === 'string' ? pkt.sourceLanguage : undefined,
            guestLabel: typeof pkt.guestLabel === 'string' && pkt.guestLabel.trim() ? pkt.guestLabel.trim() : client.guestLabel,
          }).then((result) => {
            if (!result.ok) {
              safeJsonSend(ws, {
                type: 'room.error',
                code: 'guest_message_failed',
                clientMsgId,
                message: result.error || '发送失败，请重试。',
              });
            } else {
              safeJsonSend(ws, {
                type: 'room.guest_ack',
                clientMsgId,
                segmentId: result.segment?.id,
              });
            }
          });
          return;
        }
      });

      ws.on('close', () => {
        clearInterval(heartbeat);
        room.guests.delete(clientId);
        this.broadcastPresence(room);
      });
    });
  }
}

export const companionRoomHub = new CompanionRoomHub();
