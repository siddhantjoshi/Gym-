/* Gym Log: versioned, atomic offline application shell. */
const CACHE_PREFIX = "gym-log-";
const SHELL_CACHE = "gym-log-v12";
const FONT_CACHE = "gym-log-fonts-v12";
const SHELL = ["./", "./index.html", "./app.js", "./exercises.json", "./manifest.json", "./icon.svg", "./apple-touch-icon.png"];
const SCOPE = new URL(self.registration.scope);
const SHELL_URLS = new Set(SHELL.map(path => new URL(path, SCOPE).href));

self.addEventListener("install", event => {
  // Reload assets at install so a new worker cannot precache an outdated HTTP response.
  event.waitUntil(caches.open(SHELL_CACHE).then(cache =>
    cache.addAll(SHELL.map(path => new Request(new URL(path, SCOPE), { cache: "reload" })))
  ));
  // Allow the existing worker to finish serving its currently open clients.
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== SHELL_CACHE && key !== FONT_CACHE)
      .map(key => caches.delete(key))
  )).then(() => self.clients.claim()));
});

async function shellResponse(request) {
  const cache = await caches.open(SHELL_CACHE);
  const url = new URL(request.url);
  url.search = "";
  url.hash = "";
  const key = url.href;
  const cached = await cache.match(key);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    try { await cache.put(key, response.clone()); } catch (_) { /* Still return the network response. */ }
  }
  return response;
}

async function navigationResponse(request) {
  const cache = await caches.open(SHELL_CACHE);
  // The app shell and application script are versioned together.
  const app = await cache.match(new URL("./index.html", SCOPE).href);
  if (app) return app;
  try { return await fetch(request); } catch (_) {
    return new Response("Gym Log is unavailable offline. Open it once while connected.", {
      status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" }
    });
  }
}

async function fontResponse(request) {
  const cache = await caches.open(FONT_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response.ok || response.type === "opaque") {
      try { await cache.put(request, response.clone()); } catch (_) { /* Font caching is optional. */ }
    }
    return response;
  } catch (_) { return Response.error(); }
}

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin === SCOPE.origin && url.pathname.startsWith(SCOPE.pathname)) {
    const canonical = new URL(url.href);
    canonical.search = "";
    canonical.hash = "";
    // HTML fallback is restricted to actual app navigations, not JS/JSON/image requests.
    if (request.mode === "navigate" && (canonical.href === SCOPE.href || canonical.href === new URL("./index.html", SCOPE).href)) {
      event.respondWith(navigationResponse(request));
    } else if (SHELL_URLS.has(canonical.href)) {
      event.respondWith(shellResponse(request));
    }
  } else if (url.origin === "https://fonts.googleapis.com" || url.origin === "https://fonts.gstatic.com") {
    event.respondWith(fontResponse(request));
  }
});
