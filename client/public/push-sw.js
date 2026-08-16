/* CalSync browser-push receiver. This intentionally contains no credentials. */
self.addEventListener("push", (event) => {
  let payload = { title: "CalSync", body: "You have a schedule update.", url: "/" };
  try {
    payload = { ...payload, ...(event.data ? event.data.json() : {}) };
  } catch {
    payload.body = event.data ? event.data.text() : payload.body;
  }
  event.waitUntil(self.registration.showNotification(payload.title, {
    body: payload.body,
    icon: "/brand/calsync-logo.png",
    badge: "/brand/calsync-logo.png",
    data: { url: payload.url || "/" },
    tag: "calsync-booking-alert",
    renotify: true,
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(clients.openWindow(event.notification.data?.url || "/"));
});
