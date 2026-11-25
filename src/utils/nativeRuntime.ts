import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { Keyboard } from '@capacitor/keyboard';
import { StatusBar, Style } from '@capacitor/status-bar';

let initialized = false;
let backButtonHandler: (() => boolean) | null = null;

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isAndroidApp(): boolean {
  try {
    return Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export async function initNativeRuntime(): Promise<void> {
  if (initialized || !isNativeApp()) return;
  initialized = true;

  try {
    await StatusBar.setOverlaysWebView({ overlay: true });
    await StatusBar.setStyle({ style: Style.Dark });
    await StatusBar.setBackgroundColor({ color: '#00000000' });
  } catch {}

  try {
    await Keyboard.setAccessoryBarVisible({ isVisible: true });
  } catch {}

  try {
    Keyboard.addListener('keyboardWillShow', (info) => {
      const h = Math.max(0, Math.round(info.keyboardHeight || 0));
      document.documentElement.style.setProperty('--one-keyboard-height', `${h}px`);
      document.body.classList.add('keyboard-open');
    });
    Keyboard.addListener('keyboardWillHide', () => {
      document.documentElement.style.setProperty('--one-keyboard-height', '0px');
      document.body.classList.remove('keyboard-open');
    });
  } catch {}

  try {
    CapacitorApp.addListener('backButton', () => {
      if (backButtonHandler) {
        const handled = backButtonHandler();
        if (handled) return;
      }
      // Default: let system handle (minimize on root) or exit
      try {
        CapacitorApp.minimizeApp();
      } catch {}
    });
  } catch {}

  // Prevent webview overscroll glow/bounce issues on Android
  document.documentElement.classList.add('native-app');
  if (isAndroidApp()) document.documentElement.classList.add('native-android');
}

export function setNativeBackButtonHandler(handler: (() => boolean) | null): void {
  backButtonHandler = handler;
}
