/*
 * Service worker of the installed app. It keeps the app shell available offline and loads
 * hashed bundles from cache. It never caches API calls or documents: those stay on the server.
 */
const VERSION = 'v1';
const SHELL = `shell-${VERSION}`;
const ASSETS = `assets-${VERSION}`;
const BASE = new URL('./', self.registration.scope).pathname;
const SHELL_FILES = ['', 'favicon.svg', 'manifest.webmanifest', 'icons/icon-192.png'].map((f) => BASE + f);
const MAX_ASSETS = 80;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== ASSETS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function trim(cache) {
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_ASSETS)).map((k) => cache.delete(k)));
}

/** Pages: always try the network so a new version shows at once; fall back to the cached shell. */
async function page(request) {
  const cache = await caches.open(SHELL);
  try {
    const res = await fetch(request);
    if (res.ok && (res.headers.get('Content-Type') || '').includes('text/html')) await cache.put(BASE, res.clone());
    return res;
  } catch {
    return (await cache.match(BASE)) || Response.error();
  }
}

/** Hashed bundles never change: cache first. */
async function asset(request) {
  const cache = await caches.open(ASSETS);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) {
    await cache.put(request, res.clone());
    trim(cache);
  }
  return res;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // API, Blob storage, Entra: never touched
  if (request.mode === 'navigate') event.respondWith(page(request));
  else if (url.pathname.startsWith(`${BASE}assets/`)) event.respondWith(asset(request));
  else if (SHELL_FILES.includes(url.pathname) || url.pathname.startsWith(`${BASE}icons/`))
    event.respondWith(caches.match(request).then((hit) => hit || fetch(request)));
});
