/**
 * ONE-ULI Layer 5: Multimodal Intelligence & Classroom Contextual Grounding
 *
 * Aligns audio transcripts with user-provided visual & textual classroom context:
 * - Whiteboard OCR snapshots
 * - PDF lecture handouts / slides
 * - Video subtitles / keyframes
 * - Multi-speaker diarization turns
 *
 * Strictly scoped by (ownerUserId, sessionId) via TranslationSecurityBoundary.
 */
import crypto from 'node:crypto';
import type { GlossaryTerm, UliExecutionContext } from '../types.ts';
import type { TranslationSecurityBoundary } from '../security/securityBoundary.ts';
import { analyzeArabicSentenceMorphology } from '../arabic-lab/morphologyEngine.ts';
import { ARABIC_CHINESE_CLASSROOM_GLOSSARY } from '../arabic-lab/jordanianNormalizer.ts';

export type MultimodalSourceType = 'whiteboard_ocr' | 'pdf_page' | 'slide' | 'video_caption' | 'diarization_turn';

export interface MultimodalContextAnchor {
  id: string;
  sessionId: string;
  ownerUserId: string;
  memberNumber?: string;
  sourceType: MultimodalSourceType;
  capturedAtMs: number;
  text: string;
  extractedArabicTerms: string[];
  extractedRoots: string[];
  matchedGlossaryTerms: GlossaryTerm[];
  speakerLabel?: string;
}

export class MultimodalContextEngine {
  private readonly security: TranslationSecurityBoundary;
  private readonly sessions = new Map<string, MultimodalContextAnchor[]>();
  private readonly maxAnchorsPerSession = 60;

  constructor(security: TranslationSecurityBoundary) {
    this.security = security;
  }

  ingestVisualOrDocumentContext(
    ctx: UliExecutionContext,
    opts: {
      sourceType: MultimodalSourceType;
      text: string;
      capturedAtMs?: number;
      speakerLabel?: string;
    },
  ): MultimodalContextAnchor {
    const cleanText = String(opts.text || '').trim().slice(0, 4000);
    const morph = analyzeArabicSentenceMorphology(cleanText, 'ar-MSA');
    const extractedArabicTerms = Array.from(
      new Set(
        morph
          .filter((m) => m.proclitics.includes('ال') || m.root !== null)
          .map((m) => m.surface),
      ),
    ).slice(0, 20);
    const extractedRoots = Array.from(
      new Set(morph.map((m) => m.root).filter((r): r is string => Boolean(r))),
    ).slice(0, 15);

    const matchedGlossaryTerms: GlossaryTerm[] = [];
    for (const term of ARABIC_CHINESE_CLASSROOM_GLOSSARY) {
      if (cleanText.includes(term.source)) {
        matchedGlossaryTerms.push(term);
      }
    }

    const anchor: MultimodalContextAnchor = {
      id: `mm_${crypto.randomBytes(4).toString('hex')}`,
      sessionId: ctx.sessionId,
      ownerUserId: ctx.userId,
      memberNumber: ctx.memberNumber,
      sourceType: opts.sourceType,
      capturedAtMs: opts.capturedAtMs ?? Date.now(),
      text: cleanText,
      extractedArabicTerms,
      extractedRoots,
      matchedGlossaryTerms,
      speakerLabel: opts.speakerLabel,
    };

    let list = this.sessions.get(ctx.sessionId);
    if (!list) {
      list = [];
      this.sessions.set(ctx.sessionId, list);
    }
    list.push(anchor);
    if (list.length > this.maxAnchorsPerSession) {
      list.shift();
    }
    return anchor;
  }

  getGroundingContext(
    actor: UliExecutionContext,
    opts?: { maxAgeMs?: number; nowMs?: number; limit?: number },
  ): {
    anchors: MultimodalContextAnchor[];
    promptSummary: string;
    inferredGlossary: GlossaryTerm[];
  } {
    const list = this.sessions.get(actor.sessionId) ?? [];
    if (list.length === 0) {
      return { anchors: [], promptSummary: '', inferredGlossary: [] };
    }

    // Verify ownership & 001/002 privacy boundary
    const first = list[0];
    this.security.assertResourceAccess({
      actor,
      resourceOwnerUserId: first.ownerUserId,
      resourceMemberNumber: first.memberNumber,
      allowBossAdminRead: false,
    });

    const now = opts?.nowMs ?? Date.now();
    const maxAgeMs = opts?.maxAgeMs ?? 10 * 60 * 1000;
    const limit = Math.max(1, Math.min(12, opts?.limit ?? 5));

    const fresh = list
      .filter((a) => now - a.capturedAtMs <= maxAgeMs)
      .slice(-limit);

    const inferredGlossary: GlossaryTerm[] = [];
    const seenTerm = new Set<string>();
    for (const a of fresh) {
      for (const g of a.matchedGlossaryTerms) {
        if (!seenTerm.has(g.source)) {
          seenTerm.add(g.source);
          inferredGlossary.push(g);
        }
      }
    }

    const promptSummary = fresh
      .map((a) => {
        const terms = a.extractedArabicTerms.length > 0 ? ` [Terms: ${a.extractedArabicTerms.slice(0, 6).join(', ')}]` : '';
        return `[${a.sourceType}] ${a.text.slice(0, 220)}${terms}`;
      })
      .join('\n');

    return { anchors: fresh, promptSummary, inferredGlossary };
  }

  clearSession(actor: UliExecutionContext): boolean {
    const list = this.sessions.get(actor.sessionId);
    if (!list || list.length === 0) return false;
    this.security.assertResourceAccess({
      actor,
      resourceOwnerUserId: list[0].ownerUserId,
      resourceMemberNumber: list[0].memberNumber,
      allowBossAdminRead: false,
    });
    return this.sessions.delete(actor.sessionId);
  }
}
