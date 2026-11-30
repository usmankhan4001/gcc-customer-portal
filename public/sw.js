// Service worker. Rule: pages and API responses are never stored. They hold personal data and a phone can be shared.
const CACHE = 'gcc-static-v2';
const OFFLINE_URL = '/offline.html';
const PRECACHE = [OFFLINE_URL, '/manifest.json', '/icons/icon-192.png', '/icons/icon-72.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)));
  self.skipWaiting();
});

// Removes every other cache, including the v1 caches that held pages.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

// Only files that are the same for every visitor.
function isStaticAsset(url) {
  return (
    url.origin === self.location.origin &&
    (/^\/(_next\/static|icons|fonts)\//.test(url.pathname) || url.pathname === '/manifest.json')
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  // Pages come from the network every time; offline shows a page with nothing personal on it.
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match(OFFLINE_URL)));
    return;
  }

  // Everything that is not a static file (API calls, page data) is left to the browser.
  if (!isStaticAsset(new URL(request.url))) return;

  // shortcut: old build files stay cached until CACHE is renamed. Cap the entries if storage grows.
  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request).then(async (response) => {
          if (response.ok) await (await caches.open(CACHE)).put(request, response.clone());
          return response;
        })
    )
  );
});

self.addEventListener('push', (event) => {
  let data;
  try {
    data = event.data.json();
  } catch {
    return;
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'GCCStartup', {
      body: data.body || 'You have a new update from GCCStartup.',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-72.png',
      data: data.url || '/notifications',
      tag: data.tag || 'gccstartup-notification',
      renotify: true,
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // Only ever opens a page of this portal.
  let target = new URL(event.notification.data || '/notifications', self.location.origin);
  if (target.origin !== self.location.origin) target = new URL('/notifications', self.location.origin);

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
      const open = list.find((client) => new URL(client.url).origin === self.location.origin);
      if (open) {
        try {
          await open.focus();
          await open.navigate(target.href);
          return;
        } catch {
          // a window this worker does not control cannot be navigated
        }
      }
      await self.clients.openWindow(target.href);
    })
  );
});
