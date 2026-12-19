export type RtcTurnState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'interrupted';

export interface WordAlignment {
  word: string;
  startMs: number;
  endMs: number;
}

export interface AssistantSpeechTurn {
  utteranceId: string;
  fullText: string;
  startedAtMs: number;
  estimatedDurationMs: number;
  wordAlignments?: WordAlignment[];
}

export interface TruncatedHistoryRecord {
  utteranceId: string;
  originalText: string;
  truncatedText: string;
  spokenMs: number;
  interrupted: true;
  turnEpoch: number;
}

export type RtcControlEvent =
  | { type: 'turn.state'; state: RtcTurnState; turnEpoch: number; atMs: number }
  | { type: 'session.control'; action: 'barge_in_pause'; utteranceId: string; spokenMs: number; turnEpoch: number }
  | { type: 'session.control'; action: 'false_interruption_resume'; utteranceId: string; resumeFromMs: number; turnEpoch: number }
  | { type: 'session.control'; action: 'resume_prompt'; turnEpoch: number }
  | { type: 'history.truncated'; record: TruncatedHistoryRecord }
  | { type: 'turn.committed'; utteranceId: string; text: string; turnEpoch: number };

export interface TurnControllerConfig {
  aecWarmupMs?: number;
  cooldownMs?: number;
  falseInterruptionTimeoutMs?: number;
  vadTriggerThreshold?: number;
  minSpeechDurationMs?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  onEvent?: (event: RtcControlEvent) => void;
}

const BACKCHANNEL_REGEX =
  /^(嗯+|恩+|哦+|噢+|啊+|对+|对呀|对的|好的?|是的?|行|明白|知道了?|收到|uh-?huh|mm+-?hmm*|mhm|yeah|yep|ok(ay)?|right|sure|got it|نعم|ايوه|تمام|حسنا)[\s,.!?。，！？…]*$/i;

export function isShortBackchannel(transcript: string): boolean {
  const clean = String(transcript || '').trim();
  if (!clean) return true;
  if (clean.length <= 12 && BACKCHANNEL_REGEX.test(clean)) {
    return true;
  }
  return false;
}

/**
 * Truncates assistant utterance strictly at the spoken timestamp cursor (`spokenMs`),
 * preferring exact word-alignment boundaries when available and falling back to proportional character cut.
 */
export function truncateAssistantTextBySpokenMs(
  turn: AssistantSpeechTurn,
  spokenMs: number,
): string {
  const safeSpoken = Math.max(0, spokenMs);
  if (safeSpoken === 0) return '';

  if (turn.wordAlignments && turn.wordAlignments.length > 0) {
    const spokenWords = turn.wordAlignments.filter((w) => w.startMs < safeSpoken);
    if (spokenWords.length === 0) return '';
    return spokenWords.map((w) => w.word).join(' ').trim();
  }

  const totalDur = Math.max(1, turn.estimatedDurationMs);
  const ratio = Math.min(1, safeSpoken / totalDur);
  const cutChars = Math.max(1, Math.floor(turn.fullText.length * ratio));
  return turn.fullText.slice(0, cutChars).trim();
}

export class RtcTurnController {
  private state: RtcTurnState = 'idle';
  private turnEpoch = 0;
  private activeSpeech: AssistantSpeechTurn | null = null;
  private pausedSpokenMs = 0;
  private lastTransitionAtMs = -Infinity;
  private lastBargeInFinishedAtMs = -Infinity;
  private falseInterruptionTimer: unknown = null;
  private pendingTranscript = '';
  private disconnected = false;
  private readonly history: Array<{
    utteranceId: string;
    role: 'user' | 'assistant';
    text: string;
    interrupted: boolean;
    spokenMs: number;
    turnEpoch: number;
  }> = [];

  private readonly aecWarmupMs: number;
  private readonly cooldownMs: number;
  private readonly falseInterruptionTimeoutMs: number;
  private readonly vadTriggerThreshold: number;
  private readonly minSpeechDurationMs: number;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private readonly onEvent?: (event: RtcControlEvent) => void;

  constructor(config: TurnControllerConfig = {}) {
    this.aecWarmupMs = config.aecWarmupMs ?? 320;
    this.cooldownMs = config.cooldownMs ?? 450;
    this.falseInterruptionTimeoutMs = config.falseInterruptionTimeoutMs ?? 900;
    this.vadTriggerThreshold = config.vadTriggerThreshold ?? 0.35;
    this.minSpeechDurationMs = config.minSpeechDurationMs ?? 120;
    this.now = config.now ?? (() => Date.now());
    this.setTimer = config.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = config.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    this.onEvent = config.onEvent;
  }

  getState(): RtcTurnState {
    return this.state;
  }

  getTurnEpoch(): number {
    return this.turnEpoch;
  }

  isEpochCurrent(epoch: number): boolean {
    return epoch === this.turnEpoch;
  }

  getHistory() {
    return [...this.history];
  }

  private emit(event: RtcControlEvent): void {
    this.onEvent?.(event);
  }

  private setState(next: RtcTurnState): void {
    this.state = next;
    this.lastTransitionAtMs = this.now();
    this.emit({ type: 'turn.state', state: next, turnEpoch: this.turnEpoch, atMs: this.lastTransitionAtMs });
  }

  private clearFalseInterruptionTimer(): void {
    if (this.falseInterruptionTimer !== null) {
      this.clearTimer(this.falseInterruptionTimer);
      this.falseInterruptionTimer = null;
    }
  }

  startListening(): void {
    this.clearFalseInterruptionTimer();
    this.setState('listening');
  }

  beginThinking(epoch = this.turnEpoch): boolean {
    if (epoch !== this.turnEpoch) return false;
    this.setState('thinking');
    return true;
  }

  startAssistantSpeaking(
    utterance: Omit<AssistantSpeechTurn, 'startedAtMs'> & { startedAtMs?: number },
    epoch = this.turnEpoch,
  ): boolean {
    // Reject stale responses from superseded epochs (turn_epoch race protection)
    if (epoch !== this.turnEpoch || this.disconnected) {
      return false;
    }
    this.clearFalseInterruptionTimer();
    this.pausedSpokenMs = 0;
    this.pendingTranscript = '';
    this.activeSpeech = {
      ...utterance,
      startedAtMs: utterance.startedAtMs ?? this.now(),
    };
    this.setState('speaking');
    return true;
  }

  finishAssistantSpeaking(epoch = this.turnEpoch): boolean {
    if (epoch !== this.turnEpoch || !this.activeSpeech) return false;
    const finished = this.activeSpeech;
    const elapsedMs = Math.max(0, this.now() - finished.startedAtMs);
    this.history.push({
      utteranceId: finished.utteranceId,
      role: 'assistant',
      text: finished.fullText,
      interrupted: false,
      spokenMs: Math.min(finished.estimatedDurationMs, elapsedMs),
      turnEpoch: this.turnEpoch,
    });
    this.activeSpeech = null;
    this.pausedSpokenMs = 0;
    this.setState('listening');
    return true;
  }

  /**
   * Stage 1: VAD speech signal observed while assistant is speaking.
   * Applies AEC warmup filter, cooldown guard, and energy/duration threshold before pausing TTS.
   */
  onUserVadActivity(rmsLevel: number, speechDurationMs: number): { paused: boolean; reason: string } {
    if (this.disconnected) return { paused: false, reason: 'disconnected' };
    if (this.state !== 'speaking' || !this.activeSpeech) {
      return { paused: false, reason: 'not_speaking' };
    }

    const nowMs = this.now();
    const elapsedSinceSpeakStart = nowMs - this.activeSpeech.startedAtMs;

    // 1. AEC warmup filter: ignore residual speaker echo during opening window
    if (elapsedSinceSpeakStart < this.aecWarmupMs) {
      return { paused: false, reason: 'aec_warmup' };
    }

    // 2. Cooldown guard after recent false-interruption resume or previous barge-in
    if (nowMs - this.lastBargeInFinishedAtMs < this.cooldownMs) {
      return { paused: false, reason: 'cooldown' };
    }

    if (rmsLevel < this.vadTriggerThreshold || speechDurationMs < this.minSpeechDurationMs) {
      return { paused: false, reason: 'below_threshold' };
    }

    // Stage 1: Pause TTS and enter `interrupted` pending verification
    this.pausedSpokenMs = Math.max(0, elapsedSinceSpeakStart);
    this.pendingTranscript = '';
    this.setState('interrupted');
    this.emit({
      type: 'session.control',
      action: 'barge_in_pause',
      utteranceId: this.activeSpeech.utteranceId,
      spokenMs: this.pausedSpokenMs,
      turnEpoch: this.turnEpoch,
    });

    this.clearFalseInterruptionTimer();
    const pausedEpoch = this.turnEpoch;
    this.falseInterruptionTimer = this.setTimer(() => {
      if (this.state === 'interrupted' && this.turnEpoch === pausedEpoch && !this.pendingTranscript.trim()) {
        this.resumeFromFalseInterruption();
      }
    }, this.falseInterruptionTimeoutMs);

    return { paused: true, reason: 'barge_in_paused' };
  }

  onPartialTranscript(text: string): void {
    if (this.state === 'interrupted') {
      this.pendingTranscript = text;
    }
  }

  /**
   * Stage 2: Final transcript arrives while in `interrupted` or `listening` state.
   * - If it's a short backchannel while `interrupted` -> resume assistant TTS without truncating history!
   * - If it's substantive user speech while `interrupted` -> TRUE interruption: truncate history at `pausedSpokenMs`,
   *   mark `interrupted = true`, increment `turn_epoch`, and commit new user turn!
   */
  onFinalTranscript(utteranceId: string, text: string): {
    outcome: 'resumed_false_interruption' | 'true_interruption_committed' | 'user_turn_committed' | 'ignored_empty';
    turnEpoch: number;
    truncated?: TruncatedHistoryRecord;
  } {
    const clean = String(text || '').trim();
    if (!clean) {
      if (this.state === 'interrupted') {
        this.resumeFromFalseInterruption();
        return { outcome: 'resumed_false_interruption', turnEpoch: this.turnEpoch };
      }
      return { outcome: 'ignored_empty', turnEpoch: this.turnEpoch };
    }

    if (this.state === 'interrupted' && this.activeSpeech) {
      this.clearFalseInterruptionTimer();

      // Short backchannel -> false interruption, resume seamlessly without truncating history
      if (isShortBackchannel(clean)) {
        this.resumeFromFalseInterruption();
        return { outcome: 'resumed_false_interruption', turnEpoch: this.turnEpoch };
      }

      // Confirmed TRUE interruption: truncate assistant history by spoken_ms, mark interrupted=true, increment turn_epoch
      const interruptedTurn = this.activeSpeech;
      const truncatedText = truncateAssistantTextBySpokenMs(interruptedTurn, this.pausedSpokenMs);
      const record: TruncatedHistoryRecord = {
        utteranceId: interruptedTurn.utteranceId,
        originalText: interruptedTurn.fullText,
        truncatedText,
        spokenMs: this.pausedSpokenMs,
        interrupted: true,
        turnEpoch: this.turnEpoch,
      };

      this.history.push({
        utteranceId: interruptedTurn.utteranceId,
        role: 'assistant',
        text: truncatedText,
        interrupted: true,
        spokenMs: this.pausedSpokenMs,
        turnEpoch: this.turnEpoch,
      });
      this.emit({ type: 'history.truncated', record });

      // Advance epoch so any late chunks from the interrupted response are dropped
      this.turnEpoch += 1;
      this.activeSpeech = null;
      this.pausedSpokenMs = 0;
      this.pendingTranscript = '';
      this.lastBargeInFinishedAtMs = this.now();

      this.history.push({
        utteranceId,
        role: 'user',
        text: clean,
        interrupted: false,
        spokenMs: 0,
        turnEpoch: this.turnEpoch,
      });

      this.setState('thinking');
      this.emit({ type: 'turn.committed', utteranceId, text: clean, turnEpoch: this.turnEpoch });
      return { outcome: 'true_interruption_committed', turnEpoch: this.turnEpoch, truncated: record };
    }

    // Normal turn submission when idle/listening
    this.turnEpoch += 1;
    this.history.push({
      utteranceId,
      role: 'user',
      text: clean,
      interrupted: false,
      spokenMs: 0,
      turnEpoch: this.turnEpoch,
    });
    this.setState('thinking');
    this.emit({ type: 'turn.committed', utteranceId, text: clean, turnEpoch: this.turnEpoch });
    return { outcome: 'user_turn_committed', turnEpoch: this.turnEpoch };
  }

  private resumeFromFalseInterruption(): void {
    this.clearFalseInterruptionTimer();
    if (!this.activeSpeech) {
      this.setState('listening');
      return;
    }
    const resumeFromMs = this.pausedSpokenMs;
    // Shift startedAtMs forward so subsequent spokenMs calculations account for pause duration accurately
    this.activeSpeech.startedAtMs = this.now() - resumeFromMs;
    this.lastBargeInFinishedAtMs = this.now();
    this.pendingTranscript = '';
    this.setState('speaking');
    this.emit({
      type: 'session.control',
      action: 'false_interruption_resume',
      utteranceId: this.activeSpeech.utteranceId,
      resumeFromMs,
      turnEpoch: this.turnEpoch,
    });
  }

  handleDisconnect(): void {
    this.disconnected = true;
    this.clearFalseInterruptionTimer();
    if (this.activeSpeech) {
      const elapsed = Math.max(this.pausedSpokenMs, this.now() - this.activeSpeech.startedAtMs);
      this.pausedSpokenMs = elapsed;
    }
    this.setState('idle');
  }

  handleReconnect(): { turnEpoch: number; resumed: boolean } {
    this.disconnected = false;
    // Bump turn_epoch on reconnect to cleanly fence off any pre-disconnect stale RPCs
    this.turnEpoch += 1;
    this.activeSpeech = null;
    this.pausedSpokenMs = 0;
    this.pendingTranscript = '';
    this.setState('listening');
    this.emit({ type: 'session.control', action: 'resume_prompt', turnEpoch: this.turnEpoch });
    return { turnEpoch: this.turnEpoch, resumed: true };
  }
}
