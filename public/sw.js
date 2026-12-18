// Service worker: shows web push notifications for the family portal.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (_) { /* ignore */ }
  event.waitUntil(
    self.registration.showNotification(d.title || 'MADA Nursinghome', {
      body: d.body || 'มีบันทึกการดูแลใหม่',
      icon: d.icon || undefined,
      tag: 'mada-update',
      renotify: true,
      data: { url: d.url || self.registration.scope },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || self.registration.scope;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) if (c.url === url && 'focus' in c) return c.focus();
      return self.clients.openWindow(url);
    }),
  );
});
