// Scripture offline support. The app shell and Bible text are cached on first use, so the reader
// works without a connection. Overviews and the API always go to the network.
const CACHE = "scripture-v2";
const SHELL = ["/", "/index.html", "/bible.js", "/manifest.webmanifest", "/icon.svg", "/icon-dark.svg",
  "/icon-192.png", "/icon-512-square.png", "/apple-touch-icon.png",
  // Bundled Bibles: saved on install so they open offline without loading online first
  "/bible-akjv.js", "/bible-asv.js", "/bible-bbe.js", "/bible-bsb.js", "/bible-darby.js", "/bible-erv.js", "/bible-frebdm1744.js", "/bible-geneva1599.js", "/bible-gerelb1905.js", "/bible-gertafel.js", "/bible-kjvpce.js", "/bible-litv.js", "/bible-mkjv.js", "/bible-nheb.js", "/bible-rotherham.js", "/bible-sparv.js", "/bible-web.js", "/bible-webster.js", "/bible-ylt.js"];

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

// Tapping a prayer reminder opens Scripture (or brings it to the front).
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    const open = list.find(c => c.url.startsWith(self.location.origin));
    return open ? open.focus() : self.clients.openWindow("/");
  }));
});
