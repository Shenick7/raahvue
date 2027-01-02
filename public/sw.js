const CACHE = "raahvue-__VERSION__";
const FILES = [/* shell */];

self.addEventListener("install", event => {
  self.skipWaiting();
  if (!FILES.length) return;
  event.waitUntil(caches.open(CACHE).then(cache =>
    cache.addAll(FILES.map(path => new Request(path, { cache: "reload" })))
  ));
});

self.addEventListener("activate", event => {
  if (!FILES.length) return;
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith("raahvue-") && name !== CACHE)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (!FILES.length || request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(async () => {
      const path = url.pathname;
      if (path === "/share" || path === "/share.html") {
        return (await caches.match("/share.html", { cacheName: CACHE }))
          || (await caches.match("/index.html", { cacheName: CACHE }))
          || Response.error();
      }
      return (await caches.match("/index.html", { cacheName: CACHE })) || Response.error();
    }));
  } else if (FILES.includes(url.pathname)) {
    // Match by path so module scripts with crossorigin still hit the
    // precache after an offline reload. Matching the full Request can
    // miss those CORS fetches even when the file is already stored.
    event.respondWith(
      caches.match(url.pathname, { cacheName: CACHE }).then(hit => hit || fetch(request)),
    );
  }
});
