const cacheName = "picker-v7-shell-1";
const shell = [
  "/",
  "/style.css",
  "/jszip.min.js",
  "/ui.mjs",
  "/model.mjs",
  "/media/names.json",
];
self.addEventListener("install", (e) =>
  e.waitUntil(caches.open(cacheName).then((c) => c.addAll(shell))),
);
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || e.request.method !== "GET") return;
  const media = /^\/media\/[pt]\d+\.jpg$/.test(u.pathname);
  if (!media && !shell.includes(u.pathname)) return;
  e.respondWith(
    (async () => {
      const c = await caches.open(cacheName);
      const hit = await c.match(e.request);
      if (media && hit) return hit;
      try {
        const res = await fetch(e.request);
        if (res.ok) c.put(e.request, res.clone()).catch(() => {});
        return res;
      } catch (err) {
        if (hit) return hit;
        throw err;
      }
    })(),
  );
});
