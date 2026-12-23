/* Gym Log: versioned, atomic offline application shell. */
const CACHE_PREFIX = "gym-log-";
const SHELL_CACHE = "gym-log-v16";

// Core local assets precached on install
const SHELL = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./exercises.json",
  "./manifest.json",
  "./icon.svg",
  "./apple-touch-icon.png"
];

const SCOPE = new URL(self.registration.scope);
const SHELL_URLS = new Set(SHELL.map(path => new URL(path, SCOPE).href));

// Precache fresh copies of all local shell assets on install
self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then(cache =>
      cache.addAll(
        SHELL.map(path => new Request(new URL(path, SCOPE), { cache: "reload" }))
      )
    )
  );
});

// Remove older cache versions on activation
self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys =>
        Promise.all(
          keys
            .filter(key => key.startsWith(CACHE_PREFIX) && key !== SHELL_CACHE)
            .map(key => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

// Cache-first strategy for shell assets and Bootstrap CSS
async function cacheFirst(request, cacheKey) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const response = await fetch(request);
  if (response.ok) {
    try {
      await cache.put(cacheKey, response.clone());
    } catch (_) {
      // Return network response even if storage quota is full
    }
  }
  return response;
}

// Serve cached index.html for offline navigations
async function navigationResponse(request) {
  const cache = await caches.open(SHELL_CACHE);
  const app = await cache.match(new URL("./index.html", SCOPE).href);
  if (app) return app;

  try {
    return await fetch(request);
  } catch (_) {
    return new Response("Gym Log is unavailable offline. Open it once while connected.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8" }
    });
  }
}

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // Cache Bootstrap 5 CSS from jsDelivr for offline styling
  if (url.origin === "https://cdn.jsdelivr.net" && url.pathname.includes("bootstrap")) {
    event.respondWith(cacheFirst(request, request.url));
    return;
  }

  // Handle same-origin app scope requests
  if (url.origin === SCOPE.origin && url.pathname.startsWith(SCOPE.pathname)) {
    const canonical = new URL(url.href);
    canonical.search = "";
    canonical.hash = "";

    if (
      request.mode === "navigate" &&
      (canonical.href === SCOPE.href || canonical.href === new URL("./index.html", SCOPE).href)
    ) {
      event.respondWith(navigationResponse(request));
    } else if (SHELL_URLS.has(canonical.href)) {
      event.respondWith(cacheFirst(request, canonical.href));
    }
  }
});
