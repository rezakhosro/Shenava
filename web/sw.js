// Shenava offline shell (scope /shenava/). Pages: network first, cache as fallback. Static files: cache first.
// The model is cached by the page itself (cache "shenava-model"), never here.
const V = "shenava-shell-0.6";
const SHELL = ["./", "about.html", "app.css?v=0.3.0", "app.js?v=0.3.0", "worker.js", "tinyasr.wasm", "silero_vad.onnx",
  "fonts/Vazirmatn-var.woff2", "icon.svg", "icon-32.png", "fz-logo.svg", "fz-logotype.svg", "manifest.webmanifest"];
self.addEventListener("install", e => e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys()
  .then(ks => Promise.all(ks.filter(k => k.startsWith("shenava-shell-") && k !== V).map(k => caches.delete(k))))
  .then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== location.origin || !u.pathname.startsWith("/shenava/") || u.pathname.endsWith(".tzf")) return;
  if (r.mode === "navigate" || /\.webmanifest$/.test(u.pathname)) { // pages + manifest: always fresh when online
    e.respondWith(fetch(r).then(res => { if (res.ok) { const c = res.clone(); caches.open(V).then(x => x.put(r, c)); } return res; })
      .catch(() => caches.match(r).then(m => m || (r.mode === "navigate" ? caches.match("./") : Response.error()))));
    return;
  }
  e.respondWith(caches.match(r).then(m => m || fetch(r)));
});
