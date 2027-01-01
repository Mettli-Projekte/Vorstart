/* Nur Programmdateien im Offline-Speicher, nie Daten.
   Jede Version hat eigene Adressen (?v=…). So kann nie eine alte Datei mit einer neuen gemischt laufen, auch wenn der Browser noch etwas Altes gespeichert hat. */
const V = '21', NAME = 'vorstart-' + V;
const FILES = ['./', ...['fit', 'core', 'body', 'lex', 'uhr', 'garmin', 'store', 'app'].map(x => `${x}.js?v=${V}`), 'manifest.webmanifest', 'fonts/hanken-grotesk.woff2', 'fonts/jetbrains-mono.woff2', 'vendor/fflate.js', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(NAME).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('vorstart-') && x !== NAME).map(x => caches.delete(x)))).then(() => self.clients.claim())));
/* Startseite: Netz zuerst, damit Updates ankommen, aber höchstens 4 Sekunden warten. Alles andere: gespeicherte Fassung zuerst. */
const seite = async r => { const alt = await caches.match('./'), netz = fetch(r, { cache: 'no-cache' }); netz.catch(() => {}); if (!alt) return netz; try { const x = await Promise.race([netz, new Promise((_, no) => setTimeout(no, 4000))]); return x.ok ? x : alt; } catch (e) { return alt; } };
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (e.request.mode === 'navigate') return e.respondWith(seite(e.request.url));
  e.respondWith(caches.match(e.request).then(x => x || fetch(e.request)));
});
