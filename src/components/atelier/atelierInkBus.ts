import { useSyncExternalStore } from 'react';

export type AtelierDockMode = 'ambient' | 'home' | 'ai' | 'translate';

export interface AtelierDockHandlers {
  /** Start capturing AI voice input (both hold-to-speak and click-to-record) */
  onAiVoiceStart?: () => void;
  /** Stop capturing AI voice input and send recognized text */
  onAiVoiceStop?: () => void;
  /** Cancel active AI voice capture without sending */
  onAiVoiceCancel?: () => void;
  /** Legacy aliases kept for compatibility */
  onAiVoiceDown?: () => void;
  onAiVoiceUp?: () => void;
  onAiTextSubmit?: (text: string) => void;
  onTrToggleStream?: () => void;
  onTrToggleMic?: () => void;
  onTrTextSubmit?: (text: string) => void;
  /** Home quick-action callbacks when the ink fish morphs into Home controls */
  onHomeQuickAsk?: (text: string) => void;
  onHomeOpenAi?: () => void;
  onHomeOpenTranslate?: () => void;
}

export interface AtelierInkSnapshot {
  dockMode: AtelierDockMode;
  suspended: boolean;
  isLive: boolean;
  awake: boolean;
  kbOpen: boolean;
  /** True while actively holding down the morphed AI voice pill */
  aiHolding: boolean;
  /** True while AI voice capture is active (holding or click-to-record toggled) */
  aiVoiceActive: boolean;
  /** True specifically when AI voice was toggled via short tap */
  aiVoiceToggled: boolean;
  trRunning: boolean;
  trMicActive: boolean;
  whisperText: string;
  pillLabelOverride: string;
  sidebarOffsetPx: number;
  bottomClearancePx: number;
  hasWokenOnce: boolean;
}

type FilamentRequest = {
  tx: number;
  ty: number;
  onArrive?: () => void;
  count?: number;
};

type RippleRequest = {
  x: number;
  y: number;
  maxR?: number;
};

class AtelierInkBus {
  private snap: AtelierInkSnapshot = {
    dockMode: 'ambient',
    suspended: false,
    isLive: false,
    awake: false,
    kbOpen: false,
    aiHolding: false,
    aiVoiceActive: false,
    aiVoiceToggled: false,
    trRunning: false,
    trMicActive: false,
    whisperText: '',
    pillLabelOverride: '',
    sidebarOffsetPx: 0,
    bottomClearancePx: 0,
    hasWokenOnce: false,
  };

  private handlers: AtelierDockHandlers = {};
  private listeners = new Set<() => void>();
  private filamentListeners = new Set<(req: FilamentRequest) => void>();
  private rippleListeners = new Set<(req: RippleRequest) => void>();
  private sleepTimer: number | null = null;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): AtelierInkSnapshot => this.snap;

  private emit() {
    this.snap = { ...this.snap };
    for (const l of this.listeners) l();
  }

  setState(patch: Partial<AtelierInkSnapshot>) {
    let changed = false;
    for (const key of Object.keys(patch) as Array<keyof AtelierInkSnapshot>) {
      const nextVal = key === 'pillLabelOverride' && patch[key] === undefined ? '' : patch[key];
      if (this.snap[key] !== nextVal) {
        (this.snap as any)[key] = nextVal;
        changed = true;
      }
    }
    if (changed) this.emit();
  }

  setDockMode(mode: AtelierDockMode) {
    if (this.snap.dockMode === mode) return;
    this.clearSleepTimer();
    // Default idle state: ONLY the ink fish swims peacefully; controls morph in on user touch/swipe
    this.setState({
      dockMode: mode,
      awake: false,
      kbOpen: false,
      whisperText: '',
      pillLabelOverride: '',
      aiHolding: false,
      aiVoiceActive: false,
      aiVoiceToggled: false,
    });
  }

  registerHandlers(next: Partial<AtelierDockHandlers>) {
    this.handlers = { ...this.handlers, ...next };
  }

  registerCallbacks(next: Partial<AtelierDockHandlers>): () => void {
    this.handlers = { ...this.handlers, ...next };
    return () => {
      for (const key of Object.keys(next) as Array<keyof AtelierDockHandlers>) {
        if (this.handlers[key] === next[key]) {
          delete this.handlers[key];
        }
      }
    };
  }

  getHandlers(): AtelierDockHandlers {
    return this.handlers;
  }

  clearSleepTimer() {
    if (this.sleepTimer !== null) {
      window.clearTimeout(this.sleepTimer);
      this.sleepTimer = null;
    }
  }

  wakeControls() {
    if (this.snap.dockMode === 'ambient' || this.snap.suspended) return;
    if (!this.snap.awake || !this.snap.hasWokenOnce) {
      this.setState({ awake: true, hasWokenOnce: true });
    }
    this.scheduleSleep();
  }

  scheduleSleep() {
    this.clearSleepTimer();
    // Never morph back into the fish while user is recording voice or typing in keyboard
    if (
      this.snap.aiHolding ||
      this.snap.aiVoiceActive ||
      this.snap.aiVoiceToggled ||
      this.snap.kbOpen
    ) {
      return;
    }
    if (typeof window === 'undefined') return;
    this.sleepTimer = window.setTimeout(() => {
      if (
        this.snap.aiHolding ||
        this.snap.aiVoiceActive ||
        this.snap.aiVoiceToggled ||
        this.snap.kbOpen
      ) {
        return;
      }
      this.sleepControls();
    }, 4800);
  }

  sleepControls() {
    this.clearSleepTimer();
    if (this.snap.awake) {
      this.setState({ awake: false });
    }
  }

  openKeyboard() {
    if (this.snap.dockMode === 'ambient') return;
    this.clearSleepTimer();
    this.setState({ awake: true, kbOpen: true, hasWokenOnce: true });
  }

  closeKeyboard() {
    this.setState({ kbOpen: false });
    this.scheduleSleep();
  }

  onFilament(fn: (req: FilamentRequest) => void) {
    this.filamentListeners.add(fn);
    return () => {
      this.filamentListeners.delete(fn);
    };
  }

  onRipple(fn: (req: RippleRequest) => void) {
    this.rippleListeners.add(fn);
    return () => {
      this.rippleListeners.delete(fn);
    };
  }

  launchInkFilaments(tx: number, ty: number, onArrive?: () => void, count = 2) {
    if (this.snap.suspended || this.filamentListeners.size === 0) {
      onArrive?.();
      return;
    }
    for (const fn of this.filamentListeners) {
      fn({ tx, ty, onArrive, count });
    }
  }

  /** Helper: launch ink filaments toward the center/leading edge of a DOM element */
  launchInkToElement(
    el: HTMLElement | null,
    onArriveOrCount?: (() => void) | number,
    count = 2
  ) {
    const onArrive = typeof onArriveOrCount === 'function' ? onArriveOrCount : undefined;
    const rawCount = typeof onArriveOrCount === 'number' ? onArriveOrCount : count;
    const resolvedCount = Math.min(Math.max(1, rawCount), 5);
    if (!el || this.snap.suspended) {
      onArrive?.();
      return;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) {
      onArrive?.();
      return;
    }
    const tx = rect.left + Math.min(rect.width * 0.5, 110);
    const ty = rect.top + rect.height * 0.5;
    this.launchInkFilaments(tx, ty, onArrive, resolvedCount);
  }

  spawnRipple(x: number, y: number, maxR = 64) {
    if (this.snap.suspended) return;
    for (const fn of this.rippleListeners) {
      fn({ x, y, maxR });
    }
  }
}

export const atelierInkBus = new AtelierInkBus();

export function useAtelierInkState(): AtelierInkSnapshot {
  return useSyncExternalStore(atelierInkBus.subscribe, atelierInkBus.getSnapshot, atelierInkBus.getSnapshot);
}
