/**
 * ONE V3 — Bounded Classroom Context & Arabic Terminology Memory Engine
 *
 * Maintains a strictly bounded conversation context window so 90-minute university
 * lectures never suffer unbounded memory growth or prompt bloat:
 * - Rolling confirmed turns: max 6 turns, hard 1,800 character budget
 * - Classroom topic: max 200 chars
 * - Custom & preset Arabic <-> Chinese glossary: max 48 deduplicated entries
 * - Confirmed proper nouns, person/place names & term preferences: max 32 LRU entries
 */
import {
  buildArabicClassroomTranslationPrompt,
  detectArabicDialectAndRegister,
  matchGlossaryTerms,
  normalizeArabicOrthography,
} from './arabicLinguistics.ts';
import type {
  ArabicDialectTag,
  ClassroomContextSnapshot,
  ClassroomTurnRecord,
  GlossaryEntryV3,
} from './types.ts';

export interface ClassroomContextOptions {
  classroomTopic?: string;
  glossary?: ReadonlyArray<GlossaryEntryV3>;
  maxTurns?: number;
  maxContextChars?: number;
  maxGlossaryEntries?: number;
  maxEntities?: number;
}

const DEFAULT_MAX_TURNS = 6;
const DEFAULT_MAX_CONTEXT_CHARS = 1800;
const DEFAULT_MAX_GLOSSARY = 48;
const DEFAULT_MAX_ENTITIES = 32;

const ENTITY_HINT_RE =
  /(?:الجامعة الأردنية|عمان|الأردن|الشام|القاهرة|بغداد|دمشق|القدس|بكين|شنغهاي|دكتور\s+[\u0600-\u06FF]+|أستاذ\s+[\u0600-\u06FF]+|ابن\s+[\u0600-\u06FF]+|أبو\s+[\u0600-\u06FF]+|[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})/gu;

export class BoundedClassroomContextEngine {
  private readonly maxTurns: number;
  private readonly maxContextChars: number;
  private readonly maxGlossaryEntries: number;
  private readonly maxEntities: number;

  private classroomTopic = '';
  private dominantDialect: ArabicDialectTag = 'ar-MSA';
  private readonly turns: ClassroomTurnRecord[] = [];
  private readonly glossaryMap = new Map<string, GlossaryEntryV3>();
  private readonly entityOrder: string[] = [];

  constructor(opts: ClassroomContextOptions = {}) {
    this.maxTurns = Math.max(1, Math.min(12, opts.maxTurns ?? DEFAULT_MAX_TURNS));
    this.maxContextChars = Math.max(400, Math.min(4000, opts.maxContextChars ?? DEFAULT_MAX_CONTEXT_CHARS));
    this.maxGlossaryEntries = Math.max(8, Math.min(100, opts.maxGlossaryEntries ?? DEFAULT_MAX_GLOSSARY));
    this.maxEntities = Math.max(8, Math.min(64, opts.maxEntities ?? DEFAULT_MAX_ENTITIES));

    if (opts.classroomTopic) {
      this.setClassroomTopic(opts.classroomTopic);
    }
    if (opts.glossary) {
      this.setGlossary(opts.glossary);
    }
  }

  setClassroomTopic(topic: string): void {
    this.classroomTopic = String(topic || '')
      .replace(/[\r\n]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200);
  }

  getClassroomTopic(): string {
    return this.classroomTopic;
  }

  setGlossary(entries: ReadonlyArray<GlossaryEntryV3>): void {
    this.glossaryMap.clear();
    for (const entry of entries) {
      this.upsertGlossaryTerm(entry);
    }
  }

  upsertGlossaryTerm(entry: GlossaryEntryV3): void {
    const source = String(entry.source || '').trim().slice(0, 80);
    const target = String(entry.target || '').trim().slice(0, 100);
    if (!source || !target) return;
    const key = normalizeArabicOrthography(source, { foldTehMarbuta: true }).toLowerCase();
    if (!key) return;

    if (!this.glossaryMap.has(key) && this.glossaryMap.size >= this.maxGlossaryEntries) {
      const oldestKey = this.glossaryMap.keys().next().value;
      if (oldestKey) this.glossaryMap.delete(oldestKey);
    }
    this.glossaryMap.set(key, {
      source,
      target,
      note: entry.note ? String(entry.note).trim().slice(0, 120) : undefined,
      origin: entry.origin ?? 'user',
    });
  }

  getGlossary(): GlossaryEntryV3[] {
    return Array.from(this.glossaryMap.values());
  }

  /**
   * Records a finalized bilingual turn while strictly enforcing turn-count and character limits.
   */
  recordFinalizedTurn(turn: ClassroomTurnRecord): void {
    const cleanSource = String(turn.sourceText || '').trim().slice(0, 420);
    const cleanTarget = String(turn.translatedText || '').trim().slice(0, 420);
    if (!cleanSource && !cleanTarget) return;

    const existingIdx = this.turns.findIndex((t) => t.segmentId === turn.segmentId);
    const record: ClassroomTurnRecord = {
      ...turn,
      sourceText: cleanSource,
      translatedText: cleanTarget,
    };

    if (existingIdx >= 0) {
      this.turns[existingIdx] = record;
    } else {
      this.turns.push(record);
    }

    if (turn.dialect === 'ar-JO' || turn.dialect === 'ar-LEV' || turn.dialect === 'ar-MSA') {
      this.dominantDialect = turn.dialect;
    }

    this.extractAndRememberEntities(cleanSource);
    this.trimTurnsToBudget();
  }

  private extractAndRememberEntities(text: string): void {
    const matches = text.match(ENTITY_HINT_RE);
    if (!matches) return;
    for (const raw of matches) {
      const clean = raw.trim();
      if (clean.length < 3 || clean.length > 48) continue;
      const existingIdx = this.entityOrder.indexOf(clean);
      if (existingIdx >= 0) {
        this.entityOrder.splice(existingIdx, 1);
      }
      this.entityOrder.push(clean);
      while (this.entityOrder.length > this.maxEntities) {
        this.entityOrder.shift();
      }
    }
  }

  private trimTurnsToBudget(): void {
    while (this.turns.length > this.maxTurns) {
      this.turns.shift();
    }
    while (this.turns.length > 1 && this.computeRecentTurnsChars() > this.maxContextChars) {
      this.turns.shift();
    }
  }

  private computeRecentTurnsChars(): number {
    let total = 0;
    for (const t of this.turns) {
      total += t.sourceText.length + t.translatedText.length + 16;
    }
    return total;
  }

  /**
   * Formats a compact bounded context block for an upcoming translation request.
   */
  buildPromptContext(opts: {
    sourceText: string;
    sourceLanguage: string;
    targetLanguage: string;
    preserveKeyArabicTerms?: boolean;
  }): {
    dialect: ArabicDialectTag;
    glossaryHits: GlossaryEntryV3[];
    contextPrompt: string;
  } {
    const dialect = detectArabicDialectAndRegister(opts.sourceText, opts.sourceLanguage);
    const glossaryHits = matchGlossaryTerms(opts.sourceText, this.getGlossary());

    const turnLines: string[] = [];
    let budget = Math.min(this.maxContextChars, 900);
    for (let i = this.turns.length - 1; i >= 0; i--) {
      const t = this.turns[i];
      const line = `[${t.speakerLabel}] ${t.sourceText} => ${t.translatedText}`;
      if (line.length > budget) break;
      turnLines.unshift(line);
      budget -= line.length + 1;
    }

    if (this.entityOrder.length > 0) {
      const entityLine = `Confirmed Names/Places: ${this.entityOrder.slice(-10).join(', ')}`;
      if (entityLine.length <= budget) {
        turnLines.push(entityLine);
      }
    }

    const contextPrompt = buildArabicClassroomTranslationPrompt({
      sourceText: opts.sourceText,
      sourceLanguage: opts.sourceLanguage,
      targetLanguage: opts.targetLanguage,
      dialect,
      classroomTopic: this.classroomTopic,
      glossaryHits,
      recentContextSummary: turnLines.join('\n'),
      preserveKeyArabicTerms: opts.preserveKeyArabicTerms,
    });

    return { dialect, glossaryHits, contextPrompt };
  }

  snapshot(): ClassroomContextSnapshot {
    return {
      classroomTopic: this.classroomTopic,
      dialectHint: this.dominantDialect,
      recentTurns: this.turns.map((t) => ({ ...t })),
      glossary: this.getGlossary(),
      confirmedEntities: [...this.entityOrder],
      totalContextChars: this.computeRecentTurnsChars(),
    };
  }

  clear(): void {
    this.turns.length = 0;
    this.entityOrder.length = 0;
  }
}
