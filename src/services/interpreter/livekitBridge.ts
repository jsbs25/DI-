/**
 * ONE INTERPRETER — LiveKit Real-Time Translation Sidecar Bridge (Part 10)
 *
 * Reuses existing `livekit-client` already installed in One.
 * Architecture guarantees:
 *  - Subscribes INDEPENDENTLY to each remote participant's audio track (never mixes all speakers!).
 *  - Registers `(roomName, sourceParticipant, targetLanguage)` with `/api/interpreter/livekit/sidecar`
 *    for shared-room deduplication.
 *  - Publishes translated captions over LiveKit data channel (`one-interpreter-caption`) for all listeners.
 *  - Supports independent original-speaker audio ducking (including deduplicated listeners!) & zero DOM leaks.
 *  - Streams 16kHz PCM16 over zero-overhead binary WebSocket framing (0x03 Channel B).
 */
import { Room, RoomEvent, Track, type RemoteAudioTrack, type RemoteParticipant } from 'livekit-client';
import { buildWsUrl } from './audioEngine';
import type { LiveKitCaptionEvent } from './types';

const BIN_UP_B = 0x03;

export interface LiveKitParticipantTrackState {
  identity: string;
  name: string;
  subscribed: boolean;
  deduplicated: boolean;
  sidecarKey?: string;
}

export interface LiveKitSidecarCallbacks {
  onParticipantsChange: (participants: LiveKitParticipantTrackState[]) => void;
  onCaption: (caption: LiveKitCaptionEvent) => void;
  onStatus: (status: 'disconnected' | 'connecting' | 'connected' | 'error', detail?: string) => void;
  onTranslatedAudioPcm?: (b64: string, sampleRate: number) => void;
}

interface TrackPipeline {
  sidecarKey: string;
  ws: WebSocket;
  audioCtx: AudioContext;
  processor: ScriptProcessorNode;
  silentSink: GainNode;
}

export class LiveKitInterpreterSidecar {
  private room: Room | null = null;
  private ownsRoom = false;
  private sessionId = '';
  private targetLanguage = 'en';
  private callbacks: LiveKitSidecarCallbacks;
  private pipelines = new Map<string, TrackPipeline>();
  private audioElements = new Map<string, { el: HTMLAudioElement; sidecarKey: string }>();
  private participantStates = new Map<string, LiveKitParticipantTrackState>();
  private originalVolume = 0.35;
  private ducked = false;

  constructor(callbacks: LiveKitSidecarCallbacks) {
    this.callbacks = callbacks;
  }

  public setOriginalVolume(vol: number) {
    this.originalVolume = Math.max(0, Math.min(1, vol));
    this.applyRemoteVolumes();
  }

  public setDuckingActive(active: boolean) {
    this.ducked = active;
    this.applyRemoteVolumes();
  }

  private applyRemoteVolumes() {
    const effective = this.ducked ? Math.min(0.18, this.originalVolume * 0.35) : this.originalVolume;
    for (const item of this.audioElements.values()) {
      item.el.volume = effective;
    }
  }

  public async connectRoom(opts: {
    url: string;
    token: string;
    sessionId: string;
    targetLanguage: string;
  }): Promise<boolean> {
    this.disconnect();
    this.sessionId = opts.sessionId;
    this.targetLanguage = opts.targetLanguage;
    this.callbacks.onStatus('connecting', 'Connecting to LiveKit room...');

    try {
      const room = new Room({ adaptiveStream: true, dynacast: true });
      this.room = room;
      this.ownsRoom = true;
      this.bindRoomEvents(room);
      await room.connect(opts.url, opts.token);
      this.callbacks.onStatus('connected', `Connected to ${room.name || 'LiveKit room'}`);
      return true;
    } catch (err: any) {
      this.callbacks.onStatus('error', String(err?.message || 'LiveKit connection failed'));
      return false;
    }
  }

  /** Attach cleanly to an already-connected LiveKit Room without creating a duplicate connection */
  public attachExistingRoom(room: Room, sessionId: string, targetLanguage: string) {
    this.disconnect();
    this.room = room;
    this.ownsRoom = false;
    this.sessionId = sessionId;
    this.targetLanguage = targetLanguage;
    this.bindRoomEvents(room);
    this.callbacks.onStatus('connected', `Attached to LiveKit room ${room.name}`);
  }

  private bindRoomEvents(room: Room) {
    room.on(RoomEvent.TrackSubscribed, (track, _pub, participant) => {
      if (track.kind === Track.Kind.Audio) {
        void this.attachParticipantAudioTrack(participant, track as RemoteAudioTrack);
      }
    });

    room.on(RoomEvent.TrackUnsubscribed, (_track, _pub, participant) => {
      this.detachParticipant(participant.identity);
    });

    room.on(RoomEvent.ParticipantDisconnected, (participant) => {
      this.detachParticipant(participant.identity);
    });

    room.on(RoomEvent.DataReceived, (payload, _participant, _kind, topic) => {
      if (topic && topic !== 'one-interpreter-caption') return;
      try {
        const text = new TextDecoder().decode(payload);
        const parsed = JSON.parse(text) as LiveKitCaptionEvent;
        if (parsed?.type === 'one-interpreter-caption') {
          this.callbacks.onCaption(parsed);
        }
      } catch {}
    });

    // Attach already-subscribed remote tracks
    for (const p of room.remoteParticipants.values()) {
      for (const pub of p.audioTrackPublications.values()) {
        if (pub.track && pub.isSubscribed) {
          void this.attachParticipantAudioTrack(p, pub.track as RemoteAudioTrack);
        }
      }
    }
  }

  private async attachParticipantAudioTrack(participant: RemoteParticipant, track: RemoteAudioTrack) {
    const identity = participant.identity;
    if (this.pipelines.has(identity) || this.audioElements.has(identity)) return;

    const roomName = this.room?.name || 'livekit-room';
    let sidecarKey = `${roomName}:${identity}:${this.targetLanguage}`;
    let deduplicated = false;

    try {
      const res = await fetch('/api/interpreter/livekit/sidecar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          roomName,
          sourceParticipant: identity,
          targetLanguage: this.targetLanguage,
          sessionId: this.sessionId,
        }),
      });
      const data = await res.json();
      if (res.ok && data.sidecarKey) {
        sidecarKey = data.sidecarKey;
        deduplicated = Boolean(data.deduplicated);
      }
    } catch {}

    this.participantStates.set(identity, {
      identity,
      name: participant.name || identity,
      subscribed: true,
      deduplicated,
      sidecarKey,
    });
    this.emitParticipants();

    // Always track audioEl so original volume ducking & clean teardown work for BOTH primary and deduplicated listeners!
    const audioEl = track.attach();
    audioEl.volume = this.ducked ? Math.min(0.18, this.originalVolume * 0.35) : this.originalVolume;
    this.audioElements.set(identity, { el: audioEl, sidecarKey });

    if (deduplicated) {
      return;
    }

    const mediaStream = new MediaStream([track.mediaStreamTrack]);
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    let audioCtx: AudioContext;
    try {
      audioCtx = new Ctx({ sampleRate: 16000, latencyHint: 'interactive' });
    } catch {
      audioCtx = new Ctx({ latencyHint: 'interactive' });
    }
    const src = audioCtx.createMediaStreamSource(mediaStream);
    // Low-latency 512/1024 frame processor (down from 4096 ~85ms to ~21ms!)
    const processor = audioCtx.createScriptProcessor(audioCtx.sampleRate <= 24000 ? 512 : 1024, 1, 1);
    const silentSink = audioCtx.createGain();
    silentSink.gain.value = 0;

    const ws = new WebSocket(buildWsUrl('/ws/interpreter'));
    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: 'session.init',
          sessionId: this.sessionId,
          channel: 'B',
          sourceLanguage: 'auto',
          targetLanguage: this.targetLanguage,
          speakerId: `lk_${identity}`,
          speakerLabel: participant.name || identity,
        }),
      );
    };

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.type === 'session.output_audio.delta' && msg.audio) {
          this.callbacks.onTranslatedAudioPcm?.(msg.audio, msg.sampleRate || 24000);
        } else if (msg.type === 'session.segment.finalized' && msg.segment) {
          const caption: LiveKitCaptionEvent = {
            type: 'one-interpreter-caption',
            participantIdentity: identity,
            participantName: participant.name || identity,
            sourceLanguage: msg.segment.sourceLanguage || 'auto',
            targetLanguage: msg.segment.targetLanguage || this.targetLanguage,
            sourceText: msg.segment.sourceText || '',
            translatedText: msg.segment.translatedText || '',
            isFinal: true,
            ts: Date.now(),
          };
          this.callbacks.onCaption(caption);
          this.publishCaptionToRoom(caption);
        }
      } catch {}
    };

    processor.onaudioprocess = (ev) => {
      if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > 128 * 1024) return;
      const input = ev.inputBuffer.getChannelData(0);
      const ratio = audioCtx.sampleRate / 16000;
      const len = Math.max(1, Math.floor(input.length / ratio));
      const pcm = new Int16Array(len);
      const maxIdx = input.length - 1;
      for (let i = 0; i < len; i++) {
        const pos = i * ratio;
        const idx = Math.floor(pos);
        const nextIdx = idx < maxIdx ? idx + 1 : maxIdx;
        const frac = pos - idx;
        const s = Math.max(-1, Math.min(1, input[idx] + (input[nextIdx] - input[idx]) * frac));
        pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      const frame = new Uint8Array(1 + pcm.byteLength);
      frame[0] = BIN_UP_B;
      frame.set(new Uint8Array(pcm.buffer), 1);
      try {
        ws.send(frame);
      } catch {}
    };

    src.connect(processor);
    processor.connect(silentSink);
    silentSink.connect(audioCtx.destination);
    this.pipelines.set(identity, { sidecarKey, ws, audioCtx, processor, silentSink });
  }

  private publishCaptionToRoom(caption: LiveKitCaptionEvent) {
    if (!this.room?.localParticipant) return;
    try {
      const encoded = new TextEncoder().encode(JSON.stringify(caption));
      void this.room.localParticipant.publishData(encoded, {
        reliable: true,
        topic: 'one-interpreter-caption',
      });
    } catch {}
  }

  private detachParticipant(identity: string) {
    let sidecarKeyToRelease: string | undefined;

    const p = this.pipelines.get(identity);
    if (p) {
      sidecarKeyToRelease = p.sidecarKey;
      try {
        p.processor.disconnect();
        p.silentSink.disconnect();
        void p.audioCtx.close();
        p.ws.close();
      } catch {}
      this.pipelines.delete(identity);
    }

    const audioEntry = this.audioElements.get(identity);
    if (audioEntry) {
      if (!sidecarKeyToRelease) sidecarKeyToRelease = audioEntry.sidecarKey;
      try {
        audioEntry.el.pause();
        audioEntry.el.srcObject = null;
        audioEntry.el.remove();
      } catch {}
      this.audioElements.delete(identity);
    }

    if (sidecarKeyToRelease) {
      void fetch('/api/interpreter/livekit/sidecar', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ sidecarKey: sidecarKeyToRelease }),
      }).catch(() => {});
    }

    this.participantStates.delete(identity);
    this.emitParticipants();
  }

  private emitParticipants() {
    this.callbacks.onParticipantsChange(Array.from(this.participantStates.values()));
  }

  public disconnect() {
    const allIds = new Set<string>([
      ...Array.from(this.pipelines.keys()),
      ...Array.from(this.audioElements.keys()),
    ]);
    for (const id of allIds) {
      this.detachParticipant(id);
    }
    if (this.room && this.ownsRoom) {
      try {
        this.room.disconnect();
      } catch {}
    }
    this.room = null;
    this.ownsRoom = false;
    this.participantStates.clear();
    this.emitParticipants();
    this.callbacks.onStatus('disconnected');
  }
}
