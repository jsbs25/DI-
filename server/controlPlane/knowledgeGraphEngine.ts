/**
 * ONE AI · Dynamic Knowledge Graph Engine
 *
 * Bridges curated encyclopedic Knowledge Universe nodes (`server/knowledgeGraph.ts`)
 * with user-isolated dynamic SQLite entities and relations (`one_kg_entities`, `one_kg_relations`),
 * complete with provenance tracking, confidence scoring, and automatic contradiction flagging.
 */
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { KNOWLEDGE_NODES, searchKnowledge } from '../knowledgeGraph.ts';
import { getSharedSovereignCoreDb } from '../sovereignCore/db.ts';

export interface KgEntityRecord {
  entityId: string;
  ownerId: string;
  name: string;
  entityType: string;
  description: string;
  provenance: string;
  confidence: number;
  tags: string[];
  source: 'curated' | 'dynamic';
  createdAt: number;
  updatedAt: number;
}

export interface KgRelationRecord {
  relationId: string;
  ownerId: string;
  sourceEntityId: string;
  sourceName: string;
  targetEntityId: string;
  targetName: string;
  relationType: string;
  evidence: string;
  confidence: number;
  conflictFlag: boolean;
  createdAt: number;
}

const CONFLICT_PAIRS: ReadonlyArray<[string, string]> = [
  ['supports', 'contradicts'],
  ['depends_on', 'conflicts_with'],
  ['enables', 'blocks'],
  ['supersedes', 'depends_on'],
  ['验证通过', '存在冲突'],
  ['支持', '反驳'],
];

function isConflictingPredicate(a: string, b: string): boolean {
  const x = a.trim().toLowerCase();
  const y = b.trim().toLowerCase();
  if (x === 'contradicts' || y === 'contradicts' || x === 'conflicts_with' || y === 'conflicts_with') {
    return x !== y || x === 'contradicts';
  }
  return CONFLICT_PAIRS.some(([p, q]) => (x === p && y === q) || (x === q && y === p));
}

function hydrateEntity(row: Record<string, any>): KgEntityRecord {
  return {
    entityId: String(row.entity_id),
    ownerId: String(row.owner_id),
    name: String(row.name),
    entityType: String(row.entity_type || 'concept'),
    description: String(row.description || ''),
    provenance: String(row.provenance || 'control_plane'),
    confidence: Number(row.confidence || 0.85),
    tags: JSON.parse(String(row.tags_json || '[]')),
    source: 'dynamic',
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
  };
}

export class DynamicKnowledgeGraphEngine {
  private readonly db: DatabaseSync;

  constructor(db?: DatabaseSync) {
    this.db = db || getSharedSovereignCoreDb();
  }

  public upsertEntity(
    ownerId: string,
    input: {
      name: string;
      entityType?: string;
      description?: string;
      provenance?: string;
      confidence?: number;
      tags?: string[];
    },
  ): KgEntityRecord {
    const cleanName = String(input.name || '').trim().slice(0, 120);
    if (!cleanName) throw new Error('Entity name is required.');
    const now = Date.now();
    const existing = this.db
      .prepare('SELECT * FROM one_kg_entities WHERE owner_id = ? AND LOWER(name) = LOWER(?) LIMIT 1')
      .get(ownerId, cleanName) as Record<string, any> | undefined;

    if (existing) {
      const mergedTags = Array.from(
        new Set([
          ...JSON.parse(String(existing.tags_json || '[]')),
          ...(input.tags || []).map((t) => String(t).trim()).filter(Boolean),
        ]),
      ).slice(0, 12);
      const nextDesc =
        input.description && input.description.trim().length > String(existing.description || '').length
          ? input.description.trim().slice(0, 600)
          : String(existing.description || '');
      const nextConfidence = Math.max(Number(existing.confidence || 0.8), Math.min(1, Number(input.confidence ?? 0.85)));
      this.db
        .prepare(
          `UPDATE one_kg_entities
           SET entity_type = ?, description = ?, provenance = ?, confidence = ?, tags_json = ?, updated_at = ?
           WHERE entity_id = ? AND owner_id = ?`,
        )
        .run(
          String(input.entityType || existing.entity_type || 'concept').slice(0, 48),
          nextDesc,
          String(input.provenance || existing.provenance || 'control_plane').slice(0, 120),
          nextConfidence,
          JSON.stringify(mergedTags),
          now,
          String(existing.entity_id),
          ownerId,
        );
      return this.getEntityById(ownerId, String(existing.entity_id))!;
    }

    const entityId = `kg_ent_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const tags = Array.from(new Set((input.tags || []).map((t) => String(t).trim()).filter(Boolean))).slice(0, 12);
    this.db
      .prepare(
        `INSERT INTO one_kg_entities
          (entity_id, owner_id, name, entity_type, description, provenance, confidence, tags_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entityId,
        ownerId,
        cleanName,
        String(input.entityType || 'concept').slice(0, 48),
        String(input.description || '').trim().slice(0, 600),
        String(input.provenance || 'control_plane').slice(0, 120),
        Math.max(0.1, Math.min(1, Number(input.confidence ?? 0.85))),
        JSON.stringify(tags),
        now,
        now,
      );
    return this.getEntityById(ownerId, entityId)!;
  }

  public getEntityById(ownerId: string, entityId: string): KgEntityRecord | null {
    const row = this.db
      .prepare('SELECT * FROM one_kg_entities WHERE owner_id = ? AND entity_id = ? LIMIT 1')
      .get(ownerId, entityId) as Record<string, any> | undefined;
    return row ? hydrateEntity(row) : null;
  }

  public addRelation(
    ownerId: string,
    input: {
      sourceName: string;
      targetName: string;
      relationType: string;
      evidence?: string;
      confidence?: number;
      sourceType?: string;
      targetType?: string;
      provenance?: string;
    },
  ): { relation: KgRelationRecord; conflictDetected: boolean } {
    const sourceEntity = this.upsertEntity(ownerId, {
      name: input.sourceName,
      entityType: input.sourceType || 'concept',
      provenance: input.provenance || 'knowledge_graph',
    });
    const targetEntity = this.upsertEntity(ownerId, {
      name: input.targetName,
      entityType: input.targetType || 'concept',
      provenance: input.provenance || 'knowledge_graph',
    });

    const relType = String(input.relationType || 'related_to').trim().slice(0, 64);
    const existingBetween = this.db
      .prepare(
        `SELECT relation_id, relation_type FROM one_kg_relations
         WHERE owner_id = ? AND source_entity_id = ? AND target_entity_id = ?`,
      )
      .all(ownerId, sourceEntity.entityId, targetEntity.entityId) as Array<{
      relation_id: string;
      relation_type: string;
    }>;

    let conflictDetected = relType.toLowerCase() === 'contradicts';
    for (const rel of existingBetween) {
      if (isConflictingPredicate(rel.relation_type, relType)) {
        conflictDetected = true;
        this.db
          .prepare('UPDATE one_kg_relations SET conflict_flag = 1 WHERE relation_id = ? AND owner_id = ?')
          .run(rel.relation_id, ownerId);
      }
    }

    const now = Date.now();
    const relationId = `kg_rel_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    this.db
      .prepare(
        `INSERT INTO one_kg_relations
          (relation_id, owner_id, source_entity_id, target_entity_id, relation_type, evidence, confidence, conflict_flag, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        relationId,
        ownerId,
        sourceEntity.entityId,
        targetEntity.entityId,
        relType,
        String(input.evidence || '').trim().slice(0, 400),
        Math.max(0.1, Math.min(1, Number(input.confidence ?? 0.85))),
        conflictDetected ? 1 : 0,
        now,
      );

    return {
      relation: {
        relationId,
        ownerId,
        sourceEntityId: sourceEntity.entityId,
        sourceName: sourceEntity.name,
        targetEntityId: targetEntity.entityId,
        targetName: targetEntity.name,
        relationType: relType,
        evidence: String(input.evidence || '').trim().slice(0, 400),
        confidence: Math.max(0.1, Math.min(1, Number(input.confidence ?? 0.85))),
        conflictFlag: conflictDetected,
        createdAt: now,
      },
      conflictDetected,
    };
  }

  /**
   * Deterministically extracts domain entities and relationships from mission outcomes
   * to grow the user's dynamic knowledge graph with full provenance.
   */
  public extractAndStoreFromText(
    ownerId: string,
    input: { topic: string; text: string; provenance: string },
  ): { entitiesAdded: number; relationsAdded: number } {
    const topic = String(input.topic || '').trim().slice(0, 80);
    const text = String(input.text || '').trim();
    if (!topic || text.length < 8) return { entitiesAdded: 0, relationsAdded: 0 };

    this.upsertEntity(ownerId, {
      name: topic,
      entityType: 'mission_topic',
      description: text.slice(0, 260),
      provenance: input.provenance,
      confidence: 0.9,
      tags: ['自动抽取', '任务洞察'],
    });
    let entitiesAdded = 1;
    let relationsAdded = 0;

    // Extract quoted concepts («...», “...”, 「...」) or structured bullet subjects
    const candidates = new Set<string>();
    const quotedRegex = /[「“《"']([^「」“”《》"'\n]{2,32})[」”》"']/g;
    let m: RegExpExecArray | null;
    while ((m = quotedRegex.exec(text)) !== null) {
      const term = m[1].trim();
      if (term.length >= 2 && term.toLowerCase() !== topic.toLowerCase()) {
        candidates.add(term);
      }
    }

    const domainPatterns = [
      /人工智能|大语言模型|多智能体|知识图谱|世界模型|推理能力|强化学习|具身智能|算力集群|开源生态/g,
      /\b(?:Multi-Agent|World Model|Digital Twin|Knowledge Graph|Agent Factory|Reinforcement Learning|Evaluation Benchmark)\b/gi,
    ];
    for (const pat of domainPatterns) {
      const matches = text.match(pat) || [];
      for (const hit of matches) {
        if (hit.toLowerCase() !== topic.toLowerCase()) candidates.add(hit);
      }
    }

    for (const concept of Array.from(candidates).slice(0, 6)) {
      this.upsertEntity(ownerId, {
        name: concept,
        entityType: 'concept',
        description: `从任务「${topic}」执行结果中抽取的核心概念`,
        provenance: input.provenance,
        confidence: 0.84,
        tags: ['知识抽取'],
      });
      entitiesAdded += 1;
      this.addRelation(ownerId, {
        sourceName: topic,
        targetName: concept,
        relationType: 'covers',
        evidence: text.slice(0, 180),
        confidence: 0.84,
        provenance: input.provenance,
      });
      relationsAdded += 1;
    }

    return { entitiesAdded, relationsAdded };
  }

  public queryGraph(
    ownerId: string,
    query = '',
    limit = 30,
  ): {
    entities: KgEntityRecord[];
    relations: KgRelationRecord[];
    stats: { curatedEntities: number; dynamicEntities: number; dynamicRelations: number; conflictCount: number };
  } {
    const safeLimit = Math.max(1, Math.min(80, limit));
    const q = query.trim().toLowerCase();

    const dynRows = q
      ? (this.db
          .prepare(
            `SELECT * FROM one_kg_entities
             WHERE owner_id = ? AND (LOWER(name) LIKE ? OR LOWER(description) LIKE ? OR LOWER(tags_json) LIKE ?)
             ORDER BY updated_at DESC LIMIT ?`,
          )
          .all(ownerId, `%${q}%`, `%${q}%`, `%${q}%`, safeLimit) as Array<Record<string, any>>)
      : (this.db
          .prepare('SELECT * FROM one_kg_entities WHERE owner_id = ? ORDER BY updated_at DESC LIMIT ?')
          .all(ownerId, safeLimit) as Array<Record<string, any>>);

    const dynamicEntities = dynRows.map(hydrateEntity);

    // Bridge read-only curated encyclopedic nodes so the graph feels unified from day one
    const curatedMatches = searchKnowledge(q, Math.max(6, Math.min(16, safeLimit))).map(
      (node): KgEntityRecord => ({
        entityId: node.id,
        ownerId: 'curated',
        name: node.title,
        entityType: node.type,
        description: node.description,
        provenance: 'curated_knowledge_universe',
        confidence: 0.98,
        tags: node.tags || [],
        source: 'curated',
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const relRows = this.db
      .prepare(
        `SELECT r.*, s.name AS source_name, t.name AS target_name
         FROM one_kg_relations r
         LEFT JOIN one_kg_entities s ON s.entity_id = r.source_entity_id
         LEFT JOIN one_kg_entities t ON t.entity_id = r.target_entity_id
         WHERE r.owner_id = ?
         ORDER BY r.created_at DESC LIMIT ?`,
      )
      .all(ownerId, safeLimit) as Array<Record<string, any>>;

    const relations: KgRelationRecord[] = relRows
      .map((row) => ({
        relationId: String(row.relation_id),
        ownerId: String(row.owner_id),
        sourceEntityId: String(row.source_entity_id),
        sourceName: String(row.source_name || row.source_entity_id),
        targetEntityId: String(row.target_entity_id),
        targetName: String(row.target_name || row.target_entity_id),
        relationType: String(row.relation_type),
        evidence: String(row.evidence || ''),
        confidence: Number(row.confidence || 0.85),
        conflictFlag: Number(row.conflict_flag) === 1,
        createdAt: Number(row.created_at || 0),
      }))
      .filter(
        (rel) =>
          !q ||
          rel.sourceName.toLowerCase().includes(q) ||
          rel.targetName.toLowerCase().includes(q) ||
          rel.relationType.toLowerCase().includes(q) ||
          rel.evidence.toLowerCase().includes(q),
      );

    return {
      entities: [...dynamicEntities, ...curatedMatches].slice(0, safeLimit),
      relations,
      stats: this.getStats(ownerId),
    };
  }

  public getStats(ownerId: string): {
    curatedEntities: number;
    dynamicEntities: number;
    dynamicRelations: number;
    conflictCount: number;
  } {
    const entRow = this.db
      .prepare('SELECT COUNT(*) as cnt FROM one_kg_entities WHERE owner_id = ?')
      .get(ownerId) as { cnt?: number };
    const relRow = this.db
      .prepare('SELECT COUNT(*) as cnt FROM one_kg_relations WHERE owner_id = ?')
      .get(ownerId) as { cnt?: number };
    const confRow = this.db
      .prepare('SELECT COUNT(*) as cnt FROM one_kg_relations WHERE owner_id = ? AND conflict_flag = 1')
      .get(ownerId) as { cnt?: number };
    return {
      curatedEntities: KNOWLEDGE_NODES.length,
      dynamicEntities: Number(entRow?.cnt || 0),
      dynamicRelations: Number(relRow?.cnt || 0),
      conflictCount: Number(confRow?.cnt || 0),
    };
  }

  public resolveRelationConflict(
    ownerId: string,
    relationId: string,
    resolution: 'keep' | 'remove',
  ): { resolved: boolean; action: 'keep' | 'remove'; stats: ReturnType<DynamicKnowledgeGraphEngine['getStats']> } {
    const existing = this.db
      .prepare('SELECT relation_id FROM one_kg_relations WHERE owner_id = ? AND relation_id = ? LIMIT 1')
      .get(ownerId, relationId) as { relation_id?: string } | undefined;
    if (!existing) {
      throw new Error('未找到对应的知识图谱关系或无权操作。');
    }
    if (resolution === 'remove') {
      this.db
        .prepare('DELETE FROM one_kg_relations WHERE owner_id = ? AND relation_id = ?')
        .run(ownerId, relationId);
    } else {
      this.db
        .prepare('UPDATE one_kg_relations SET conflict_flag = 0 WHERE owner_id = ? AND relation_id = ?')
        .run(ownerId, relationId);
    }
    return {
      resolved: true,
      action: resolution,
      stats: this.getStats(ownerId),
    };
  }
}
