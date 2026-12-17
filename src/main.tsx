import {createRoot} from 'react-dom/client';
import '@fontsource/amiri/arabic-400.css';
import '@fontsource/amiri/arabic-700.css';
import '@fontsource/noto-naskh-arabic/arabic-400.css';
import '@fontsource/noto-naskh-arabic/arabic-500.css';
import '@fontsource/noto-naskh-arabic/arabic-600.css';
import '@fontsource/noto-naskh-arabic/arabic-700.css';
import '@fontsource/scheherazade-new/arabic-400.css';
import '@fontsource/scheherazade-new/arabic-700.css';
import { ErrorBoundary } from 'react-error-boundary';
import App from './App.tsx';
import ErrorFallback from './components/ErrorFallback.tsx';
import './index.css';
// ONE SWISS visual shell. Presentation only; protected modules retain their own implementation.
import './design-system/one-swiss/shell.css';
// Homepage-matched industrial visual layer; explicitly excludes interpreter, reader and pink theme.
import './design-system/one-swiss/industrial-site-skin.css';
import { getApiBase } from './apiBase.ts';
import { initNativeRuntime, isNativeApp } from './utils/nativeRuntime.ts';

if (!isNativeApp() && import.meta.env.VITE_PLATFORM !== 'android') {
  const registerPwa = () => import('virtual:pwa-register');
  void registerPwa()
    .then((mod: any) => {
      // Auto-reload once when a newly deployed Service Worker takes control so users always see fresh builds
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        let reloaded = false;
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (reloaded) return;
          const stamp = String(Date.now());
          try {
            const last = Number(window.sessionStorage.getItem('one_sw_reloaded_at') || '0');
            if (Date.now() - last < 15_000) return;
            window.sessionStorage.setItem('one_sw_reloaded_at', stamp);
          } catch {}
          reloaded = true;
          window.location.reload();
        });
      }
      const updateSW = mod?.registerSW?.({
        immediate: true,
        onNeedRefresh() {
          (window as any).__oneUpdateSW = updateSW;
          void updateSW?.(true);
        },
        onRegisteredSW(_swUrl: string, registration: ServiceWorkerRegistration | undefined) {
          if (!registration) return;
          void registration.update().catch(() => {});
          window.setInterval(() => { void registration.update().catch(() => {}); }, 45_000);
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') void registration.update().catch(() => {});
          });
        },
      });
    })
    .catch(() => {});
}

void initNativeRuntime();

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    (window as any).__oneDeferredInstallPrompt = e;
    window.dispatchEvent(new Event('one-pwa-prompt-ready'));
  });
  window.addEventListener('appinstalled', () => {
    (window as any).__oneDeferredInstallPrompt = null;
    window.dispatchEvent(new Event('one-pwa-installed'));
  });
}

const apiBase = getApiBase();
if (typeof window !== 'undefined' && typeof window.fetch === 'function' && !(window.fetch as any).__earthOneWrapped) {
  const origFetch = window.fetch.bind(window);
  const wrappedFetch: typeof window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    try {
      let nextInput: RequestInfo | URL = input;
      let isApi = false;
      if (typeof input === 'string') {
        if (input.startsWith('/api/')) {
          if (apiBase) input = apiBase + input;
          isApi = true;
        } else if (apiBase && input.startsWith(apiBase)) {
          isApi = true;
        }
        nextInput = input;
      } else if (input instanceof URL) {
        if (input.pathname.startsWith('/api/')) {
          if (apiBase) input = new URL(apiBase + input.pathname + input.search + input.hash);
          isApi = true;
        } else if (apiBase && input.origin + input.pathname.startsWith(apiBase)) {
          isApi = true;
        }
        nextInput = input;
      } else if (input instanceof Request) {
        const u = new URL(input.url);
        if (u.pathname.startsWith('/api/')) {
          const target = apiBase ? apiBase + u.pathname + u.search + u.hash : input.url;
          isApi = true;
          nextInput = new Request(target, input);
        } else if (apiBase && u.origin + u.pathname.startsWith(apiBase)) {
          isApi = true;
          nextInput = input;
        } else {
          nextInput = input;
        }
      }
      if (isApi) {
        const nextInit: RequestInit = { ...(init || {}) };
        if (!nextInit.credentials) nextInit.credentials = 'include';
        try {
          // 2026-12-13 游客临时档案：前端游客 ID 存 localStorage，随 /api/ 请求带上，
          // 服务端按此隔离游客书架/生词/录音（3 天清空）；登录后服务端忽略它。
          let guestId = window.localStorage.getItem('one_guest_id');
          if (!guestId) {
            guestId =
              typeof crypto !== 'undefined' && 'randomUUID' in crypto
                ? crypto.randomUUID()
                : `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
            window.localStorage.setItem('one_guest_id', guestId);
          }
          const guestHeaders = new Headers(nextInit.headers || (input instanceof Request ? input.headers : undefined));
          if (!guestHeaders.has('x-one-guest-id')) guestHeaders.set('x-one-guest-id', guestId);
          nextInit.headers = guestHeaders;
        } catch {}
        try {
          const storedToken = window.localStorage.getItem('earth_one_token');
          if (storedToken) {
            const headers = new Headers(nextInit.headers || (input instanceof Request ? input.headers : undefined));
            if (!headers.has('Authorization')) {
              headers.set('Authorization', `Bearer ${storedToken}`);
            }
            nextInit.headers = headers;
          }
        } catch {}
        return origFetch(nextInput as any, nextInit);
      }
    } catch {}
    return origFetch(input as any, init);
  };
  (wrappedFetch as any).__earthOneWrapped = true;

  try {
    Object.defineProperty(window, 'fetch', {
      value: wrappedFetch,
      writable: true,
      configurable: true,
    });
  } catch {
    // Some browsers or sandboxed iframes mark window.fetch as non-configurable
  }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const allowsPinchTarget = (el: EventTarget | null) =>
    el instanceof HTMLElement &&
    (el.tagName === 'CANVAS' || Boolean(el.closest('[data-pinch-zoom-allowed="true"]')));
  document.addEventListener(
    'gesturestart',
    (e) => {
      if (!allowsPinchTarget(e.target)) e.preventDefault();
    },
    { passive: false }
  );
  document.addEventListener(
    'gesturechange',
    (e) => {
      if (!allowsPinchTarget(e.target)) e.preventDefault();
    },
    { passive: false }
  );
  document.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches.length > 1 && !allowsPinchTarget(e.target)) {
        e.preventDefault();
      }
    },
    { passive: false }
  );
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary FallbackComponent={ErrorFallback} onError={(err) => console.error('[ONE] page error', err)}>
    <App />
  </ErrorBoundary>,
);
