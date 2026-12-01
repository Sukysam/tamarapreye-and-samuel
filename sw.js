/* Wedding site service worker — handles push notifications.
 * Push is opt-in. The Apps Script backend stores subscriptions and
 * sends push payloads when a new RSVP arrives. Requires VAPID keys
 * configured in the Apps Script project (see README).
 */
self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (e) { e.waitUntil(self.clients.claim()); });

self.addEventListener("push", function (event) {
  var data = {};
  try { data = event.data ? event.data.json() : {}; } catch (_) { /* non-JSON payload */ }
  var title = data.title || "Wedding RSVP";
  var options = {
    body: data.body || "A new RSVP has been submitted.",
    icon: data.icon || "favicon.svg",
    badge: data.badge || "favicon.svg",
    tag: data.tag || "rsvp-notification",
    renotify: true
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window" }).then(function (clientList) {
      for (var i = 0; i < clientList.length; i++) {
        if ("focus" in clientList[i]) return clientList[i].focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow("/");
    })
  );
});
