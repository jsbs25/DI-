import { useSyncExternalStore } from 'react';

export type JarvisDaemonPhase =
  | 'off'
  | 'standby'
  | 'connecting'
  | 'listening'
  | 'executing'
  | 'speaking'
  | 'muted';

export interface JarvisBusState {
  active: boolean;
  wakeWordEnabled: boolean;
  phase: JarvisDaemonPhase;
  statusText: string;
  inputLevel: number;
  outputLevel: number;
  settingsOpen: boolean;
  ownerVerified: boolean;
  desktopEvents: JarvisDesktopEvent[];
}

export interface JarvisDesktopEvent {
  id: string;
  cursor: number;
  kind: string;
  source: string;
  occurredAt: string;
  title: string;
  summary: string;
  preview?: string;
  replyDraft?: string;
  replyMode?: 'review_before_send' | 'observe_only';
}

const DEFAULT_STATE: JarvisBusState = {
  active: false,
  wakeWordEnabled: true,
  phase: 'standby',
  statusText: '',
  inputLevel: 0,
  outputLevel: 0,
  settingsOpen: false,
  ownerVerified: false,
  desktopEvents: [],
};

let state: JarvisBusState = { ...DEFAULT_STATE };
const listeners = new Set<() => void>();
const desktopEventListeners = new Set<() => void>();

type JarvisBusAction =
  | { type: 'toggle' }
  | { type: 'enable'; initialCommand?: string }
  | { type: 'standby' }
  | { type: 'disable' }
  | { type: 'toggle_settings' }
  | { type: 'toggle_mute' };

const actionListeners = new Set<(action: JarvisBusAction) => void>();

function emit() {
  for (const fn of listeners) {
    try {
      fn();
    } catch {}
  }
}

export const jarvisBus = {
  getState: () => state,
  setState: (patch: Partial<JarvisBusState>) => {
    state = { ...state, ...patch };
    emit();
  },
  publishDesktopEvents: (events: JarvisDesktopEvent[]) => {
    if (!events.length) return;
    const known = new Set(state.desktopEvents.map((event) => event.id));
    const fresh = events.filter((event) => !known.has(event.id));
    if (!fresh.length) return;
    state = { ...state, desktopEvents: [...state.desktopEvents, ...fresh].slice(-8) };
    for (const fn of desktopEventListeners) {
      try { fn(); } catch {}
    }
  },
  subscribeDesktopEvents: (fn: () => void) => {
    desktopEventListeners.add(fn);
    return () => desktopEventListeners.delete(fn);
  },
  subscribe: (fn: () => void) => {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
  onAction: (fn: (action: JarvisBusAction) => void) => {
    actionListeners.add(fn);
    return () => {
      actionListeners.delete(fn);
    };
  },
  dispatch: (action: JarvisBusAction) => {
    for (const fn of actionListeners) {
      try {
        fn(action);
      } catch {}
    }
  },
};

export function useJarvisBusState(): JarvisBusState {
  return useSyncExternalStore(jarvisBus.subscribe, jarvisBus.getState, jarvisBus.getState);
}

export function useJarvisDesktopEvents(): JarvisDesktopEvent[] {
  const subscribe = jarvisBus.subscribeDesktopEvents;
  const getSnapshot = () => jarvisBus.getState().desktopEvents;
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
