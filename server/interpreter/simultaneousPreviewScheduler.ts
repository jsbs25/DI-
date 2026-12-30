/**
 * ONE INTERPRETER — True Simultaneous Translate-While-Speaking Scheduler
 *
 * Solves the classic "self-abort storm" bug in streaming simultaneous MT:
 *  - NEVER aborts an in-flight translation stream merely because the speaker spoke 1-2 more words.
 *  - Uses a Single-In-Flight + Trailing-Dirty-Queue state machine (inspired by SimulStreaming / DeepL Voice):
 *      1) Leading-edge fire: very first chunk of a turn fires after a snappy debounce (~60ms).
 *      2) In-flight protection: while a stream is actively generating tokens for `inFlightText`,
 *         new spoken words accumulate in `latestText` and set `dirty = true`, WITHOUT killing the
 *         active stream so translated words flow onto the user's screen immediately while speaking.
 *      3) Staleness escape hatch: only preempts an in-flight stream if it has stalled (>1600ms with
 *         zero tokens) OR fallen far behind (>=32 extra chars AND >=750ms elapsed after emitting).
 *      4) Seamless trailing catch-up: the instant an in-flight stream completes, if newer spoken
 *         words arrived (`latestText !== lastStartedText`), immediately launches the next pass
 *         anchored to `lastEmittedTranslation` for flicker-free monotonic prefix extension.
 */

export interface SimultaneousPreviewTaskContext {
  text: string;
  sourceLanguage: string;
  previousTranslation: string;
  generation: number;
  shouldAbort: () => boolean;
  onPartial: (translatedSoFar: string, latencyMs: number) => void;
}

export interface SimultaneousPreviewSchedulerOptions {
  /** Snappy leading debounce for the very first words of a turn (default: 60ms). */
  initialDebounceMs?: number;
  /** Minimum interval between starting consecutive translation passes (default: 260ms). */
  minIntervalMs?: number;
  /** Preempt an active stream only if no tokens arrived within this window (default: 1600ms). */
  stallTimeoutMs?: number;
  /** Preempt an active stream if speaker is >= N chars ahead AND stream already emitted & ran >= preemptElapsedMs. */
  preemptCharLag?: number;
  preemptElapsedMs?: number;
  /** Async executor that streams translation tokens and calls ctx.onPartial(). */
  execute: (ctx: SimultaneousPreviewTaskContext) => Promise<void>;
  /** Called whenever a valid partial translation should be forwarded to the client. */
  onEmit: (payload: {
    sourceText: string;
    sourceLanguage: string;
    translatedText: string;
    latencyMs: number;
  }) => void;
  /** Optional clock override for deterministic unit tests. */
  now?: () => number;
}

export class SimultaneousPreviewScheduler {
  private readonly initialDebounceMs: number;
  private readonly minIntervalMs: number;
  private readonly stallTimeoutMs: number;
  private readonly preemptCharLag: number;
  private readonly preemptElapsedMs: number;
  private readonly execute: SimultaneousPreviewSchedulerOptions['execute'];
  private readonly onEmit: SimultaneousPreviewSchedulerOptions['onEmit'];
  private readonly now: () => number;

  private generation = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inFlight = false;
  private inFlightGeneration = 0;
  private inFlightStartedAt = 0;
  private inFlightText = '';
  private inFlightEmittedAny = false;
  private inFlightPreempted = false;

  private latestText = '';
  private latestSourceLanguage = 'auto';
  private lastStartedText = '';
  private lastStartedAt = 0;
  private lastEmittedTranslation = '';
  private dirty = false;
  private disposed = false;

  constructor(opts: SimultaneousPreviewSchedulerOptions) {
    this.initialDebounceMs = Math.max(0, opts.initialDebounceMs ?? 60);
    this.minIntervalMs = Math.max(40, opts.minIntervalMs ?? 260);
    this.stallTimeoutMs = Math.max(400, opts.stallTimeoutMs ?? 1600);
    this.preemptCharLag = Math.max(12, opts.preemptCharLag ?? 32);
    this.preemptElapsedMs = Math.max(250, opts.preemptElapsedMs ?? 750);
    this.execute = opts.execute;
    this.onEmit = opts.onEmit;
    this.now = opts.now ?? (() => Date.now());
  }

  /**
   * Push the latest cumulative spoken hypothesis for the active turn.
   * Safe to call on every ASR / SpeechRecognition partial event (10-30x/sec).
   */
  public push(text: string, sourceLanguage = 'auto', urgent = false): void {
    if (this.disposed) return;
    const clean = String(text || '').trim().slice(0, 420);
    if (clean.length < 2) return;
    if (clean === this.latestText && sourceLanguage === this.latestSourceLanguage) {
      return;
    }
    // Guard against a lagging secondary ASR source stepping backward to an earlier shorter prefix
    if (
      this.latestText &&
      clean.length < this.latestText.length &&
      (this.latestText.startsWith(clean) || clean.length < this.latestText.length * 0.55)
    ) {
      return;
    }

    this.latestText = clean;
    this.latestSourceLanguage = sourceLanguage || this.latestSourceLanguage || 'auto';

    if (clean === this.lastStartedText) {
      this.dirty = false;
      return;
    }
    this.dirty = true;

    if (this.inFlight) {
      // Check staleness escape hatch ONLY when severely behind or completely stalled
      const elapsed = Math.max(0, this.now() - this.inFlightStartedAt);
      const charLag = clean.length - this.inFlightText.length;
      const isStalled = !this.inFlightEmittedAny && elapsed >= this.stallTimeoutMs;
      const isSeverelyBehind =
        this.inFlightEmittedAny &&
        charLag >= this.preemptCharLag &&
        elapsed >= this.preemptElapsedMs;

      if (isStalled || isSeverelyBehind) {
        this.inFlightPreempted = true;
        this.inFlight = false;
        this.scheduleNext(0);
      }
      // Otherwise let the active stream finish delivering words to the user!
      return;
    }

    const delayMs = urgent ? 0 : this.computeNextDelayMs();
    this.scheduleNext(delayMs);
  }

  /**
   * Invalidate the current turn (e.g., on turn finalize, cancel, or authoritative S2S takeover).
   */
  public reset(): void {
    this.generation += 1;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.inFlight = false;
    this.inFlightGeneration = 0;
    this.inFlightStartedAt = 0;
    this.inFlightText = '';
    this.inFlightEmittedAny = false;
    this.inFlightPreempted = false;
    this.latestText = '';
    this.latestSourceLanguage = 'auto';
    this.lastStartedText = '';
    this.lastStartedAt = 0;
    this.lastEmittedTranslation = '';
    this.dirty = false;
  }

  /**
   * Permanently dispose scheduler timers on socket/channel teardown.
   */
  public dispose(): void {
    this.disposed = true;
    this.reset();
  }

  public getLastEmittedTranslation(): string {
    return this.lastEmittedTranslation;
  }

  private computeNextDelayMs(): number {
    if (this.lastStartedAt <= 0) {
      return this.initialDebounceMs;
    }
    const elapsed = Math.max(0, this.now() - this.lastStartedAt);
    return Math.max(30, this.minIntervalMs - elapsed);
  }

  private scheduleNext(delayMs: number): void {
    if (this.disposed || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.launchIfDirty();
    }, delayMs);
  }

  private launchIfDirty(): void {
    if (this.disposed || this.inFlight) return;
    const textToTranslate = this.latestText.trim();
    if (!this.dirty || textToTranslate.length < 2 || textToTranslate === this.lastStartedText) {
      this.dirty = false;
      return;
    }

    const runGen = ++this.generation;
    const sourceLanguage = this.latestSourceLanguage || 'auto';
    const prevTranslation = this.lastEmittedTranslation;

    this.dirty = false;
    this.inFlight = true;
    this.inFlightGeneration = runGen;
    this.inFlightStartedAt = this.now();
    this.inFlightText = textToTranslate;
    this.inFlightEmittedAny = false;
    this.inFlightPreempted = false;
    this.lastStartedText = textToTranslate;
    this.lastStartedAt = this.inFlightStartedAt;

    const isStillValid = () =>
      !this.disposed &&
      runGen === this.inFlightGeneration &&
      !this.inFlightPreempted;

    void Promise.resolve()
      .then(() =>
        this.execute({
          text: textToTranslate,
          sourceLanguage,
          previousTranslation: prevTranslation,
          generation: runGen,
          shouldAbort: () => !isStillValid(),
          onPartial: (translatedSoFar, latencyMs) => {
            if (!isStillValid()) return;
            const cleanOut = String(translatedSoFar || '').trim();
            if (!cleanOut) return;
            this.inFlightEmittedAny = true;
            this.lastEmittedTranslation = cleanOut;
            // Always emit with the latest spoken source text so the subtitle row never visually steps backward
            const displaySource =
              this.latestText.length >= textToTranslate.length ? this.latestText : textToTranslate;
            this.onEmit({
              sourceText: displaySource,
              sourceLanguage: this.latestSourceLanguage || sourceLanguage,
              translatedText: cleanOut,
              latencyMs,
            });
          },
        }),
      )
      .catch(() => {
        // Non-fatal preview error; trailing updates can retry cleanly
      })
      .finally(() => {
        if (runGen === this.inFlightGeneration) {
          this.inFlight = false;
        }
        if (
          !this.disposed &&
          !this.inFlight &&
          this.dirty &&
          this.latestText.trim().length >= 2 &&
          this.latestText.trim() !== this.lastStartedText
        ) {
          this.scheduleNext(this.computeNextDelayMs());
        }
      });
  }
}
