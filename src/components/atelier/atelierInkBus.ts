import { useSyncExternalStore } from 'react';

export type AtelierDockMode = 'ambient' | 'ai' | 'translate';

export interface AtelierDockHandlers {
  /** Start capturing AI voice input (both hold-to-speak and click-to-record) */
  onAiVoiceStart?: () => void;
  /** Stop capturing AI voice input and send recognized text */
  onAiVoiceStop?: () => void;
  /** Cancel active AI voice capture without sending */
  onAiVoiceCancel?: () => void;
  /** Legacy aliases kept for backwards safety */
  onAiVoiceDown?: () => void;
  onAiVoiceUp?: () => void;
  onAiTextSubmit?: (text: string) => void;
  onTrToggleStream?: () => void;
  onTrToggleMic?: () => void;
  onTrTextSubmit?: (text: string) => void;
}

export interface AtelierInkSnapshot {
  dockMode: AtelierDockMode;
  suspended: boolean;
  isLive: boolean;
  awake: boolean;
  kbOpen: boolean;
  /** True while the user is actively holding down the AI voice pill */
  aiHolding: boolean;
  /** True while AI voice capture is active (either holding OR click-to-record toggled) */
  aiVoiceActive: boolean;
  /** True specifically when AI voice was toggled via short click (hands-free until clicked again) */
  aiVoiceToggled: boolean;
  trRunning: boolean;
  trMicActive: boolean;
  whisperText: string;
  pillLabelOverride: string;
  sidebarOffsetPx: number;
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
    const patch: Partial<AtelierInkSnapshot> = {
      dockMode: mode,
      kbOpen: false,
      whisperText: '',
      pillLabelOverride: '',
      aiHolding: false,
      aiVoiceActive: false,
      aiVoiceToggled: false,
    };
    if (mode === 'ambient') {
      patch.awake = false;
      this.clearSleepTimer();
    } else {
      // In AI Center and Live Translate, wake controls immediately so users never struggle to find voice/start buttons
      patch.awake = true;
      patch.hasWokenOnce = true;
    }
    this.setState(patch);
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
    // Keep dock permanently awake in AI & Translate modes when user is recording, typing, or streaming
    if (
      this.snap.aiHolding ||
      this.snap.aiVoiceActive ||
      this.snap.aiVoiceToggled ||
      this.snap.kbOpen ||
      this.snap.trRunning ||
      this.snap.dockMode === 'ai' ||
      this.snap.dockMode === 'translate'
    ) {
      return;
    }
    if (typeof window === 'undefined') return;
    this.sleepTimer = window.setTimeout(() => {
      if (this.snap.aiHolding || this.snap.aiVoiceActive || this.snap.kbOpen) return;
      this.sleepControls();
    }, 5000);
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

  /** Launch subtle ink filaments toward the leading edge of a DOM element */
  launchInkToElement(
    el: HTMLElement | null,
    onArriveOrCount?: (() => void) | number,
    count = 2
  ) {
    const onArrive = typeof onArriveOrCount === 'function' ? onArriveOrCount : undefined;
    const rawCount = typeof onArriveOrCount === 'number' ? onArriveOrCount : count;
    const resolvedCount = Math.min(Math.max(1, rawCount), 4);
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
