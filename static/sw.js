const CACHE = "machon-v14";
const PRECACHE = ["/static/app.css", "/static/app.js", "/static/auth.js", "/static/editing-marks.js", "/static/icon-192.png", "/static/icon-512.png",
  ...["DavidCLM-Medium", "DavidCLM-Bold", "LiberationSerif-Regular", "LiberationSerif-Bold", "LiberationSerif-Italic", "LiberationSerif-BoldItalic"].map((f) => `/static/fonts/${f}.woff2`)];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});
self.addEventListener("message", (e) => {
  const data = e.data;
  if (data?.type !== "CACHE_PAGE" || typeof data.url !== "string" || typeof data.html !== "string") return;
  const url = new URL(data.url);
  const match = url.pathname.match(/^\/d\/([A-Za-z0-9_-]+)(?:\/\d+)?$/);
  if (url.origin !== self.location.origin || !match) return;
  e.waitUntil(caches.open(CACHE).then((c) => c.put(
    `${url.origin}/d/${match[1]}`,
    new Response(data.html, { headers: { "Content-Type": "text/html; charset=utf-8" } })
  )));
});
self.addEventListener("fetch", (e) => {
  const r = e.request;
  if (r.headers.has("Authorization")) return;
  if (r.method !== "GET" || r.url.includes("/api/")) return;
  e.respondWith(
    fetch(r).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(r, copy)); }
      return res;
    }).catch(async () => {
      const cached = await caches.match(r);
      if (cached) return cached;
      const url = new URL(r.url);
      const match = url.origin === self.location.origin && url.pathname.match(/^\/d\/([A-Za-z0-9_-]+)\/\d+$/);
      if (match) return caches.match(`${url.origin}/d/${match[1]}`);
    })
  );
});
