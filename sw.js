const SHELL_CACHE = "gym-log-v20";
const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./manifest.json",
  "./exercises.json",
  "./vendor/bootstrap.min.css",
  "./js/utils.js",
  "./js/storage.js",
  "./js/catalogue.js",
  "./js/metrics.js",
  "./js/charts.js",
  "./js/export.js",
  "./js/app.js",
  "./icon-192.png",
  "./icon-512.png"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then(cache =>
      cache.addAll(
        SHELL_ASSETS.map(url => new Request(new URL(url, self.registration.scope).href, { cache: "reload" }))
      )
    )
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys =>
        Promise.all(
          keys
            .filter(key => key.startsWith("gym-log-") && key !== SHELL_CACHE)
            .map(key => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", event => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(() =>
        caches.open(SHELL_CACHE).then(cache => cache.match(new URL("./index.html", self.registration.scope).href))
      )
    );
    return;
  }

  const isLocalShell = SHELL_ASSETS.some(asset => new URL(asset, self.registration.scope).href === url.href);
  if (!isLocalShell) return;

  event.respondWith(
    caches.open(SHELL_CACHE).then(async cache => {
      const cached = await cache.match(request.url);
      if (cached) return cached;
      const response = await fetch(request);
      if (response && response.ok) cache.put(request.url, response.clone());
      return response;
    })
  );
});
