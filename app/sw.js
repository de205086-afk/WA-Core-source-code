/* sw.js - WA Lite service worker: persistent notifications and (optional) Web Push.
   Follows kaios.dev "Push Notifications on KaiOS": showNotification() for persistent notifications,
   clients.openApp({msg}) on KaiOS 2.5, clients.openWindow()/focus()+postMessage() on KaiOS 3/4. */
"use strict";
self.addEventListener("install", function () { self.skipWaiting && self.skipWaiting(); });
self.addEventListener("activate", function (e) {
	if (self.clients && self.clients.claim) e.waitUntil(self.clients.claim());
	subscribeAlarm();
});

/* ---- KaiOS 3/4: closed-app wake-up with no server. The system delivers the "alarm" system message here;
   we schedule the next one, then start the app in the background (#bg) so it can connect to WhatsApp,
   collect new messages, notify, and close itself again. ---- */
var EVERY_MIN = 10;
function subscribeAlarm() {
	try { if (self.registration && self.registration.systemMessageManager) self.registration.systemMessageManager.subscribe("alarm").catch(function () {}); } catch (x) {}
}
function nextAlarm(minutes) {
	try {
		var am = self.navigator && self.navigator.b2g && self.navigator.b2g.alarmManager;
		if (!am) return Promise.resolve();
		return am.getAll().then(function (list) {
			(list || []).forEach(function (a) { if (a && a.data && a.data.wabridge) am.remove(a.id); });
			return am.add({ date: new Date(Date.now() + (minutes || EVERY_MIN) * 60e3), data: { wabridge: 1, every: minutes || EVERY_MIN }, ignoreTimezone: false });
		}).catch(function () {});
	} catch (x) { return Promise.resolve(); }
}
self.onsystemmessage = function (evt) {
	if (!evt || evt.name !== "alarm") return;
	var data = {}; try { data = evt.data.json() || {}; } catch (x) {}
	if (data && data.wabridge === undefined && data.data) data = data.data;
	var every = (data && data.every) || EVERY_MIN;
	/* 3.7: only wake (and only re-arm) if the user left "Check when closed" on - an old alarm left over from 3.6
	   must not keep opening the app */
	var work = wakeAllowed().then(function (yes) {
		if (!yes) return self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
			(list || []).forEach(function (c) { try { c.postMessage({ type: "alarm" }); } catch (x) {} });
		});
		return wakeAndCheck(every);
	});
	if (evt.waitUntil) evt.waitUntil(work);
};
function wakeAllowed() {
	try { return caches.open("wab-cfg").then(function (c) { return c.match("/wake"); }).then(function (r) { return r ? r.text() : "0"; }).then(function (t) { return t === "1"; }).catch(function () { return false; }); }
	catch (x) { return Promise.resolve(false); }
}
function wakeAndCheck(every) {
	return nextAlarm(every).then(function () {
		return self.clients.matchAll({ type: "window", includeUncontrolled: true });
	}).then(function (list) {
		if (list && list.length) { list.forEach(function (c) { try { c.postMessage({ type: "alarm" }); } catch (x) {} }); return; }
		/* 1.6: never open the app from here - on KaiOS 3/4 openWindow puts it on screen over whatever you are
		   doing. A running WA Core (hidden is fine) gets the alarm message above; a closed one waits for you. */
		return;
	});
}
subscribeAlarm();

/* A push from a sender you run (see README): payload {title, body, jid}. Encode with "aesgcm" for KaiOS. */
self.addEventListener("push", function (e) {
	var d = {};
	try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : "" }; }
	/* 1.6.2: an empty push (or {wake:1}) from your relay = "WhatsApp sent something, reconnect".
	   A running WA Core (hidden is fine) reconnects at once; a closed one gets a quiet note, never opened over you. */
	if (!d || d.wake || (!d.title && !d.body)) {
		e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
			if (list && list.length) { list.forEach(function (c) { try { c.postMessage({ type: "wake" }); } catch (x) {} }); return; }
			return self.registration.showNotification("WhatsApp", { body: "Something new arrived - open WA Core to get it", tag: "wac-wake", icon: "/icons/icon-112.png",
				data: { jid: "" }, mozbehavior: { showOnlyOnce: true } });
		}));
		return;
	}
	e.waitUntil(self.registration.showNotification(d.title || "New message", {
		body: d.body || "Open WA Lite to read it", tag: d.jid || "wabridge", icon: "/icons/icon-112.png",
		data: { jid: d.jid || "" }, mozbehavior: { vibrationPattern: [200, 100, 200], showOnlyOnce: true }
	}));
});

self.addEventListener("notificationclick", function (e) {
	var jid = (e.notification.data && e.notification.data.jid) || e.notification.tag || "";
	e.notification.close();
	e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
		if (list.length) {                                   /* app already open: bring it forward, open the chat */
			var c = list[0];
			try { c.postMessage({ type: "open_chat", jid: jid }); } catch (x) {}
			return c.focus ? c.focus() : null;
		}
		if (self.clients.openApp) return self.clients.openApp({ msg: jid });           /* KaiOS 2.5 */
		if (self.clients.openWindow) return self.clients.openWindow("/index.html#chat=" + encodeURIComponent(jid));  /* KaiOS 3/4 */
	}));
});
