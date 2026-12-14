/* Wash Rate service worker: offline app shell + cached map tiles. Bump VERSION to force an update. */
var VERSION = "v2";
var SHELL = "washrate-shell-" + VERSION;
var RUNTIME = "washrate-runtime-" + VERSION;
var SHELL_URLS = [
  "./",
  "index.html",
  "manifest.json",
  "icon-192.png",
  "icon-512.png",
  "apple-touch-icon.png",
  "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.css",
  "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.js",
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js"
];
var MAX_RUNTIME_ENTRIES = 300;

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(SHELL).then(function (c) {
      return Promise.all(SHELL_URLS.map(function (u) {
        return c.add(u).catch(function () {}); // one failed asset should not block install
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) {
        return k !== SHELL && k !== RUNTIME;
      }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

function trim(cache) {
  return cache.keys().then(function (keys) {
    if (keys.length > MAX_RUNTIME_ENTRIES) {
      return cache.delete(keys[0]).then(function () { return trim(cache); });
    }
  });
}

function staleWhileRevalidate(req) {
  return caches.open(RUNTIME).then(function (cache) {
    return cache.match(req).then(function (hit) {
      var net = fetch(req).then(function (res) {
        if (res && res.ok) { // only good responses; never keep a blocked (403) tile
          cache.put(req, res.clone()).then(function () { trim(cache); });
        }
        return res;
      }).catch(function () { return hit; });
      return hit || net;
    });
  });
}

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);

  // Never cache database/auth calls: the app handles offline data itself.
  if (url.hostname.endsWith(".supabase.co") && !url.pathname.startsWith("/storage/")) return;

  // Page navigations: network first, fall back to cached shell when offline.
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(SHELL).then(function (c) { c.put("index.html", copy); });
        return res;
      }).catch(function () {
        return caches.match("index.html").then(function (r) { return r || caches.match("./"); });
      })
    );
    return;
  }

  // Map tiles and uploaded photos: show cached copy instantly, refresh in background.
  if (url.hostname.endsWith("tile.openstreetmap.org") || url.pathname.startsWith("/storage/")) {
    e.respondWith(staleWhileRevalidate(req));
    return;
  }

  // Everything else (shell files, Leaflet, Supabase JS): cache first.
  e.respondWith(
    caches.match(req).then(function (hit) {
      return hit || fetch(req).then(function (res) {
        if (res && res.ok && (url.origin === location.origin || url.hostname === "cdnjs.cloudflare.com" || url.hostname === "cdn.jsdelivr.net")) {
          var copy = res.clone();
          caches.open(SHELL).then(function (c) { c.put(req, copy); });
        }
        return res;
      });
    })
  );
});
