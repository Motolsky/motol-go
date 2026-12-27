/**
 * Motol Go — Offline-first PWA Service Worker (V0.6.2)
 * Pre-caches the 3D engine, Three.js, and Motol map data so the game stays
 * rock-solid even when signal drops in the Motol forests or around the ponds.
 */

const CACHE_NAME = "motol-go-v0.7.0";

const CORE_ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./assets/icons/icon.svg",
  "./assets/icons/icon-192.png",
  "./assets/icons/icon-512.png",
  "./assets/icons/apple-touch-icon.png",
  "./vendor/three.module.min.js",
  "./src/engine/iso-math.js",
  "./src/engine/textures3d.js",
  "./src/engine/world-props3d.js",
  "./src/engine/simulation.js",
  "./src/engine/renderer3d.js",
  "./src/engine/camera-controls.js",
  "./src/game/game.css",
  "./src/game/game.js",
  "./data/osm-map.json",
  "./data/building-overrides.json",
  "./data/story.json",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.includes("editor") ||
    url.pathname.includes("/api/")
  ) {
    return;
  }

  // Network-first for HTML & JSON data so new game updates & stories arrive immediately when online,
  // with instant fallback to cached copy when offline in the Motol forest.
  const isFreshData =
    req.mode === "navigate" ||
    url.pathname.endsWith(".html") ||
    url.pathname.endsWith(".json") ||
    url.pathname.endsWith(".webmanifest");

  if (isFreshData) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || caches.match("./index.html")))
    );
    return;
  }

  // Cache-first for static JS/CSS/icons/vendor assets
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      });
    })
  );
});
