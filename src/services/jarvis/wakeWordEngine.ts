/**
 * ONE 独一 · Always-On Local Browser Wake Word Engine (0 server cost)
 *
 * Continuously listens locally for wake phrases:
 *   "独一" / "你好独一" / "小独" / "ONE" / "Hey ONE" / "贾维斯" / "Jarvis"
 * plus common ASR homophones ("读一", "都一", "杜一", "加维斯", "假维斯").
 *
 * Smart one-breath command extraction:
 *   If the user says "独一，帮我画一幅水墨山水", this engine wakes ONE AND extracts
 *   "帮我画一幅水墨山水" as `trailingCommand` so it executes immediately in one fluid motion!
 */

export interface WakeDetectionPayload {
  wakePhrase: string;
  trailingCommand: string;
  rawTranscript: string;
}

export interface WakeWordController {
  start: () => boolean;
  stop: () => void;
  pause: () => void;
  resume: () => void;
  isSupported: () => boolean;
  isListening: () => boolean;
}

// Match wake words cleanly across Chinese & English ASR variants
const WAKE_PATTERNS: RegExp[] = [
  /(?:你好|嘿|嗨|喂)?\s*(独一|读一|都一|杜一|小独)/i,
  /(?:你好|嘿|嗨|hey|hi|ok)?\s*(贾维斯|加维斯|假维斯|jarvis)/i,
  /(?:hey|hi|ok|hello|你好|嘿)\s*(one|万)\b/i,
  /^\s*(one)\s*[，,。.!！?\s]+(.+)$/i,
];

export function detectWakeWordAndCommand(transcript: string): WakeDetectionPayload | null {
  const clean = String(transcript || '').trim();
  if (!clean || clean.length < 2) return null;

  for (const re of WAKE_PATTERNS) {
    const m = clean.match(re);
    if (!m || m.index === undefined) continue;
    const matchedEnd = m.index + m[0].length;
    const wakePhrase = m[1] || m[0];
    // Extract any command spoken right after the wake phrase in the same breath
    const after = clean
      .slice(matchedEnd)
      .replace(/^[\s,，。.:：!！?？、~～-]+/, '')
      .trim();
    return {
      wakePhrase: wakePhrase.trim(),
      trailingCommand: after.length >= 2 ? after : '',
      rawTranscript: clean,
    };
  }
  return null;
}

export function createBrowserWakeWordController(opts: {
  lang?: string;
  onWake: (payload: WakeDetectionPayload) => void;
  onStateChange?: (state: 'idle' | 'listening' | 'paused' | 'unsupported' | 'denied') => void;
  onHeardPreview?: (snippet: string) => void;
}): WakeWordController {
  const SpeechRecognitionCtor =
    typeof window !== 'undefined'
      ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
      : null;

  let recognition: any = null;
  let desiredActive = false;
  let paused = false;
  let running = false;
  let restartTimer: number | null = null;
  let lastTriggerAt = 0;

  const clearRestart = () => {
    if (restartTimer !== null) {
      window.clearTimeout(restartTimer);
      restartTimer = null;
    }
  };

  const stopInternal = () => {
    clearRestart();
    running = false;
    if (recognition) {
      try {
        recognition.onend = null;
        recognition.onerror = null;
        recognition.onresult = null;
        recognition.stop();
      } catch {}
      recognition = null;
    }
  };

  const startInternal = () => {
    if (!SpeechRecognitionCtor || !desiredActive || paused || running) return;
    clearRestart();
    try {
      const rec = new SpeechRecognitionCtor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 2;
      rec.lang = opts.lang && opts.lang.toLowerCase().startsWith('en') ? 'en-US' : 'zh-CN';

      rec.onstart = () => {
        running = true;
        opts.onStateChange?.('listening');
      };

      rec.onresult = (event: any) => {
        if (!desiredActive || paused) return;
        const now = Date.now();
        if (now - lastTriggerAt < 2400) return;

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          const isFinal = Boolean(result.isFinal);
          for (let altIdx = 0; altIdx < result.length; altIdx++) {
            const text = String(result[altIdx]?.transcript || '').trim();
            if (!text) continue;
            if (altIdx === 0) opts.onHeardPreview?.(text.slice(-36));

            const hit = detectWakeWordAndCommand(text);
            if (!hit) continue;

            // If user only said wake word, wake immediately on interim or final;
            // if user is mid-sentence after wake word, wait briefly for final or >=6 chars to capture full command
            if (!isFinal && hit.trailingCommand.length > 0 && hit.trailingCommand.length < 6) {
              continue;
            }

            lastTriggerAt = now;
            paused = true;
            stopInternal();
            opts.onStateChange?.('paused');
            opts.onWake(hit);
            return;
          }
        }
      };

      rec.onerror = (ev: any) => {
        const errCode = String(ev?.error || '');
        if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
          desiredActive = false;
          stopInternal();
          opts.onStateChange?.('denied');
          return;
        }
        // no-speech / aborted / network -> auto-restart cleanly
        running = false;
      };

      rec.onend = () => {
        running = false;
        if (desiredActive && !paused) {
          clearRestart();
          restartTimer = window.setTimeout(() => {
            startInternal();
          }, 320);
        }
      };

      recognition = rec;
      rec.start();
    } catch {
      running = false;
      if (desiredActive && !paused) {
        restartTimer = window.setTimeout(() => startInternal(), 1200);
      }
    }
  };

  return {
    isSupported: () => Boolean(SpeechRecognitionCtor),
    isListening: () => running && desiredActive && !paused,
    start: () => {
      if (!SpeechRecognitionCtor) {
        opts.onStateChange?.('unsupported');
        return false;
      }
      desiredActive = true;
      paused = false;
      startInternal();
      return true;
    },
    stop: () => {
      desiredActive = false;
      paused = false;
      stopInternal();
      opts.onStateChange?.('idle');
    },
    pause: () => {
      paused = true;
      stopInternal();
      if (desiredActive) opts.onStateChange?.('paused');
    },
    resume: () => {
      if (!desiredActive) return;
      paused = false;
      startInternal();
    },
  };
}
