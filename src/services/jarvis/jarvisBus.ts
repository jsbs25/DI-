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
};

let state: JarvisBusState = { ...DEFAULT_STATE };
const listeners = new Set<() => void>();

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
