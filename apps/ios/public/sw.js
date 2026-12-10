/* global self */
/*
 * Ownership: Parley's push-only service worker (WEB12, owner decision O1). It shows a notification when the
 * server pushes one and opens the app when he taps it. That is all.
 *
 * Never added here, and a test (`pushWorker.test.ts`) fails if either appears: a handler for network requests, or any use of
 * the browser's response storage. The worker therefore cannot serve a stale build; the page always comes from the network.
 *
 * - The payload is what `buildPushPayload` sends: { title: "Parley", body, reason, roomId?, messageId?, itemId?, badge? }.
 *   Nothing in it is trusted (WEB12 review): a payload over 4 KB is not parsed; the title is always "Parley";
 *   the body loses control, invisible and direction-override characters and is cut on a whole character; an id is kept only if
 *   it is id-shaped (letters, digits, - and _), so the only URL a tap can open is this origin's "/" or "/#open=<id>".
 * - iOS withdraws push permission from a worker that receives a push and shows nothing, so every push shows a notification,
 *   even one it cannot read: `waitUntil` is called first, with the notification (and a bare "Parley" if that one is refused),
 *   and the badge and the message to open pages run after it and can never fail the event.
 * - `skipWaiting` and `clients.claim` make a new deploy's worker take over on the next open.
 */
var MAX_PAYLOAD_CHARS = 4096;
var ID_SHAPE = /^[A-Za-z0-9_-]{1,64}$/;
// C0 and C1 controls, zero-width and direction marks, line and paragraph separators, embeddings and overrides, isolates and
// invisible operators, and the byte-order mark.
// eslint-disable-next-line no-control-regex -- deliberately matches these
var UNSAFE_CHARS = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;
function noop() {}

self.addEventListener("install", function (event) {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", function (event) {
  event.waitUntil(self.clients.claim());
});

/** The payload as a plain object, or {} for anything else: no data, too big, not JSON, or JSON that is not an object. */
function readPayload(event) {
  try {
    if (!event.data) return {};
    var text = event.data.text();
    if (typeof text !== "string" || text.length > MAX_PAYLOAD_CHARS) return {};
    var p = JSON.parse(text);
    return p && typeof p === "object" && !Array.isArray(p) ? p : {};
  } catch {
    return {};
  }
}

/** One plain line: unsafe characters become spaces, runs of space collapse, cut to `max` without splitting a surrogate pair. */
function plainText(v, max) {
  if (typeof v !== "string") return "";
  var flat = v.slice(0, max * 4).replace(UNSAFE_CHARS, " ").replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  var cut = flat.slice(0, max);
  var last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

function idOf(v) {
  return typeof v === "string" && ID_SHAPE.test(v) ? v : "";
}

/** Runs `fn` so that neither a throw nor a rejection can escape. */
function attempt(fn) {
  try {
    return Promise.resolve(fn()).catch(noop);
  } catch {
    return Promise.resolve();
  }
}

function openPages() {
  var origin = self.location.origin;
  return self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (all) {
    return all.filter(function (c) {
      return typeof c.url === "string" && (c.url === origin || c.url.indexOf(origin + "/") === 0);
    });
  });
}

self.addEventListener("push", function (event) {
  var options = { body: "", icon: "/icon-192.png", data: {} };
  var badge = null;
  var reason = "";
  try {
    var payload = readPayload(event);
    var data = {};
    var roomId = idOf(payload.roomId);
    var messageId = idOf(payload.messageId);
    var itemId = idOf(payload.itemId);
    if (roomId) data.roomId = roomId;
    if (messageId) data.messageId = messageId;
    if (itemId) data.itemId = itemId;
    options = { body: plainText(payload.body, 240), icon: "/icon-192.png", data: data };
    if (itemId || messageId) options.tag = itemId || messageId;
    if (typeof payload.badge === "number" && isFinite(payload.badge) && payload.badge >= 0) badge = Math.min(Math.floor(payload.badge), 9999);
    reason = plainText(payload.reason, 20);
  } catch {
    // Shown as a bare "Parley" below.
  }

  // If the full notification is refused, show one with nothing but the title, so iOS always sees a notification.
  var shown = Promise.resolve()
    .then(function () {
      return self.registration.showNotification("Parley", options);
    })
    .catch(function () {
      return self.registration.showNotification("Parley", { body: "" });
    })
    .catch(noop);

  event.waitUntil(
    shown.then(function () {
      return Promise.all([
        // The count on the Home Screen icon, when the server sends one and the browser can draw it.
        attempt(function () {
          var nav = self.navigator;
          if (badge === null || !nav) return;
          if (badge > 0 && typeof nav.setAppBadge === "function") return nav.setAppBadge(badge);
          if (badge === 0 && typeof nav.clearAppBadge === "function") return nav.clearAppBadge();
        }),
        // An open page learns a push arrived (Settings, Alerts waits for the test alert this way).
        attempt(function () {
          return openPages().then(function (pages) {
            pages.forEach(function (c) {
              attempt(function () {
                c.postMessage({ type: "parley:push", reason: reason });
              });
            });
          });
        }),
      ]).then(noop, noop);
    }),
  );
});

self.addEventListener("notificationclick", function (event) {
  var n = event.notification;
  attempt(function () {
    n.close();
  });
  var data = n && n.data && typeof n.data === "object" ? n.data : {};
  var roomId = idOf(data.roomId);
  var messageId = idOf(data.messageId);
  var url = roomId ? "/#open=" + encodeURIComponent(roomId) : "/";
  event.waitUntil(
    openPages()
      .then(function (pages) {
        if (pages.length === 0) throw new Error("no open page");
        var page = pages[0];
        var msg = { type: "parley:open", roomId: roomId };
        if (messageId) msg.messageId = messageId;
        page.postMessage(msg);
        return page.focus();
      })
      .catch(function () {
        return self.clients.openWindow(url);
      })
      .catch(noop),
  );
});
