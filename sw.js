// Service worker: deja Jarvis funcionando sin internet (guarda sus propios archivos).
const V = 'jarvis-movil-v1';
const ARCHIVOS = ['./', './index.html', './app.js', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n !== V).map((n) => caches.delete(n)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;       // lo de Google/Gemini va directo a internet
  e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request).then((resp) => {
    const copia = resp.clone(); caches.open(V).then((c) => c.put(e.request, copia)); return resp;
  })).catch(() => caches.match('./index.html')));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((cs) => (cs.length ? cs[0].focus() : self.clients.openWindow('./'))));
});
