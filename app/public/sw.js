// Service worker: shows notifications (iPhone home-screen apps need this), receives push notifications when the
// app is closed, and lets the app open with no signal (driver offline mode).
// The page itself is always fetched fresh when there is signal, so a new deploy is picked up straight away; the
// saved copy is only used when the network fails. App files have their version in the name, so a saved copy of
// one never goes out of date.
const CACHE = 'tsn-app-v1';

// Saves the page and the app files it names.
async function saveShell(html) {
  const c = await caches.open(CACHE);
  const files = [...html.matchAll(/(?:src|href)="(\/_expo\/static\/[^"]+)"/g)].map((m) => m[1]);
  await Promise.all(files.map(async (f) => { if (!(await c.match(f))) { try { await c.add(f); } catch { /* next time */ } } }));
  // Old app files from earlier deploys are no longer needed.
  const keep = new Set(files.map((f) => new URL(f, self.location.origin).href));
  for (const req of await c.keys()) {
    if (req.url.includes('/_expo/static/js/') && !keep.has(req.url)) await c.delete(req);
  }
}

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil((async () => {
    try {
      const res = await fetch('/', { cache: 'no-store' });
      if (res.ok) {
        const html = await res.clone().text();
        await (await caches.open(CACHE)).put('/', res);
        await saveShell(html);
        await (await caches.open(CACHE)).addAll(['/manifest.webmanifest', '/icon-192.png', '/favicon.ico']).catch(() => {});
      }
    } catch { /* no signal while installing: saved on the next visit */ }
  })());
});
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   // Supabase, maps and the like go straight to the network

  // Opening the app: the network first, the saved page when there is no signal.
  if (req.mode === 'navigate') {
    if (/\.(html|pdf)$/.test(url.pathname) && url.pathname !== '/index.html') return;   // privacy, support pages
    e.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok) {
          const copy = res.clone();
          e.waitUntil((async () => { const html = await copy.clone().text(); await (await caches.open(CACHE)).put('/', copy); await saveShell(html); })().catch(() => {}));
        }
        return res;
      } catch {
        return (await caches.match('/')) || Response.error();
      }
    })());
    return;
  }

  // App files: the saved copy when there is one (their names change with every deploy).
  if (url.pathname.startsWith('/_expo/static/') || url.pathname.startsWith('/assets/')) {
    e.respondWith((async () => {
      const c = await caches.open(CACHE);
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) c.put(req, res.clone()).catch(() => {});
      return res;
    })());
    return;
  }
  // Icons and the app manifest: fresh when there is signal, the saved copy when not.
  if (/\.(png|ico|webmanifest)$/.test(url.pathname)) {
    e.respondWith(fetch(req).catch(async () => (await caches.match(req)) || Response.error()));
  }
});
