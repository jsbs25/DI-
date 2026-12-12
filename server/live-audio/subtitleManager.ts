/**
 * ONE LIVE INTELLIGENCE — Milestone 6/7/8：统一字幕时间线
 * server/live-audio/subtitleManager.ts
 *
 * 目标：彻底解决审计报告 §3 问题 4/5/8/9 的字幕侧残留——
 *  - 兜底路并发 finalize 导致同一句话落库两次（问题 4A/8/9）
 *  - 兜底路 outputBuffer 整段覆盖，乱序返回会覆盖新翻译（问题 5 残留）
 *  - 推测字幕与权威字幕并存为两条卡片（问题 5 残留，1200ms 窗口）
 *  - 旧字幕只有“预览 / 已定稿”两态，无六态机（审计 §2 第 11 项）
 *
 * 设计：
 *  - 本模块是纯 TypeScript、零依赖、零 Node API：服务端 wsBridge 与
 *    前端 LiveIntelligence 共用同一份时间线实现（单一事实来源），
 *    避免两端各写一套合并逻辑再次漂移。
 *  - 输入形状即 B 组（Milestone 4/5）输出形状：
 *      { segmentId, sequenceNumber, sourceText, targetText, version, status }
 *    status 取值 PARTIAL / FINAL / CORRECTION（规格第三部分）。
 *  - 说话人标签只复用现有声纹聚类（server/interpreter/voiceprint.ts，
 *    speakerId 为 vp_a/vp_b/vp_c/vp_d），本模块不做任何声纹重算。
 *  - 不变量（测试逐条覆盖）：
 *    1. 同一 segmentId 在时间线里永远只有一条字幕，只更新、不新建。
 *    2. version / sequenceNumber 单调：旧版本、重复事件直接丢弃并计数。
 *    3. 已 Completed 的字幕绝不被 PARTIAL 覆盖；只有更高 version 的
 *       CORRECTION 才能改它，改完状态记 Corrected、保留修正次数。
 *    4. 乱序到达的事件按 sequenceNumber 排好序再呈现，不依赖到达顺序。
 *    5. 已完成字幕永不删除、不突然消失；只有显式开新会话（reset）才清空。
 *    6. Listening 是会话级状态（正在聆听指示器），不占一条字幕卡片。
 */

export type SubtitleStatus =
  | 'Listening'
  | 'Recognizing'
  | 'Translating'
  | 'Stable'
  | 'Completed'
  | 'Corrected';

/** B 组（M4/M5）事件状态：临时 / 最终 / 纠正。 */
export type IncomingEventStatus = 'PARTIAL' | 'FINAL' | 'CORRECTION';

/**
 * B 组输出形状。version 由上游每次改动递增（同一 segmentId 内单调）；
 * sequenceNumber 由上游按语义顺序分配（会话内单调），到达顺序可能乱。
 * speakerId 复用声纹聚类结果；未提供时按会话内首次出现顺序补位。
 */
export interface SubtitleInputEvent {
  segmentId: string;
  sequenceNumber: number;
  sourceText: string;
  targetText: string;
  version: number;
  status: IncomingEventStatus;
  speakerId?: string;
  speakerLabel?: string;
  sourceLanguage?: string;
  targetLanguage?: string;
  /** 上游事件时间戳（毫秒）。缺省则用本机接收时间。 */
  timestamp?: number;
}

export type ConversationMode = 'AUTO' | 'FIXED' | 'FACE_TO_FACE';
export type SessionKind = 'conversation' | 'interpretation';
export type SpeakerSide = 'A' | 'B';

export interface SubtitleLine {
  /** 字幕唯一 ID = 上游 segmentId。 */
  id: string;
  sequenceNumber: number;
  sourceText: string;
  targetText: string;
  version: number;
  status: SubtitleStatus;
  speakerId: string;
  speakerLabel: string;
  sourceLanguage: string;
  targetLanguage: string;
  createdAt: number;
  updatedAt: number;
  /** 被 CORRECTION 改过几次。 */
  correctedCount: number;
}

export interface TimelineStats {
  eventsReceived: number;
  applied: number;
  duplicatesDropped: number;
  staleDropped: number;
  partialAfterFinalDropped: number;
  outOfOrderArrivals: number;
  correctionsApplied: number;
  linesCompleted: number;
  /** 暂停期间缓冲、恢复后补应用的事件数。 */
  bufferedWhilePaused: number;
}

export interface ApplyResult {
  applied: boolean;
  /** 未应用时写清原因（duplicate / stale / partial-after-final / invalid）。 */
  reason?: string;
  line?: SubtitleLine;
}

export interface ListeningState {
  listening: boolean;
  speakerId: string | null;
  speakerLabel: string | null;
}

const VOICEPRINT_LABELS: Record<string, string> = {
  vp_a: '说话人 A',
  vp_b: '说话人 B',
  vp_c: '说话人 C',
  vp_d: '说话人 D',
};

function isRtl(lang: string): boolean {
  return lang === 'ar' || lang.startsWith('ar-') || lang === 'fa' || lang === 'ur' || lang === 'he';
}

/**
 * 统一字幕时间线。同一 segmentId 只更新不新建；所有合并规则集中在此，
 * 服务端与前端共用，禁止在调用方再写一份“去重/防覆盖”逻辑。
 */
export class SubtitleTimeline {
  private lines = new Map<string, SubtitleLine>();
  private maxSequenceSeen = -1;
  private stats: TimelineStats = {
    eventsReceived: 0,
    applied: 0,
    duplicatesDropped: 0,
    staleDropped: 0,
    partialAfterFinalDropped: 0,
    outOfOrderArrivals: 0,
    correctionsApplied: 0,
    linesCompleted: 0,
    bufferedWhilePaused: 0,
  };
  private paused = false;
  private pauseBuffer: SubtitleInputEvent[] = [];
  private listening: ListeningState = { listening: false, speakerId: null, speakerLabel: null };
  private speakerNames = new Map<string, string>();

  /** 暂停：同声传译模式的暂停键。暂停期间事件不丢，只缓冲。 */
  pause(): void {
    this.paused = true;
    this.listening = { listening: false, speakerId: null, speakerLabel: null };
  }

  /**
   * 恢复：按 (sequenceNumber, version) 排好序再补应用，保证暂停期间
   * 攒下的事件不乱序、不丢、不重复。
   */
  resume(): { applied: number; dropped: number } {
    this.paused = false;
    const queued = [...this.pauseBuffer].sort(
      (a, b) => a.sequenceNumber - b.sequenceNumber || a.version - b.version,
    );
    this.pauseBuffer = [];
    let applied = 0;
    let dropped = 0;
    for (const ev of queued) {
      const r = this.applyEvent(ev);
      if (r.applied) applied++;
      else dropped++;
    }
    this.stats.bufferedWhilePaused += queued.length;
    return { applied, dropped };
  }

  get isPaused(): boolean {
    return this.paused;
  }

  setListening(listening: boolean, speakerId?: string | null): void {
    this.listening = {
      listening,
      speakerId: speakerId ?? null,
      speakerLabel: speakerId ? this.labelFor(speakerId) : null,
    };
  }

  getListeningState(): ListeningState {
    return { ...this.listening };
  }

  /** 允许用户给声纹说话人起个名（例如“老师”/“妈妈”）；不改 speakerId。 */
  setSpeakerName(speakerId: string, name: string): void {
    this.speakerNames.set(speakerId, name);
  }

  labelFor(speakerId: string): string {
    return this.speakerNames.get(speakerId) ?? VOICEPRINT_LABELS[speakerId] ?? '说话人';
  }

  applyEvent(ev: SubtitleInputEvent): ApplyResult {
    this.stats.eventsReceived++;
    if (this.paused) {
      this.pauseBuffer.push(ev);
      return { applied: false, reason: 'paused-buffered' };
    }
    if (!ev.segmentId || typeof ev.sequenceNumber !== 'number' || typeof ev.version !== 'number') {
      return { applied: false, reason: 'invalid' };
    }
    if (ev.sequenceNumber < this.maxSequenceSeen) this.stats.outOfOrderArrivals++;
    this.maxSequenceSeen = Math.max(this.maxSequenceSeen, ev.sequenceNumber);

    const now = ev.timestamp ?? Date.now();
    const existing = this.lines.get(ev.segmentId);

    if (!existing) {
      const line = this.newLine(ev, now);
      this.lines.set(ev.segmentId, line);
      if (line.status === 'Completed') this.stats.linesCompleted++;
      if (line.status === 'Corrected') this.stats.correctionsApplied++;
      this.stats.applied++;
      return { applied: true, line: { ...line } };
    }

    // —— 同一条字幕的更新规则（顺序即优先级，不可调换）——
    // 1. 旧版本直接丢：兜底路并发 IIFE 乱序返回时，后到的旧翻译不许覆盖新的。
    if (ev.version < existing.version) {
      this.stats.staleDropped++;
      return { applied: false, reason: 'stale' };
    }
    // 2. 同版本重复事件直接丢：同一句话 finalize 两次也只留一条。
    if (ev.version === existing.version && ev.status !== 'CORRECTION') {
      this.stats.duplicatesDropped++;
      return { applied: false, reason: 'duplicate' };
    }
    // 3. 临时结果绝不覆盖最终结果：FINAL 之后再到的 PARTIAL 一律丢弃，
    //    哪怕它的 version 更大（上游重发/推测路滞后都属此类）。
    if (
      (existing.status === 'Completed' || existing.status === 'Corrected') &&
      ev.status === 'PARTIAL'
    ) {
      this.stats.partialAfterFinalDropped++;
      return { applied: false, reason: 'partial-after-final' };
    }
    // 4. 只有更高版本的 CORRECTION 才能改已完成字幕。
    if (ev.status === 'CORRECTION') {
      if (ev.version <= existing.version && existing.status !== 'Recognizing') {
        this.stats.staleDropped++;
        return { applied: false, reason: 'stale' };
      }
      this.updateLine(existing, ev, now, 'Corrected');
      existing.correctedCount++;
      this.stats.correctionsApplied++;
      this.stats.applied++;
      return { applied: true, line: { ...existing } };
    }
    // 5. FINAL：定稿。Stable 是“语义稳定、可开始翻译但未最终确认”的
    //    中间态，本时间线由“有译文的 PARTIAL”进入 Translating，语义稳
    //    定后（上游发 FINAL 前的最后一次 PARTIAL 带完整译文）记 Stable，
    //    FINAL 到达即 Completed。
    if (ev.status === 'FINAL') {
      const wasCompleted = existing.status === 'Completed' || existing.status === 'Corrected';
      this.updateLine(existing, ev, now, 'Completed');
      if (!wasCompleted) this.stats.linesCompleted++;
      this.stats.applied++;
      return { applied: true, line: { ...existing } };
    }
    // 6. PARTIAL：只更新未定稿的字幕。提前 LEVEL 2 已出译文后，中间的
    // 原文预览（空译文）不许把状态打回 Recognizing（译文保留、防闪烁）。
    const next: SubtitleStatus = ev.targetText.trim()
      ? 'Translating'
      : existing.targetText.trim()
        ? existing.status === 'Stable'
          ? 'Stable'
          : 'Translating'
        : 'Recognizing';
    this.updateLine(existing, ev, now, next);
    this.stats.applied++;
    return { applied: true, line: { ...existing } };
  }

  /** 语义稳定信号：上游（M4 断句器）确认当前句已完整、但 FINAL 未到之前调用。 */
  markStable(segmentId: string): boolean {
    const line = this.lines.get(segmentId);
    if (!line || line.status === 'Completed' || line.status === 'Corrected') return false;
    if (line.sourceText.trim() && line.targetText.trim()) {
      line.status = 'Stable';
      line.updatedAt = Date.now();
      return true;
    }
    return false;
  }

  private newLine(ev: SubtitleInputEvent, now: number): SubtitleLine {
    let status: SubtitleStatus;
    if (ev.status === 'FINAL') status = 'Completed';
    else if (ev.status === 'CORRECTION') status = 'Corrected';
    else status = ev.targetText.trim() ? 'Translating' : 'Recognizing';
    return {
      id: ev.segmentId,
      sequenceNumber: ev.sequenceNumber,
      sourceText: ev.sourceText ?? '',
      targetText: ev.targetText ?? '',
      version: ev.version,
      status,
      speakerId: ev.speakerId ?? '',
      speakerLabel: ev.speakerId ? this.labelFor(ev.speakerId) : '',
      sourceLanguage: ev.sourceLanguage ?? '',
      targetLanguage: ev.targetLanguage ?? '',
      createdAt: now,
      updatedAt: now,
      correctedCount: ev.status === 'CORRECTION' ? 1 : 0,
    };
  }

  private updateLine(
    line: SubtitleLine,
    ev: SubtitleInputEvent,
    now: number,
    status: SubtitleStatus,
  ): void {
    // 空值保留旧值：上游某次事件只带了译文、没带原文时，不许把原文清掉
    //（审计已确认现有客户端有此防护，这里收进统一时间线）。
    if (ev.sourceText !== '') line.sourceText = ev.sourceText;
    if (ev.targetText !== '') line.targetText = ev.targetText;
    if (ev.speakerId) {
      line.speakerId = ev.speakerId;
      line.speakerLabel = this.labelFor(ev.speakerId);
    }
    if (ev.sourceLanguage) line.sourceLanguage = ev.sourceLanguage;
    if (ev.targetLanguage) line.targetLanguage = ev.targetLanguage;
    line.version = Math.max(line.version, ev.version);
    line.status = status;
    line.updatedAt = now;
  }

  /** 按 sequenceNumber 排序的完整时间线（渲染唯一依据，禁止按到达顺序渲染）。 */
  getLines(): SubtitleLine[] {
    return [...this.lines.values()]
      .sort((a, b) => a.sequenceNumber - b.sequenceNumber)
      .map((l) => ({ ...l }));
  }

  /** 当前正在说的那一条（最新一条未定稿字幕），中央字幕区只显示它。 */
  getActiveLine(): SubtitleLine | null {
    const open = this.getLines().filter(
      (l) => l.status !== 'Completed' && l.status !== 'Corrected',
    );
    return open.length ? open[open.length - 1] : null;
  }

  getLine(segmentId: string): SubtitleLine | null {
    const l = this.lines.get(segmentId);
    return l ? { ...l } : null;
  }

  getStats(): TimelineStats {
    return { ...this.stats };
  }

  get lineCount(): number {
    return this.lines.size;
  }

  get completedCount(): number {
    return this.getLines().filter(
      (l) => l.status === 'Completed' || l.status === 'Corrected',
    ).length;
  }

  /**
   * 只在用户显式开新会话时调用。平时不提供逐条删除——
   * 已完成字幕不许突然消失（规格第六部分显示规则 6）。
   */
  reset(): void {
    this.lines.clear();
    this.pauseBuffer = [];
    this.maxSequenceSeen = -1;
    this.paused = false;
    this.listening = { listening: false, speakerId: null, speakerLabel: null };
    this.stats = {
      eventsReceived: 0,
      applied: 0,
      duplicatesDropped: 0,
      staleDropped: 0,
      partialAfterFinalDropped: 0,
      outOfOrderArrivals: 0,
      correctionsApplied: 0,
      linesCompleted: 0,
      bufferedWhilePaused: 0,
    };
  }
}

export interface SessionRecord {
sessionId: string;
kind: SessionKind;
mode: ConversationMode;
sourceLanguage: string;
targetLanguage: string;
startedAt: number;
endedAt: number;
durationMs: number;
segmentCount: number;
correctedCount: number;
speakers: string[];
stats: TimelineStats;
lines: SubtitleLine[];
}

/**
* 一次直播会话：时间线 + 模式 + 语言对 + 暂停/恢复 + 双语记录导出。
* AUTO：按每条事件的 sourceLanguage 自动判断讲话者语言（信任上游
* 检测结果，本模块不另做语言检测）；FIXED：双方语言由用户指定，
* 上游事件缺语言字段时用指定语言补位；FACE_TO_FACE：双方各看自己
* 语言，见 getViewForSide。
*/
export class LiveSession {
readonly timeline = new SubtitleTimeline();
readonly sessionId: string;
readonly kind: SessionKind;
readonly mode: ConversationMode;
readonly myLanguage: string;
readonly otherLanguage: string;
readonly startedAt: number;
private endedAt: number | null = null;
private lastRecord: SessionRecord | null = null;
private speakerSides = new Map<string, SpeakerSide>();
private detectedLanguages = new Set<string>();

constructor(opts: {
sessionId: string;
kind: SessionKind;
mode: ConversationMode;
myLanguage: string;
otherLanguage: string;
}) {
this.sessionId = opts.sessionId;
this.kind = opts.kind;
this.mode = opts.mode;
this.myLanguage = opts.myLanguage;
this.otherLanguage = opts.otherLanguage;
this.startedAt = Date.now();
}

/** 把上游事件喂给时间线；FIXED 模式下补齐缺失的语言字段。 */
ingest(ev: SubtitleInputEvent): ApplyResult {
const filled: SubtitleInputEvent = {...ev};
if (this.mode === 'FIXED') {
if (!filled.sourceLanguage) filled.sourceLanguage = this.myLanguage;
if (!filled.targetLanguage) filled.targetLanguage = this.otherLanguage;
}
if (filled.sourceLanguage) this.detectedLanguages.add(filled.sourceLanguage);
if (filled.speakerId &&!this.speakerSides.has(filled.speakerId)) {
// 先出现的说话人坐 A 侧，后出现的坐 B 侧；用户可在界面上手改。
this.speakerSides.set(filled.speakerId, this.speakerSides.size === 0? 'A': 'B');
}
return this.timeline.applyEvent(filled);
}

setSpeakerSide(speakerId: string, side: SpeakerSide): void {
this.speakerSides.set(speakerId, side);
}

getSpeakerSide(speakerId: string): SpeakerSide | null {
return this.speakerSides.get(speakerId)?? null;
}

get detectedLanguageList(): string[] {
return [...this.detectedLanguages];
}

pause(): void {
this.timeline.pause();
}

resume(): { applied: number; dropped: number} {
return this.timeline.resume();
}

end(): SessionRecord {
this.endedAt = Date.now();
this.timeline.setListening(false);
const lines = this.timeline.getLines();
this.lastRecord = {
sessionId: this.sessionId,
kind: this.kind,
mode: this.mode,
sourceLanguage: this.myLanguage,
targetLanguage: this.otherLanguage,
startedAt: this.startedAt,
endedAt: this.endedAt,
durationMs: this.endedAt - this.startedAt,
segmentCount: lines.length,
correctedCount: lines.reduce((s, l) => s + l.correctedCount, 0),
speakers: [...new Set(lines.map((l) => l.speakerLabel).filter(Boolean))],
stats: this.timeline.getStats(),
lines,
};
return this.lastRecord;
}

/**
* FACE_TO_FACE 视图模型：每一方看到的都是“自己的语言在上（大）、
* 对方原话在下（小）”。A 侧看 B 说话时，大字是译文（A 的语言）；
* 看自己说话时，大字是自己的原话。
*/
getViewForSide(side: SpeakerSide): Array<{
line: SubtitleLine;
primaryText: string;
primaryLang: string;
primaryRtl: boolean;
secondaryText: string;
secondaryLang: string;
secondaryRtl: boolean;
isOwnSpeech: boolean;
}> {
return this.timeline.getLines().map((line) => {
const lineSide = line.speakerId? this.speakerSides.get(line.speakerId): undefined;
const isOwnSpeech = lineSide === side;
// 对方说话：主显示译文（我的语言）；自己说话：主显示原话。
const primaryText = isOwnSpeech? line.sourceText: line.targetText || line.sourceText;
const primaryLang = isOwnSpeech
? line.sourceLanguage || this.myLanguage
: line.targetLanguage || this.otherLanguage;
const secondaryText = isOwnSpeech? line.targetText: line.sourceText;
const secondaryLang = isOwnSpeech
? line.targetLanguage || this.otherLanguage
: line.sourceLanguage || this.myLanguage;
return {
line,
primaryText,
primaryLang,
primaryRtl: isRtl(primaryLang),
secondaryText,
secondaryLang,
secondaryRtl: isRtl(secondaryLang),
isOwnSpeech,
};
});
}

/** 双语记录：纯文本（可复制 / 导出.txt）。 */
exportTranscriptText(): string {
const lines = this.timeline.getLines();
const head = [
`ONE 实时翻译记录`,
`会话 ${this.sessionId} · ${this.kind === 'interpretation'? '同声传译': '双向对话'} · 模式 ${this.mode}`,
`语言 ${this.myLanguage} ↔ ${this.otherLanguage}`,
`开始 ${new Date(this.startedAt).toLocaleString('zh-CN')} · 共 ${lines.length} 句`,
``,
].join('\n');
const body = lines
.map((l, i) => {
const who = l.speakerLabel? ``: '';
const fix = l.correctedCount > 0? `（已更正 ${l.correctedCount} 次）`: '';
return `${i + 1}. ${who}${l.sourceText}${fix}\n → ${l.targetText}`;
})
.join('\n');
return head + body + '\n';
}

/** 双语记录：结构化 JSON（供 PDF 导出 / Boss 存档复用）。已结束返回
* 结束时那份记录（不再重打结束时间戳）；未结束返回当前快照。 */
exportTranscriptJson(): SessionRecord {
if (this.lastRecord) return this.lastRecord;
return {...this.snapshot(), lines: this.timeline.getLines()};
}

private snapshot(): Omit<SessionRecord, 'lines' | 'endedAt' | 'durationMs'> & {
endedAt: number;
durationMs: number;
} {
const now = Date.now();
const lines = this.timeline.getLines();
return {
sessionId: this.sessionId,
kind: this.kind,
mode: this.mode,
sourceLanguage: this.myLanguage,
targetLanguage: this.otherLanguage,
startedAt: this.startedAt,
endedAt: now,
durationMs: now - this.startedAt,
segmentCount: lines.length,
correctedCount: lines.reduce((s, l) => s + l.correctedCount, 0),
speakers: [...new Set(lines.map((l) => l.speakerLabel).filter(Boolean))],
stats: this.timeline.getStats(),
};
}
}
