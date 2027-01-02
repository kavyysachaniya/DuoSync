// DuoSync Progressive Web App Service Worker
const CACHE_NAME = 'duosync-pwa-v5';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.add('/').catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

// ── Push notifications ─────────────────────────────────────────────────────
// Only the app's own screens can be opened, whatever a message says.
function safePath(url) {
  if (typeof url !== 'string' || !url.startsWith('/')) return '/';
  if (url === '/') return '/';
  const patterns = [
    /^\/\?open=notifications(&(thread|notif)=[0-9a-f-]{36})?$/i,
    /^\/\?open=health(&(who=(self|partner)|cycle=1))*$/i,
    /^\/\?open=skin(&routine=(day|night))?$/i,
    /^\/\?open=dates(&sub=(memories|upcoming|ideas))?(&upcomingId=[0-9a-f-]{36})?(&check=[A-Za-z0-9_%-]{1,128})?$/i,
    /^\/\?open=(questions|us)(&(session=[0-9a-f-]{36}|tab=(overview|explore|history)))*$/i,
  ];
  return patterns.some((re) => re.test(url)) ? url : '/';
}

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = (event.data && event.data.json()) || {};
  } catch (e) {
    data = {}; // an unreadable message still shows something
  }
  const text = (value, fallback) => (typeof value === 'string' && value.trim() ? value.slice(0, 240) : fallback);
  const explicitEmptyBody = data.body === '';
  const options = {
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: typeof data.tag === 'string' ? data.tag : undefined,
    renotify: Boolean(data.renotify),
    timestamp: typeof data.timestamp === 'number' ? data.timestamp : Date.now(),
    vibrate: [120, 60, 120],
    data: { url: safePath(data.url) },
  };
  if (Array.isArray(data.actions) && data.actions.length > 0) {
    options.actions = data.actions.slice(0, 2).map((a) => ({
      action: String(a.action || 'open').slice(0, 32),
      title: String(a.title || 'Open').slice(0, 40),
    }));
  }
  if (!explicitEmptyBody) {
    options.body = text(data.body, 'You have a new notification.');
  }
  event.waitUntil(
    self.registration.showNotification(text(data.title, 'DuoSync'), options)
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = safePath(event.notification.data && event.notification.data.url);
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windows) => {
      const open = windows.find((w) => {
        try {
          return new URL(w.url).origin === self.location.origin;
        } catch {
          return false;
        }
      });
      if (!open) return self.clients.openWindow(url);
      await open.focus().catch(() => {});
      open.postMessage({ type: 'duosync:open', url });
    })
  );
});

// Handle browser-initiated push subscription rotation so closed-app delivery doesn't silently stop.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const oldKey = event.oldSubscription && event.oldSubscription.options && event.oldSubscription.options.applicationServerKey;
        if (!oldKey) return;
        const nextSub = await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: oldKey,
        });
        const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const w of windows) {
          w.postMessage({ type: 'duosync:push-rotated', subscription: nextSub.toJSON() });
        }
      } catch (e) {
        // Silent: next app open calls syncPush() to refresh with server.
      }
    })()
  );
});

function contentTypeOf(res) {
  try {
    return String(res?.headers?.get?.('content-type') || '').toLowerCase();
  } catch (e) {
    return '';
  }
}

function isHtmlResponse(res) {
  return contentTypeOf(res).includes('text/html');
}

function cacheResponse(request, res, cacheRootFallback) {
  if (!res || res.status !== 200 || res.type !== 'basic') return Promise.resolve();
  const copy = res.clone();
  const rootCopy = cacheRootFallback ? res.clone() : null;
  const reqToStore = isHtmlResponse(res) ? new URL('/', self.location.origin).href : request;
  return caches
    .open(CACHE_NAME)
    .then(async (cache) => {
      await cache.put(reqToStore, copy);
      if (rootCopy && reqToStore !== new URL('/', self.location.origin).href) {
        await cache.put(new URL('/', self.location.origin).href, rootCopy);
      }
    })
    .catch(() => {});
}

// Navigation: network-first (never cache broken error HTML or sensitive query tokens); hashed /assets/*: cache-first when valid non-HTML.
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  if (event.request.headers?.has?.('range')) return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  const isAsset = url.pathname.startsWith('/assets/');
  const isNav =
    event.request.mode === 'navigate' ||
    Boolean(event.request.headers?.get?.('accept')?.includes('text/html'));

  if (isAsset) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached && cached.status === 200 && !isHtmlResponse(cached)) return cached;
        return fetch(event.request)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200 && isHtmlResponse(networkResponse)) {
              return new Response('Chunk unavailable', { status: 404, headers: { 'Content-Type': 'text/plain' } });
            }
            event.waitUntil(cacheResponse(event.request, networkResponse, false));
            return networkResponse;
          })
          .catch(() => {
            if (cached && !isHtmlResponse(cached)) return cached;
            return new Response('Network error', { status: 408, headers: { 'Content-Type': 'text/plain' } });
          });
      })
    );
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((networkResponse) => {
        if (isNav) {
          if (isHtmlResponse(networkResponse)) {
            event.waitUntil(cacheResponse(event.request, networkResponse, url.pathname !== '/'));
          }
        } else if (url.pathname !== '/sw.js' && !isHtmlResponse(networkResponse)) {
          event.waitUntil(cacheResponse(event.request, networkResponse, false));
        }
        return networkResponse;
      })
      .catch(() => {
        return caches.match(event.request).then((cachedResponse) => {
          if (cachedResponse) return cachedResponse;
          if (isNav) {
            return caches.match(new URL('/', self.location.origin).href).then((root) => root || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } }));
          }
          return new Response('Network error', { status: 408, headers: { 'Content-Type': 'text/plain' } });
        });
      })
  );
});
