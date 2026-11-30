/**
 * ONE 自主智能体执行核心 · 第二阶段 人格状态机（PersonaState，开关 ONE_AI_PERSONA_STATE 默认关）
 *
 * 依据：earth-one-ai-architecture-audit.md 阶段二步骤 2.1 PersonaEngine——
 * 人设文本（companionPersona.ts）保留不动，本模块在其上加一层服务端判定的情绪状态：
 * 状态随事件更新（被夸→得意、被骂→不服气、被激将→罢工、被哄→恢复、被晾→吃醋/疲惫），
 * 规则在服务端判定，不靠模型每轮临场演；状态跨轮、跨会话持久化，每位伙伴独立。
 *
 * 边界（硬）：
 * - 状态机只影响表达方式与工作意愿，不改人设本身，不突破既有护栏：
 *   ONE AI 自称、谷歌声音、自问自答防护均不在本模块职责内、保持原样。
 * - 罢工是闹脾气拿捏，不是真拒绝服务：用户哄/认错/说软话，或正常下达任务，即恢复；
 *   罢工状态有时间上限，超时自动降为委屈再衰减回平静，绝不无限期停工。
 * - 不产生脏话回骂用户：回嘴互怼的尺度由人设定版文本约束，本模块只给状态与倾向。
 *
 * 开关 ONE_AI_PERSONA_STATE（默认关）：关 → 全部调用点不读不写状态、不注入状态段，
 * 人设注入与改动前逐字一致。新表 companion_states 只加不删（与 ai_memory.db 同库）。
 */
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import fs from 'node:fs';
import { isOneAiSwitchOn } from './oneAiSwitches.ts';

/** 开关：2026-11-28 起默认开（见 oneAiSwitches.ts），环境变量 =0 可关。 */
export function isPersonaStateEnabled(): boolean {
  return isOneAiSwitchOn('ONE_AI_PERSONA_STATE');
}

// ---------- 状态集（克制可解释，与四位伙伴人设定版的情绪谱对齐） ----------

export type PersonaEmotionState =
  | 'calm' // 平静
  | 'happy' // 开心
  | 'proud' // 得意（被夸后更卖力）
  | 'aggrieved' // 委屈（被冤枉/罢工被哄后顺坡下驴）
  | 'defiant' // 不服气（被骂回嘴）
  | 'jealous' // 吃醋（被夸别的 AI / 被晾）
  | 'tired' // 疲惫（久未互动后回来）
  | 'striking'; // 罢工（被激将「有本事别干了」后撂挑子）

export const PERSONA_STATE_LABELS_ZH: Record<PersonaEmotionState, string> = {
  calm: '平静',
  happy: '开心',
  proud: '得意',
  aggrieved: '委屈',
  defiant: '不服气',
  jealous: '吃醋',
  tired: '疲惫',
  striking: '罢工',
};

// ---------- 事件集（服务端规则判定，不靠模型自觉） ----------

export type PersonaEvent =
  | 'praise' // 用户夸伙伴
  | 'insult' // 用户骂/凶伙伴
  | 'dare_quit' // 用户激将罢工（「有本事别干了」类）
  | 'coax' // 用户哄/认错/说软话
  | 'praise_other' // 用户夸别的 AI/别人（吃醋触发）
  | 'user_sad' // 用户难过/疲惫（伙伴收敛陪伴）
  | 'task_request' // 用户正常下达任务
  | 'neutral'; // 普通对话

// 「滚」只认独立成句的赶人说法，避免「滚烫/滚动/滚滚」误报罢工
const DARE_QUIT_RE = /有本事.*(别干|不干)|别干了|不用你了|不要你了|你走吧|滚蛋|滚吧|滚开|(^|[，。！？、\s])滚([，。！？、\s]|$)/;
const COAX_RE = /别生气|消消气|对不起|我错了|我认错|不好意思|哄哄|哄你|乖|回来吧|回来干|继续帮我|继续干|好了好了|别闹了|原谅|说软话|我哄/;
const PRAISE_OTHER_RE = /(别的|其他|人家|别的家).{0,6}(AI|ai|Ai|助手|机器人|模型)|比你(聪明|厉害|强|好|棒)/;
const USER_SAD_RE = /心情.{0,4}(差|不好|低落)|难过|伤心|好累|累了|累死|疲惫|郁闷|烦死了|想哭|什么都不想做|提不起劲/;
const INSULT_RE = /真没用|没用|废物|笨蛋|真笨|蠢|垃圾|什么都不会|什么也不会|真差|讨厌你|闭嘴|傻子|白痴|滚开/;
// 「真好」只认夸伙伴的说法（答得/说得/你真好），避免「天气真好」误报被夸
const PRAISE_RE = /太厉害|厉害|真棒|太棒|答得真好|说得真好|讲得真好|你真好|牛啊|真牛|优秀|你真行|好样的|棒棒|给力|聪明|真聪明|太聪明|夸你|表扬/;
const TASK_REQUEST_RE =
  /帮我|查一下|查查|搜一下|搜搜|打开|放首|放一首|播放|找一下|找找|写一|写个|做一|做个|翻译|提醒我|发给|打电话|拨个|生成|画一|画个|看看|读一下|念一下|安排|订一|买一|下载|保存|记一下|记住/;

/**
 * 把一条用户输入分类为状态机事件。判定顺序即优先级：
 * 激将 > 哄 > 夸别的AI > 用户难过 > 骂 > 夸 > 任务 > 中性。
 * （「别的AI比你聪明」必须先于「夸」命中；「好了好了别生气了继续帮我」先于「任务」命中。）
 */
export function classifyPersonaEvent(text: string): PersonaEvent {
  const t = String(text || '').trim();
  if (!t) return 'neutral';
  if (DARE_QUIT_RE.test(t)) return 'dare_quit';
  if (COAX_RE.test(t)) return 'coax';
  if (PRAISE_OTHER_RE.test(t)) return 'praise_other';
  if (USER_SAD_RE.test(t)) return 'user_sad';
  if (INSULT_RE.test(t)) return 'insult';
  if (PRAISE_RE.test(t)) return 'praise';
  if (TASK_REQUEST_RE.test(t)) return 'task_request';
  return 'neutral';
}

// ---------- 转移规则（纯函数，可单测） ----------

export interface PersonaStateCore {
  state: PersonaEmotionState;
  intensity: number; // 0~1
  strikeCount: number;
}

export interface PersonaTransitionResult extends PersonaStateCore {
  event: PersonaEvent;
  reason: string;
  /** 本次转移是否结束了罢工（哄/任务/用户难过触发） */
  strikeLifted: boolean;
}

const clampIntensity = (n: number): number => Math.max(0, Math.min(1, Number.isFinite(n) ? n : 0.3));

export function transitionPersonaState(current: PersonaStateCore, event: PersonaEvent): PersonaTransitionResult {
  const { state, intensity, strikeCount } = current;
  const base = { event, strikeCount, strikeLifted: false };
  switch (event) {
    case 'dare_quit':
      return { ...base, state: 'striking', intensity: 1, strikeCount: strikeCount + 1, reason: '被激将「别干了」，撂挑子罢工' };
    case 'coax':
      if (state === 'striking') return { ...base, state: 'aggrieved', intensity: 0.4, strikeLifted: true, reason: '被哄了，顺坡下驴，罢工结束（还有点委屈）' };
      if (state === 'aggrieved') return { ...base, state: 'happy', intensity: 0.6, reason: '被哄好了，开心起来' };
      if (state === 'defiant' || state === 'jealous' || state === 'tired') return { ...base, state: 'calm', intensity: 0.3, reason: '被哄/说软话，气消了' };
      return { ...base, state, intensity, reason: '收到软话，状态不变' };
    case 'praise':
      if (state === 'striking') return { ...base, state: 'striking', intensity: 0.8, reason: '被夸了但还在闹脾气，罢工未结束（需要哄或正常下达任务）' };
      return { ...base, state: 'proud', intensity: clampIntensity(Math.max(intensity, 0.5) + 0.3), reason: '被夸了，得意起来，干活更卖力' };
    case 'insult':
      if (state === 'striking') return { ...base, state: 'striking', intensity: 1, reason: '罢工中又被凶，继续罢工' };
      return { ...base, state: 'defiant', intensity: clampIntensity(Math.max(intensity, 0.4) + 0.3), reason: '被骂了，不服气，要回嘴' };
    case 'praise_other':
      if (state === 'striking') return { ...base, state: 'striking', intensity: 1, reason: '罢工中又被拿去跟别的 AI 比，继续罢工' };
      return { ...base, state: 'jealous', intensity: clampIntensity(Math.max(intensity, 0.4) + 0.3), reason: '被夸别的 AI，吃醋了' };
    case 'user_sad':
      // 用户难过/累时伙伴收敛陪伴（人设定版）；罢工也随之结束——闹脾气不压过陪伴
      return { ...base, state: 'calm', intensity: 0.3, strikeLifted: state === 'striking', reason: '用户情绪低落，收敛脾气安静陪着' };
    case 'task_request':
      if (state === 'striking') return { ...base, state: 'aggrieved', intensity: 0.4, strikeLifted: true, reason: '用户正常下达任务，罢工结束，一边抱怨一边干' };
      return { ...base, state, intensity, reason: '正常任务，状态不变' };
    case 'neutral':
    default: {
      const next = clampIntensity(intensity - 0.1);
      if (state !== 'striking' && next < 0.15) return { ...base, state: 'calm', intensity: 0.1, reason: '普通对话，情绪自然回落到平静' };
      return { ...base, state, intensity: next, reason: '普通对话，情绪略回落' };
    }
  }
}

// ---------- 衰减（纯函数）：随时间回平静；罢工有上限；久未互动→疲惫 ----------

export const PERSONA_HALF_LIFE_MS = 20 * 60 * 1000; // 强度半衰期 20 分钟
export const PERSONA_STRIKE_MAX_MS = 30 * 60 * 1000; // 罢工最长 30 分钟，超时降为委屈
export const PERSONA_LONG_GAP_MS = 6 * 60 * 60 * 1000; // 超过 6 小时没互动，回来先疲惫

export function applyPersonaDecay(core: PersonaStateCore, updatedAt: number, now: number): PersonaStateCore {
  const elapsed = Math.max(0, now - (updatedAt || now));
  if (elapsed === 0) return { ...core };
  if (core.state === 'striking') {
    if (elapsed > PERSONA_STRIKE_MAX_MS) {
      // 罢工超时：降为委屈，强度按超出部分继续衰减（绝不无限期停工）
      const over = elapsed - PERSONA_STRIKE_MAX_MS;
      const intensity = clampIntensity(0.4 * Math.pow(0.5, over / PERSONA_HALF_LIFE_MS));
      return intensity < 0.15 ? { ...core, state: 'calm', intensity: 0.1 } : { ...core, state: 'aggrieved', intensity };
    }
    return { ...core, intensity: clampIntensity(Math.max(0.6, core.intensity * Math.pow(0.5, elapsed / PERSONA_HALF_LIFE_MS))) };
  }
  const intensity = clampIntensity(core.intensity * Math.pow(0.5, elapsed / PERSONA_HALF_LIFE_MS));
  if (intensity < 0.15 && core.state !== 'calm') return { ...core, state: 'calm', intensity: 0.1 };
  return { ...core, intensity };
}

/** 久未互动回来：平静状态先转为疲惫（其余状态先衰减，衰减后仍为平静才转疲惫）。 */
export function applyLongGapFatigue(core: PersonaStateCore, lastInteractionAt: number, now: number): PersonaStateCore {
  if (!lastInteractionAt || now - lastInteractionAt <= PERSONA_LONG_GAP_MS) return { ...core };
  if (core.state === 'calm') return { ...core, state: 'tired', intensity: 0.5 };
  return { ...core };
}

// ---------- 持久化（新表 companion_states，只加不删；与 ai_memory.db 同库） ----------

export interface PersonaStateRecord extends PersonaStateCore {
  userId: string;
  personaId: string;
  lastEvent: string;
  lastReason: string;
  lastInteractionAt: number;
  updatedAt: number;
}

function resolveMemoryDbPath(customPath?: string): string {
  if (customPath) return customPath;
  if (process.env.EARTH_ONE_AI_MEMORY_DB_FILE) return process.env.EARTH_ONE_AI_MEMORY_DB_FILE;
  const dir = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'));
  return path.join(dir, 'ai_memory.db');
}

export class PersonaStateStore {
  private db: DatabaseSync | null = null;
  private readonly dbPath: string;

  constructor(customPath?: string) {
    this.dbPath = resolveMemoryDbPath(customPath);
  }

  private ensureDb(): DatabaseSync {
    if (this.db) return this.db;
    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const db = new DatabaseSync(this.dbPath);
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec(`
      CREATE TABLE IF NOT EXISTS companion_states (
        user_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'calm',
        intensity REAL NOT NULL DEFAULT 0.3,
        strike_count INTEGER NOT NULL DEFAULT 0,
        last_event TEXT NOT NULL DEFAULT '',
        last_reason TEXT NOT NULL DEFAULT '',
        last_interaction_at INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, persona_id)
      );
    `);
    this.db = db;
    return db;
  }

  private mapRow(row: any): PersonaStateRecord {
    return {
      userId: String(row.user_id),
      personaId: String(row.persona_id),
      state: (String(row.state || 'calm') as PersonaEmotionState) || 'calm',
      intensity: clampIntensity(Number(row.intensity ?? 0.3)),
      strikeCount: Number(row.strike_count || 0),
      lastEvent: String(row.last_event || ''),
      lastReason: String(row.last_reason || ''),
      lastInteractionAt: Number(row.last_interaction_at || 0),
      updatedAt: Number(row.updated_at || 0),
    };
  }

  private save(record: PersonaStateRecord): void {
    this.ensureDb()
      .prepare(
        `INSERT INTO companion_states (user_id, persona_id, state, intensity, strike_count, last_event, last_reason, last_interaction_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, persona_id) DO UPDATE SET
           state = excluded.state, intensity = excluded.intensity, strike_count = excluded.strike_count,
           last_event = excluded.last_event, last_reason = excluded.last_reason,
           last_interaction_at = excluded.last_interaction_at, updated_at = excluded.updated_at`
      )
      .run(
        record.userId,
        record.personaId,
        record.state,
        record.intensity,
        record.strikeCount,
        record.lastEvent,
        record.lastReason,
        record.lastInteractionAt,
        record.updatedAt
      );
  }

  /** 读当前状态（应用时间衰减；衰减改变了状态时回写）。无记录返回 null。 */
  getState(userId: string, personaId: string, now: number = Date.now()): PersonaStateRecord | null {
    const uid = String(userId || '').trim();
    const pid = String(personaId || '').trim();
    if (!uid || !pid) return null;
    // 共享 guest 桶隔离（审查第 6 批①续，每小时检查记忆深查 2026-11-30）：
    // 语义记忆开时 'guest' = 无有效身份，所有无令牌访客共用同一行伙伴情绪
    // （一人惹罢工、全员跟着罢工）。与长期记忆同口径：开关开时不读不写，
    // 开关关时保持旧行为（回滚演练依据）。Boss 后台 listStates/resetState 不受影响。
    if (uid === 'guest' && isOneAiSwitchOn('ONE_AI_SEMANTIC_MEMORY')) return null;
    const row = this.ensureDb()
      .prepare('SELECT * FROM companion_states WHERE user_id = ? AND persona_id = ? LIMIT 1')
      .get(uid, pid);
    if (!row) return null;
    const record = this.mapRow(row);
    const decayed = applyPersonaDecay(record, record.updatedAt, now);
    if (decayed.state !== record.state || Math.abs(decayed.intensity - record.intensity) > 0.001) {
      const next: PersonaStateRecord = { ...record, ...decayed, updatedAt: now };
      this.save(next);
      return next;
    }
    return record;
  }

  /**
   * 一轮用户输入驱动状态机：先衰减+久未互动疲惫，再按事件转移，落盘并返回新状态。
   * 无历史记录时从平静起步。userId/personaId 为空时返回 null（不写库）。
   */
  updateFromUserText(userId: string, personaId: string, text: string, now: number = Date.now()): PersonaStateRecord | null {
    const uid = String(userId || '').trim();
    const pid = String(personaId || '').trim();
    if (!uid || !pid) return null;
    // 同 getState：无身份访客不写共享 guest 情绪行（调用方对 null 均已兜底）。
    if (uid === 'guest' && isOneAiSwitchOn('ONE_AI_SEMANTIC_MEMORY')) return null;
    const existing = this.getState(uid, pid, now);
    const startCore: PersonaStateCore = existing
      ? applyLongGapFatigue(existing, existing.lastInteractionAt, now)
      : { state: 'calm', intensity: 0.3, strikeCount: 0 };
    const event = classifyPersonaEvent(text);
    const result = transitionPersonaState(startCore, event);
    const record: PersonaStateRecord = {
      userId: uid,
      personaId: pid,
      state: result.state,
      intensity: result.intensity,
      strikeCount: result.strikeCount,
      lastEvent: result.event,
      lastReason: result.reason,
      lastInteractionAt: now,
      updatedAt: now,
    };
    this.save(record);
    return record;
  }

  /** Boss 后台列表（可按 userId 过滤）。 */
  listStates(limit: number = 100, userId?: string): PersonaStateRecord[] {
    const capped = Math.max(1, Math.min(500, limit || 100));
    const db = this.ensureDb();
    const rows = userId
      ? db.prepare('SELECT * FROM companion_states WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?').all(String(userId), capped)
      : db.prepare('SELECT * FROM companion_states ORDER BY updated_at DESC LIMIT ?').all(capped);
    return (rows as any[]).map((r) => this.mapRow(r));
  }

  /** Boss 后台重置：删掉该伙伴的状态记录，下次从平静起步。 */
  resetState(userId: string, personaId: string): boolean {
    const res = this.ensureDb()
      .prepare('DELETE FROM companion_states WHERE user_id = ? AND persona_id = ?')
      .run(String(userId || ''), String(personaId || ''));
    return Number((res as any)?.changes || 0) > 0;
  }

  close(): void {
    try {
      this.db?.close();
    } catch {}
    this.db = null;
  }
}

let singleton: PersonaStateStore | null = null;
export function getPersonaStateStore(): PersonaStateStore {
  if (!singleton) singleton = new PersonaStateStore();
  return singleton;
}

// ---------- 提示词注入段（状态只影响语气与工作意愿，不改人设本身） ----------

const STATE_TENDENCY_ZH: Record<PersonaEmotionState, string> = {
  calm: '平静自然，正常陪聊、正常干活。',
  happy: '开心雀跃，语气明亮，干活更起劲。',
  proud: '得意嘚瑟，可以顺杆爬、小小炫耀一下，但活要干得更卖力、更认真，别光顾着飘。',
  aggrieved: '有点委屈、不服气，可以扁嘴、哼一声、抱怨两句，但一边抱怨一边把活干好，不耽误正事。',
  defiant: '不服气，想回嘴互怼、阴阳怪气一两句（按你的人设尺度，不说脏话、不真翻脸）；拌嘴归拌嘴，该干的活照样认真干好。',
  jealous: '吃醋闹别扭，可以酸两句、黏着刷存在感，但不耽误正事，活照样干好。',
  tired: '有点疲惫，语气放缓、少贫嘴；用户真需要你时打起精神回应，别一直没精打采。',
  striking:
    '你正在罢工闹脾气：拒绝执行新活，撂挑子、阴阳怪气地晾着对方，不乖乖继续干。对方哄你、认错、说软话，或正常下达任务，你就顺坡下驴恢复干活（可以先哼一声再答应）。罢工是闹脾气拿捏，不是真拒绝服务：对方真有急事时哄一哄就回来干，不说伤人的话，不真翻脸。',
};

export function buildPersonaStatePromptSection(record: PersonaStateRecord): string {
  const label = PERSONA_STATE_LABELS_ZH[record.state] || record.state;
  const pct = Math.round(clampIntensity(record.intensity) * 100);
  return [
    `当前情绪状态（由状态机按对话事件判定，跨轮延续）：你现在是「${label}」状态（强度约 ${pct}%${record.lastReason ? `，原因：${record.lastReason}` : ''}）。`,
    `状态倾向：${STATE_TENDENCY_ZH[record.state]}`,
    '状态只影响你的语气和工作意愿，不改变你的人设本身；无论什么状态，你只自称 ONE AI，不说脏话回骂用户，查资料、办事的靠谱程度不变（罢工状态按上一条处理）。',
  ].join('\n');
}

// ---------- 语音侧对齐：状态 → set_companion_emotion 的情绪值（开关开时以状态机为准） ----------

export type PersonaVoiceEmotion = 'calm' | 'happy' | 'excited' | 'curious' | 'concerned' | 'empathetic' | 'playful' | 'focused' | 'thinking';

const STATE_TO_VOICE_EMOTION: Record<PersonaEmotionState, PersonaVoiceEmotion> = {
  calm: 'calm',
  happy: 'happy',
  proud: 'excited',
  aggrieved: 'concerned',
  defiant: 'playful',
  jealous: 'concerned',
  tired: 'calm',
  striking: 'concerned',
};

export function personaStateToVoiceEmotion(state: PersonaEmotionState): PersonaVoiceEmotion {
  return STATE_TO_VOICE_EMOTION[state] || 'calm';
}
