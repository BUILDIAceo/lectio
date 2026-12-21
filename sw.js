// Scripture offline support. The app shell and Bible text are cached on first use, so the reader
// works without a connection. Overviews and the API always go to the network.
const CACHE = "scripture-v1";
const SHELL = ["/", "/index.html", "/bible.js", "/manifest.webmanifest", "/icon.svg", "/icon-dark.svg",
  "/icon-192.png", "/icon-512-square.png", "/apple-touch-icon.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  // Pages: fresh when online, last copy when offline.
  if (e.request.mode === "navigate") {
    e.respondWith(fetch(e.request)
      .then(r => { caches.open(CACHE).then(c => c.put("/index.html", r.clone())); return r; })
      .catch(() => caches.match("/index.html")));
    return;
  }
  // Everything else: use the cached copy, and store anything new we fetch.
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(r => {
    if (r.ok) caches.open(CACHE).then(c => c.put(e.request, r.clone()));
    return r;
  })));
});
