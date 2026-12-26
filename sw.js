// Red primero (para recibir siempre la última versión) y copia local sin conexión.
const CACHE = 'nikron-1';
const CORE = ['./', 'css/app.css', 'manifest.json', 'icons/icon.svg', 'icons/apple-180.png', 'icons/icon-192.png',
  ...['app', 'params', 'filters', 'shaders', 'renderer', 'imaging', 'faces', 'camera', 'depth'].map((f) => `js/${f}.js`),
  ...['cafe', 'gata', 'despegue'].map((f) => `samples/${f}.jpg`)];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, copy))); }
    return r;
  }).catch(async () => (await caches.match(e.request, { ignoreSearch: true })) ?? Response.error()));
});
