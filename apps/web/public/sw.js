// Service worker: shows the alert notifications core pushes (Web Push), also when no dashboard page is open.
// Plain JS (copied as is into dist/). No fetch handler: nothing is cached, pages always come from core.
// Push payload (apps/core/src/push.ts): { title, body, tag, kind: 'fired' | 'resolved' | 'test', url }.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { m = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(m.title || 'PC Dashboard', {
    body: m.body || '',
    tag: m.tag || undefined,          // "back to normal" replaces its alert on the phone
    renotify: !!m.tag,
    requireInteraction: m.kind === 'fired',
    icon: '/icon-192.png',
    badge: '/badge-96.png',
    data: { url: m.url || '/alerts' },
  }));
});

// Tap = open the dashboard (an open window is reused).
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/alerts', self.location.origin).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (w.url.startsWith(self.location.origin)) {
        await w.focus();
        if (w.url !== url) await w.navigate(url).catch(() => {});
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});

// The browser replaced the subscription (keys rotated): subscribe again and tell core, which keeps the device name.
self.addEventListener('pushsubscriptionchange', (e) => {
  e.waitUntil((async () => {
    const key = e.oldSubscription?.options?.applicationServerKey
      ?? (await (await fetch('/api/push')).json().then((j) => Uint8Array.from(atob(j.publicKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))));
    const sub = e.newSubscription ?? await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    await fetch('/api/push/subscribe', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ subscription: sub.toJSON(), replaces: e.oldSubscription?.endpoint }),
    });
  })());
});
