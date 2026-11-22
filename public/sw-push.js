/* EARTH ONE Background Web Push & Incoming Call / Message Notification Worker */

self.addEventListener('push', (event) => {
  let data = {
    type: 'notification',
    title: 'EARTH ONE',
    body: '您有一条新消息',
    url: '/?module=chat',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
  };

  try {
    if (event.data) {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        data = { ...data, ...parsed };
      }
    }
  } catch {
    try {
      const text = event.data ? event.data.text() : '';
      if (text) data.body = text;
    } catch {}
  }

  const isCall = data.type === 'call_invite';
  const tag =
    data.tag ||
    (isCall && data.callId
      ? `earthone-call-${data.callId}`
      : data.conversationId
        ? `earthone-conv-${data.conversationId}`
        : `earthone-${data.type || 'msg'}`);

  const targetUrl =
    data.url ||
    (isCall
      ? `/?module=chat${data.conversationId ? `&conv=${encodeURIComponent(data.conversationId)}` : ''}${data.callId ? `&callId=${encodeURIComponent(data.callId)}` : ''}&incomingCall=1`
      : data.conversationId
        ? `/?module=chat&conv=${encodeURIComponent(data.conversationId)}`
        : '/?module=chat');

  const options = {
    body: data.body,
    icon: data.icon || '/pwa-192x192.png',
    badge: data.badge || '/pwa-192x192.png',
    tag,
    renotify: true,
    requireInteraction: isCall || Boolean(data.requireInteraction),
    silent: false,
    vibrate: isCall ? [420, 180, 420, 180, 420, 180, 420] : [180, 90, 180],
    data: {
      url: targetUrl,
      type: data.type,
      conversationId: data.conversationId || null,
      callId: data.callId || null,
      callKind: data.callKind || null,
    },
    actions: isCall
      ? [
          { action: 'answer', title: '接听通话' },
          { action: 'dismiss', title: '稍后处理' },
        ]
      : [{ action: 'open', title: '查看消息' }],
  };

  event.waitUntil(
    (async () => {
      try {
        if (typeof data.unreadCount === 'number' && self.navigator && 'setAppBadge' in self.navigator) {
          if (data.unreadCount > 0) {
            await self.navigator.setAppBadge(data.unreadCount);
          } else if ('clearAppBadge' in self.navigator) {
            await self.navigator.clearAppBadge();
          }
        }
      } catch {}
      await self.registration.showNotification(data.title || 'EARTH ONE', options);
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  const notif = event.notification;
  const payload = (notif && notif.data) || {};
  notif.close();

  if (event.action === 'dismiss') {
    return;
  }

  const targetUrl = payload.url || '/?module=chat';

  event.waitUntil(
    (async () => {
      const allClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of allClients) {
        if (client.url && new URL(client.url).origin === self.location.origin) {
          try {
            await client.focus();
          } catch {}
          try {
            client.postMessage({
              type: 'EARTH_ONE_NOTIFICATION_CLICK',
              action: event.action || 'open',
              payload,
            });
          } catch {}
          return;
        }
      }
      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })()
  );
});
