// prefill Tasks service worker: makes the app installable and lets it open without a network.
// It only ever stores the app's own code (hashed /assets/*, icons) and the last app shell.
// Tasks are never cached here: they come from /api, encrypted, and this worker never touches /api.
// Anything that isn't the app is left to the network.
const VERSION = "v2";
const ASSETS = `prefill-tasks-assets-${VERSION}`;
const SHELL = `prefill-tasks-shell-${VERSION}`;
const SHELL_KEY = "/__app-shell";
const STATIC = ["/manifest.webmanifest", "/favicon.svg", "/icon-192.png", "/icon-512.png", "/icon-maskable-512.png", "/apple-touch-icon.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(ASSETS).then((c) => c.addAll(STATIC)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("prefill-tasks-") && k !== ASSETS && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/bugs/")) return;

  // Page loads: always ask the network (the server decides landing page or app), and keep the
  // latest app shell so the app still opens offline.
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            copy.text().then((html) => {
              if (html.includes('name="prefill-app"')) caches.open(SHELL).then((c) => c.put(SHELL_KEY, new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } })));
            });
          }
          return res;
        })
        .catch(() => caches.match(SHELL_KEY).then((r) => r || Response.error())),
    );
    return;
  }

  // Hashed build files never change: cache first. Icons and the manifest: cache, refresh behind.
  const hashed = url.pathname.startsWith("/assets/");
  if (!hashed && !STATIC.includes(url.pathname)) return;
  e.respondWith(
    caches.open(ASSETS).then(async (c) => {
      const hit = await c.match(req);
      const fresh = fetch(req).then((res) => {
        if (res.ok) c.put(req, res.clone());
        return res;
      });
      if (hit) {
        if (!hashed) e.waitUntil(fresh.catch(() => {}));
        return hit;
      }
      return fresh;
    }),
  );
});

// Reminders. The server sends an empty push at a reminder's time: it can't read which task it
// is, so neither can this worker. The app, once open, shows the task itself.
self.addEventListener("push", (e) => {
  e.waitUntil(
    self.registration.showNotification("prefill tasks", {
      body: "A task is due.",
      tag: "prefill-tasks-reminder",
      renotify: true,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { url: "/today" },
    }),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/today";
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (new URL(c.url).origin === location.origin && "focus" in c) {
          c.navigate(url).catch(() => {});
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
