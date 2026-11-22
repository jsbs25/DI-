/**
 * Client-side Web Push + Service Worker Notification Manager
 * Enables real OS notifications for incoming calls & messages even when EARTH ONE
 * is minimized, backgrounded on the mobile home screen, or closed (PWA).
 */

export type PushPermissionState = NotificationPermission | 'unsupported';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isPushSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
}

export function isAppleMobileBrowserNotInstalled(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!isIOS) return false;
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    Boolean((navigator as any).standalone);
  return !isStandalone;
}

export function getNotificationPermissionState(): PushPermissionState {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

export async function updateAppBadge(count: number): Promise<void> {
  try {
    const nav = navigator as Navigator & {
      setAppBadge?: (contents?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    if (count > 0 && typeof nav.setAppBadge === 'function') {
      await nav.setAppBadge(count);
    } else if (count <= 0 && typeof nav.clearAppBadge === 'function') {
      await nav.clearAppBadge();
    }
  } catch {}
}

async function getReadyServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing) return existing;
    const ready = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 3500)),
    ]);
    return ready;
  } catch {
    return null;
  }
}

export async function syncPushSubscriptionToServer(forceSubscribe = false): Promise<{
  ok: boolean;
  subscribed: boolean;
  permission: PushPermissionState;
  error?: string;
}> {
  const permission = getNotificationPermissionState();
  if (permission === 'unsupported') {
    return { ok: false, subscribed: false, permission, error: '当前浏览器不支持系统推送通知。' };
  }
  if (permission !== 'granted') {
    return { ok: false, subscribed: false, permission };
  }

  try {
    const reg = await getReadyServiceWorker();
    if (!reg || !reg.pushManager) {
      return { ok: true, subscribed: false, permission, error: 'Service Worker 正在准备中，已启用浏览器桌面通知。' };
    }

    let sub = await reg.pushManager.getSubscription();
    if (!sub && forceSubscribe) {
      const keyRes = await fetch('/api/push/vapid-public-key', { credentials: 'include' });
      const keyJson = await keyRes.json().catch(() => ({}));
      const publicKey = typeof keyJson?.publicKey === 'string' ? keyJson.publicKey : '';
      if (!publicKey) {
        return { ok: false, subscribed: false, permission, error: '无法获取推送密钥。' };
      }
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }

    if (!sub) {
      return { ok: true, subscribed: false, permission };
    }

    const saveRes = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ subscription: sub.toJSON() }),
    });
    const saveJson = await saveRes.json().catch(() => ({}));
    return {
      ok: Boolean(saveRes.ok && saveJson?.success),
      subscribed: Boolean(saveRes.ok && saveJson?.success),
      permission,
      error: saveRes.ok ? undefined : saveJson?.error,
    };
  } catch (err: any) {
    return {
      ok: false,
      subscribed: false,
      permission,
      error: err?.message || '订阅后台推送失败。',
    };
  }
}

/**
 * Must be called directly from a user tap/click (iOS Safari PWA requirement).
 */
export async function enableBackgroundPushNotifications(): Promise<{
  ok: boolean;
  subscribed: boolean;
  permission: PushPermissionState;
  error?: string;
}> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    if (isAppleMobileBrowserNotInstalled()) {
      return {
        ok: false,
        subscribed: false,
        permission: 'unsupported',
        error: 'iPhone / iPad 请先点击 Safari 底部分享按钮 →「添加到主屏幕」，再从主屏幕图标打开即可开启后台来电与消息推送。',
      };
    }
    return { ok: false, subscribed: false, permission: 'unsupported', error: '当前设备暂不支持系统级通知。' };
  }

  let perm: NotificationPermission = Notification.permission;
  if (perm === 'default') {
    try {
      perm = await Notification.requestPermission();
    } catch {
      return { ok: false, subscribed: false, permission: Notification.permission, error: '通知权限请求被取消。' };
    }
  }

  if (perm !== 'granted') {
    return {
      ok: false,
      subscribed: false,
      permission: perm,
      error: '通知权限未开启，请在系统设置中允许 EARTH ONE 发送通知。',
    };
  }

  const synced = await syncPushSubscriptionToServer(true);
  if (synced.subscribed) {
    try {
      await fetch('/api/push/test', { method: 'POST', credentials: 'include' });
    } catch {}
  } else {
    void showBackgroundLocalNotification({
      title: 'EARTH ONE 后台通知已开启',
      body: '切到主屏幕或后台时，来电与新消息也会第一时间弹窗提醒。',
      tag: 'earthone-push-ready',
      url: '/?module=chat',
    });
  }
  return synced;
}

export async function showBackgroundLocalNotification(input: {
  title: string;
  body: string;
  tag?: string;
  url?: string;
  requireInteraction?: boolean;
  isCall?: boolean;
  conversationId?: string;
  callId?: string;
}): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  const options: NotificationOptions & { renotify?: boolean; vibrate?: number[] } = {
    body: input.body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: input.tag || 'earthone-alert',
    renotify: true,
    requireInteraction: Boolean(input.requireInteraction || input.isCall),
    data: {
      url: input.url || '/?module=chat',
      conversationId: input.conversationId || null,
      callId: input.callId || null,
      type: input.isCall ? 'call_invite' : 'message_new',
    },
  };

  try {
    const reg = await getReadyServiceWorker();
    if (reg && typeof reg.showNotification === 'function') {
      await reg.showNotification(input.title, options);
      return;
    }
  } catch {}

  try {
    const n = new Notification(input.title, options);
    n.onclick = () => {
      try {
        window.focus();
      } catch {}
      n.close();
      if (input.url) {
        window.dispatchEvent(
          new CustomEvent('earthone-open-notification', {
            detail: {
              url: input.url,
              conversationId: input.conversationId || null,
              callId: input.callId || null,
              type: input.isCall ? 'call_invite' : 'message_new',
            },
          })
        );
      }
    };
  } catch {}
}
