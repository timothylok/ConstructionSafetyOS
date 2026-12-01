// SiteOS service worker: keeps the evacuation roll call and live list usable offline.
// Network first for pages (so data is fresh), falling back to the last copy we saw.
// API calls are never cached here; the app stores its own data locally.
const CACHE = "siteos-v1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  const cacheable = url.pathname.startsWith("/_next/static/") || /\/(evacuation|kiosk)$/.test(url.pathname) || /^\/manage\/[^/]+\/sites\/[^/]+$/.test(url.pathname);
  if (!cacheable) return;
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || new Response("Offline and not cached yet", { status: 503 }))),
  );
});
