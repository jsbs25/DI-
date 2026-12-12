/**
 * ONE LIVE INTELLIGENCE — Milestone 4：智能语义断句系统
 * Semantic Segment Manager
 *
 * 解决的问题（见审计报告 §3 问题 6、§5「必须重建」）：
 * 旧逻辑只靠 Gemini Live 的 150ms 静默 + 280/900ms 定时器切句，
 * 阿语自然停顿、换气、思考停顿常超 150ms，长句被切成碎片再各自独立翻译。
 *
 * 本模块综合 7 个信号做断句：VAD、静音时长、语言语法、语义完整度、
 * 识别状态（PARTIAL / FINAL / CORRECTION）、上下文、句子结束概率。
 *
 * 三级断句：
 * - LEVEL 1 临时语音片段：用户还在说话，识别结果持续更新，只供字幕预览。
 * - LEVEL 2 语义稳定片段：有足够上下文，可以开始翻译，但允许后续受控修正。
 * - LEVEL 3 最终语义片段：确认句子完整，提交最终结果，不再改动
 *   （之后如有 CORRECTION，以 `corrected: true` 的修订事件单独发出，
 *   不覆盖已定稿内容——对应字幕 Corrected 态，由 M6 消费）。
 *
 * 静音参数（规格第四部分初始实验范围，非强制规则）：
 * - 300–500ms 短暂停顿：只更新，不做断句判断；
 * - 500–900ms 结合语义判断是否可提交 LEVEL 2；
 * - 900–1500ms 优先判断当前语义单元是否结束（LEVEL 3）。
 * 不同语言不同策略：阿语阈值整体放宽，且 `allowSilenceOnlyEnd: false`——
 * 阿语自然停顿绝不只凭静音判讲话结束，必须同时有终点标点或识别方 FINAL，
 * 或触及硬上限（最长时长/最长字数）才强制结束。
 *
 * 本模块不做任何网络调用、不依赖任何模型；句子结束概率是可解释的
 * 启发式评分（标点、句尾连词、识别状态、长度），权重集中在
 * `estimateSentenceEndProbability`，便于用真实语料调参。
 * 输入事件形状与 M3 的 ASR Provider 约定一致：
 * { sessionId, segmentId, sequenceNumber, speakerId, sourceLanguage,
 *   text, timestamp, status }，status ∈ PARTIAL | FINAL | CORRECTION。
 */

export type RecognitionStatus = 'PARTIAL' | 'FINAL' | 'CORRECTION';

/** 三级断句级别。 */
export type SegmentLevel = 1 | 2 | 3;

/** M3 ASR Provider 输出的识别事件（输入形状）。
 * speakerId 在 M3 侧可选（声纹未接时省略），缺省按 'unknown' 处理，
 * 使 M3 事件可直接喂入本模块（联调 F2，2026-12-12）。 */
export interface RecognitionEvent {
  sessionId: string;
  segmentId: string;
  sequenceNumber: number;
  speakerId?: string;
  sourceLanguage: string;
  text: string;
  timestamp: number;
  status: RecognitionStatus;
}

/** 每种语言的静音断句档位（毫秒）。 */
export interface SilenceProfile {
  /** 短暂停顿上限：低于此值只更新识别结果，不做任何断句判断。 */
  shortPauseMs: number;
  /** 结合语义判断是否可提交 LEVEL 2 的静音下限。 */
  semanticMs: number;
  /** 优先判断当前语义单元是否结束的静音下限。 */
  endMs: number;
  /**
   * 是否允许仅凭静音判定 LEVEL 3。
   * 阿语为 false：静音再长也必须同时有终点标点或识别方 FINAL，
   * 否则只停在 LEVEL 2 等更多上下文（硬上限除外）。
   */
  allowSilenceOnlyEnd: boolean;
}

/**
 * 初始实验参数（规格第四部分）。`ar` 档整体放宽约 1.5–1.7 倍，
 * 且不许只凭静音结束；其余语言共用 `default` 档。
 */
export const SILENCE_PROFILES: Record<string, SilenceProfile> = {
  ar: { shortPauseMs: 700, semanticMs: 1200, endMs: 2000, allowSilenceOnlyEnd: false },
  default: { shortPauseMs: 400, semanticMs: 700, endMs: 1200, allowSilenceOnlyEnd: true },
};

/** 断句触发原因，便于观测与调参。 */
export type SegmentFinalizeReason =
  | 'partial'
  | 'early-stable'
  | 'semantic-stable'
  | 'silence-end'
  | 'provider-final'
  | 'max-duration'
  | 'max-length'
  | 'speaker-change'
  | 'session-end'
  | 'correction'
  | 'provider-new-segment';

/** 断句器发出的片段事件（供 M5 翻译引擎与 M6 字幕系统消费）。 */
export interface SegmentEvent {
  sessionId: string;
  segmentId: string;
  sequenceNumber: number;
  speakerId: string;
  sourceLanguage: string;
  text: string;
  /** 三级断句级别。 */
  level: SegmentLevel;
  /** 本 segmentId 内的修订版本号，从 1 起，每次文本变化 +1。 */
  version: number;
  /** 句子结束概率（0–1），启发式评分，见 estimateSentenceEndProbability。 */
  sentenceEndProbability: number;
  /** 决策时刻的静音时长（毫秒）。 */
  silenceMs: number;
  /** 触发本次事件的识别状态。 */
  status: RecognitionStatus;
  createdAt: number;
  updatedAt: number;
  reason: SegmentFinalizeReason;
  /** true 表示这是对已 LEVEL 3 定稿片段的修订（不覆盖原定稿）。 */
  corrected?: boolean;
}

export interface SegmentManagerCallbacks {
  onSegmentEvent: (event: SegmentEvent) => void;
}

export interface SegmentManagerOptions {
  /** 按语言覆盖静音档位，例如 { ar: { endMs: 2500 } }。 */
  profileOverrides?: Record<string, Partial<SilenceProfile>>;
  /** 单片段最长时长（毫秒），到点强制 LEVEL 3。默认 20000。 */
  maxSegmentMs?: number;
  /** 单片段最长字数，到点强制 LEVEL 3。默认 400。 */
  maxChars?: number;
  /** 进入 LEVEL 2 的句子结束概率下限。默认 0.5。 */
  level2MinProbability?: number;
  /** 进入 LEVEL 3 的句子结束概率下限。默认 0.65。 */
  level3MinProbability?: number;
  /**
   * LEVEL 2 提前翻译（2026-12-12）：不等整句 FINAL/静音，语义稳定段
   * （前缀连续多次修订不回退 + 长度达标 + 句尾非连词）即进 LEVEL 2 开翻，
   * 后续 LEVEL 2 修订/FINAL 受控修正。默认 true；false 回到只靠静音/FINAL。
   */
  earlyLevel2?: boolean;
  /** 提前 LEVEL 2 的片段最短存活时间（毫秒），防刚开口就误翻。默认 700。 */
  earlyMinAgeMs?: number;
  /** 提前 LEVEL 2 后，修订版重发的最短间隔（毫秒），防字幕闪烁/翻译队列塞爆。默认 900。 */
  level2RevisionMinIntervalMs?: number;
}

/** 提前 LEVEL 2 的最短文本长度（按语言：中文信息密度高，门槛低）。 */
const EARLY_MIN_CHARS: Record<string, number> = { zh: 10, ar: 18, en: 24 };
/** 修订版重发所需的最小文本增长（字）。 */
const LEVEL2_REVISION_MIN_GROWTH: Record<string, number> = { zh: 6, ar: 10, en: 14 };

/** 两段文本的公共前缀长度（ASR 修订只动尾巴时接近上一版全文）。 */
export function commonPrefixLength(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i += 1;
  return i;
}

// ---------------------------------------------------------------------------
// 句子结束概率：启发式评分（可解释、可调参，非模型输出）
// ---------------------------------------------------------------------------

/** 强终点标点：中 / 阿 / 英通用。؟ 是阿语问号，۔ 是阿语/乌尔都句号。 */
const STRONG_TERMINALS = /[。！？.!?؟۔]$/u;
/** 弱停顿标点：只表示分句，未必是句末。 */
const WEAK_TERMINALS = /[；;、…،]$/u;
/** 句尾连词/未完成标记：出现即大概率句子还没说完。 */
const TRAILING_CONNECTORS: Array<{ re: RegExp; weight: number }> = [
  { re: /(و|ثم|لكن|بس|يعني|ف|أو|لأن|عشان|كمان)\s*$/u, weight: 0.45 },
  { re: /(但是|然后|而且|所以|因为|接着|不过|还有|就|那|或者)\s*$/u, weight: 0.45 },
  { re: /\b(and|but|so|then|because|or|well|you know)\s*$/iu, weight: 0.45 },
];

/** 文本是否以连词/未完成标记结尾（句子大概率还没说完）。 */
export function endsWithConnector(text: string): boolean {
  const t = String(text || '').trim();
  if (!t) return false;
  return TRAILING_CONNECTORS.some(({ re }) => re.test(t));
}

/**
 * 估算当前文本是一个完整句子的概率（0–1）。
 * 评分项：终点标点 +0.5 / 弱标点 +0.15；句尾连词 −0.45；
 * 识别方 FINAL +0.2；过短 −0.15；有一定长度 +0.1；超长无标点再 +0.1。
 * 权重是初始实验值，应以真实语料（尤其阿语长句）回测调参。
 */
export function estimateSentenceEndProbability(
  text: string,
  _sourceLanguage: string,
  status: RecognitionStatus,
): number {
  const t = String(text || '').trim();
  if (!t) return 0;
  let p = 0.35; // 基础分：一段连续语音默认偏向“未完”
  if (STRONG_TERMINALS.test(t)) p += 0.5;
  else if (WEAK_TERMINALS.test(t)) p += 0.15;
  for (const { re, weight } of TRAILING_CONNECTORS) {
    if (re.test(t)) {
      p -= weight;
      break;
    }
  }
  if (status === 'FINAL') p += 0.2;
  if (t.length < 3) p -= 0.15;
  if (t.length >= 10) p += 0.1;
  if (t.length > 120 && !STRONG_TERMINALS.test(t)) p += 0.1;
  return Math.min(1, Math.max(0, p));
}

// ---------------------------------------------------------------------------
// Semantic Segment Manager
// ---------------------------------------------------------------------------

interface OpenSegment {
  segmentId: string;
  sequenceNumber: number;
  speakerId: string;
  sourceLanguage: string;
  text: string;
  level: SegmentLevel;
  version: number;
  probability: number;
  status: RecognitionStatus;
  createdAt: number;
  updatedAt: number;
  lastSpeechAt: number;
  finalSeen: boolean;
  /** 已发出的最高级别（用于去重：不重复发同级别事件）。 */
  emittedLevel: SegmentLevel;
  maxSequenceNumber: number;
  /** 上一版文本（算稳定前缀用）。 */
  prevText: string;
  /** 连续“前缀基本不回退”的修订次数（稳定计数）。 */
  stableRevisions: number;
  /** 最近一次 LEVEL 2 事件的发出时刻与文本长度（修订节流用）。 */
  lastLevel2At: number;
  lastLevel2TextLen: number;
}

export class SemanticSegmentManager {
  private readonly sessionId: string;
  private readonly callbacks: SegmentManagerCallbacks;
  private readonly options: Required<Omit<SegmentManagerOptions, 'profileOverrides'>> & {
    profileOverrides: Record<string, Partial<SilenceProfile>>;
  };
  private current: OpenSegment | null = null;
  /**
   * 最近定稿的段（上限 32）：CORRECTION 离线复核比 FINAL 晚到
   * 1–3 秒，下一段可能已经开始；迟到的 CORRECTION 要能修订旧段
   * 而不打扰当前段（旧行为会把当前段误定稿、把修订文本当新段）。
   */
  private readonly recentFinalized = new Map<string, OpenSegment>();
  private lastSilenceMs = 0;
  private lastSpeakerId: string | null = null;

  constructor(sessionId: string, callbacks: SegmentManagerCallbacks, options: SegmentManagerOptions = {}) {
    this.sessionId = sessionId;
    this.callbacks = callbacks;
    this.options = {
      profileOverrides: options.profileOverrides ?? {},
      maxSegmentMs: options.maxSegmentMs ?? 20000,
      maxChars: options.maxChars ?? 400,
      level2MinProbability: options.level2MinProbability ?? 0.5,
      level3MinProbability: options.level3MinProbability ?? 0.65,
      earlyLevel2: options.earlyLevel2 ?? true,
      earlyMinAgeMs: options.earlyMinAgeMs ?? 700,
      level2RevisionMinIntervalMs: options.level2RevisionMinIntervalMs ?? 900,
    };
  }

  // -- 对外状态 ----------------------------------------------------------

  /** 当前未定稿片段（无则 null），供观测与调试。 */
  getCurrentSegment(): Readonly<OpenSegment> | null {
    return this.current;
  }

  /** 当前静音时长（毫秒），由最近一次 VAD 通知或 tick 推算。 */
  getSilenceMs(now = Date.now()): number {
    if (!this.current) return 0;
    return Math.max(this.lastSilenceMs, now - this.current.lastSpeechAt);
  }

  // -- 输入：识别事件 -----------------------------------------------------

  /**
   * 处理一条 M3 识别事件。PARTIAL 更新 LEVEL 1；FINAL 参与定稿判断；
   * CORRECTION 修订当前文本（LEVEL 2 已发出则发修订版，LEVEL 3 已发出
   * 则发 corrected 修订事件）。乱序（sequenceNumber 回退）与重复文本直接丢弃。
   */
  handleRecognition(ev: RecognitionEvent): void {
    if (ev.sessionId !== this.sessionId) return;
    const text = String(ev.text || '').trim();
    if (!text) return;
    const now = ev.timestamp || Date.now();
    // M3 的 speakerId 可选（声纹未接时省略），缺省 'unknown'。
    const speakerId = ev.speakerId ?? 'unknown';

    // 迟到的 CORRECTION（目标段已定稿、当前可能是下一段）：只修订
    // 旧段并发 corrected 事件，绝不误定稿当前段、绝不把修订文本
    // 当新段打开。目标段不在册（太旧/未知）直接丢弃。
    if (ev.status === 'CORRECTION' && this.current?.segmentId !== ev.segmentId) {
      const seg = this.recentFinalized.get(ev.segmentId);
      if (!seg || ev.sequenceNumber <= seg.maxSequenceNumber || text === seg.text) return;
      seg.maxSequenceNumber = ev.sequenceNumber;
      seg.sequenceNumber = ev.sequenceNumber;
      seg.text = text;
      seg.status = 'CORRECTION';
      seg.version += 1;
      seg.updatedAt = now;
      this.emit(seg, 3, 'correction', now, true);
      return;
    }

    // 说话人切换：先把上一位的话定稿，再开新片段（已定稿的不重复发）。
    if (this.current && speakerId !== this.current.speakerId && this.current.text) {
      if (this.current.emittedLevel < 3) {
        this.emitLevel(this.current, 3, 'speaker-change', now);
      }
      this.current = null;
    }

    // 识别方开了新 segmentId：上一片段按现状定稿，不丢文本（已定稿的不重复发）。
    if (this.current && ev.segmentId !== this.current.segmentId) {
      if (this.current.emittedLevel < 3) {
        this.emitLevel(this.current, 3, 'provider-new-segment', now);
      }
      this.current = null;
    }

    if (!this.current) {
      this.current = {
        segmentId: ev.segmentId,
        sequenceNumber: ev.sequenceNumber,
        speakerId,
        sourceLanguage: ev.sourceLanguage,
        text,
        level: 1,
        version: 1,
        probability: estimateSentenceEndProbability(text, ev.sourceLanguage, ev.status),
        status: ev.status,
        createdAt: now,
        updatedAt: now,
        lastSpeechAt: now,
        finalSeen: ev.status === 'FINAL',
        emittedLevel: 0 as SegmentLevel,
        maxSequenceNumber: ev.sequenceNumber,
        prevText: '',
        stableRevisions: 0,
        lastLevel2At: 0,
        lastLevel2TextLen: 0,
      };
      this.lastSpeakerId = speakerId;
      this.lastSilenceMs = 0;
      this.emitLevel(this.current, 1, 'partial', now);
      // 联调 F1：首事件即 FINAL + 终点标点时也走快速定稿（与更新路径一致）。
      // 否则非流式路（阿语整句只出 FINAL）的首句永远等 tick 静音档位才定稿。
      if (
        ev.status === 'FINAL' &&
        STRONG_TERMINALS.test(text) &&
        this.current.probability >= this.options.level3MinProbability
      ) {
        this.emit(this.current, 2, 'provider-final', now);
        this.emitLevel(this.current, 3, 'provider-final', now);
        this.current = null;
      }
      return;
    }

    const seg = this.current;
    // 乱序保护：sequenceNumber 回退的事件直接丢弃（审计问题 9 的同类防护）。
    if (ev.sequenceNumber < seg.maxSequenceNumber) return;
    seg.maxSequenceNumber = Math.max(seg.maxSequenceNumber, ev.sequenceNumber);
    seg.sequenceNumber = ev.sequenceNumber;
    seg.lastSpeechAt = now;
    seg.updatedAt = now;
    if (ev.status === 'FINAL') seg.finalSeen = true;
    this.lastSilenceMs = 0;

    const textChanged = text !== seg.text;
    // 稳定前缀追踪：新文本保留了上一版 ≥70% 的前缀（只在尾巴增长/小修）
    // 记一次稳定修订；整段改写则清零。提前 LEVEL 2 靠它判断“语义已稳”。
    if (textChanged && seg.text) {
      const cp = commonPrefixLength(seg.text, text);
      seg.stableRevisions = cp >= seg.text.length * 0.7 ? seg.stableRevisions + 1 : 0;
      seg.prevText = seg.text;
    }
    seg.text = text;
    seg.status = ev.status;
    seg.probability = estimateSentenceEndProbability(text, ev.sourceLanguage, ev.status);
    if (textChanged) seg.version += 1;

    if (ev.status === 'CORRECTION') {
      if (seg.emittedLevel === 3) {
        // 已定稿后的纠正：不覆盖原定稿，单独发 corrected 修订事件。
        this.emit(seg, 3, 'correction', now, true);
      } else if (seg.emittedLevel === 2) {
        this.emit(seg, 2, 'correction', now);
      } else if (textChanged) {
        this.emit(seg, 1, 'correction', now);
      }
      return;
    }

    if (seg.emittedLevel === 3) {
      // 已定稿，PARTIAL/FINAL 不再改动（FINAL 不能被临时结果覆盖）。
      return;
    }

    if (textChanged) {
      if (seg.emittedLevel === 2) {
        // 已稳定（LEVEL 2）的片段再有文本变化：受控修正——但节流重发，
        // 文本增长够多或距上次够久才发 LEVEL 2 修订版重翻；中间的小增长
        // 只发 LEVEL 1 原文预览（字幕保留已有译文，不闪烁、不塞翻译队列）。
        const growth = text.length - seg.lastLevel2TextLen;
        const minGrowth = LEVEL2_REVISION_MIN_GROWTH[seg.sourceLanguage] ?? 10;
        const sinceLast = now - seg.lastLevel2At;
        if (
          STRONG_TERMINALS.test(text) ||
          (growth >= minGrowth && sinceLast >= 700) ||
          sinceLast >= this.options.level2RevisionMinIntervalMs + 600
        ) {
          this.emit(seg, 2, 'partial', now);
        } else {
          this.emit(seg, 1, 'partial', now);
        }
      } else if (this.shouldEarlyLevel2(seg, now)) {
        // LEVEL 2 提前翻译：没说完、没 FINAL、没静音，语义稳定段先开翻。
        this.emit(seg, 2, 'early-stable', now);
      } else {
        this.emit(seg, 1, 'partial', now);
      }
    }

    // 识别方 FINAL + 终点标点明确：不等静音，直接定稿。
    if (
      ev.status === 'FINAL' &&
      seg.emittedLevel < 3 &&
      STRONG_TERMINALS.test(text) &&
      seg.probability >= this.options.level3MinProbability
    ) {
      if (seg.emittedLevel < 2) this.emit(seg, 2, 'provider-final', now);
      this.emitLevel(seg, 3, 'provider-final', now);
      this.current = null;
    }
  }

  // -- 输入：VAD / 静音 ---------------------------------------------------

  /**
   * VAD 通知：speaking=true 表示检测到语音活动（清零静音计时）；
   * speaking=false 时 silenceMs 为当前连续静音时长。
   * 由 M2 音频引擎或 M3 ASR Provider 调用；不依赖它也能工作
   * （tick 会用 lastSpeechAt 推算静音）。
   */
  notifyVad(speaking: boolean, silenceMs: number, at = Date.now()): void {
    if (speaking) {
      this.lastSilenceMs = 0;
      if (this.current) this.current.lastSpeechAt = at;
      return;
    }
    this.lastSilenceMs = Math.max(0, silenceMs);
    this.evaluate(at);
  }

  /**
   * 定时评估（宿主每 100–200ms 调用一次，或只在 VAD 状态变化时调用）。
   * 按静音档位 + 语义概率推进 LEVEL 1 → 2 → 3；硬上限强制结束。
   */
  tick(now = Date.now()): void {
    this.evaluate(now);
  }

  // -- 强制结束 ------------------------------------------------------------

  /** 宿主强制定稿当前片段（会话结束、说话人切换、手动切句等）。 */
  forceFinalize(reason: SegmentFinalizeReason = 'session-end', now = Date.now()): void {
    if (!this.current) return;
    if (this.current.emittedLevel === 3) {
      // 已定稿（例如刚发过 corrected 修订）：只清空，不重复发 LEVEL 3。
      this.current = null;
      return;
    }
    if (this.current.emittedLevel < 2) this.emit(this.current, 2, reason, now);
    this.emitLevel(this.current, 3, reason, now);
    this.current = null;
  }

  /** 会话结束：定稿残留片段并清空状态。 */
  endSession(now = Date.now()): void {
    this.forceFinalize('session-end', now);
    this.current = null;
    this.recentFinalized.clear();
    this.lastSpeakerId = null;
    this.lastSilenceMs = 0;
  }

  // -- 内部：评估与发出 ----------------------------------------------------

  private profileFor(language: string): SilenceProfile {
    const base = SILENCE_PROFILES[language] ?? SILENCE_PROFILES.default;
    const override = this.options.profileOverrides[language];
    return override ? { ...base, ...override } : base;
  }

  private evaluate(now: number): void {
    const seg = this.current;
    if (!seg || seg.emittedLevel === 3) return;
    const silenceMs = this.getSilenceMs(now);
    const profile = this.profileFor(seg.sourceLanguage);
    const elapsed = now - seg.createdAt;

    // 硬上限：时长或字数到顶即强制结束（阿语也不例外，否则片段无限增长）。
    if (elapsed >= this.options.maxSegmentMs) {
      if (seg.emittedLevel < 2) this.emit(seg, 2, 'max-duration', now);
      this.emitLevel(seg, 3, 'max-duration', now);
      this.current = null;
      return;
    }
    if (seg.text.length >= this.options.maxChars) {
      if (seg.emittedLevel < 2) this.emit(seg, 2, 'max-length', now);
      this.emitLevel(seg, 3, 'max-length', now);
      this.current = null;
      return;
    }

    // LEVEL 2 提前翻译：短暂停顿里文本已稳定也先开翻，不等语义静音档。
    if (this.shouldEarlyLevel2(seg, now)) {
      this.emit(seg, 2, 'early-stable', now);
    }

    // 短暂停顿（< semanticMs）：不做其他断句判断。
    if (silenceMs < profile.semanticMs) return;

    // LEVEL 2：静音达语义档 + 句子结束概率达标 → 语义稳定，可开始翻译。
    // 兜底：长静音 + 有一定长度 + 句尾无连词时也进 LEVEL 2（ASR 常不给标点/
    // FINAL，不能让完整短句卡在 LEVEL 1 直到硬上限）；LEVEL 3 仍守概率门槛。
    const longSilenceStable =
      silenceMs >= profile.endMs && seg.text.trim().length >= 6 && !endsWithConnector(seg.text);
    if (
      seg.emittedLevel < 2 &&
      (seg.probability >= this.options.level2MinProbability || longSilenceStable)
    ) {
      this.emit(seg, 2, 'semantic-stable', now);
    }

    // LEVEL 3：静音达结束档 + 概率达标。
    if (seg.emittedLevel === 2 && silenceMs >= profile.endMs && seg.probability >= this.options.level3MinProbability) {
      if (!profile.allowSilenceOnlyEnd && !seg.finalSeen && !STRONG_TERMINALS.test(seg.text)) {
        // 阿语：只凭静音不结束，继续等标点 / FINAL / 硬上限。
        return;
      }
      this.emitLevel(seg, 3, 'silence-end', now);
      this.current = null;
    }
  }

  /**
   * LEVEL 2 提前翻译判定（2026-12-12）：不等整句 FINAL/静音。
   * 条件全满足才提前：开关开、未进 LEVEL 2、片段存活 ≥700ms、文本长度
   * 达标、句尾非连词（话没说一半）、且语义稳定——连续 ≥2 次修订前缀
   * 基本不回退，或已有分句标点（弱/强终点）表明一个语义单元已成形。
   * 提前译文允许被后续 LEVEL 2 修订/FINAL 受控修正（同 segmentId 更新）。
   */
  private shouldEarlyLevel2(seg: OpenSegment, now: number): boolean {
    if (!this.options.earlyLevel2 || seg.emittedLevel >= 2) return false;
    if (now - seg.createdAt < this.options.earlyMinAgeMs) return false;
    const minChars = EARLY_MIN_CHARS[seg.sourceLanguage] ?? 18;
    if (seg.text.trim().length < minChars) return false;
    if (endsWithConnector(seg.text)) return false;
    if (STRONG_TERMINALS.test(seg.text) || WEAK_TERMINALS.test(seg.text)) return true;
    // 文内已有分句标点且其后还有内容：前一分句已稳定，可先翻整段现文。
    if (/[،,；;、]/u.test(seg.text) && seg.stableRevisions >= 1) return true;
    return seg.stableRevisions >= 2;
  }

  private emit(seg: OpenSegment, level: SegmentLevel, reason: SegmentFinalizeReason, now: number, corrected = false): void {
    seg.level = level;
    if (level > seg.emittedLevel) seg.emittedLevel = level;
    if (level === 3) {
      this.recentFinalized.set(seg.segmentId, seg);
      while (this.recentFinalized.size > 32) {
        const oldest = this.recentFinalized.keys().next().value as string;
        this.recentFinalized.delete(oldest);
      }
    } else if (level === 2) {
      seg.lastLevel2At = now;
      seg.lastLevel2TextLen = seg.text.length;
    }
    this.callbacks.onSegmentEvent({
      sessionId: this.sessionId,
      segmentId: seg.segmentId,
      sequenceNumber: seg.sequenceNumber,
      speakerId: seg.speakerId,
      sourceLanguage: seg.sourceLanguage,
      text: seg.text,
      level,
      version: seg.version,
      sentenceEndProbability: seg.probability,
      silenceMs: this.getSilenceMs(now),
      status: seg.status,
      createdAt: seg.createdAt,
      updatedAt: now,
      reason,
      ...(corrected ? { corrected: true } : {}),
    });
  }

  private emitLevel(seg: OpenSegment, level: SegmentLevel, reason: SegmentFinalizeReason, now: number): void {
    this.emit(seg, level, reason, now);
    if (level === 3) seg.emittedLevel = 3;
  }
}
