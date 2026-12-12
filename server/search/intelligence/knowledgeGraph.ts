// 知识图谱（ONE INTELLIGENCE，关系型先行）：实体+关系存 SQLite 表，
// 不上图数据库重组件（1G 现实）。每条关系必须带证据来源 URL、原文段落、
// 时间、置信度、验证状态；无证据不入表，绝不编造关系。
//
// 轻量规则抽取（只从已索引文档的真实字段派生）：
// - document --published_on--> domain   结构性事实，verified，置信 1.0
// - author   --authored------> document 作者字段，extracted，置信 0.9
// - document --links_to------> domain   外链域名，verified，置信 1.0
// - document --about---------> topic    标题层级 headings，extracted，置信 0.6
// verified=由抓取结构直接确立；extracted=规则抽取、未经人工核验，如实区分。
import { createHash } from 'node:crypto';
import type { SearchDb } from '../storage/db.ts';
import { domainOf } from '../discovery/urlNormalize.ts';

export type EntityType = 'domain' | 'author' | 'document' | 'topic' | 'url';
export type VerificationStatus = 'verified' | 'extracted';

export interface RelationInput {
  subjectType: EntityType; subjectName: string;
  predicate: string;
  objectType: EntityType; objectName: string;
  evidenceUrl: string;
  evidenceSnippet: string;
  confidence: number;
  verificationStatus: VerificationStatus;
  observedAt?: string;
}

function entityId(type: EntityType, normalized: string): string {
  return 'ent_' + createHash('sha256').update(`${type}:${normalized}`).digest('hex').slice(0, 20);
}

function normalizeName(type: EntityType, name: string): string {
  const n = name.replace(/\s+/g, ' ').trim();
  return type === 'domain' || type === 'url' ? n.toLowerCase() : n.toLowerCase();
}

export function upsertEntity(db: SearchDb, type: EntityType, name: string): string {
  const clean = name.replace(/\s+/g, ' ').trim().slice(0, 300);
  const normalized = normalizeName(type, clean);
  const id = entityId(type, normalized);
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO kg_entities(entity_id,type,name,normalized_name,first_seen_at,last_seen_at)
     VALUES(?,?,?,?,?,?)
     ON CONFLICT(type,normalized_name) DO UPDATE SET last_seen_at=excluded.last_seen_at`,
  ).run(id, type, clean, normalized, now, now);
  return id;
}

/** 写一条关系；缺证据 URL/段落直接抛错（不编造无证据关系）。 */
export function addRelation(db: SearchDb, rel: RelationInput): boolean {
  if (!rel.evidenceUrl || !/^https?:\/\//i.test(rel.evidenceUrl)) {
    throw new Error('kg relation requires evidenceUrl');
  }
  if (!rel.evidenceSnippet || !rel.evidenceSnippet.trim()) {
    throw new Error('kg relation requires evidenceSnippet');
  }
  if (!(rel.confidence > 0 && rel.confidence <= 1)) {
    throw new Error('kg relation confidence must be in (0,1]');
  }
  const subjectId = upsertEntity(db, rel.subjectType, rel.subjectName);
  const objectId = upsertEntity(db, rel.objectType, rel.objectName);
  const r = db.prepare(
    `INSERT OR IGNORE INTO kg_relations(subject_id,predicate,object_id,evidence_url,
      evidence_snippet,observed_at,confidence,verification_status)
     VALUES(?,?,?,?,?,?,?,?)`,
  ).run(subjectId, rel.predicate, objectId, rel.evidenceUrl,
    rel.evidenceSnippet.replace(/\s+/g, ' ').trim().slice(0, 500),
    rel.observedAt || new Date().toISOString(), rel.confidence, rel.verificationStatus);
  return Number(r.changes) > 0;
}

interface DocRow {
  canonical_url: string; domain: string; title: string; description: string;
  author: string | null; headings: string; link_information: string;
  last_verified_at: string;
}

/** 从一篇已索引文档抽取关系；返回新增关系数。 */
export function extractRelationsForDocument(db: SearchDb, doc: DocRow): number {
  let added = 0;
  const url = doc.canonical_url;
  const title = doc.title || url;
  const observedAt = doc.last_verified_at || new Date().toISOString();
  const add = (rel: RelationInput) => { if (addRelation(db, rel)) added++; };

  add({
    subjectType: 'document', subjectName: title, predicate: 'published_on',
    objectType: 'domain', objectName: doc.domain || domainOf(url),
    evidenceUrl: url, evidenceSnippet: title, confidence: 1,
    verificationStatus: 'verified', observedAt,
  });
  if (doc.author && doc.author.trim()) {
    add({
      subjectType: 'author', subjectName: doc.author, predicate: 'authored',
      objectType: 'document', objectName: title,
      evidenceUrl: url,
      evidenceSnippet: doc.description || title,
      confidence: 0.9, verificationStatus: 'extracted', observedAt,
    });
  }
  let links: { external?: string[] } = {};
  try { links = JSON.parse(doc.link_information || '{}'); } catch { links = {}; }
  const linkedDomains = new Set<string>();
  for (const ext of (links.external || []).slice(0, 100)) {
    const d = domainOf(ext);
    if (d && d !== doc.domain) linkedDomains.add(d);
  }
  for (const d of [...linkedDomains].slice(0, 30)) {
    add({
      subjectType: 'document', subjectName: title, predicate: 'links_to',
      objectType: 'domain', objectName: d,
      evidenceUrl: url, evidenceSnippet: `外链至 ${d}（见原文链接）`,
      confidence: 1, verificationStatus: 'verified', observedAt,
    });
  }
  let headings: string[] = [];
  try { headings = JSON.parse(doc.headings || '[]'); } catch { headings = []; }
  for (const h of headings.slice(0, 10)) {
    const topic = String(h).replace(/\s+/g, ' ').trim();
    if (topic.length < 2 || topic.length > 80 || topic === title) continue;
    add({
      subjectType: 'document', subjectName: title, predicate: 'about',
      objectType: 'topic', objectName: topic,
      evidenceUrl: url, evidenceSnippet: topic,
      confidence: 0.6, verificationStatus: 'extracted', observedAt,
    });
  }
  return added;
}

/** 全量重建（Boss 内部）：清表后从全部已索引文档重抽，返回计数。 */
export function rebuildKnowledgeGraph(db: SearchDb): { documents: number; entities: number; relations: number } {
  const docs = db.prepare(
    `SELECT canonical_url,domain,title,description,author,headings,link_information,last_verified_at
     FROM documents LIMIT 20000`,
  ).all() as unknown as DocRow[];
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM kg_relations; DELETE FROM kg_entities;');
    for (const doc of docs) extractRelationsForDocument(db, doc);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return { documents: docs.length, ...kgStats(db) };
}

export function kgStats(db: SearchDb): { entities: number; relations: number } {
  const one = (sql: string) => (db.prepare(sql).get() as { c: number }).c;
  return {
    entities: one('SELECT COUNT(*) c FROM kg_entities'),
    relations: one('SELECT COUNT(*) c FROM kg_relations'),
  };
}

export function searchEntities(db: SearchDb, q: string, type?: string, limit = 30): Array<Record<string, unknown>> {
  const like = `%${q.replace(/[%_]/g, '')}%`;
  const rows = type
    ? db.prepare(
      `SELECT e.*, (SELECT COUNT(*) FROM kg_relations r
        WHERE r.subject_id=e.entity_id OR r.object_id=e.entity_id) AS relation_count
       FROM kg_entities e WHERE e.normalized_name LIKE ? AND e.type=?
       ORDER BY relation_count DESC LIMIT ?`).all(like.toLowerCase(), type, Math.min(limit, 100))
    : db.prepare(
      `SELECT e.*, (SELECT COUNT(*) FROM kg_relations r
        WHERE r.subject_id=e.entity_id OR r.object_id=e.entity_id) AS relation_count
       FROM kg_entities e WHERE e.normalized_name LIKE ?
       ORDER BY relation_count DESC LIMIT ?`).all(like.toLowerCase(), Math.min(limit, 100));
  return rows as Array<Record<string, unknown>>;
}

export function relationsForEntity(db: SearchDb, entityIdOrName: string, limit = 100): Array<Record<string, unknown>> {
  return db.prepare(
    `SELECT r.id, r.predicate, r.evidence_url, r.evidence_snippet, r.observed_at,
            r.confidence, r.verification_status,
            s.entity_id AS subject_id, s.type AS subject_type, s.name AS subject_name,
            o.entity_id AS object_id, o.type AS object_type, o.name AS object_name
     FROM kg_relations r
     JOIN kg_entities s ON s.entity_id=r.subject_id
     JOIN kg_entities o ON o.entity_id=r.object_id
     WHERE s.entity_id=? OR o.entity_id=?
        OR s.normalized_name=? OR o.normalized_name=?
     ORDER BY r.confidence DESC, r.observed_at DESC LIMIT ?`,
  ).all(entityIdOrName, entityIdOrName,
    entityIdOrName.toLowerCase(), entityIdOrName.toLowerCase(),
    Math.min(limit, 200)) as Array<Record<string, unknown>>;
}
