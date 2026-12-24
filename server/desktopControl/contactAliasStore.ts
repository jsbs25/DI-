/**
 * Jarvis Contact Alias Book Store
 *
 * Maps natural relationship nicknames ("老婆", "妈妈", "老板", etc.) to exact
 * WeChat / messaging remark names per user so commands like
 * "打开微信给我老婆发消息说我马上到家" resolve accurately and immediately.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type ContactPlatform = 'wechat' | 'sms' | 'email' | 'other';
export type ContactAliasSource = 'auto_learned' | 'manual';

export interface ContactAliasRecord {
  id: string;
  userId: string;
  alias: string;
  platform: ContactPlatform;
  targetName: string;
  source?: ContactAliasSource;
  confidence?: number;
  notes?: string;
  updatedAt: number;
}

export interface AliasResolutionResult {
  matched: boolean;
  inputName: string;
  resolvedName: string;
  record?: ContactAliasRecord;
}

const DATA_DIR = path.resolve(process.cwd(), 'server_data');
const STORE_FILE = path.join(DATA_DIR, 'jarvis-contact-aliases.json');

const SYNONYM_GROUPS: string[][] = [
  ['老婆', '媳妇', '妻子', '宝贝', '亲爱的', '爱人', '夫人', '太太', '宝宝', 'wife', 'my wife'],
  ['老公', '丈夫', '先生', '老伴', '亲爱的', 'husband', 'my husband'],
  ['妈妈', '老妈', '妈', '母亲', 'mom', 'mother'],
  ['爸爸', '老爸', '爸', '父亲', 'dad', 'father'],
  ['儿子', '宝贝儿子', 'son'],
  ['女儿', '闺女', 'daughter'],
  ['老板', '领导', 'boss'],
];

function stripPossessive(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/^(?:给|向|对|找|发给)?(?:我|我的|咱|咱家|my\s+)/i, '')
    .replace(/[「」『』""''《》]/g, '')
    .trim();
}

function synonymGroupFor(cleanAlias: string): string[] {
  const lower = cleanAlias.toLowerCase();
  for (const group of SYNONYM_GROUPS) {
    if (group.some((g) => g.toLowerCase() === lower)) {
      return group;
    }
  }
  return [cleanAlias];
}

export function getSynonymSearchCandidates(rawContact: string): string[] {
  const cleaned = stripPossessive(rawContact);
  if (!cleaned) return [];
  const group = synonymGroupFor(cleaned);
  const ordered = [cleaned, ...group.filter((g) => g.toLowerCase() !== cleaned.toLowerCase())];
  return Array.from(new Set(ordered)).slice(0, 6);
}

export function extractAliasRememberIntent(
  prompt: string,
): { alias: string; targetName: string; platform: ContactPlatform } | null {
  const text = String(prompt || '').trim();
  if (!text) return null;
  const patterns: RegExp[] = [
    /(?:记住|记一下|保存|设置|绑定)?(?:我|我的)?(老婆|媳妇|老公|妈妈|老妈|爸爸|老爸|老板|妹妹|弟弟|哥哥|姐姐|[\u4e00-\u9fa5]{1,6})(?:的)?微信(?:备注|名字|名|昵称|叫)?(?:是|叫|设为|改为|为)\s*[「"']?([^，。！？\n"」']{1,40})[」"']?/i,
    /微信(?:里|中)?(?:我|我的)?(老婆|媳妇|老公|妈妈|老妈|爸爸|老爸|老板|[\u4e00-\u9fa5]{1,6})(?:备注|名字|叫)(?:是|叫)?\s*[「"']?([^，。！？\n"」']{1,40})[」"']?/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1] && m[2]) {
      const alias = stripPossessive(m[1]);
      const targetName = m[2].trim();
      if (alias && targetName && targetName.length <= 40) {
        return { alias, targetName, platform: 'wechat' };
      }
    }
  }
  return null;
}

class ContactAliasStore {
  private records: ContactAliasRecord[] = [];

  constructor() {
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(STORE_FILE)) return;
      const raw = fs.readFileSync(STORE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        this.records = parsed.filter(
          (r) => r && typeof r.userId === 'string' && typeof r.alias === 'string' && typeof r.targetName === 'string',
        );
      }
    } catch {
      this.records = [];
    }
  }

  private saveToDisk(): void {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(STORE_FILE, JSON.stringify(this.records.slice(-500), null, 2), 'utf8');
    } catch {
      // non-fatal
    }
  }

  public list(userId: string, platform?: ContactPlatform): ContactAliasRecord[] {
    return this.records
      .filter((r) => r.userId === userId && (!platform || r.platform === platform))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  public upsert(opts: {
    userId: string;
    alias: string;
    targetName: string;
    platform?: ContactPlatform;
    source?: ContactAliasSource;
    confidence?: number;
    notes?: string;
  }): ContactAliasRecord {
    const alias = stripPossessive(opts.alias);
    const targetName = String(opts.targetName || '').trim();
    const platform: ContactPlatform = opts.platform || 'wechat';
    const source: ContactAliasSource = opts.source || 'manual';
    if (!alias || !targetName) {
      throw new Error('称呼和真实备注名不能为空');
    }
    const now = Date.now();
    const existingIdx = this.records.findIndex(
      (r) =>
        r.userId === opts.userId &&
        r.platform === platform &&
        r.alias.toLowerCase() === alias.toLowerCase(),
    );
    if (existingIdx >= 0) {
      const updated: ContactAliasRecord = {
        ...this.records[existingIdx],
        alias,
        targetName,
        source: opts.source ?? this.records[existingIdx].source ?? 'manual',
        confidence: opts.confidence ?? this.records[existingIdx].confidence,
        notes: opts.notes ?? this.records[existingIdx].notes,
        updatedAt: now,
      };
      this.records[existingIdx] = updated;
      this.saveToDisk();
      return updated;
    }

    const created: ContactAliasRecord = {
      id: `alias_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      userId: opts.userId,
      alias,
      platform,
      targetName,
      source,
      confidence: opts.confidence,
      notes: opts.notes?.trim() || undefined,
      updatedAt: now,
    };
    this.records.push(created);
    this.saveToDisk();
    return created;
  }

  public remove(userId: string, idOrAlias: string): boolean {
    const before = this.records.length;
    const clean = stripPossessive(idOrAlias).toLowerCase();
    this.records = this.records.filter(
      (r) => !(r.userId === userId && (r.id === idOrAlias || r.alias.toLowerCase() === clean)),
    );
    if (this.records.length !== before) {
      this.saveToDisk();
      return true;
    }
    return false;
  }

  public resolve(userId: string, rawContact: string, platform: ContactPlatform = 'wechat'): AliasResolutionResult {
    const cleaned = stripPossessive(rawContact);
    if (!cleaned) {
      return { matched: false, inputName: rawContact, resolvedName: '' };
    }
    const userRecords = this.list(userId, platform);

    // 1. Exact alias match
    const exact = userRecords.find((r) => r.alias.toLowerCase() === cleaned.toLowerCase());
    if (exact) {
      return { matched: true, inputName: rawContact, resolvedName: exact.targetName, record: exact };
    }

    // 2. Synonym group match (e.g. "媳妇" matches saved "老婆")
    const group = synonymGroupFor(cleaned);
    const bySynonym = userRecords.find((r) => group.some((g) => g.toLowerCase() === r.alias.toLowerCase()));
    if (bySynonym) {
      return { matched: true, inputName: rawContact, resolvedName: bySynonym.targetName, record: bySynonym };
    }

    // 3. Direct targetName match (user already spoke the exact WeChat remark)
    const byTarget = userRecords.find((r) => r.targetName.toLowerCase() === cleaned.toLowerCase());
    if (byTarget) {
      return { matched: true, inputName: rawContact, resolvedName: byTarget.targetName, record: byTarget };
    }

    return {
      matched: false,
      inputName: rawContact,
      resolvedName: cleaned,
    };
  }
}

export const contactAliasStore = new ContactAliasStore();
