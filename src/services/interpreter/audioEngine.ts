/**
 * ONE INTERPRETER — Real-Time Audio Capture, Gapless Playback, Dual-Transport Engine
 * (OpenAI gpt-realtime-translate WebRTC + /ws/interpreter Gemini 4 Live Translate / Fallback)
 * & Resilient Chunked Recording Uploader (Parts 3, 4, 5, 6, 13)
 */
import type {
  AudioControlState,
  InterpreterRecording,
  InterpreterSegment,
  LivePartialState,
  ResolvedTranslationRoute,
} from './types';

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToInt16(b64: string): Int16Array {
  const bin = atob(b64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
  return new Int16Array(bytes.buffer);
}

function downsampleTo16kPcm16(input: Float32Array, inputSampleRate: number): Int16Array {
  if (inputSampleRate === 16000) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inputSampleRate / 16000;
  const newLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(newLen);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < newLen) {
    const nextOffsetBuffer = Math.min(input.length, Math.round((offsetResult + 1) * ratio));
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += input[i];
      count++;
    }
    const sample = count > 0 ? Math.max(-1, Math.min(1, accum / count)) : 0;
    out[offsetResult] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return out;
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string | undefined> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', buffer);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {}
  return undefined;
}

export function buildWsUrl(wsPath = '/ws/interpreter'): string {
  const apiBase = (import.meta as any).env?.VITE_API_BASE as string | undefined;
  if (apiBase && /^https?:\/\//i.test(apiBase)) {
    return apiBase.replace(/^http/i, 'ws').replace(/\/+$/, '') + wsPath;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${wsPath}`;
}

export interface InterpreterEngineCallbacks {
  onStatusChange: (status: 'idle' | 'connecting' | 'live' | 'reconnecting' | 'error', detail?: string) => void;
  onRouteResolved: (route: Partial<ResolvedTranslationRoute> & { providerLabel: string; isFallback: boolean; fallbackReason?: string }) => void;
  onPartial: (partial: LivePartialState) => void;
  onSegmentFinalized: (segment: InterpreterSegment) => void;
  onAudioLevel: (level: number) => void;
  onLatencyMetric: (metric: string, latencyMs: number) => void;
  onError: (message: string) => void;
  onTranslatedSpeechActive?: (active: boolean) => void;
}

export class InterpreterAudioEngine {
  private callbacks: InterpreterEngineCallbacks;
  private audioControls: AudioControlState;

  private micStream: MediaStream | null = null;
  private captureCtx: AudioContext | null = null;
  private captureNode: ScriptProcessorNode | null = null;

  private playbackCtx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private nextStartTime = 0;
  private activePlaybackSources = new Set<AudioBufferSourceNode>();
  private isPlayingTranslated = false;

  // WebSocket transport (/ws/interpreter)
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private intentionalStop = false;

  // OpenAI WebRTC transport (gpt-realtime-translate)
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private remoteAudioEl: HTMLAudioElement | null = null;
  private webrtcPartials = { src: '', tgt: '', segId: '' };

  // Active session routing ('AUTO' broadcasts to both A & B simultaneously for hands-free bidirectional interpretation)
  private sessionId: string | null = null;
  private activeChannel: 'A' | 'B' | 'AUTO' = 'AUTO';
  private channelTargets: Record<'A' | 'B', { sourceLanguage: string; targetLanguage: string; speakerId: string; speakerLabel: string }> = {
    A: { sourceLanguage: 'auto', targetLanguage: 'en', speakerId: 'spk_a', speakerLabel: 'Me' },
    B: { sourceLanguage: 'auto', targetLanguage: 'zh', speakerId: 'spk_b', speakerLabel: 'Participant B' },
  };
  private preferProvider: 'auto' | 'openai' | 'gemini' | 'fallback' = 'auto';
  private sessionStartMs = 0;
  private isBidirectional = true;

  // Hybrid speculative subtitle accelerator (flashes <450ms instant captions while Gemini Live synthesizes voice)
  private speechRec: any = null;
  private speculativeTimer: ReturnType<typeof setTimeout> | null = null;
  private lastSpeculativeText = '';
  private lastAuthoritativeDeltaAt = 0;

  constructor(callbacks: InterpreterEngineCallbacks, initialControls: AudioControlState) {
    this.callbacks = callbacks;
    this.audioControls = { ...initialControls };
  }

  public updateAudioControls(next: AudioControlState) {
    this.audioControls = { ...next };
    const effectiveVol = next.muted || !next.autoPlay ? 0 : next.translatedVolume;
    if (this.gainNode && this.playbackCtx) {
      this.gainNode.gain.setTargetAtTime(effectiveVol, this.playbackCtx.currentTime, 0.04);
    }
    if (this.remoteAudioEl) {
      this.remoteAudioEl.volume = effectiveVol;
      this.remoteAudioEl.muted = next.muted || !next.autoPlay;
      if (next.outputDeviceId && typeof (this.remoteAudioEl as any).setSinkId === 'function') {
        void (this.remoteAudioEl as any).setSinkId(next.outputDeviceId).catch(() => {});
      }
    }
    if (this.playbackCtx && next.outputDeviceId && typeof (this.playbackCtx as any).setSinkId === 'function') {
      void (this.playbackCtx as any).setSinkId(next.outputDeviceId).catch(() => {});
    }
  }

  public setActiveChannel(channel: 'A' | 'B' | 'AUTO') {
    this.activeChannel = channel;
  }

  /** Call synchronously inside user click handler BEFORE any await so Chrome & iOS Safari unlock playback immediately */
  public unlockAudio() {
    this.ensurePlaybackContext();
  }

  public updateChannelConfig(
    channel: 'A' | 'B',
    cfg: { sourceLanguage: string; targetLanguage: string; speakerId: string; speakerLabel: string },
  ) {
    this.channelTargets[channel] = { ...cfg };
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.sessionId) {
      this.ws.send(
        JSON.stringify({
          type: 'session.update',
          sessionId: this.sessionId,
          channel,
          sourceLanguage: cfg.sourceLanguage,
          targetLanguage: cfg.targetLanguage,
          speakerId: cfg.speakerId,
          speakerLabel: cfg.speakerLabel,
        }),
      );
    }
  }

  public getMicStream(): MediaStream | null {
    return this.micStream;
  }

  private ensurePlaybackContext() {
    if (!this.playbackCtx) {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      this.playbackCtx = new Ctx({ sampleRate: 24000 });
      this.gainNode = this.playbackCtx.createGain();
      this.gainNode.gain.value =
        this.audioControls.muted || !this.audioControls.autoPlay ? 0 : this.audioControls.translatedVolume;
      this.gainNode.connect(this.playbackCtx.destination);
      if (this.audioControls.outputDeviceId && typeof (this.playbackCtx as any).setSinkId === 'function') {
        void (this.playbackCtx as any).setSinkId(this.audioControls.outputDeviceId).catch(() => {});
      }
    }
    if (this.playbackCtx.state === 'suspended') {
      void this.playbackCtx.resume().catch(() => {});
    }
  }

  public playPcm16Base64(b64: string, sampleRate = 24000) {
    if (this.audioControls.muted || !this.audioControls.autoPlay) return;
    this.ensurePlaybackContext();
    if (!this.playbackCtx || !this.gainNode) return;

    const int16 = base64ToInt16(b64);
    if (!int16.length) return;
    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) float32[i] = int16[i] / 32768;

    const buffer = this.playbackCtx.createBuffer(1, float32.length, sampleRate);
    buffer.getChannelData(0).set(float32);

    const src = this.playbackCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.gainNode);

    const now = this.playbackCtx.currentTime;
    // Keep playback tightly locked to live speech (snap if buffer fell behind or drifted > 3s ahead)
    if (this.nextStartTime < now || this.nextStartTime > now + 3.0) {
      this.nextStartTime = now + 0.008;
    }
    const startAt = this.nextStartTime;
    this.nextStartTime = startAt + buffer.duration;

    this.activePlaybackSources.add(src);
    if (!this.isPlayingTranslated) {
      this.isPlayingTranslated = true;
      this.callbacks.onTranslatedSpeechActive?.(true);
    }

    src.onended = () => {
      this.activePlaybackSources.delete(src);
      if (this.activePlaybackSources.size === 0) {
        this.isPlayingTranslated = false;
        this.callbacks.onTranslatedSpeechActive?.(false);
      }
    };
    src.start(startAt);
  }

  public async playEncodedAudioBase64(b64: string, mimeType = 'audio/wav') {
    if (this.audioControls.muted || !this.audioControls.autoPlay) return;
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: mimeType });
    const url = URL.createObjectURL(blob);
    try {
      const audio = new Audio(url);
      audio.volume = this.audioControls.translatedVolume;
      if (this.audioControls.outputDeviceId && typeof (audio as any).setSinkId === 'function') {
        await (audio as any).setSinkId(this.audioControls.outputDeviceId).catch(() => {});
      }
      this.callbacks.onTranslatedSpeechActive?.(true);
      await audio.play();
      audio.onended = () => {
        URL.revokeObjectURL(url);
        this.callbacks.onTranslatedSpeechActive?.(false);
      };
    } catch {
      URL.revokeObjectURL(url);
      this.callbacks.onTranslatedSpeechActive?.(false);
    }
  }

  public stopPlayback() {
    for (const s of this.activePlaybackSources) {
      try {
        s.stop();
      } catch {}
    }
    this.activePlaybackSources.clear();
    this.nextStartTime = 0;
    this.isPlayingTranslated = false;
    this.callbacks.onTranslatedSpeechActive?.(false);
  }

  public async start(opts: {
    sessionId: string;
    channelA: { sourceLanguage: string; targetLanguage: string; speakerId: string; speakerLabel: string };
    channelB?: { sourceLanguage: string; targetLanguage: string; speakerId: string; speakerLabel: string };
    bidirectional: boolean;
    preferProvider?: 'auto' | 'openai' | 'gemini' | 'fallback';
  }): Promise<{ ok: boolean; error?: string }> {
    this.intentionalStop = false;
    this.sessionId = opts.sessionId;
    this.sessionStartMs = Date.now();
    this.channelTargets.A = { ...opts.channelA };
    if (opts.channelB) this.channelTargets.B = { ...opts.channelB };
    this.preferProvider = opts.preferProvider || 'auto';
    this.isBidirectional = opts.bidirectional;
    if (opts.bidirectional && opts.channelB && this.activeChannel !== 'A' && this.activeChannel !== 'B') {
      this.activeChannel = 'AUTO';
    }

    this.callbacks.onStatusChange('connecting', 'Connecting...');

    try {
      this.ensurePlaybackContext();
      // Google-first fast path: request microphone and connect /ws/interpreter IN PARALLEL (saves 300-500ms!)
      const useOpenAiExplicit = this.preferProvider === 'openai';
      const micPromise = navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
        video: false,
      });

      if (!useOpenAiExplicit) {
        const [micStream] = await Promise.all([micPromise, this.connectWebSocket(opts.bidirectional)]);
        this.micStream = micStream;
        this.startPcm16Streaming();
        this.startSpeculativeSpeechHint();
        return { ok: true };
      }

      this.micStream = await micPromise;
    } catch (err: any) {
      const msg =
        err?.name === 'NotAllowedError'
          ? 'Microphone permission denied'
          : String(err?.message || err);
      this.callbacks.onStatusChange('error', msg);
      this.callbacks.onError(msg);
      this.stop();
      return { ok: false, error: msg };
    }

    // Optional explicit OpenAI WebRTC negotiation path
    try {
      const res = await fetch(`/api/interpreter/sessions/${encodeURIComponent(opts.sessionId)}/client-secret`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          targetLanguage: opts.channelA.targetLanguage,
          preferProvider: this.preferProvider,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      if (data.route) {
        this.callbacks.onRouteResolved(data.route);
      }
      if (data.transport === 'openai_realtime_webrtc' && data.clientSecret && data.realtimeUrl) {
        const webrtcOk = await this.startOpenAiWebRtc(data.clientSecret, data.realtimeUrl, opts.sessionId);
        if (webrtcOk) {
          this.startLocalLevelMeter();
          this.callbacks.onStatusChange('live', 'Connected');
          return { ok: true };
        }
      }
      await this.connectWebSocket(opts.bidirectional);
      this.startPcm16Streaming();
      this.startSpeculativeSpeechHint();
      return { ok: true };
    } catch (err: any) {
      const msg = String(err?.message || err);
      this.callbacks.onStatusChange('error', msg);
      this.callbacks.onError(msg);
      this.stop();
      return { ok: false, error: msg };
    }
  }

  private async startOpenAiWebRtc(clientSecret: string, realtimeUrl: string, sessionId: string): Promise<boolean> {
    try {
      const pc = new RTCPeerConnection();
      this.pc = pc;

      const audioEl = document.createElement('audio');
      audioEl.autoplay = true;
      audioEl.volume = this.audioControls.muted || !this.audioControls.autoPlay ? 0 : this.audioControls.translatedVolume;
      audioEl.muted = this.audioControls.muted || !this.audioControls.autoPlay;
      this.remoteAudioEl = audioEl;

      pc.ontrack = (evt) => {
        if (evt.streams[0]) {
          audioEl.srcObject = evt.streams[0];
          void audioEl.play().catch(() => {});
        }
      };

      if (this.micStream) {
        for (const track of this.micStream.getAudioTracks()) {
          pc.addTrack(track, this.micStream);
        }
      }

      const dc = pc.createDataChannel('oai-events');
      this.dc = dc;
      dc.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          this.handleOpenAiEvent(msg, sessionId);
        } catch {}
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      const sdpRes = await fetch(realtimeUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${clientSecret}`,
          'Content-Type': 'application/sdp',
        },
        body: offer.sdp,
      });

      if (!sdpRes.ok) {
        pc.close();
        this.pc = null;
        return false;
      }

      const answerSdp = await sdpRes.text();
      await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });
      return true;
    } catch {
      return false;
    }
  }

  private handleOpenAiEvent(msg: any, sessionId: string) {
    const dir: 'A' | 'B' = this.activeChannel === 'B' ? 'B' : 'A';
    const ch = this.channelTargets[dir];
    if (!this.webrtcPartials.segId) {
      this.webrtcPartials.segId = `seg_${Date.now().toString(36)}`;
    }

    if (msg.type === 'conversation.item.input_audio_transcription.delta' || msg.type === 'input_audio_transcript.delta') {
      this.webrtcPartials.src += String(msg.delta || '');
      this.callbacks.onPartial({
        segmentId: this.webrtcPartials.segId,
        channel: dir,
        speakerId: ch.speakerId,
        speakerLabel: ch.speakerLabel,
        sourceText: this.webrtcPartials.src,
        translatedText: this.webrtcPartials.tgt,
        targetLanguage: ch.targetLanguage,
      });
    } else if (msg.type === 'response.audio_transcript.delta' || msg.type === 'response.output_audio_transcript.delta') {
      this.webrtcPartials.tgt += String(msg.delta || '');
      this.callbacks.onPartial({
        segmentId: this.webrtcPartials.segId,
        channel: dir,
        speakerId: ch.speakerId,
        speakerLabel: ch.speakerLabel,
        sourceText: this.webrtcPartials.src,
        translatedText: this.webrtcPartials.tgt,
        targetLanguage: ch.targetLanguage,
      });
    } else if (msg.type === 'response.done' || msg.type === 'response.audio_transcript.done') {
      const src = this.webrtcPartials.src.trim();
      const tgt = this.webrtcPartials.tgt.trim();
      if (!src && !tgt) return;
      const offsetMs = Math.max(0, Date.now() - this.sessionStartMs);
      const segId = this.webrtcPartials.segId;
      this.webrtcPartials = { src: '', tgt: '', segId: `seg_${Date.now().toString(36)}` };

      void fetch(`/api/interpreter/sessions/${encodeURIComponent(sessionId)}/segments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          id: segId,
          direction: dir,
          speakerId: ch.speakerId,
          speakerLabel: ch.speakerLabel,
          sourceLanguage: ch.sourceLanguage,
          targetLanguage: ch.targetLanguage,
          sourceText: src,
          translatedText: tgt || src,
          startMs: Math.max(0, offsetMs - 3000),
          endMs: offsetMs,
          provider: 'OpenAI Realtime Translate (WebRTC)',
        }),
      })
        .then((r) => r.json())
        .then((d) => {
          if (d?.segment) this.callbacks.onSegmentFinalized(d.segment);
        })
        .catch(() => {});
    }
  }

  private async connectWebSocket(bidirectional: boolean): Promise<void> {
    return await new Promise<void>((resolve, reject) => {
      const url = buildWsUrl('/ws/interpreter');
      const ws = new WebSocket(url);
      this.ws = ws;
      let opened = false;

      ws.onopen = () => {
        opened = true;
        this.reconnectAttempt = 0;
        const chA = this.channelTargets.A;
        ws.send(
          JSON.stringify({
            type: 'session.init',
            sessionId: this.sessionId,
            channel: 'A',
            sourceLanguage: chA.sourceLanguage,
            targetLanguage: chA.targetLanguage,
            speakerId: chA.speakerId,
            speakerLabel: chA.speakerLabel,
            preferProvider: this.preferProvider,
          }),
        );
        if (bidirectional && this.channelTargets.B) {
          const chB = this.channelTargets.B;
          ws.send(
            JSON.stringify({
              type: 'session.init',
              sessionId: this.sessionId,
              channel: 'B',
              sourceLanguage: chB.sourceLanguage,
              targetLanguage: chB.targetLanguage,
              speakerId: chB.speakerId,
              speakerLabel: chB.speakerLabel,
              preferProvider: this.preferProvider,
            }),
          );
        }
        this.callbacks.onStatusChange('live', 'Connected to real-time interpreter stream');
        resolve();
      };

      ws.onmessage = (evt) => {
        let msg: any;
        try {
          msg = JSON.parse(evt.data);
        } catch {
          return;
        }
        if (msg.type === 'session.created') {
          this.callbacks.onRouteResolved({
            providerLabel: msg.provider || 'Gemini 4 Live Translate',
            modelId: msg.model || 'gemini-4-live-translate',
            isFallback: Boolean(msg.isFallback),
            fallbackReason: msg.fallbackReason,
          });
          if (typeof msg.connectLatencyMs === 'number') {
            this.callbacks.onLatencyMetric('ws_connect_ms', msg.connectLatencyMs);
          }
        } else if (msg.type === 'session.speculative.delta') {
          // Only show speculative ultra-fast subtitle if authoritative Gemini Live hasn't taken over yet
          if (Date.now() - this.lastAuthoritativeDeltaAt > 1500) {
            this.callbacks.onPartial({
              segmentId: msg.segmentId || 'spec_live',
              channel: msg.channel === 'B' ? 'B' : 'A',
              speakerId: msg.speakerId || 'spk_a',
              speakerLabel: msg.speakerLabel || 'Speaker',
              sourceText: msg.sourceText || '',
              translatedText: msg.translatedText || '',
              targetLanguage: msg.targetLanguage || this.channelTargets[msg.channel === 'B' ? 'B' : 'A'].targetLanguage,
            });
            if (typeof msg.latencyMs === 'number') {
              this.callbacks.onLatencyMetric('speculative_ms', msg.latencyMs);
            }
          }
        } else if (msg.type === 'session.input_transcript.delta') {
          this.callbacks.onPartial({
            segmentId: msg.segmentId,
            channel: msg.channel === 'B' ? 'B' : 'A',
            speakerId: msg.speakerId || 'spk_a',
            speakerLabel: msg.speakerLabel || 'Speaker',
            sourceText: msg.fullText || msg.delta || '',
            translatedText: '',
            targetLanguage: this.channelTargets[msg.channel === 'B' ? 'B' : 'A'].targetLanguage,
          });
        } else if (msg.type === 'session.output_transcript.delta') {
          this.lastAuthoritativeDeltaAt = Date.now();
          this.callbacks.onPartial({
            segmentId: msg.segmentId,
            channel: msg.channel === 'B' ? 'B' : 'A',
            speakerId: msg.speakerId || 'spk_a',
            speakerLabel: msg.speakerLabel || 'Speaker',
            sourceText: msg.sourceText || '',
            translatedText: msg.fullText || msg.delta || '',
            targetLanguage: msg.targetLanguage || this.channelTargets[msg.channel === 'B' ? 'B' : 'A'].targetLanguage,
          });
        } else if (msg.type === 'session.output_audio.delta' && msg.audio) {
          this.playPcm16Base64(msg.audio, msg.sampleRate || 24000);
        } else if (msg.type === 'session.output_audio.wav' && msg.audio) {
          void this.playEncodedAudioBase64(msg.audio, msg.mimeType || 'audio/wav');
        } else if (msg.type === 'session.segment.finalized' && msg.segment) {
          this.lastAuthoritativeDeltaAt = 0;
          this.lastSpeculativeText = '';
          this.callbacks.onSegmentFinalized(msg.segment);
        } else if (msg.type === 'session.metrics' && typeof msg.latencyMs === 'number') {
          this.callbacks.onLatencyMetric(msg.metric, msg.latencyMs);
        } else if (msg.type === 'session.interrupted') {
          this.stopPlayback();
        } else if (msg.type === 'session.error') {
          this.callbacks.onError(msg.message || 'Interpreter stream error');
        } else if (msg.type === 'session.channel_closed' && msg.reconnectable && !this.intentionalStop) {
          // Re-init ONLY the closed channel cleanly without tearing down the sibling channel or WS!
          const closedDir: 'A' | 'B' = msg.channel === 'B' ? 'B' : 'A';
          const cfg = this.channelTargets[closedDir];
          if (this.ws && this.ws.readyState === WebSocket.OPEN && this.sessionId && cfg) {
            setTimeout(() => {
              if (!this.intentionalStop && this.ws && this.ws.readyState === WebSocket.OPEN) {
                this.ws.send(
                  JSON.stringify({
                    type: 'session.init',
                    sessionId: this.sessionId,
                    channel: closedDir,
                    sourceLanguage: cfg.sourceLanguage,
                    targetLanguage: cfg.targetLanguage,
                    speakerId: cfg.speakerId,
                    speakerLabel: cfg.speakerLabel,
                    preferProvider: this.preferProvider,
                  }),
                );
              }
            }, 350);
          }
        } else if (msg.type === 'session.disconnected' && msg.reconnectable && !this.intentionalStop) {
          this.scheduleReconnect(bidirectional);
        }
      };

      ws.onerror = () => {
        if (!opened) reject(new Error('WebSocket connection failed'));
      };

      ws.onclose = () => {
        if (!this.intentionalStop) {
          this.scheduleReconnect(bidirectional);
        }
      };
    });
  }

  private scheduleReconnect(bidirectional: boolean) {
    if (this.intentionalStop || this.reconnectTimer) return;
    const delay = Math.min(8000, 900 * Math.pow(1.7, this.reconnectAttempt));
    this.reconnectAttempt++;
    this.callbacks.onStatusChange('reconnecting', `Reconnecting stream (attempt ${this.reconnectAttempt})...`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.intentionalStop) return;
      void this.connectWebSocket(bidirectional).catch(() => {
        this.scheduleReconnect(bidirectional);
      });
    }, delay);
  }

  private startLocalLevelMeter() {
    if (!this.micStream) return;
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    const ctx = new Ctx();
    this.captureCtx = ctx;
    const src = ctx.createMediaStreamSource(this.micStream);
    const proc = ctx.createScriptProcessor(2048, 1, 1);
    this.captureNode = proc;
    proc.onaudioprocess = (ev) => {
      const ch0 = ev.inputBuffer.getChannelData(0);
      let sum = 0;
      for (let i = 0; i < ch0.length; i++) sum += ch0[i] * ch0[i];
      const rms = Math.min(1, Math.sqrt(sum / ch0.length) * 3.5);
      this.callbacks.onAudioLevel(rms);
    };
    src.connect(proc);
    proc.connect(ctx.destination);
  }

  private startPcm16Streaming() {
    if (!this.micStream) return;
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    const ctx = new Ctx();
    this.captureCtx = ctx;
    const src = ctx.createMediaStreamSource(this.micStream);
    // 1024 frames (~21ms at 48kHz) — ultra-low-latency audio streaming directly into Gemini 4 Live Translate
    const proc = ctx.createScriptProcessor(1024, 1, 1);
    this.captureNode = proc;

    proc.onaudioprocess = (ev) => {
      const input = ev.inputBuffer.getChannelData(0);
      let sum = 0;
      for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
      const rms = Math.min(1, Math.sqrt(sum / input.length) * 3.5);
      this.callbacks.onAudioLevel(rms);

      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        const pcm16 = downsampleTo16kPcm16(input, ctx.sampleRate);
        const b64 = arrayBufferToBase64(pcm16.buffer as ArrayBuffer);
        const targetChan = this.isBidirectional && this.activeChannel === 'AUTO' ? 'AUTO' : this.activeChannel === 'B' ? 'B' : 'A';
        this.ws.send(
          JSON.stringify({
            type: 'audio',
            channel: targetChan,
            audio: b64,
            sampleRate: 16000,
          }),
        );
      }
    };

    src.connect(proc);
    proc.connect(ctx.destination);
  }

  /**
   * Optional browser-native SpeechRecognition speculative accelerator:
   * Emits <150ms live source text and triggers ~350ms Google Gemini 3.5 Flash Lite instant captions
   * while Gemini 4 Live Translate synthesizes full simultaneous voice + authoritative text.
   */
  private startSpeculativeSpeechHint() {
    try {
      const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (!SR) return;
      const rec = new SR();
      rec.continuous = true;
      rec.interimResults = true;
      const primarySrc = this.channelTargets.A.sourceLanguage;
      const bcp47Map: Record<string, string> = {
        zh: 'zh-CN', en: 'en-US', ar: 'ar-SA', ja: 'ja-JP', ko: 'ko-KR',
        fr: 'fr-FR', es: 'es-ES', de: 'de-DE', ru: 'ru-RU', pt: 'pt-BR',
      };
      rec.lang = bcp47Map[primarySrc] || 'zh-CN';

      rec.onresult = (event: any) => {
        if (this.intentionalStop) return;
        // Never interfere when authoritative Gemini Live Translate is already streaming this utterance
        if (Date.now() - this.lastAuthoritativeDeltaAt < 1500) return;

        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          interim += event.results[i]?.[0]?.transcript || '';
        }
        const clean = interim.trim();
        if (clean.length < 2 || clean === this.lastSpeculativeText) return;
        this.lastSpeculativeText = clean;

        const dir: 'A' | 'B' = this.activeChannel === 'B' ? 'B' : 'A';
        const ch = this.channelTargets[dir];
        // Immediately echo what the user is saying (<150ms responsiveness!)
        this.callbacks.onPartial({
          segmentId: 'spec_live',
          channel: dir,
          speakerId: ch.speakerId,
          speakerLabel: ch.speakerLabel,
          sourceText: clean,
          translatedText: '',
          targetLanguage: ch.targetLanguage,
        });

        // Debounce ultra-fast Gemini 3.5 Flash Lite preview (~350ms)
        if (this.speculativeTimer) clearTimeout(this.speculativeTimer);
        this.speculativeTimer = setTimeout(() => {
          this.speculativeTimer = null;
          if (this.intentionalStop || Date.now() - this.lastAuthoritativeDeltaAt < 1500) return;
          if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(
              JSON.stringify({
                type: 'interim.preview',
                channel: this.activeChannel,
                text: clean,
              }),
            );
          }
        }, 180);
      };

      rec.onend = () => {
        if (!this.intentionalStop && this.speechRec === rec) {
          setTimeout(() => {
            if (!this.intentionalStop && this.speechRec === rec) {
              try {
                rec.start();
              } catch {}
            }
          }, 300);
        }
      };

      rec.onerror = () => {
        // Silently ignore (mobile Safari / permissions / unsupported locale) — Gemini Live audio still runs 100%
      };

      this.speechRec = rec;
      rec.start();
    } catch {}
  }

  private stopSpeculativeSpeechHint() {
    if (this.speculativeTimer) {
      clearTimeout(this.speculativeTimer);
      this.speculativeTimer = null;
    }
    if (this.speechRec) {
      const rec = this.speechRec;
      this.speechRec = null;
      try {
        rec.onend = null;
        rec.stop();
      } catch {}
    }
    this.lastSpeculativeText = '';
    this.lastAuthoritativeDeltaAt = 0;
  }

  public sendTextUtterance(text: string, speakAudio = true) {
    if (!text.trim()) return;
    const dir: 'A' | 'B' = this.activeChannel === 'B' ? 'B' : 'A';
    const ch = this.channelTargets[dir];
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(
        JSON.stringify({
          type: 'text.translate',
          channel: dir,
          text: text.trim(),
          sourceLanguage: ch.sourceLanguage,
          targetLanguage: ch.targetLanguage,
          speakerId: ch.speakerId,
          speakerLabel: ch.speakerLabel,
          offsetMs: Math.max(0, Date.now() - this.sessionStartMs),
          speakAudio,
        }),
      );
    }
  }

  public stop() {
    this.intentionalStop = true;
    this.stopSpeculativeSpeechHint();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopPlayback();

    if (this.captureNode) {
      try {
        this.captureNode.disconnect();
      } catch {}
      this.captureNode = null;
    }
    if (this.captureCtx) {
      try {
        void this.captureCtx.close();
      } catch {}
      this.captureCtx = null;
    }
    if (this.micStream) {
      for (const t of this.micStream.getTracks()) t.stop();
      this.micStream = null;
    }
    if (this.pc) {
      try {
        this.pc.close();
      } catch {}
      this.pc = null;
      this.dc = null;
    }
    if (this.remoteAudioEl) {
      this.remoteAudioEl.srcObject = null;
      this.remoteAudioEl = null;
    }
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'session.close' }));
        }
        setTimeout(() => {
          try {
            this.ws?.close();
          } catch {}
          this.ws = null;
        }, 350);
      } catch {
        this.ws = null;
      }
    }
    this.callbacks.onAudioLevel(0);
    this.callbacks.onStatusChange('idle');
  }
}

/**
 * Resilient Chunked Audio Recording Uploader (Part 6.3):
 * - Captures microphone stream via MediaRecorder (supports WebM Opus on Chrome/Edge/Android & MP4 AAC on Safari/iOS).
 * - Uploads every 4 seconds with chunkIndex + SHA-256 checksum.
 * - Retries failed chunks automatically with backoff so long sessions survive temporary disconnects.
 */
interface PendingChunk {
  chunkIndex: number;
  blob: Blob;
  durationMs: number;
  attempts: number;
}

export class ChunkedRecordingUploader {
  private sessionId: string;
  private recordingId: string | undefined;
  private recorder: MediaRecorder | null = null;
  private mimeType = 'audio/webm';
  private chunkIndex = 0;
  private queue: PendingChunk[] = [];
  private flushing = false;
  private paused = false;
  private onUpdate: (info: { state: 'recording' | 'paused' | 'finalizing' | 'saved' | 'error'; recording?: InterpreterRecording; pendingChunks: number; error?: string }) => void;

  constructor(
    sessionId: string,
    onUpdate: (info: { state: 'recording' | 'paused' | 'finalizing' | 'saved' | 'error'; recording?: InterpreterRecording; pendingChunks: number; error?: string }) => void,
  ) {
    this.sessionId = sessionId;
    this.onUpdate = onUpdate;
  }

  public start(stream: MediaStream) {
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/ogg;codecs=opus',
    ];
    this.mimeType = candidates.find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) || 'audio/webm';

    const recorder = new MediaRecorder(stream, { mimeType: this.mimeType });
    this.recorder = recorder;
    this.chunkIndex = 0;
    this.paused = false;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        this.queue.push({
          chunkIndex: this.chunkIndex++,
          blob: ev.data,
          durationMs: 4000,
          attempts: 0,
        });
        void this.flushQueue();
      }
    };

    recorder.start(4000);
    this.onUpdate({ state: 'recording', pendingChunks: this.queue.length });
  }

  public pause() {
    if (this.recorder && this.recorder.state === 'recording') {
      this.recorder.pause();
      this.paused = true;
      this.onUpdate({ state: 'paused', pendingChunks: this.queue.length });
    }
  }

  public resume() {
    if (this.recorder && this.recorder.state === 'paused') {
      this.recorder.resume();
      this.paused = false;
      this.onUpdate({ state: 'recording', pendingChunks: this.queue.length });
    }
  }

  private async flushQueue() {
    if (this.flushing) return;
    this.flushing = true;
    try {
      while (this.queue.length > 0) {
        const item = this.queue[0];
        const arrBuf = await item.blob.arrayBuffer();
        const sha = await sha256Hex(arrBuf);
        const audioBase64 = arrayBufferToBase64(arrBuf);

        try {
          const res = await fetch(`/api/interpreter/sessions/${encodeURIComponent(this.sessionId)}/recording/chunk`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({
              recordingId: this.recordingId,
              chunkIndex: item.chunkIndex,
              mimeType: this.mimeType,
              durationMs: item.durationMs,
              audioBase64,
              sha256: sha,
            }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
          if (data?.recording?.id) {
            this.recordingId = data.recording.id;
          }
          this.queue.shift();
          this.onUpdate({
            state: this.paused ? 'paused' : 'recording',
            recording: data.recording,
            pendingChunks: this.queue.length,
          });
        } catch (err: any) {
          item.attempts++;
          if (item.attempts >= 5) {
            this.queue.shift();
            this.onUpdate({
              state: 'error',
              pendingChunks: this.queue.length,
              error: `Chunk #${item.chunkIndex} upload failed after retries: ${String(err?.message || err)}`,
            });
          } else {
            await new Promise((r) => setTimeout(r, 1200 * item.attempts));
          }
        }
      }
    } finally {
      this.flushing = false;
    }
  }

  public async stopAndFinalize(): Promise<InterpreterRecording | null> {
    this.onUpdate({ state: 'finalizing', pendingChunks: this.queue.length });

    if (this.recorder && this.recorder.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        if (!this.recorder) return resolve();
        this.recorder.onstop = () => resolve();
        try {
          this.recorder.stop();
        } catch {
          resolve();
        }
      });
    }

    // Drain any final chunk emitted on stop
    await new Promise((r) => setTimeout(r, 250));
    await this.flushQueue();

    if (!this.recordingId) return null;
    try {
      const res = await fetch(`/api/interpreter/sessions/${encodeURIComponent(this.sessionId)}/recording/finalize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ recordingId: this.recordingId }),
      });
      const data = await res.json();
      if (res.ok && data?.recording) {
        this.onUpdate({ state: 'saved', recording: data.recording, pendingChunks: 0 });
        return data.recording as InterpreterRecording;
      }
    } catch (err: any) {
      this.onUpdate({ state: 'error', pendingChunks: this.queue.length, error: String(err?.message || err) });
    }
    return null;
  }
}
