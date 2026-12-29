/* Nur Programmdateien im Offline-Speicher, nie Daten. Netz zuerst, damit Updates ankommen. */
const NAME = 'vorstart-13';
const FILES = ['./', 'index.html', 'core.js', 'body.js', 'garmin.js', 'fit.js', 'lex.js', 'store.js', 'app.js', 'manifest.webmanifest', 'fonts/hanken-grotesk.woff2', 'fonts/jetbrains-mono.woff2', 'vendor/fflate.js', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(NAME).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('vorstart-') && x !== NAME).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); e.waitUntil(caches.open(NAME).then(x => x.put(e.request, c))); } return r; }).catch(async () => await caches.match(e.request, { ignoreSearch: true }) || (e.request.mode === 'navigate' ? caches.match('index.html') : Response.error())));
});
