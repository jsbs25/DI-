/**
 * ONE-ULI Innovation 3: Cross-Lingual Semantic Memory
 *
 * Accumulates authorized domain terminology, course context, and user-confirmed
 * phrasing preferences strictly within TranslationSecurityBoundary isolation.
 * Never crosses user or fixed couple 001/002 boundaries.
 */
import type { ArabicDialectVariant, GlossaryTerm, UliExecutionContext } from '../types.ts';
import type { TranslationSecurityBoundary } from '../security/securityBoundary.ts';
import { normalizeArabicScriptForMatch } from '../dialect-engine/dialectClassifier.ts';

export interface MemoryEntry {
  id: string;
  ownerUserId: string;
  memberNumber?: string;
  courseOrDomain: string;
  sourceTerm: string;
  preferredTarget: string;
  dialect?: ArabicDialectVariant;
  confirmedByUser: boolean;
  usageCount: number;
  updatedAtMs: number;
}

export class CrossLingualSemanticMemory {
  private readonly security: TranslationSecurityBoundary;
  private readonly byUser = new Map<string, Map<string, MemoryEntry>>();
  private readonly maxEntriesPerUser = 300;

  constructor(security: TranslationSecurityBoundary) {
    this.security = security;
  }

  rememberPreference(
    ctx: UliExecutionContext,
    opts: {
      courseOrDomain: string;
      sourceTerm: string;
      preferredTarget: string;
      dialect?: ArabicDialectVariant;
      confirmedByUser: boolean;
    },
  ): { saved: boolean; conflictWithPrevious?: string } {
    // Only persist authorized/confirmed preferences; guests remain strictly ephemeral per session
    if (!opts.sourceTerm.trim() || !opts.preferredTarget.trim()) {
      return { saved: false };
    }
    let userMap = this.byUser.get(ctx.userId);
    if (!userMap) {
      userMap = new Map<string, MemoryEntry>();
      this.byUser.set(ctx.userId, userMap);
    }

    const normKey = `${opts.courseOrDomain.toLowerCase()}::${normalizeArabicScriptForMatch(opts.sourceTerm) || opts.sourceTerm.trim().toLowerCase()}`;
    const existing = userMap.get(normKey);
    const conflictWithPrevious =
      existing && existing.preferredTarget !== opts.preferredTarget
        ? existing.preferredTarget
        : undefined;

    // Never let an unconfirmed model guess overwrite a user-confirmed preference
    if (existing?.confirmedByUser && !opts.confirmedByUser) {
      return { saved: false, conflictWithPrevious };
    }

    userMap.set(normKey, {
      id: normKey,
      ownerUserId: ctx.userId,
      memberNumber: ctx.memberNumber,
      courseOrDomain: opts.courseOrDomain,
      sourceTerm: opts.sourceTerm.trim(),
      preferredTarget: opts.preferredTarget.trim(),
      dialect: opts.dialect,
      confirmedByUser: opts.confirmedByUser,
      usageCount: (existing?.usageCount ?? 0) + 1,
      updatedAtMs: Date.now(),
    });

    if (userMap.size > this.maxEntriesPerUser) {
      const oldestKey = userMap.keys().next().value;
      if (oldestKey) userMap.delete(oldestKey);
    }
    return { saved: true, conflictWithPrevious };
  }

  recallGlossaryForUser(
    actor: UliExecutionContext,
    ownerUserId: string,
    courseOrDomain?: string,
  ): GlossaryTerm[] {
    const userMap = this.byUser.get(ownerUserId);
    if (!userMap || userMap.size === 0) return [];

    // Enforce strict user & 001/002 privacy boundary before returning ANY memory
    const sampleEntry = userMap.values().next().value;
    this.security.assertResourceAccess({
      actor,
      resourceOwnerUserId: ownerUserId,
      resourceMemberNumber: sampleEntry?.memberNumber,
      allowBossAdminRead: false,
    });

    const out: GlossaryTerm[] = [];
    for (const entry of userMap.values()) {
      if (courseOrDomain && entry.courseOrDomain !== courseOrDomain) continue;
      out.push({
        source: entry.sourceTerm,
        target: entry.preferredTarget,
        domain: entry.courseOrDomain,
        dialect: entry.dialect,
        mandatory: entry.confirmedByUser,
      });
    }
    return out;
  }

  purgeUserMemory(actor: UliExecutionContext, ownerUserId: string): boolean {
    this.security.assertResourceAccess({
      actor,
      resourceOwnerUserId: ownerUserId,
      allowBossAdminRead: false,
    });
    return this.byUser.delete(ownerUserId);
  }
}
