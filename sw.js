// AnyModel Chat service worker
// Cache-first app shell so the installed app opens instantly and offline.
// Cross-origin requests (AI provider APIs, the localhost ACP bridge) are
// never intercepted — they pass straight through to the network.

const CACHE_NAME = "anymodel-v1";
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(CACHE_NAME);
        // Cache files individually so one missing file cannot fail the rest.
        await Promise.all(
          APP_SHELL.map(async (url) => {
            try {
              await cache.add(url);
            } catch (err) {
              // Ignore: a failed precache must never break installation.
            }
          })
        );
      } catch (err) {
        // Ignore: the app still works online without a precache.
      }
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        );
      } catch (err) {
        // Ignore cleanup failures.
      }
      await self.clients.claim();
    })()
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;

  // Only handle same-origin GET requests. Everything else — provider API
  // calls, the localhost bridge, POSTs — passes straight through.
  if (request.method !== "GET") return;
  let url;
  try {
    url = new URL(request.url);
  } catch (err) {
    return;
  }
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    // Navigations: serve the cached shell first, refresh it in the
    // background, and fall back to the network when there is no cache.
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME).catch(() => null);
        const cached = cache ? await cache.match("./index.html").catch(() => null) : null;

        const networkPromise = fetch(request)
          .then(async (response) => {
            if (cache && response && response.ok) {
              try {
                await cache.put("./index.html", response.clone());
              } catch (err) {
                // Ignore: caching is best-effort only.
              }
            }
            return response;
          })
          .catch(() => null);

        if (cached) {
          // Return the cache now; the network refresh continues behind it.
          event.waitUntil(networkPromise.catch(() => {}));
          return cached;
        }
        const fresh = await networkPromise;
        if (fresh) return fresh;
        // Last resort: any cached copy of the root.
        if (cache) {
          const fallback = await cache.match("./").catch(() => null);
          if (fallback) return fallback;
        }
        return Response.error();
      })()
    );
    return;
  }

  // Other same-origin GETs (manifest, icons, static files):
  // cache-first, then network, caching successful responses.
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME).catch(() => null);
      if (cache) {
        const cached = await cache.match(request).catch(() => null);
        if (cached) return cached;
      }
      const response = await fetch(request);
      if (cache && response && response.ok) {
        try {
          await cache.put(request, response.clone());
        } catch (err) {
          // Ignore: caching is best-effort only.
        }
      }
      return response;
    })()
  );
});
