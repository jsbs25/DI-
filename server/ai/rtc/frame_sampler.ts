import { randomUUID } from 'node:crypto';

export type FrameSampleTrigger = 'focus_tap' | 'page_stable' | 'voice_cue';

export interface VisionHighlightBox {
  id: string;
  label: string;
  ocrText?: string;
  rootHint?: string;
  x: number; // Normalized 0..1
  y: number;
  w: number;
  h: number;
}

export interface VisionHighlightEvent {
  type: 'vision.highlight';
  frame_id: string;
  captured_at: number;
  room_seq: number;
  trigger: FrameSampleTrigger;
  highlights: VisionHighlightBox[];
  summary?: string;
}

export interface FrameSampleRequest {
  roomId: string;
  trigger: FrameSampleTrigger;
  voiceText?: string;
  mimeType: string;
  byteLength: number;
  privacyMaskEnabled: boolean;
  sensitiveDetected?: boolean;
  nowMs?: number;
}

const VOICE_VISUAL_CUE_REGEX =
  /(看这里|看这句|这一句|这一页|帮我看|指的这个|屏幕上|镜头里|look here|this sentence|this page|read this|what is this|انظر هنا|هذه الجملة)/i;

export function hasVoiceVisualCue(transcript: string): boolean {
  return VOICE_VISUAL_CUE_REGEX.test(String(transcript || ''));
}

export class CameraFrameSampler {
  private readonly lastSampleByRoom = new Map<string, number>();
  private readonly roomSeq = new Map<string, number>();

  constructor(
    private readonly minIntervalMs = 2000,
    private readonly maxFrameBytes = 2 * 1024 * 1024,
  ) {}

  evaluateSampleRequest(req: FrameSampleRequest):
    | { accepted: true; frameId: string; roomSeq: number; capturedAt: number }
    | { accepted: false; reason: 'privacy_mask_active' | 'sensitive_frame_blocked' | 'throttled' | 'no_voice_cue' | 'invalid_mime' | 'payload_too_large' } {
    if (req.privacyMaskEnabled) {
      return { accepted: false, reason: 'privacy_mask_active' };
    }
    if (req.sensitiveDetected) {
      return { accepted: false, reason: 'sensitive_frame_blocked' };
    }
    if (req.trigger === 'voice_cue' && !hasVoiceVisualCue(req.voiceText || '')) {
      return { accepted: false, reason: 'no_voice_cue' };
    }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(req.mimeType)) {
      return { accepted: false, reason: 'invalid_mime' };
    }
    if (req.byteLength <= 0 || req.byteLength > this.maxFrameBytes) {
      return { accepted: false, reason: 'payload_too_large' };
    }

    const nowMs = req.nowMs ?? Date.now();
    const lastAt = this.lastSampleByRoom.get(req.roomId) ?? -Infinity;
    if (nowMs - lastAt < this.minIntervalMs) {
      return { accepted: false, reason: 'throttled' };
    }

    const nextSeq = (this.roomSeq.get(req.roomId) ?? 0) + 1;
    this.lastSampleByRoom.set(req.roomId, nowMs);
    this.roomSeq.set(req.roomId, nextSeq);

    return {
      accepted: true,
      frameId: `frm_${randomUUID().slice(0, 12)}`,
      roomSeq: nextSeq,
      capturedAt: nowMs,
    };
  }

  buildHighlightEvent(params: {
    frameId: string;
    capturedAt: number;
    roomSeq: number;
    trigger: FrameSampleTrigger;
    highlights: VisionHighlightBox[];
    summary?: string;
  }): VisionHighlightEvent {
    return {
      type: 'vision.highlight',
      frame_id: params.frameId,
      captured_at: params.capturedAt,
      room_seq: params.roomSeq,
      trigger: params.trigger,
      highlights: params.highlights.map((h) => ({
        ...h,
        x: Math.max(0, Math.min(1, h.x)),
        y: Math.max(0, Math.min(1, h.y)),
        w: Math.max(0.02, Math.min(1, h.w)),
        h: Math.max(0.02, Math.min(1, h.h)),
      })),
      ...(params.summary ? { summary: params.summary } : {}),
    };
  }
}

export const cameraFrameSampler = new CameraFrameSampler();
