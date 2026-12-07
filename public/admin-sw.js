/*
 * 93+ shop editor — alerts.
 *
 * Registered by the editor (scope /admin) when someone turns alerts on.
 * It only shows notifications and opens the editor when one is tapped; it
 * doesn't touch the shop's pages or cache anything.
 */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "93+", body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "93+", {
      body: data.body || "",
      icon: "/admin-icon-192.png",
      badge: "/admin-badge-96.png",
      tag: data.tag || undefined,
      renotify: Boolean(data.tag),
      data: { url: data.url || "/admin" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "/admin", self.location.origin);
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of open) {
        if (new URL(client.url).pathname.startsWith("/admin")) {
          client.postMessage({ open: url.hash });
          return client.focus();
        }
      }
      return self.clients.openWindow(url.href);
    })(),
  );
});
