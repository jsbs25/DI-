/**
 * ONE-ULI Layer 7: Language Knowledge Layer
 *
 * Manages ONE's own structured linguistic knowledge base with:
 * - Arabic roots, morphology patterns, verb conjugations, nominal inflections, grammar rules,
 *   pronunciation rules, dialect lexicon, domain terminology, parallel corpus, verified corrections,
 *   and user custom glossaries.
 * - Mandatory metadata on EVERY record: sourceProvenance, license, timestamp, language, dialect,
 *   qualityScore, version, ownerScope.
 * - Deduplication, conflict detection, human approval gate (unverified AI output is NEVER
 *   auto-committed as fact!), and snapshot version rollback.
 */
import crypto from 'node:crypto';
import type { KnowledgeAdapter, KnowledgeQuery, KnowledgeRecord } from '../adapters/contracts.ts';
import { normalizeArabicScriptForMatch } from '../dialect-engine/dialectClassifier.ts';
import { ARABIC_CHINESE_CLASSROOM_GLOSSARY, JORDANIAN_TO_MSA_RULES } from '../arabic-lab/jordanianNormalizer.ts';

export interface KnowledgeSnapshot {
  snapshotVersion: number;
  createdAtIso: string;
  reason: string;
  records: KnowledgeRecord[];
}

export class LanguageKnowledgeStore implements KnowledgeAdapter {
  readonly descriptor = {
    id: 'one-uli-knowledge-store-v1',
    name: 'ONE-ULI Versioned Language Knowledge Store',
    kind: 'knowledge' as const,
    provider: 'one-uli-native',
    version: '1.0.0',
    connectivityTier: 'full_offline' as const,
    supportedLanguages: ['ar', 'zh', 'en'],
    license: {
      spdxId: 'ONE-INTERNAL',
      commercialAllowed: true,
      modificationAllowed: true,
      attributionRequired: false,
    },
    estimatedCostUsdPer1kUnits: 0,
    maxConcurrency: 512,
  };

  private readonly records = new Map<string, KnowledgeRecord>();
  private readonly snapshots: KnowledgeSnapshot[] = [];
  private snapshotCounter = 0;

  constructor(seedDefaults = true) {
    if (seedDefaults) {
      this.seedCuratedArabicKnowledge();
      this.createSnapshot('initial_curated_seed');
    }
  }

  private dedupeKey(r: Pick<KnowledgeRecord, 'kind' | 'sourceTerm' | 'language' | 'targetLanguage' | 'ownerScope'>): string {
    const normSrc = normalizeArabicScriptForMatch(r.sourceTerm).toLowerCase() || r.sourceTerm.trim().toLowerCase();
    return `${r.ownerScope}::${r.kind}::${r.language}->${r.targetLanguage}::${normSrc}`;
  }

  private seedCuratedArabicKnowledge(): void {
    const now = new Date().toISOString();
    const curatedSeeds: Array<Omit<KnowledgeRecord, 'id' | 'createdAtIso' | 'updatedAtIso'>> = [
      {
        kind: 'arabic_root',
        sourceTerm: 'ك-ت-ب',
        targetTerm: '书写/著作语义族（كتب/كتاب/مكتبة/كاتب）',
        root: 'ك-ت-ب',
        language: 'ar',
        targetLanguage: 'zh',
        dialect: 'ar-MSA',
        domain: 'arabic_morphology',
        sourceProvenance: 'ONE Arabic-Chinese Lab Curated',
        license: 'ONE-CURATED-INTERNAL',
        qualityScore: 0.99,
        version: 1,
        approved: true,
        approvedBy: 'one-uli-linguistics-seed',
        ownerScope: 'global_curated',
      },
      {
        kind: 'morphology_pattern',
        sourceTerm: 'اِسْتَفْعَلَ (Form X)',
        targetTerm: '第十式派生词型：常表请求、寻求或认为某物具有某性质',
        language: 'ar',
        targetLanguage: 'zh',
        dialect: 'ar-MSA',
        domain: 'arabic_morphology',
        sourceProvenance: 'ONE Arabic-Chinese Lab Curated',
        license: 'ONE-CURATED-INTERNAL',
        qualityScore: 0.98,
        version: 1,
        approved: true,
        approvedBy: 'one-uli-linguistics-seed',
        ownerScope: 'global_curated',
      },
      {
        kind: 'verb_conjugation',
        sourceTerm: 'بـ + مضارع (Levantine/Jordanian b-prefix)',
        targetTerm: '约旦/黎凡特现在进行体/习惯体动词前缀（如 بكتب=我正在写）',
        language: 'ar',
        targetLanguage: 'zh',
        dialect: 'ar-JO-urban',
        domain: 'jordanian_grammar',
        sourceProvenance: 'ONE Arabic-Chinese Lab Curated',
        license: 'ONE-CURATED-INTERNAL',
        qualityScore: 0.98,
        version: 1,
        approved: true,
        approvedBy: 'one-uli-linguistics-seed',
        ownerScope: 'global_curated',
      },
      {
        kind: 'grammar_rule',
        sourceTerm: 'ما ... ش (Circumfix Negation)',
        targetTerm: '约旦/巴勒斯坦/黎凡特动词环缀否定，对应 MSA لم/لا（如 ما فهمتش=我没听懂）',
        language: 'ar',
        targetLanguage: 'zh',
        dialect: 'ar-JO-urban',
        domain: 'jordanian_grammar',
        sourceProvenance: 'ONE Arabic-Chinese Lab Curated',
        license: 'ONE-CURATED-INTERNAL',
        qualityScore: 0.99,
        version: 1,
        approved: true,
        approvedBy: 'one-uli-linguistics-seed',
        ownerScope: 'global_curated',
      },
      {
        kind: 'pronunciation_rule',
        sourceTerm: 'ق (Qaf) 约旦城市 vs 乡村发音规则',
        targetTerm: 'MSA 读 /q/；安曼等约旦城市常读声门塞音 /ʔ/；乡村/南部常读浊软腭音 /g/',
        language: 'ar',
        targetLanguage: 'zh',
        dialect: 'ar-JO-rural',
        domain: 'arabic_phonology',
        sourceProvenance: 'ONE Arabic-Chinese Lab Curated',
        license: 'ONE-CURATED-INTERNAL',
        qualityScore: 0.98,
        version: 1,
        approved: true,
        approvedBy: 'one-uli-linguistics-seed',
        ownerScope: 'global_curated',
      },
    ];

    for (const term of ARABIC_CHINESE_CLASSROOM_GLOSSARY) {
      curatedSeeds.push({
        kind: 'domain_term',
        sourceTerm: term.source,
        targetTerm: term.target,
        language: 'ar',
        targetLanguage: 'zh',
        dialect: term.dialect || 'ar-MSA',
        domain: term.domain || 'arabic_linguistics',
        sourceProvenance: 'ONE Arabic-Chinese Lab Curated',
        license: 'ONE-CURATED-INTERNAL',
        qualityScore: 0.97,
        version: 1,
        approved: true,
        approvedBy: 'one-uli-linguistics-seed',
        ownerScope: 'global_curated',
      });
    }

    for (const rule of JORDANIAN_TO_MSA_RULES.slice(0, 16)) {
      curatedSeeds.push({
        kind: 'dialect_lexicon',
        sourceTerm: rule.colloquialDisplay,
        targetTerm: rule.chineseGloss,
        msaEquivalent: rule.msaEquivalent,
        language: 'ar',
        targetLanguage: 'zh',
        dialect: rule.dialect,
        domain: rule.category,
        sourceProvenance: 'ONE Arabic-Chinese Lab Curated',
        license: 'ONE-CURATED-INTERNAL',
        qualityScore: 0.96,
        version: 1,
        approved: true,
        approvedBy: 'one-uli-linguistics-seed',
        ownerScope: 'global_curated',
      });
    }

    for (const item of curatedSeeds) {
      const id = `kn_${crypto.randomBytes(5).toString('hex')}`;
      this.records.set(id, { ...item, id, createdAtIso: now, updatedAtIso: now });
    }
  }

  /**
   * Proposes a new knowledge entry.
   * - ALWAYS starts with `approved: false` (unverified AI outputs are NEVER auto-committed as fact).
   * - Detects exact duplicates and target-translation conflicts before accepting into staging.
   */
  async propose(
    record: Omit<KnowledgeRecord, 'id' | 'version' | 'approved' | 'createdAtIso' | 'updatedAtIso'>,
  ): Promise<{ accepted: boolean; recordId?: string; conflictWithIds?: string[]; reason: string }> {
    if (!record.sourceTerm?.trim() || !record.targetTerm?.trim()) {
      return { accepted: false, reason: 'sourceTerm and targetTerm are required.' };
    }
    if (!record.sourceProvenance?.trim() || !record.license?.trim()) {
      return { accepted: false, reason: 'sourceProvenance and license metadata are mandatory.' };
    }

    const proposedKey = this.dedupeKey(record);
    const conflicts: string[] = [];

    for (const existing of this.records.values()) {
      if (this.dedupeKey(existing) !== proposedKey) continue;
      if (existing.targetTerm.trim() === record.targetTerm.trim()) {
        return {
          accepted: false,
          recordId: existing.id,
          reason: `Duplicate entry already exists (${existing.id}).`,
        };
      }
      conflicts.push(existing.id);
    }

    const now = new Date().toISOString();
    const id = `kn_${crypto.randomBytes(5).toString('hex')}`;
    const entry: KnowledgeRecord = {
      ...record,
      id,
      version: 1,
      approved: false, // Mandatory human review gate
      createdAtIso: now,
      updatedAtIso: now,
    };
    this.records.set(id, entry);

    return {
      accepted: true,
      recordId: id,
      conflictWithIds: conflicts.length > 0 ? conflicts : undefined,
      reason:
        conflicts.length > 0
          ? `Staged for human review with ${conflicts.length} conflict(s) detected.`
          : 'Staged for human review (not yet approved for production lookup).',
    };
  }

  approveRecord(recordId: string, reviewerId: string, createBackupSnapshot = true): { ok: boolean; reason: string } {
    const rec = this.records.get(recordId);
    if (!rec) return { ok: false, reason: 'Record not found.' };
    if (createBackupSnapshot) {
      this.createSnapshot(`pre_approve:${recordId}`);
    }
    rec.approved = true;
    rec.approvedBy = reviewerId;
    rec.version += 1;
    rec.updatedAtIso = new Date().toISOString();
    return { ok: true, reason: `Record ${recordId} approved at version ${rec.version}.` };
  }

  createSnapshot(reason: string): KnowledgeSnapshot {
    const snap: KnowledgeSnapshot = {
      snapshotVersion: ++this.snapshotCounter,
      createdAtIso: new Date().toISOString(),
      reason,
      records: Array.from(this.records.values()).map((r) => ({ ...r })),
    };
    this.snapshots.push(snap);
    if (this.snapshots.length > 30) this.snapshots.shift();
    return snap;
  }

  rollbackToSnapshot(snapshotVersion: number): { ok: boolean; restoredCount: number; reason: string } {
    const snap = this.snapshots.find((s) => s.snapshotVersion === snapshotVersion);
    if (!snap) {
      return { ok: false, restoredCount: 0, reason: `Snapshot v${snapshotVersion} not found.` };
    }
    this.records.clear();
    for (const rec of snap.records) {
      this.records.set(rec.id, { ...rec });
    }
    return {
      ok: true,
      restoredCount: this.records.size,
      reason: `Rolled back knowledge store to snapshot v${snapshotVersion} (${snap.reason}).`,
    };
  }

  async lookup(query: KnowledgeQuery): Promise<KnowledgeRecord[]> {
    const qRaw = String(query.queryText || '').trim().toLowerCase();
    const qNormAr = normalizeArabicScriptForMatch(query.queryText || '');
    const onlyApproved = query.onlyApproved !== false;
    const limit = Math.max(1, Math.min(50, query.limit ?? 15));

    const hits: KnowledgeRecord[] = [];
    for (const rec of this.records.values()) {
      if (onlyApproved && !rec.approved) continue;
      if (query.sourceLanguage && query.sourceLanguage !== 'auto' && rec.language !== query.sourceLanguage) continue;
      if (query.targetLanguage && rec.targetLanguage !== query.targetLanguage) continue;
      if (query.dialect && rec.dialect && rec.dialect !== query.dialect) continue;
      if (query.domain && rec.domain && rec.domain !== query.domain) continue;

      if (!qRaw) {
        hits.push(rec);
        continue;
      }

      const recNormAr = normalizeArabicScriptForMatch(rec.sourceTerm);
      const matched =
        rec.sourceTerm.toLowerCase().includes(qRaw) ||
        qRaw.includes(rec.sourceTerm.toLowerCase()) ||
        rec.targetTerm.toLowerCase().includes(qRaw) ||
        (recNormAr.length >= 2 && (qNormAr.includes(recNormAr) || recNormAr.includes(qNormAr)));

      if (matched) hits.push(rec);
    }

    return hits
      .sort((a, b) => b.qualityScore - a.qualityScore)
      .slice(0, limit);
  }

  getStats(): {
    totalRecords: number;
    approvedRecords: number;
    pendingReviewRecords: number;
    snapshotCount: number;
    latestSnapshotVersion: number;
  } {
    let approved = 0;
    for (const r of this.records.values()) {
      if (r.approved) approved += 1;
    }
    return {
      totalRecords: this.records.size,
      approvedRecords: approved,
      pendingReviewRecords: this.records.size - approved,
      snapshotCount: this.snapshots.length,
      latestSnapshotVersion: this.snapshotCounter,
    };
  }
}
