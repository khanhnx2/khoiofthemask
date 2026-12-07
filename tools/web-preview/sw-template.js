// Service worker template. prepare-www.js fills in the version and asset list and writes www/sw.js.
// Every build gets a new version, so the browser sees a changed sw.js and installs it in the
// background. The new worker waits until the player taps "Cập nhật" in the page.
const VERSION = '__VERSION__';
const CACHE = `khoi-${VERSION}`;
const ASSETS = __ASSETS__;

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE).then((cache) => cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' })))),
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => k.startsWith('khoi-') && k !== CACHE).map((k) => caches.delete(k))))
            .then(() => self.clients.claim()),
    );
});

self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
    if (event.data && event.data.type === 'GET_VERSION') event.source.postMessage({ type: 'VERSION', version: VERSION });
});

// Family room notifications (chat, waiting room, race): the room server sends them while the
// game is closed or in the background. Tapping one opens the game in the family room.
self.addEventListener('push', (event) => {
    let note = {};
    try { note = event.data ? event.data.json() : {}; } catch (e) { /* keep the default text */ }
    event.waitUntil(self.registration.showNotification(note.title || 'Khôi & Nguyên', {
        body: note.body || '',
        tag: note.tag || 'family',
        renotify: true,
        icon: 'icons/icon-192.png',
        data: { url: new URL('./#family', self.registration.scope).href },
    }));
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const url = (event.notification.data && event.notification.data.url) || self.registration.scope;
    event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
        const open = list.find((c) => c.url.startsWith(self.registration.scope));
        return open ? open.focus() : self.clients.openWindow(url);
    }));
});

// Cache first: the game works offline, and stays on one consistent version until updated.
self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
    event.respondWith(
        caches.open(CACHE).then(async (cache) => {
            const hit = await cache.match(req.mode === 'navigate' ? './' : req, { ignoreSearch: true });
            return hit || fetch(req);
        }),
    );
});
