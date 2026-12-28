/* extras.js - WA Core 1.2: stickers (shown on every KaiOS version, animated too, recent-sticker picker),
   poll results, events with RSVP, scheduled messages, reminders, a to-do list and profile photos.
   Loaded after app.js and wraps its functions, so app.js itself stays as it was. ES5 only (KaiOS 2.5). */
(function () {
var W = window;

/* ================= small helpers ================= */
function b64bytes(b64) { var s = atob(b64), u = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
function bytesB64(u) { var s = "", n = 32768; for (var i = 0; i < u.length; i += n) s += String.fromCharCode.apply(null, u.subarray(i, i + n)); return btoa(s); }
function lsGet(k, d) { try { var v = JSON.parse(localStorage.getItem(k) || "null"); return v == null ? d : v; } catch (e) { return d; } }
function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
function two(n) { return ("0" + n).slice(-2); }
function fmtTime(ms) { var d = new Date(ms), now = new Date(), t = two(d.getHours()) + ":" + two(d.getMinutes());
	if (d.toDateString() === now.toDateString()) return "today " + t;
	var tm = new Date(now); tm.setDate(now.getDate() + 1); if (d.toDateString() === tm.toDateString()) return "tomorrow " + t;
	return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()] + " " + d.getDate() + "/" + (d.getMonth() + 1) + " " + t; }
function nameOf(j) { for (var i = 0; i < chats.length; i++) if (chats[i].jid === j) return chats[i].name || ("+" + j.split("@")[0]); return j ? "+" + String(j).split("@")[0] : ""; }
function engine() { return W.wasm_bindgen && W.wasm_bindgen.decodeWebp ? W.wasm_bindgen : null; }
var idb = null;
function db() {
	if (idb) return idb;
	idb = new Promise(function (ok, no) {
		var r = indexedDB.open("wacore-extras", 1);
		r.onupgradeneeded = function () { var d = r.result; d.createObjectStore("stickers"); d.createObjectStore("avatars"); };
		r.onsuccess = function () { ok(r.result); }; r.onerror = function () { no(r.error); };
	});
	return idb;
}
function dbGet(store, key) { return db().then(function (d) { return new Promise(function (ok) { var q = d.transaction(store).objectStore(store).get(key); q.onsuccess = function () { ok(q.result); }; q.onerror = function () { ok(null); }; }); }); }
function dbPut(store, key, val) { return db().then(function (d) { return new Promise(function (ok) { var t = d.transaction(store, "readwrite"); t.objectStore(store).put(val, key); t.oncomplete = function () { ok(); }; t.onerror = function () { ok(); }; }); }); }
function dbAll(store) { return db().then(function (d) { return new Promise(function (ok) { var out = [], q = d.transaction(store).objectStore(store).openCursor(); q.onsuccess = function () { var c = q.result; if (c) { out.push({ key: c.key, value: c.value }); c["continue"](); } else ok(out); }; q.onerror = function () { ok(out); }; }); }); }
function dbDel(store, key) { return db().then(function (d) { var t = d.transaction(store, "readwrite"); t.objectStore(store)["delete"](key); }); }

/* ================= time picker (scheduled messages, reminders, events) ================= */
function pickTime(title, done) {
	var at = function (min) { return function () { done(Date.now() + min * 60e3); }; };
	var clock = function (dayAdd, h, m) { return function () { var d = new Date(); d.setDate(d.getDate() + dayAdd); d.setHours(h, m || 0, 0, 0); if (d.getTime() < Date.now()) d.setDate(d.getDate() + 1); done(d.getTime()); }; };
	showMenu(title, [["In 30 minutes", at(30)], ["In 1 hour", at(60)], ["In 3 hours", at(180)], ["Tonight at 20:00", clock(0, 20)], ["Tomorrow at 09:00", clock(1, 9)],
		["Pick a date and time", function () {
			var d = new Date(Date.now() + 3600e3), def = d.getFullYear() + "-" + two(d.getMonth() + 1) + "-" + two(d.getDate()) + " " + two(d.getHours()) + ":00";
			var s = prompt("Date and time (YYYY-MM-DD HH:MM):", def); if (!s) return;
			var m = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})$/.exec(s.trim()); if (!m) return toast("Use the form 2026-12-31 18:30");
			var t = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime(); if (t < Date.now() - 60e3) return toast("That time has passed");
			done(t); }]]);
}

/* ================= planner: scheduled messages, reminders, to-dos ================= */
var PLAN = "wac-plan";   /* { sched: [{id, jid, text, at}], rem: [{id, jid, mid, text, at}], todo: [{id, text, jid, done}] } */
function plan() { var p = lsGet(PLAN, {}); p.sched = p.sched || []; p.rem = p.rem || []; p.todo = p.todo || []; return p; }
function savePlan(p) { lsSet(PLAN, p); scheduleAlarm(); }
function newId() { return Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36); }
function nextDue() { var p = plan(), t = 0; p.sched.concat(p.rem).forEach(function (x) { if (!t || x.at < t) t = x.at; }); return t; }


function scheduleMessage(jid) {
	var t = prompt("Message to send later:", (W.$ && $("mi") ? $("mi").value : "") || ""); if (!t || !t.trim()) return;
	pickTime("Send when?", function (at) {
		var p = plan(); p.sched.push({ id: newId(), jid: jid, text: t.trim(), at: at }); savePlan(p);
		if ($("mi") && $("mi").value.trim() === t.trim()) { $("mi").value = ""; drafts[jid] = ""; }
		toast("Will send " + fmtTime(at)); });
}
function remindMe(m) {
	pickTime("Remind me", function (at) {
		var p = plan(); p.rem.push({ id: newId(), jid: m.jid || current, mid: m.id || "", text: (preview(m) || "Message").slice(0, 140), at: at }); savePlan(p);
		toast("Reminder set for " + fmtTime(at)); });
}
function addTodo(text, jid) { var p = plan(); p.todo.unshift({ id: newId(), text: String(text).slice(0, 200), jid: jid || "", done: false }); savePlan(p); toast("Added to your to-do list"); }

function runDue() {
	var p = plan(), now = Date.now(), changed = false;
	if (p.sched.length && authed && waState === "open") {
		p.sched = p.sched.filter(function (s) {
			if (s.at > now) return true;
			var cid = "c" + Date.now() + Math.floor(Math.random() * 1000);
			addMessage({ jid: s.jid, cid: cid, text: s.text, fromMe: true, time: Date.now(), pending: true });
			send({ type: "send_text", jid: s.jid, text: s.text, cid: cid }); refreshFor(s.jid);
			log("[planner] sent scheduled message to " + s.jid); changed = true; return false;
		});
	}
	p.rem = p.rem.filter(function (r) {
		if (r.at > now) return true;
		var who = nameOf(r.jid);
		try { showNote("Reminder" + (who ? ": " + who : ""), notifyOpts(r.jid || "rem", r.text)); } catch (e) {}
		if (!document.hidden) toast("Reminder: " + r.text.slice(0, 60));
		try { if (navigator.vibrate) navigator.vibrate([300, 150, 300]); } catch (e) {}
		changed = true; return false;
	});
	if (changed) savePlan(p);
}
setInterval(runDue, 20000); setTimeout(runDue, 8000);

function plannerMenu() {
	var p = plan();
	showMenu("Planner", [["Scheduled messages (" + p.sched.length + ")", scheduledList], ["Reminders (" + p.rem.length + ")", remindersList],
		["To-do list (" + p.todo.filter(function (t) { return !t.done; }).length + ")", todoList], ["New to-do", function () { var t = prompt("To-do:"); if (t && t.trim()) addTodo(t.trim()); }]]);
}
function scheduledList(jid) {
	var p = plan(), list = p.sched.filter(function (s) { return !jid || typeof jid !== "string" || s.jid === jid; }).sort(function (a, b) { return a.at - b.at; });
	if (!list.length) return toast("No scheduled messages");
	showMenu("Scheduled", list.map(function (s) { return [fmtTime(s.at) + " to " + nameOf(s.jid) + ": " + s.text.slice(0, 40), function () {
		showMenu(s.text.slice(0, 40), [["Send now", function () { s.at = 0; var q = plan(); q.sched.forEach(function (x) { if (x.id === s.id) x.at = 0; }); savePlan(q); runDue(); }],
			["Change time", function () { pickTime("Send when?", function (at) { var q = plan(); q.sched.forEach(function (x) { if (x.id === s.id) x.at = at; }); savePlan(q); toast("Will send " + fmtTime(at)); }); }],
			["Edit text", function () { var t = prompt("Message:", s.text); if (!t) return; var q = plan(); q.sched.forEach(function (x) { if (x.id === s.id) x.text = t; }); savePlan(q); }],
			["Cancel it", function () { var q = plan(); q.sched = q.sched.filter(function (x) { return x.id !== s.id; }); savePlan(q); toast("Cancelled"); }]]); }]; }));
}
function remindersList() {
	var list = plan().rem.sort(function (a, b) { return a.at - b.at; });
	if (!list.length) return toast("No reminders");
	showMenu("Reminders", list.map(function (r) { return [fmtTime(r.at) + ": " + r.text.slice(0, 40), function () {
		showMenu(r.text.slice(0, 40), [["Open chat", function () { var c = chatFor(r.jid); if (c) openChat(c); }],
			["Change time", function () { pickTime("Remind me", function (at) { var q = plan(); q.rem.forEach(function (x) { if (x.id === r.id) x.at = at; }); savePlan(q); }); }],
			["Delete", function () { var q = plan(); q.rem = q.rem.filter(function (x) { return x.id !== r.id; }); savePlan(q); }]]); }]; }));
}
function todoList() {
	var list = plan().todo;
	var items = list.map(function (t) { return [(t.done ? "[x] " : "[ ] ") + t.text.slice(0, 50), function () {
		showMenu(t.text.slice(0, 40), [[t.done ? "Mark not done" : "Mark done", function () { var q = plan(); q.todo.forEach(function (x) { if (x.id === t.id) x.done = !x.done; }); savePlan(q); todoList(); }],
			t.jid ? ["Open chat", function () { var c = chatFor(t.jid); if (c) openChat(c); }] : ["Edit", function () { var s = prompt("To-do:", t.text); if (!s) return; var q = plan(); q.todo.forEach(function (x) { if (x.id === t.id) x.text = s; }); savePlan(q); todoList(); }],
			["Delete", function () { var q = plan(); q.todo = q.todo.filter(function (x) { return x.id !== t.id; }); savePlan(q); todoList(); }]]); }]; });
	items.unshift(["+ New to-do", function () { var s = prompt("To-do:"); if (s && s.trim()) { addTodo(s.trim()); todoList(); } }]);
	if (list.some(function (t) { return t.done; })) items.push(["Clear finished", function () { var q = plan(); q.todo = q.todo.filter(function (x) { return !x.done; }); savePlan(q); todoList(); }]);
	showMenu("To-do list", items);
}

/* 1.7.0: the KaiOS 2.5 "lite" engine has no polls, events, stickers, status posting, communities, business
   profiles, pins, stars, editing, contact cards, disappearing timers or profile-photo changes - their menu
   items are hidden there (they are detected by the engine, so KaiOS 3/4 keeps everything). */
function liteEngine() { try { return typeof wasm_bindgen !== "undefined" && typeof wasm_bindgen.sendText === "function" && typeof wasm_bindgen.sendPoll !== "function"; } catch (e) { return false; } }
W.WACLite = liteEngine;
var LITE_HIDE = /^(Business profile|Change profile photo|Remove profile photo|Community groups|New community|Other groups in this community|Create event|Event: reply \/ remind|Remind me before it starts|Create poll|Poll results|Vote|Send vote|Remove my vote|Default disappearing timer|Disappearing messages.*|Edit|Edit text|My status: .*|Status updates|Save sticker to my stickers|Send sticker|Send contact card|Starred messages|Star|Unstar|Star message|Unstar message|Pin|Unpin|Pin message|Unpin message|Pin .*|Unpin .*)$/;
var _showMenuLite = showMenu;
showMenu = function (title, items) {
	if (liteEngine() && items && items.filter) items = items.filter(function (it) { return !(it && typeof it[0] === "string" && LITE_HIDE.test(it[0])); });
	var a = Array.prototype.slice.call(arguments); a[1] = items; return _showMenuLite.apply(this, a);
};
W.__wacArm = function () { scheduleAlarm(); };   /* engine started fine again: background checks resume */
/* wake the phone for the next scheduled message or reminder, alongside the regular background check */
var _scheduleAlarm = scheduleAlarm;
scheduleAlarm = function () {
	var due = nextDue();
	if (!due) return _scheduleAlarm();
	tellSW();
	var periodic = cfg.background && cfg.wakeClosed ? Date.now() + cfg.checkEvery * 60e3 : 0;
	var at = new Date(periodic ? Math.min(periodic, due) : Math.max(due, Date.now() + 60e3)), data = { wabridge: 1, every: cfg.checkEvery };
	try {
		if (navigator.mozAlarms) {
			var r = navigator.mozAlarms.getAll();
			r.onsuccess = function () { (r.result || []).forEach(function (a) { navigator.mozAlarms.remove(a.id); }); if (+(localStorage.getItem("wac-fails") || 0) >= 2 && !due) return; navigator.mozAlarms.add(at, "ignoreTimezone", data); };
		} else if (navigator.b2g && navigator.b2g.alarmManager) {
			var am = navigator.b2g.alarmManager;
			am.getAll().then(function (list) { (list || []).forEach(function (a) { if (a && a.data && a.data.wabridge) am.remove(a.id); }); return am.add({ date: at, data: data, ignoreTimezone: false }); }).catch(function (e) { log("alarm: " + e); });
			/* the service worker only opens the app when "Check when closed" is on: tell it a plan item is due */
			try { if (self.caches) caches.open("wab-cfg").then(function (c) { return c.put("/wake", new Response("1")); }); } catch (e) {}
		}
	} catch (e) { log("alarm: " + e); }
};
setTimeout(function () { scheduleAlarm(); }, 3000);

/* ================= events ================= */
function createEvent(jid) {
	var name = prompt("Event name:"); if (!name || !name.trim()) return;
	pickTime("When does it start?", function (start) {
		var desc = prompt("Description (optional):") || "", loc = prompt("Location (optional):") || "", cid = "c" + Date.now();
		addMessage({ jid: jid, cid: cid, text: "Event: " + name, type: "event", fromMe: true, time: Date.now(), pending: true, event: { name: name, description: desc, start: Math.round(start / 1000), location: loc, rsvps: {} } });
		refreshFor(jid);
		if (!send({ type: "create_event", jid: jid, cid: cid, name: name.trim(), description: desc, start: Math.round(start / 1000), end: 0, location: loc })) toast("Not connected - not sent");
	});
}
function rsvpCounts(e) { var c = { 1: 0, 2: 0, 3: 0 }, r = e.rsvps || {}; for (var k in r) if (c[r[k]] !== undefined) c[r[k]]++; return c; }
function eventMenu(m) {
	var e = m.event, c = rsvpCounts(e), mine = e.mine || 0, mark = function (n) { return mine === n ? " (you)" : ""; };
	var items = [["Going" + mark(1) + " - " + c[1], function () { send({ type: "event_rsvp", id: m.id, response: 1 }); }],
		["Maybe" + mark(3) + " - " + c[3], function () { send({ type: "event_rsvp", id: m.id, response: 3 }); }],
		["Not going" + mark(2) + " - " + c[2], function () { send({ type: "event_rsvp", id: m.id, response: 2 }); }]];
	if (e.start) items.push(["Remind me before it starts", function () {
		var s = e.start * 1000, p = plan(); showMenu("Remind me", [[15, "15 minutes before"], [60, "1 hour before"], [1440, "1 day before"]].map(function (o) { return [o[1], function () {
			var at = s - o[0] * 60e3; if (at < Date.now()) return toast("That time has passed"); p = plan(); p.rem.push({ id: newId(), jid: m.jid || current, mid: m.id, text: "Event: " + e.name + " at " + fmtTime(s), at: at }); savePlan(p); toast("Reminder set for " + fmtTime(at)); }]; })); }]);
	var who = []; for (var k in (e.rsvps || {})) who.push((k === "me" ? "You" : nameOf(k)) + ": " + { 1: "going", 2: "not going", 3: "maybe" }[e.rsvps[k]]);
	if (who.length) items.push(["Who replied (" + who.length + ")", function () { showMenu("Replies", who.map(function (w) { return [w, function () {}]; })); }]);
	showMenu(e.name || "Event", items);
}

/* ================= poll results ================= */
function pollCounts(p) { var c = {}, v = p.votes || {}, voters = 0; (p.options || []).forEach(function (o) { c[o] = 0; }); for (var k in v) { voters++; (v[k] || []).forEach(function (o) { if (c[o] !== undefined) c[o]++; }); } return { c: c, voters: voters }; }
function pollResults(m) {
	var p = m.poll, r = pollCounts(p), v = p.votes || {};
	var items = (p.options || []).map(function (o) { var who = []; for (var k in v) if ((v[k] || []).indexOf(o) >= 0) who.push(k === "me" ? "You" : nameOf(k));
		return [o + ": " + r.c[o] + (who.length ? " (" + who.slice(0, 3).join(", ") + (who.length > 3 ? "..." : "") + ")" : ""), function () { if (who.length) showMenu(o, who.map(function (w) { return [w, function () {}]; })); }]; });
	items.push(["Vote", function () { votePoll(m); }]);
	showMenu("Results - " + r.voters + " voted", items);
}

/* ================= stickers ================= */
var canWebp = null;   /* KaiOS 3/4 browsers show WebP themselves; KaiOS 2.5 needs the engine to decode it */
(function () { var i = new Image(); i.onload = function () { canWebp = i.width > 0; }; i.onerror = function () { canWebp = false; };
	i.src = "data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA"; })();
var stk = {}, stkOrder = [], stkWait = {}, stkBusy = 0, STK_KEEP = 12, anims = [];
function keepSticker(id, v) { stk[id] = v; stkOrder.push(id); while (stkOrder.length > STK_KEEP) { var old = stkOrder.shift(); var o = stk[old]; if (o && o.url) URL.revokeObjectURL(o.url); delete stk[old]; } }
function decodeTo(u8) {
	if (canWebp) return { url: URL.createObjectURL(new Blob([u8], { type: "image/webp" })) };
	var E = engine(); if (!E || typeof E.decodeWebp !== "function") return null;
	try { var r = E.decodeWebp(u8, memLv >= 2 ? 64 : 96); return r && r.frames && r.frames.length ? r : null; } catch (e) { log("sticker decode: " + e); return null; }
}
function loadSticker(m) {
	if (liteEngine()) { if (m.id) stk[m.id] = { bad: true }; return; }   /* lite engine: stickers show as a label, never downloaded */
	if (!m.id || stk[m.id] || stkWait[m.id] || stkBusy >= 2) return;
	stkWait[m.id] = 1; stkBusy++;
	dbGet("stickers", "m:" + m.id).then(function (saved) {
		if (saved && saved.data) { gotSticker(m.id, saved.data); return; }
		send({ type: "get_media", id: m.id });
		setTimeout(function () { if (stkWait[m.id]) { delete stkWait[m.id]; stkBusy = Math.max(0, stkBusy - 1); } }, 30000);
	});
}
function gotSticker(id, u8) {
	if (stkWait[id]) { delete stkWait[id]; stkBusy = Math.max(0, stkBusy - 1); }
	var d = decodeTo(u8); if (!d) { stk[id] = { bad: true }; return; }
	keepSticker(id, d);
	/* remember it for the picker (most recent first, at most 30) */
	var key = "s:" + hashBytes(u8);
	dbPut("stickers", key, { data: u8, t: Date.now() }); dbPut("stickers", "m:" + id, { data: u8, t: Date.now() });
	pruneStickers();
	if (page === "chat" && !menu) drawStickers();
}
function hashBytes(u) { var h = 2166136261; for (var i = 0; i < u.length; i += 7) h = Math.imul ? Math.imul(h ^ u[i], 16777619) : ((h ^ u[i]) * 16777619) | 0; return (h >>> 0).toString(36) + u.length.toString(36); }
var pruneT = 0;
function pruneStickers() { clearTimeout(pruneT); pruneT = setTimeout(function () { dbAll("stickers").then(function (all) {
	var s = all.filter(function (x) { return /^s:/.test(x.key); }).sort(function (a, b) { return b.value.t - a.value.t; }), m = all.filter(function (x) { return /^m:/.test(x.key); }).sort(function (a, b) { return b.value.t - a.value.t; });
	s.slice(30).forEach(function (x) { dbDel("stickers", x.key); }); m.slice(60).forEach(function (x) { dbDel("stickers", x.key); }); }); }, 5000); }
function stopAnims() { anims.forEach(function (a) { clearTimeout(a.t); }); anims = []; }
function paint(cv, d) {
	if (d.url) { var img = document.createElement("img"); img.src = d.url; img.className = "stkimg"; cv.parentNode.replaceChild(img, cv); return; }
	cv.width = d.w; cv.height = d.h;
	var ctx = cv.getContext("2d"), frames = d.frames, i = 0, a = { t: 0 };
	var draw = function () { var f = frames[i], id = ctx.createImageData(d.w, d.h); id.data.set(f.rgba); ctx.clearRect(0, 0, d.w, d.h); ctx.putImageData(id, 0, 0);
		if (frames.length > 1 && (page === "chat" || cv.id === "stkv") && !document.hidden && cv.parentNode) { i = (i + 1) % frames.length; a.t = setTimeout(draw, Math.max(60, f.delay)); } };
	anims.push(a); draw();
}
function drawStickers() {
	var cs = screen.querySelectorAll("canvas.stk");
	for (var i = 0; i < cs.length; i++) { var id = cs[i].getAttribute("data-id"), d = stk[id];
		if (d && !d.bad) paint(cs[i], d); else if (!d) { var m = findMsg(id); if (m) loadSticker(m); } }
}
function findMsg(id) { var a = msgs[current] || []; for (var i = a.length - 1; i >= 0; i--) if (a[i].id === id) return a[i]; return null; }
function sendStickerBytes(u8) { sendBlob(new Blob([u8], { type: "image/webp" }), "image/webp", false, "sticker.webp", { sticker: true, w: 512, h: 512 }); }

/* picker: a grid of recent stickers; arrows move, Enter sends, Back closes */
var picker = null;
function openPicker() {
	dbAll("stickers").then(function (all) {
		var list = all.filter(function (x) { return /^s:/.test(x.key); }).sort(function (a, b) { return b.value.t - a.value.t; }).slice(0, 30);
		if (!list.length) { toast("No recent stickers yet - stickers you receive appear here"); return pickSticker(); }
		picker = { list: list, sel: 0 };
		var h = '<div class="stkgrid"><div class="mt">Stickers</div><div class="sg">';
		list.forEach(function (x, i) { h += '<div class="sgi' + (i === 0 ? " selected" : "") + '" data-i="' + i + '"><canvas class="pk" data-i="' + i + '" width="48" height="48"></canvas></div>'; });
		h += '<div class="sgi more" data-i="' + list.length + '">From files...</div></div></div>';
		var v = $("pickerbox"); if (!v) { v = document.createElement("div"); v.id = "pickerbox"; document.body.appendChild(v); }
		v.innerHTML = h; v.hidden = false; soft("Close", "Send", "");
		list.forEach(function (x, i) { var cv = v.querySelector('canvas[data-i="' + i + '"]'), d = decodeTo(x.value.data); if (!cv || !d) return;
			if (d.url) { var img = document.createElement("img"); img.src = d.url; img.className = "pkimg"; cv.parentNode.replaceChild(img, cv); }
			else { cv.width = d.w; cv.height = d.h; var c2 = cv.getContext("2d"), id = c2.createImageData(d.w, d.h); id.data.set(d.frames[0].rgba); c2.putImageData(id, 0, 0); } });
		var cells = v.querySelectorAll(".sgi"); for (var j = 0; j < cells.length; j++) cells[j].onclick = function () { picker.sel = +this.getAttribute("data-i"); pickChosen(); };
	});
}
function closePicker() { var v = $("pickerbox"); if (v) { v.hidden = true; v.innerHTML = ""; } picker = null; chatSoft(); }
function pickChosen() { var p = picker; closePicker(); if (!p) return; if (p.sel >= p.list.length) return pickSticker(); var x = p.list[p.sel]; x.value.t = Date.now(); dbPut("stickers", x.key, x.value); sendStickerBytes(x.value.data); }
function movePicker(d) { var v = $("pickerbox"), n = picker.list.length + 1; picker.sel = Math.max(0, Math.min(n - 1, picker.sel + d));
	var cells = v.querySelectorAll(".sgi"); for (var i = 0; i < cells.length; i++) cells[i].className = "sgi" + (i === picker.list.length ? " more" : "") + (i === picker.sel ? " selected" : "");
	if (cells[picker.sel]) scrollNear(cells[picker.sel]); }
document.addEventListener("keydown", function (e) {
	if (!picker) return;
	e.preventDefault(); e.stopPropagation();
	var k = e.key;
	if (k === "ArrowRight") movePicker(1); else if (k === "ArrowLeft") movePicker(-1);
	else if (k === "ArrowDown") movePicker(4); else if (k === "ArrowUp") movePicker(-4);
	else if (k === "Enter") pickChosen(); else if (k === "SoftLeft" || k === "Backspace" || k === "SoftRight") closePicker();
}, true);

/* ================= profile photos ================= */
var avMem = {}, avQueue = [], avBusy = false, AV_TTL = 3 * 86400e3;
function avOn() { return lsGet("wac-avatars", true) && !(memLv >= 2); }
function wantAvatar(jid) {
	if (!jid || !avOn() || avMem[jid] !== undefined || avQueue.indexOf(jid) >= 0 || /broadcast|newsletter/.test(jid)) return;
	avMem[jid] = null;   /* pending */
	dbGet("avatars", jid).then(function (a) {
		if (a && Date.now() - a.t < AV_TTL) { avMem[jid] = a.data || ""; if (a.data) repaintAvatars(); return; }
		avQueue.push(jid); pumpAvatars();
	});
}
function pumpAvatars() {
	if (avBusy || !avQueue.length || !authed || waState !== "open") return;
	avBusy = true; var j = avQueue.shift();
	send({ type: "avatar", jid: j });
	setTimeout(function () { if (avBusy) { avBusy = false; pumpAvatars(); } }, 15000);
}
function gotAvatar(m) {
	avBusy = false;
	var data = m.data ? "data:image/jpeg;base64," + m.data : "";
	avMem[m.jid] = data; dbPut("avatars", m.jid, { data: data, t: Date.now() });
	if (data) repaintAvatars();
	setTimeout(pumpAvatars, 400);
}
var repaintT = 0;
function repaintAvatars() { clearTimeout(repaintT); repaintT = setTimeout(function () {
	var els = document.querySelectorAll(".av[data-jid]");
	for (var i = 0; i < els.length; i++) { var j = els[i].getAttribute("data-jid"); if (avMem[j] && !els[i].querySelector("img")) els[i].innerHTML = '<img class="avimg" alt="" src="' + avMem[j] + '">'; } }, 120); }

/* ================= 1.3: places, YouTube links, business profiles, community groups, call history ================= */
/* send a place: GPS position plus an optional place name and address */
function sendPlace() {
	if (!navigator.geolocation) return toast("No location on this phone");
	var name = prompt("Place name (optional, e.g. Cafe Roma):", "");
	if (name === null) return;
	var addr = name ? (prompt("Address (optional):", "") || "") : "";
	toast("Finding your location...");
	findMe(function (p) {
		var cid = "c" + Date.now(), label = [name, addr].filter(Boolean).join(", ");
		addMessage({ jid: current, cid: cid, text: (label || "Location") + " (" + p.coords.latitude.toFixed(5) + ", " + p.coords.longitude.toFixed(5) + ")", fromMe: true, time: Date.now(), pending: true, type: "location" }); refreshFor(current);
		send({ type: "send_location", jid: current, cid: cid, lat: p.coords.latitude, lon: p.coords.longitude, name: label });
	});
}
/* 1.6.5: location that works on KaiOS: try a fast fix (Wi-Fi/cell or a recent one) and real GPS together,
   use the first answer, keep waiting up to 2 minutes for a cold GPS, and say exactly what went wrong */
function findMe(done) {
	if (!navigator.geolocation) return toast("No location on this phone");
	var over = false, fails = 0, why = "", t0 = Date.now(), tick = setInterval(function () { if (!over) toast("Finding your location... " + Math.round((Date.now() - t0) / 1000) + " s"); }, 10000);
	function ok(p) { if (over) return; over = true; clearInterval(tick); log("[location] fix " + Math.round(p.coords.accuracy || 0) + " m"); done(p); }
	function bad(e) { if (over) return; why = e && e.code === 1 ? "WA Core isn't allowed to use location - allow it in Settings > Privacy > Location" : e && e.code === 2 ? "No GPS or network position - turn Location on (Settings > Privacy > Location) and try near a window" : "GPS took too long - try outside or near a window";
		if (++fails >= 2 || (e && e.code === 1)) { over = true; clearInterval(tick); toast(why); log("[location] " + why); } }
	try { navigator.geolocation.getCurrentPosition(ok, bad, { enableHighAccuracy: false, maximumAge: 10 * 60e3, timeout: 20000 }); } catch (e) { fails++; }
	try { navigator.geolocation.getCurrentPosition(ok, bad, { enableHighAccuracy: true, maximumAge: 0, timeout: 120000 }); } catch (e) { bad({}); }
}
sendLocation = function () {
	toast("Finding your location...");
	findMe(function (p) {
		var cid = "c" + Date.now();
		addMessage({ jid: current, cid: cid, text: "Location " + p.coords.latitude.toFixed(5) + ", " + p.coords.longitude.toFixed(5), fromMe: true, time: Date.now(), pending: true, type: "location" }); refreshFor(current);
		send({ type: "send_location", jid: current, cid: cid, lat: p.coords.latitude, lon: p.coords.longitude });
	});
};
/* the latitude/longitude of a location message, from the "Location 12.34567, -1.23456" text WA Core shows */
function latLon(m) {
	if (!m || (m.type !== "location" && m.type !== "live_location" && !/^Location -?\d/.test(m.text || ""))) return null;
	var x = /(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/.exec(String(m.text || ""));
	if (!x) return null; var la = +x[1], lo = +x[2];
	return Math.abs(la) <= 90 && Math.abs(lo) <= 180 ? { lat: la, lon: lo } : null;
}
/* YouTube links: a preview card under the message, opens in the browser */
var YT = /(?:youtube\.com\/(?:watch\?(?:[^ ]*&)?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/;
function ytCard(text) {
	var m = YT.exec(String(text || "")); if (!m) return "";
	return '<div class="ytc" data-yt="' + m[1] + '"><img class="yti" alt="" src="https://i.ytimg.com/vi/' + m[1] + '/mqdefault.jpg"><span class="ytp">▶</span><div class="ytt">YouTube video</div></div>';
}
function openUrl(u) {
	try { if (W.MozActivity) { new MozActivity({ name: "view", data: { type: "url", url: u } }); return; } } catch (e) {}
	try { W.open(u, "_blank"); } catch (e) { toast(u); }
}
function openYouTube(m) { var x = YT.exec(String(m.text || m.caption || "")); if (x) openUrl("https://www.youtube.com/watch?v=" + x[1]); }
/* business profile and community groups */
function showBusiness(m) {
	var p = m.info; if (!p) return toast("No business profile");
	var items = [];
	if (p.category) items.push(info(p.category));
	if (p.description) items.push(info(p.description));
	if (p.address) items.push(["Address: " + p.address, function () { openUrl("https://maps.google.com/?q=" + encodeURIComponent(p.address)); }]);
	if (p.email) items.push(info("Email: " + p.email));
	(p.websites || []).forEach(function (w) { items.push(["Website: " + w, function () { openUrl(/^https?:/.test(w) ? w : "https://" + w); }]); });
	if (p.hours) items.push(["Opening hours", function () { showMenu("Opening hours", p.hours.split("\n").map(function (h) { return info(h); })); }]);
	showMenu("Business", items.length ? items : [info("No details")]);
}
function showCommunityGroups(m) {
	var gs = (m.groups || []).filter(function (g) { return !g.hidden; });
	if (!gs.length) return toast("No groups in this community");
	showMenu(m.name || "Community groups", gs.map(function (g) {
		var mine = !!chatFor(g.jid);
		return [(g.general ? "Announcements: " : "") + g.name + " (" + g.members + ")" + (mine ? "" : " - join"), function () {
			if (mine) return openChat(chatFor(g.jid));
			if (confirm("Join " + g.name + "?")) send({ type: "community_join", parent: m.jid, jid: g.jid, name: g.name });
		}];
	}));
}
/* call history: incoming calls are kept (answered elsewhere, declined or missed) and noted in the chat */
var CALLS = "wac-calls";
function logCall(c, how) {
	var list = lsGet(CALLS, []); list.unshift({ jid: c.jid, name: c.name, video: !!c.video, how: how, t: Date.now() }); lsSet(CALLS, list.slice(0, 50));
	if (c.jid) { addMessage({ jid: c.jid, id: "call-" + (c.id || Date.now()), type: "call_log", text: (c.video ? "Video" : "Voice") + " call - " + how, fromMe: false, time: Date.now(), system: true }); }
}
function callHistory() {
	var list = lsGet(CALLS, []); if (!list.length) return toast("No calls yet");
	showMenu("Calls", list.map(function (x) { return [(x.how === "declined" ? "Declined: " : "") + (x.name || nameOf(x.jid)) + " - " + fmtTime(x.t), function () {
		showMenu(x.name || nameOf(x.jid), [["Message", function () { var c = chatFor(x.jid) || { jid: x.jid, name: x.name }; openChat(c); }],
			["Send \"Can't talk now, call you later\"", function () { var cid = "c" + Date.now(), t = "Can't talk now, I'll call you later."; addMessage({ jid: x.jid, cid: cid, text: t, fromMe: true, time: Date.now(), pending: true }); send({ type: "send_text", jid: x.jid, text: t, cid: cid }); toast("Sent"); }],
			["Remove from list", function () { var l = lsGet(CALLS, []).filter(function (y) { return y.t !== x.t; }); lsSet(CALLS, l); }]]); }]; }));
}
/* the phone's built-in call service (firmware that shipped with WhatsApp): detect it so the log shows whether calls could use it */
var callSvc = (function () { try { var e = navigator.externalapi; return e ? { port: typeof e.port === "number" ? e.port : 8081 } : null; } catch (x) { return null; } })();
setTimeout(function () { log("[calls] built-in call service: " + (callSvc ? "found (port " + callSvc.port + ")" : "not on this phone")); }, 4000);

/* ================= 1.4 interface: Chats / Status / Calls tabs, light theme, wallpaper, status viewer ================= */
var tab = 0, statusItems = null, statusSel = 0, callSel = 0, unseenStatus = {};
var TABS = ["Chats", "Status", "Calls"];
function theme() { return "dark"; }
function applyTheme() { var r = document.documentElement; r.classList.remove("light"); if (theme() === "light") r.classList.add("light"); }
applyTheme();
function tabBar() {
	var unread = 0; chats.forEach(function (c) { if (c.unread > 0 && !c.muted) unread++; });
	var dot = Object.keys(unseenStatus).length > 0;
	return '<div class="tabs">' + TABS.map(function (t, i) {
		return '<div class="tab' + (i === tab ? " on" : "") + '" data-t="' + i + '">' + t + (i === 0 && unread ? '<span class="tb">' + unread + "</span>" : "") + (i === 1 && dot ? '<span class="td"></span>' : "") + "</div>"; }).join("") +
		'<i class="tabline" style="left:' + (tab * 33.333) + '%"></i></div>';
}
function wireTabs() { var t = screen.querySelectorAll(".tab"); for (var i = 0; i < t.length; i++) t[i].onclick = function () { setTab(+this.getAttribute("data-t")); }; }
function setTab(t) {
	if (t === tab) return; tab = (t + 3) % 3;
	if (tab === 1 && authed) { if (!statusItems) statusItems = []; send({ type: "status_list" }); }
	renderChats();
}
function brandTitle() { if (page === "chats" && !filter && !showArchived) titleEl.innerHTML = '<span class="brand">' + ["Chats", "Status", "Calls"][tab] + "</span>"; }
function renderStatusTab() {
	var items = statusItems || [], h = "", rows = []; syncRail();
	rows.push({ me: true });
	items.forEach(function (x) { rows.push(x); });
	if (statusSel >= rows.length) statusSel = rows.length - 1;
	h += '<div class="row chat st' + (statusSel === 0 ? " selected" : "") + '" data-i="0">' + '<div class="av me-av">' + Ico("person") + '<span class="plus">+</span></div><div class="rb"><div class="r1"><span class="nm">My status</span></div><div class="r2"><span class="pv">Add a text, photo or video update</span></div></div></div>';
	h += '<div class="sect">' + (items.length ? "Recent updates" : (statusItems && authed ? "No updates from contacts in the last 24 hours" : "Loading updates...")) + "</div>";
	items.forEach(function (x, i) {
		var c = { jid: x.from || x.jid, name: x.name };
		h += '<div class="row chat st' + (statusSel === i + 1 ? " selected" : "") + '" data-i="' + (i + 1) + '"><div class="ring">' + avatar(c) + '</div><div class="rb"><div class="r1"><span class="nm">' + esc(x.name || nameOf(c.jid)) + '</span></div><div class="r2"><span class="pv">' + esc(when(x.time)) + " \u00b7 " + esc(preview(x)) + "</span></div></div></div>";
	});
	screen.innerHTML = h; wireTabs();
	var r = screen.querySelectorAll(".row.st"); for (var j = 0; j < r.length; j++) r[j].onclick = function () { statusSel = +this.getAttribute("data-i"); openStatusRow(); };
	var s = screen.querySelector(".row.selected"); if (s) scrollNear(s);
	soft("New chat", "View", "Options");
}
function openStatusRow() {
	if (statusSel === 0) return showStatusList([]);   /* the app's own "post a status" menu */
	var x = (statusItems || [])[statusSel - 1]; if (!x) return;
	delete unseenStatus[x.from || x.jid];
	if (x.media) return getMedia(x);
	var v = $("stview"); if (!v) { v = document.createElement("div"); v.id = "stview"; document.body.appendChild(v); }
	var col = typeof x.color === "number" ? "#" + ("000000" + (x.color & 0xffffff).toString(16)).slice(-6) : "#128c7e";
	v.style.background = col; v.hidden = false;
	v.innerHTML = '<div class="stbar"><i></i></div><div class="stwho">' + esc(x.name || "") + " \u00b7 " + esc(when(x.time)) + '</div><div class="sttext">' + esc(x.text || "") + "</div>";
	var bar = v.querySelector(".stbar i"); setTimeout(function () { bar.style.width = "100%"; }, 30);
	stTimer = setTimeout(closeStatus, 6000);
}
var stTimer = 0;
function closeStatus() { clearTimeout(stTimer); var v = $("stview"); if (v) { v.hidden = true; v.innerHTML = ""; } if (page === "chats" && tab === 1) renderStatusTab(); }
function renderCallsTab() {
	var list = lsGet(CALLS, []), h = ""; syncRail();
	if (callSel >= list.length) callSel = Math.max(0, list.length - 1);
	if (!list.length) h += '<div class="empty">No calls yet.<br><span class="muted">Calls ring here; answer them on your main phone.</span></div>';
	list.forEach(function (x, i) {
		var c = { jid: x.jid, name: x.name }, bad = x.how !== "declined" ? "in" : "dec";
		h += '<div class="row chat cl' + (i === callSel ? " selected" : "") + '" data-i="' + i + '">' + avatar(c) + '<div class="rb"><div class="r1"><span class="nm' + (bad === "dec" ? " missed" : "") + '">' + esc(x.name || nameOf(x.jid)) + '</span></div><div class="r2"><span class="pv"><span class="carrow ' + bad + '">\u2199</span> ' + esc(fmtTime(x.t)) + "</span>" + '<span class="cic">' + Ico(x.video ? "video" : "phone") + "</span></div></div></div>";
	});
	screen.innerHTML = h; wireTabs();
	var r = screen.querySelectorAll(".row.cl"); for (var j = 0; j < r.length; j++) r[j].onclick = function () { callSel = +this.getAttribute("data-i"); openCallRow(); };
	var s = screen.querySelector(".row.selected"); if (s) scrollNear(s);
	soft("Clear", list.length ? "Chat" : "", "Options");
}
function openCallRow() { var x = lsGet(CALLS, [])[callSel]; if (!x) return; var c = chatFor(x.jid) || { jid: x.jid, name: x.name }; tab = 0; openChat(c); }
/* keys on the chat list: Left/Right switch tabs; the Status and Calls tabs have their own lists */
document.addEventListener("keydown", function (e) {
	if (page !== "chats" || menu || picker || viewer || filter) return;
	var v = $("stview"); if (v && !v.hidden) { e.preventDefault(); e.stopPropagation(); closeStatus(); return; }
	var k = e.key;
	if (k === "ArrowLeft" || k === "ArrowRight") { e.preventDefault(); e.stopPropagation(); setTab(tab + (k === "ArrowRight" ? 1 : -1)); return; }
	if (tab === 0) return;
	if (k === "SoftRight") { e.preventDefault(); e.stopPropagation(); optionsMenu(); return; }
	if (k === "Backspace" || k === "EndCall") { e.preventDefault(); e.stopPropagation(); tab = 0; renderChats(); return; }
	if (tab === 1) {
		var n = 1 + (statusItems || []).length;
		if (k === "ArrowUp" || k === "ArrowDown") { e.preventDefault(); e.stopPropagation(); statusSel = (statusSel + (k === "ArrowDown" ? 1 : n - 1)) % n; renderStatusTab(); }
		else if (k === "Enter") { e.preventDefault(); e.stopPropagation(); openStatusRow(); }
		else if (k === "SoftLeft") { e.preventDefault(); e.stopPropagation(); newChat(); }
	} else if (tab === 2) {
		var m = lsGet(CALLS, []).length || 1;
		if (k === "ArrowUp" || k === "ArrowDown") { e.preventDefault(); e.stopPropagation(); callSel = (callSel + (k === "ArrowDown" ? 1 : m - 1)) % m; renderCallsTab(); }
		else if (k === "Enter") { e.preventDefault(); e.stopPropagation(); openCallRow(); }
		else if (k === "SoftLeft") { e.preventDefault(); e.stopPropagation(); if (confirm("Clear the call list?")) { lsSet(CALLS, []); renderCallsTab(); } }
	}
}, true);

/* ================= 1.5: sign in with phone number, desktop-style rail, always-on background, app lock ================= */
/* --- link with a phone number (an 8-character code to type on the main phone) --- */
var pairCode = null;
function askPairPhone() {
	var n = prompt("Your WhatsApp number with country code (e.g. 15551234567):", lsGet("wac-pairnum", ""));
	if (!n) return; n = n.replace(/[^\d]/g, ""); if (n.length < 7) return toast("Enter the full number with country code");
	lsSet("wac-pairnum", n); pairCode = { wait: true, number: n };
	if (!send({ type: "pair_phone", number: n })) { pairCode = null; return toast("Not ready yet - try again in a moment"); }
	renderPair();
}
function gotPairCode(m) {
	if (m.error) { pairCode = null; toast(m.error); log("[pair] " + m.error); return renderPair(); }
	pairCode = { code: m.code, number: m.number, t: Date.now() }; renderPair();
}
var _renderPair = renderPair;
renderPair = function () {
	_renderPair();
	if (pairCode) {
		var c = pairCode.code ? pairCode.code.slice(0, 4) + "-" + pairCode.code.slice(4) : "";
		screen.innerHTML = '<div class="pcode"><div class="pct">Link with phone number</div>' +
			(c ? '<div class="pcv">' + esc(c) + '</div><div class="pcs">On your main phone open WhatsApp &rsaquo; Settings &rsaquo; <b>Linked devices</b> &rsaquo; Link a device &rsaquo; <b>Link with phone number instead</b>, then type this code.</div><div class="pcs muted">WhatsApp also shows a notification on +' + esc(pairCode.number) + ".</div>"
				: '<div class="pcs">Asking WhatsApp for a code for +' + esc(pairCode.number) + "...</div>") +
			'<div class="pcs muted">0: another number &middot; Back: QR code instead</div></div>';
		soft("QR code", "", "Back");
		return;
	}
	var pm = $("pairMsg"); if (pm && pm.parentNode) pm.parentNode.insertAdjacentHTML("afterend", '<div class="pphone">' + Ico("phone") + " Can't scan? Press <b>0</b> to link with your phone number</div>");
};
document.addEventListener("keydown", function (e) {
	if (page !== "pair" || menu) return;
	if (e.key === "0") { e.preventDefault(); e.stopPropagation(); askPairPhone(); }
	else if (pairCode && (e.key === "Backspace" || e.key === "SoftLeft")) { e.preventDefault(); e.stopPropagation(); pairCode = null; renderPair(); }
}, true);

/* --- desktop-style left rail on the chat list (Chats / Status / Calls / Settings) --- */
var CHAT_IC = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="M4 5.5h16v10.5H9.5L5 19.5V16H4z"/><path d="M8 9.5h8M8 12.5h5"/></svg>';
var RAIL = [["Chats", "status_chat"], ["Status", "status"], ["Calls", "phone"]];
function railHTML() {
	var unread = 0; chats.forEach(function (c) { if (c.unread > 0 && !c.muted) unread++; });
	var h = '<div id="rail"><div class="rlogo"><svg viewBox="0 0 512 512" width="100%" height="100%"><path d="M256 98c-92 0-160 62-160 140 0 44 22 82 58 108l-14 70 72-38c14 3 29 4 44 4 92 0 160-62 160-144S348 98 256 98z" fill="#fff"/><path d="M170 196l30 102 56-74 56 74 30-102" fill="none" stroke="#00a884" stroke-width="30" stroke-linecap="round" stroke-linejoin="round"/></svg></div>';
	RAIL.forEach(function (r, i) { h += '<div class="ri' + (i === tab ? " on" : "") + '" data-t="' + i + '">' + (r[1] === "status_chat" ? CHAT_IC : Ico(r[1])) + (i === 0 && unread ? '<span class="rb2">' + unread + "</span>" : "") + (i === 1 && Object.keys(unseenStatus).length ? '<span class="rd"></span>' : "") + "</div>"; });
	return h + '<div class="rsp"></div><div class="ri set" data-t="9">' + Ico("person") + "</div></div>";
}
function syncRail() {
	var on = page === "chats" && !filter && !showArchived, r = $("rail");
	document.body.classList.toggle("railed", on);
	if (!on) { if (r) r.parentNode.removeChild(r); return; }
	var html = railHTML();
	if (!r) { document.body.insertAdjacentHTML("beforeend", html); r = $("rail"); } else r.outerHTML = html, r = $("rail");
	var it = r.querySelectorAll(".ri"); for (var i = 0; i < it.length; i++) it[i].onclick = function () { var t = +this.getAttribute("data-t"); if (t === 9) return optionsMenu(); setTab(t); };
}
setInterval(function () { var on = page === "chats" && !filter && !showArchived; if (on !== document.body.classList.contains("railed")) syncRail(); }, 400);

/* --- always on: stay connected while hidden, wake every minute when closed, know hidden from closed --- */
cfg.notify = true; cfg.background = true; cfg.wakeClosed = true; cfg.checkEvery = 1; if (cfg.notifyPreview === undefined) cfg.notifyPreview = true;
try { saveCfg(); } catch (e) {}
var lifeLog = function (t) { log("[life] " + t); try { localStorage.setItem("wac-life", JSON.stringify({ s: t, at: Date.now() })); } catch (e) {} };
(function () { var l = lsGet("wac-life", null); if (l) log("[life] last time WA Core was " + l.s + " (" + Math.round((Date.now() - l.at) / 1000) + " s ago)"); })();
document.addEventListener("visibilitychange", function () { lifeLog(document.hidden ? "hidden (still running, notifications stay live)" : "shown"); if (document.hidden) { cpuLock(authed); lockAway = Date.now(); } else maybeLock(); });
window.addEventListener("pagehide", function () { lifeLog("closed (Quit, task manager or the system) - on KaiOS 2.5 it restarts hidden within a minute"); try { scheduleAlarm(); } catch (e) {} });
window.addEventListener("beforeunload", function () { try { scheduleAlarm(); } catch (e) {} });

/* --- app lock: a PIN (stored only as a PBKDF2 hash) asked at start and after 1 minute away --- */
var lockAway = 0, locked = false, pinBuf = "";
function pinHash(pin, salt) {
	var te = function (s) { var u = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255; return u; };
	var c = W.crypto && W.crypto.subtle;
	if (!c) { var h = 5381; for (var i = 0; i < 2000; i++) for (var j = 0; j < pin.length; j++) h = ((h << 5) + h + pin.charCodeAt(j) + salt.charCodeAt(j % salt.length)) | 0; return Promise.resolve("w" + (h >>> 0).toString(16)); }
	return c.importKey("raw", te(pin), { name: "PBKDF2" }, false, ["deriveBits"]).then(function (k) {
		return c.deriveBits({ name: "PBKDF2", salt: te(salt), iterations: 20000, hash: "SHA-256" }, k, 256); })
		.then(function (b) { return bytesB64(new Uint8Array(b)); });
}
function lockOn() { return !!lsGet("wac-pin", null); }
function showLock() {
	if (!lockOn() || locked) return; locked = true; pinBuf = "";
	var v = $("lockbox"); if (!v) { v = document.createElement("div"); v.id = "lockbox"; document.body.appendChild(v); }
	v.hidden = false; drawLock("");
}
function drawLock(note) {
	var v = $("lockbox"); if (!v) return;
	var dots = ""; for (var i = 0; i < Math.max(4, pinBuf.length); i++) dots += '<i class="' + (i < pinBuf.length ? "f" : "") + '"></i>';
	v.innerHTML = '<div class="lk">' + Ico("lock") + '</div><div class="lt">WA Core is locked</div><div class="ld">' + dots + '</div><div class="ln">' + esc(note || "Enter your PIN, then press OK") + "</div>";
}
function tryUnlock() {
	var p = lsGet("wac-pin", null); if (!p) return unlock();
	pinHash(pinBuf, p.salt).then(function (h) { if (h === p.hash) unlock(); else { pinBuf = ""; drawLock("Wrong PIN"); try { navigator.vibrate && navigator.vibrate(200); } catch (e) {} } });
}
function unlock() { locked = false; pinBuf = ""; var v = $("lockbox"); if (v) { v.hidden = true; v.innerHTML = ""; } }
function maybeLock() { if (lockOn() && lockAway && Date.now() - lockAway > 60e3) showLock(); lockAway = 0; }
document.addEventListener("keydown", function (e) {
	if (!locked) return;
	e.preventDefault(); e.stopPropagation();
	if (/^[0-9]$/.test(e.key) && pinBuf.length < 12) { pinBuf += e.key; drawLock(""); }
	else if (e.key === "Backspace") { if (pinBuf) { pinBuf = pinBuf.slice(0, -1); drawLock(""); } }
	else if (e.key === "Enter" || e.key === "SoftRight" || e.key === "SoftLeft") tryUnlock();
}, true);
function lockMenu() {
	if (lockOn()) return showMenu("App lock", [["Change PIN", setPin], ["Turn app lock off", function () { if (confirm("Turn the app lock off?")) { lsSet("wac-pin", null); localStorage.removeItem("wac-pin"); toast("App lock off"); } }]]);
	setPin();
}
function setPin() {
	var a = prompt("New PIN (4-12 digits):"); if (!a) return; if (!/^\d{4,12}$/.test(a)) return toast("Use 4 to 12 digits");
	var b = prompt("Type the PIN again:"); if (a !== b) return toast("The PINs don't match");
	var salt = bytesB64(W.crypto && W.crypto.getRandomValues ? W.crypto.getRandomValues(new Uint8Array(16)) : new Uint8Array([Date.now() & 255]));
	pinHash(a, salt).then(function (h) { lsSet("wac-pin", { salt: salt, hash: h }); toast("App lock on - WA Core asks for the PIN when it opens"); });
}
setTimeout(showLock, 50);

/* --- never off: Back on the main screen does not close WA Core (it keeps running hidden when you press Home
   or switch apps); Options > Quit WA Core really closes it --- */
document.addEventListener("keydown", function (e) {
	if (e.key !== "Backspace" || menu || picker || viewer || locked) return;
	if (page !== "chats" || filter || showArchived || tab !== 0) return;
	var v = $("stview"); if (v && !v.hidden) return;
	e.preventDefault(); e.stopPropagation();
	toast("WA Core keeps running - press Home to leave it in the background");
}, true);
function connectionMenu() {
	var C = W.WACConn; if (!C) return toast("Not ready yet");
	var set = function (v, label) { return function () { C.set(v); toast(label + " - used from the next connection"); }; };
	showMenu("Connect to WhatsApp by", [
		["Auto - try every way (recommended)", set("auto", "Auto")],
		["TCP socket only", set("tcp", "TCP socket")],
		["WebSocket only", set("ws", "WebSocket")],
		["Relay" + (C.relay() ? ": " + C.relay().replace(/^wss?:\/\//, "").slice(0, 24) : " (not set)"), function () {
			var u = prompt("Relay address - a WebSocket server that forwards to web.whatsapp.com/ws/chat\n(leave empty to remove):", C.relay() || "wss://");
			if (u === null) return; u = u.trim(); if (u === "wss://" || u === "ws://") u = "";
			if (u && !/^wss?:\/\/./.test(u)) return toast("It must start with wss:// or ws://");
			C.setRelay(u); if (!u && C.get() === "relay") C.set("auto");
			toast(u ? "Relay saved - Auto tries it after the other ways" : "Relay removed"); }],
		["Proxy" + (C.proxy() ? ": " + C.proxy().slice(0, 24) + (C.sysProxy() && C.proxy() === C.sysProxy() ? " (phone)" : "") : " (none)"), function () {
			var u = prompt("Proxy for the internet (host:port) - from your school, work or carrier.\nLeave empty to use the phone's own proxy setting, if any:", C.proxy() || "");
			if (u === null) return; u = u.trim().replace(/^https?:\/\//, "");
			if (u && !/^[^\/:\s]+:\d+$/.test(u)) return toast("Type it like proxy.example.com:8080");
			C.setProxy(u); if (!C.proxy() && C.get() === "proxy") C.set("auto");
			toast(C.proxy() ? "Proxy saved - Auto tries it after TCP and WebSocket" : "No proxy"); }],
		["Use the proxy only", function () { if (!C.proxy()) return toast("Set a proxy first"); C.set("proxy"); toast("Proxy only - used from the next connection"); }],
		["Push wake-up: " + (pushState() ), pushMenu],
		["Use the relay only", function () { if (!C.relay()) return toast("Set a relay first"); C.set("relay"); toast("Relay only - used from the next connection"); }],
		["Last status: " + (C.status || "not connected yet"), function () {}],
		["Restart WA Core and reconnect now", function () { lifeLog("restarted by you to reconnect"); try { location.reload(); } catch (e) {} }]]);
}
/* 1.6.2: push wake-up. The phone's own push service (no WA Core server) can wake WA Core when your relay sees
   WhatsApp traffic for you while the phone is disconnected. The push only says "wake up"; messages still come
   over the normal connection. */
function pushState() { var e = ""; try { e = localStorage.getItem("wac-push") || ""; } catch (x) {} return e ? "on" + (W.WACConn && W.WACConn.relay() ? "" : " (needs a relay)") : "off"; }
function pushOn(quiet) {
	if (!navigator.serviceWorker) { if (!quiet) toast("No push service on this phone"); return; }
	navigator.serviceWorker.ready.then(function (reg) {
		if (!reg.pushManager) throw new Error("no push service");
		return reg.pushManager.getSubscription().then(function (s) { return s || reg.pushManager.subscribe({ userVisibleOnly: true }); });
	}).then(function (s) {
		try { localStorage.setItem("wac-push", s.endpoint); } catch (x) {}
		lifeLog("push wake-up ready"); if (!quiet) toast(W.WACConn && W.WACConn.relay() ? "Push wake-up on - your relay can now wake WA Core" : "Push wake-up on - set a relay so something can send the wake-up");
	})["catch"](function (e) { if (!quiet) toast("Push wake-up failed: " + (e && e.message || e)); lifeLog("push wake-up: " + e); });
}
function pushMenu() {
	var on = /^on/.test(pushState());
	showMenu("Push wake-up", [
		[on ? "Renew push wake-up" : "Turn on push wake-up", function () { pushOn(false); }],
		["Turn off", function () { try { localStorage.removeItem("wac-push"); } catch (x) {}
			if (navigator.serviceWorker) navigator.serviceWorker.ready.then(function (r) { return r.pushManager && r.pushManager.getSubscription(); }).then(function (s) { if (s) s.unsubscribe(); })["catch"](function () {});
			toast("Push wake-up off"); }],
		["How it works: your relay (tools/relay.js) keeps watching for 10 min after the phone drops, and pushes a wake-up if WhatsApp sends anything", function () {}]]);
}
try { if (localStorage.getItem("wac-push")) setTimeout(function () { pushOn(true); }, 30000); } catch (x) {}
try { if (navigator.serviceWorker) navigator.serviceWorker.addEventListener("message", function (e) {
	if (e.data && e.data.type === "wake") { lifeLog("push wake-up received"); if (W.__wacKick) W.__wacKick("push wake-up"); }
}); } catch (x) {}
function quitApp() { if (!confirm("Quit WA Core? You won't get notifications until you open it again.")) return; lifeLog("quit by you"); try { scheduleAlarm(); } catch (e) {} try { window.close(); } catch (e) {} }

/* ================= 1.5.4: voice messages ================= */
/* recording: mono, speech bitrate, the container the phone really recorded (not assumed), at least 1 second */
startVoice = function () {
	if (!navigator.mediaDevices || !W.MediaRecorder) { toast("This phone can't record audio here"); return; }
	if (rec) return;
	navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })["catch"](function () { return navigator.mediaDevices.getUserMedia({ audio: true }); }).then(function (stream) {
		var want = ["audio/ogg; codecs=opus", "audio/ogg", "audio/webm; codecs=opus"], type = "";
		for (var i = 0; i < want.length && !type; i++) try { if (MediaRecorder.isTypeSupported(want[i])) type = want[i]; } catch (e) {}
		var opts = type ? { mimeType: type, audioBitsPerSecond: 24000 } : { audioBitsPerSecond: 24000 }, r;
		try { r = new MediaRecorder(stream, opts); } catch (e) { r = new MediaRecorder(stream); }
		var chunks = [], t0 = Date.now();
		rec = { r: r, stream: stream, cancel: false };
		r.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
		r.onerror = function (e) { log("[voice] recorder error: " + (e && e.error && e.error.name || e)); };
		r.onstop = function () {
			stream.getTracks().forEach(function (t) { t.stop(); }); clearInterval(recT); setStatus(statusText());
			var cancel = rec && rec.cancel, secs = (Date.now() - t0) / 1000; rec = null;
			var mime = (r.mimeType || type || "audio/ogg; codecs=opus").replace(/\s+/g, " ");
			if (/^audio\/ogg/.test(mime) && !/codecs/.test(mime)) mime = "audio/ogg; codecs=opus";
			log("[voice] recorded " + secs.toFixed(1) + " s as " + mime + ", " + chunks.reduce(function (a, b) { return a + b.size; }, 0) + " bytes");
			if (cancel) { toast("Voice message deleted"); renderChat(true); return; }
			if (secs < 1 || !chunks.length) { toast("Hold on a little longer - too short to send"); renderChat(true); return; }
			if (!/ogg/.test(mime)) toast("This phone records " + mime.split(";")[0] + " - WhatsApp may not play it as a voice message");
			sendBlob(new Blob(chunks, { type: mime }), mime, true, "voice.ogg", { secs: Math.max(1, Math.round(secs)) }); renderChat(true);
		};
		r.start(); renderChat(true);
		try { navigator.vibrate && navigator.vibrate(60); } catch (e) {}
		recT = setInterval(function () { var s = Math.floor((Date.now() - t0) / 1000); setStatus('<span class="recdot"></span>' + Math.floor(s / 60) + ":" + ("0" + s % 60).slice(-2) + " - OK sends, Back deletes"); if (s >= 900) stopVoice(false); }, 500);
	}, function (e) { log("[voice] microphone: " + (e && e.name)); toast("Microphone not allowed - check WA Core's permissions in Settings"); });
};
/* playback: a proper player - time, progress bar, Left/Right skip 5 s, speed on 1 / 1.5 / 2x */
var _showMedia = showMedia, vSpeed = 1, vTick = 0;
function fmtS(t) { t = Math.max(0, Math.floor(t || 0)); return Math.floor(t / 60) + ":" + ("0" + t % 60).slice(-2); }
/* 1.6.3: loud voice messages. The media volume channel (not the quiet "normal" one), full element volume,
   then Web Audio: about 4x gain into a limiter, so quiet recordings get much louder without crackling. */
var boostCtx = null, BOOST = 4;
function loud(a) {
	try { a.mozAudioChannelType = "content"; } catch (e) {}
	a.volume = 1;
	var AC = W.AudioContext || W.webkitAudioContext; if (!AC || a.__boost) return;
	try {
		if (!boostCtx) { try { boostCtx = new AC({ mozAudioChannelType: "content" }); } catch (e) { boostCtx = new AC(); } }
		/* only route through the boost once the audio engine is really running - never risk silence */
		if (boostCtx.state && boostCtx.state !== "running") {
			if (boostCtx.resume) try { boostCtx.resume(); } catch (e) {}
			var tries = 0, wait = setInterval(function () { if (a.__boost || !a.parentNode || ++tries > 20) return clearInterval(wait);
				if (boostCtx.state === "running") { clearInterval(wait); loud(a); } }, 100);
			return;
		}
		var src = boostCtx.createMediaElementSource(a), g = boostCtx.createGain(), lim = boostCtx.createDynamicsCompressor();
		g.gain.value = BOOST;
		lim.threshold.value = -6; lim.knee.value = 4; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.15;
		src.connect(g); g.connect(lim); lim.connect(boostCtx.destination); a.__boost = 1;
		if (boostCtx.resume) boostCtx.resume();
	} catch (e) { log("[voice] boost off: " + e); }
}
showMedia = function (r) {
	/* stickers on KaiOS 2.5: the browser can't show WebP, so the engine decodes it onto a canvas */
	if (viewer && viewer.id === r.id && /webp/.test(r.mime || "") && canWebp === false) {
		var bin = atob(r.data), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
		var d = decodeTo(u), blob = new Blob([u], { type: "image/webp" });
		viewer = { id: r.id, blob: blob, mime: r.mime, file: r.file || "sticker.webp" };
		if (!d) { showViewerHTML('<div class="vload">Couldn\'t show this sticker</div>'); soft("Back", "", "Save"); return; }
		showViewerHTML('<canvas class="stkbig" id="stkv"></canvas>'); stopAnims(); paint($("stkv"), d); soft("Back", "", "Save"); return;
	}
	if (/^audio\//.test(r.mime || "")) r = { id: r.id, data: r.data, file: r.file, mime: /ogg|opus/.test(r.mime) ? "audio/ogg" : r.mime };
	_showMedia(r);
	if (!viewer || !/^audio\//.test(viewer.mime || "")) return;
	var v = $("viewer"), a = $("vp"); if (!v || !a) return;
	loud(a);
	v.querySelector(".aud").insertAdjacentHTML("beforeend", '<div class="vbar"><i id="vbi"></i></div><div class="vtime"><span id="vcur">0:00</span><span id="vdur"></span></div><div class="vhint">Left/Right: 5 s &middot; 3: speed <b id="vsp">' + vSpeed + "x</b></div>");
	a.playbackRate = vSpeed;
	clearInterval(vTick);
	vTick = setInterval(function () { var x = $("vp"); if (!x || !viewer) return clearInterval(vTick);
		var d = isFinite(x.duration) ? x.duration : 0; $("vcur").textContent = fmtS(x.currentTime); $("vdur").textContent = d ? fmtS(d) : "";
		$("vbi").style.width = d ? Math.min(100, 100 * x.currentTime / d) + "%" : "0"; var ap = $("apos"); if (ap) ap.textContent = x.paused ? (x.ended ? "Finished" : "Paused") : "Playing"; }, 250);
	a.onerror = function () { log("[voice] can't play " + viewer.mime); var ap = $("apos"); if (ap) ap.textContent = "This phone can't play this audio - Save it and try the Music app"; };
};
document.addEventListener("keydown", function (e) {
	if (!viewer || !/^audio\//.test(viewer.mime || "")) return;
	var a = $("vp"); if (!a) return;
	if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); e.stopPropagation(); try { a.currentTime = Math.max(0, a.currentTime + (e.key === "ArrowRight" ? 5 : -5)); } catch (x) {} }
	else if (e.key === "3") { e.preventDefault(); e.stopPropagation(); vSpeed = vSpeed === 1 ? 1.5 : vSpeed === 1.5 ? 2 : 1; a.playbackRate = vSpeed; var sp = $("vsp"); if (sp) sp.textContent = vSpeed + "x"; }
}, true);

/* ================= wrap app.js ================= */
var _avatar = avatar;
avatar = function (c, cls) {
	var h = _avatar(c, cls);
	if (!c || !c.jid) return h;
	wantAvatar(c.jid);
	h = h.replace('<div class="av', '<div data-jid="' + esc(c.jid) + '" class="av');
	if (avMem[c.jid]) h = h.replace(/(<div [^>]*class="av[^"]*"[^>]*>)[\s\S]*<\/div>$/, '$1<img class="avimg" alt="" src="' + avMem[c.jid] + '"></div>');
	return h;
};

var lastCall = null, declinedId = null;
var _handle = handle;
handle = function (m) {
	if (m.type === "avatar") return gotAvatar(m);
	if (m.type === "pair_code") return gotPairCode(m);
	if (m.type === "error" && page === "pair" && /not connected yet/i.test(m.message || "")) { log("[pair] ignored: " + m.message); return; }
	if (m.type === "qr" && W.WACStage) W.WACStage("qr shown");
	if (m.type === "auth_ok" && m.state === "open") pairCode = null;
	if (m.type === "business_profile") return showBusiness(m);
	if (m.type === "status_list") { statusItems = m.items || []; unseenStatus = {}; statusItems.forEach(function (x) { unseenStatus[x.from || x.jid] = 1; });
		if (page === "chats" && tab === 1 && !menu) return renderStatusTab(); if (page === "chats" && tab !== 1) return; }
	if (m.type === "community_groups") return showCommunityGroups(m);
	if (m.type === "call") { lastCall = { id: m.id, jid: m.from, name: m.name, video: m.video, done: false }; }
	if (m.type === "call_end" && lastCall && !lastCall.done && (!m.id || m.id === lastCall.id)) { lastCall.done = true; logCall(lastCall, "incoming (not answered here)"); }
	if (m.type === "media" && stkWait[m.id]) { try { gotSticker(m.id, b64bytes(m.data)); } catch (e) { log("sticker: " + e); } if (!viewer || viewer.id !== m.id) return; }
	if (m.type === "message" && m.item && (m.item.type === "poll_vote" || m.item.type === "event_rsvp")) return;
	if (m.type === "history" && m.items) m.items = m.items.filter(function (x) { return x.type !== "poll_vote" && x.type !== "event_rsvp"; });
	if (m.type === "qr" || (m.type === "state" && (m.qr || m.state === "open")) || m.type === "auth_ok" || m.type === "pair_code") { try { if (W.__wacConnGood) W.__wacConnGood(); } catch (e) {} }
	if (m.type === "send_failed" && m.cid) { var fm = null, fj2 = null; for (var fj in msgs) (msgs[fj] || []).forEach(function (x) { if (x.cid === m.cid) { fm = x; fj2 = fj; } });
		if (fm) { fm.pending = false; fm.failed = true; fm.text = (fm.text || "") + " (not sent)"; refreshFor(fj2); } return; }
	if (m.type === "auth_ok" || (m.type === "state" && m.state === "open")) setTimeout(function () { pumpAvatars(); runDue(); }, 2000);
	return _handle(m);
};

var _bubble = bubble;
bubble = function (m, i, a) {
	var h = _bubble(m, i, a), extra = "";
	if (m.type === "sticker" && m.type !== "revoked" && !m.viewOnce) {
		/* the sticker itself instead of the "Sticker" line */
		h = h.replace(/<img class="mthumb"[^>]*>/, "").replace(/<div class="md">[\s\S]*?<\/div>/, '<canvas class="stk" data-id="' + esc(m.id || "") + '" width="96" height="96"></canvas>');
	}
	if (m.type === "poll" && m.poll && m.poll.options) {
		var r = pollCounts(m.poll), max = 1, mine = m.poll.mine || [];
		for (var o in r.c) if (r.c[o] > max) max = r.c[o];
		extra += '<div class="pollres">' + m.poll.options.map(function (o) {
			return '<div class="po"><span class="pn">' + (mine.indexOf(o) >= 0 ? "\u2713 " : "") + esc(o) + '</span><span class="pc">' + r.c[o] + '</span><div class="pb"><i style="width:' + Math.round(100 * r.c[o] / max) + '%"></i></div></div>'; }).join("") +
			'<div class="pv">' + r.voters + (r.voters === 1 ? " vote" : " votes") + " \u00b7 Options to vote</div></div>";
		h = h.replace(/<span class="tx">[\s\S]*?<\/span>/, '<span class="tx"><b>' + esc(String(m.text || "").split("\n")[0].replace(/^Poll: /, "")) + "</b></span>");
	}
	if (m.type === "event" && m.event) {
		var e = m.event, c = rsvpCounts(e);
		extra += '<div class="evcard"><div class="evn">Event: ' + esc(e.name || "Event") + (e.canceled ? " (cancelled)" : "") + "</div>" +
			(e.start ? '<div class="evt">' + esc(fmtTime(e.start * 1000)) + "</div>" : "") + (e.location ? '<div class="evt">Where: ' + esc(e.location) + "</div>" : "") +
			(e.description ? '<div class="evd">' + esc(e.description).slice(0, 160) + "</div>" : "") +
			'<div class="pv">' + c[1] + " going \u00b7 " + c[3] + " maybe" + (e.mine ? " \u00b7 you: " + { 1: "going", 2: "not going", 3: "maybe" }[e.mine] : "") + "</div></div>";
		h = h.replace(/<span class="tx">[\s\S]*?<\/span>/, "");
	}
	if (!m.media && m.type !== "revoked" && YT.test(String(m.text || ""))) extra += ytCard(m.text);
	if (extra) h = h.replace('<span class="meta">', extra + '<span class="meta">');
	return h;
};

var _renderChat = renderChat;
renderChat = function (keep) { stopAnims(); _renderChat(keep); screen.classList.add("wall");
	if (!screen.querySelector(".e2e") && !(msgs[current] || []).some(function (m) { return m.older; })) screen.insertAdjacentHTML("afterbegin", '<div class="e2e">' + Ico("lock") + " Messages are end-to-end encrypted. Only people in this chat can read them.</div>");
	drawStickers(); };
var _renderChats = renderChats;
renderChats = function () {
	stopAnims(); screen.classList.remove("wall");
	if (tab === 1 && !filter && !showArchived) { page = "chats"; brandTitle(); setStatus(statusText()); return renderStatusTab(); }
	if (tab === 2 && !filter && !showArchived) { page = "chats"; brandTitle(); setStatus(statusText()); return renderCallsTab(); }
	_renderChats();
	if (!filter && !showArchived) { brandTitle(); syncRail();
		/* green ring around people who posted a status you have not seen */
		var avs = screen.querySelectorAll(".row.chat .av[data-jid]"); for (var i = 0; i < avs.length; i++) if (unseenStatus[avs[i].getAttribute("data-jid")]) avs[i].classList.add("hasst");
		var s = screen.querySelector(".row.selected"); if (s) scrollNear(s); }
};

var _preview = preview;
preview = function (m) { if (m && m.type === "event" && m.event) return "Event: " + (m.event.name || "Event"); return _preview(m); };

var _msgMenu = msgMenu;
msgMenu = function (m) {
	_msgMenu(m);
	if (!menu || m.type === "revoked") return;
	var add = [];
	if (m.type === "poll" && m.poll && m.poll.options) add.push(["Poll results", function () { pollResults(m); }]);
	if (m.type === "event" && m.event) add.push(["Event: reply / remind", function () { eventMenu(m); }]);
	var ll = latLon(m); if (ll) {
		add.unshift(["Open in maps", function () { openUrl("https://www.google.com/maps/search/?api=1&query=" + ll.lat + "," + ll.lon); }]);
		add.push(["Open in OpenStreetMap", function () { openUrl("https://www.openstreetmap.org/?mlat=" + ll.lat + "&mlon=" + ll.lon + "#map=17/" + ll.lat + "/" + ll.lon); }]);
		add.push(["Copy coordinates", function () { try { var t = document.createElement("textarea"); t.value = ll.lat + ", " + ll.lon; document.body.appendChild(t); t.select(); document.execCommand("copy"); t.remove(); toast("Copied " + t.value); } catch (e) { toast(ll.lat + ", " + ll.lon); } }]);
	}
	if (m.type === "sticker" && m.id) add.push(["Save sticker to my stickers", function () { dbGet("stickers", "m:" + m.id).then(function (s) { if (s) { dbPut("stickers", "s:" + hashBytes(s.data), { data: s.data, t: Date.now() }); toast("Saved"); } else { loadSticker(m); toast("Loading the sticker - try again in a moment"); } }); }]);
	if (YT.test(String(m.text || m.caption || ""))) add.push(["Open YouTube video", function () { openYouTube(m); }]);
	add.push(["Remind me about this", function () { remindMe(m); }]);
	add.push(["Add to to-do list", function () { addTodo(preview(m) || "Message", m.jid || current); }]);
	menu.items = add.concat(menu.items); drawMenu();
};

var _endCall = endCall;
endCall = function (msg) {
	if (lastCall && !lastCall.done && msg === "Call declined") { lastCall.done = true; declinedId = lastCall.id; logCall(lastCall, "declined"); }
	return _endCall(msg);
};
var _showContactInfo = showContactInfo;
showContactInfo = function (u) {
	_showContactInfo(u);
	var j = u.jid || current;
	if (menu && u.business) { menu.items.splice(2, 0, ["Business profile", function () { send({ type: "business_profile", jid: j }); toast("Loading..."); }]); drawMenu(); }
};
var _showGroupInfo = showGroupInfo;
showGroupInfo = function (g) {
	_showGroupInfo(g);
	if (!menu) return;
	var add = [];
	if (g.description) add.push(info(g.description.slice(0, 120)));
	if (g.community) add.push(["Community groups", function () { send({ type: "community_groups", jid: g.jid, name: g.subject }); toast("Loading..."); }]);
	else if (g.parent) add.push(["Other groups in this community", function () { send({ type: "community_groups", jid: g.parent, name: "Community" }); toast("Loading..."); }]);
	if (add.length) { menu.items.splice.apply(menu.items, [2, 0].concat(add)); drawMenu(); }
};
var _optionsMenu = optionsMenu;
optionsMenu = function () {
	_optionsMenu();
	if (!menu) return;
	if (page === "chats") {
		menu.items.splice(1, 0, ["Planner (scheduled, reminders, to-do)", plannerMenu], ["Calls", callHistory]);
		menu.items = menu.items.filter(function (it) { return !/^Notifications/.test(typeof it[0] === "string" ? it[0] : (it[0] && it[0].text) || ""); });
		menu.items.push(["App lock" + (lockOn() ? ": on" : ": off"), lockMenu]);
		menu.items.push(["Connection: " + ({ auto: "Auto", tcp: "TCP socket", ws: "WebSocket", relay: "Relay" }[W.WACConn ? WACConn.get() : "auto"] || "Auto"), connectionMenu]);
		menu.items.push(["Quit WA Core", quitApp]);
		menu.items.push(["Profile photos: " + (lsGet("wac-avatars", true) ? "on" : "off"), function () { lsSet("wac-avatars", !lsGet("wac-avatars", true)); avMem = {}; renderChats(); }]);
		drawMenu();
	} else if (page === "chat" && !selMode) {
		var j = current;
		for (var i = 0; i < menu.items.length; i++) if (/^Send sticker/.test(typeof menu.items[i][0] === "string" ? menu.items[i][0] : "")) menu.items[i] = ["Send sticker", openPicker];
		for (var k = 0; k < menu.items.length; k++) if (/^(Send location|Share location|Location)/.test(typeof menu.items[k][0] === "string" ? menu.items[k][0] : "")) menu.items[k] = ["Send location / place", sendPlace];
		menu.items.splice(1, 0, ["Schedule message", function () { scheduleMessage(j); }], ["Create event", function () { createEvent(j); }], ["Scheduled for this chat", function () { scheduledList(j); }]);
		drawMenu();
	}
};

})();
