/* app.js - WA Core: a KaiOS phone client for a WhatsApp bridge server YOU run.
   This app speaks a small JSON-over-WebSocket protocol to your own server (see PROTOCOL.md). It contains no
   WhatsApp protocol and never connects to WhatsApp itself - your server does that. Works on KaiOS 3.0 / 4.0.
   Screens: home, settings (server URL + token), connecting, pair (QR), chats, chat. */
(function () {
"use strict";
var $ = function (id) { return document.getElementById(id); };
var screen = $("screen"), statusEl = $("status"), titleEl = $("title");
var SL = $("soft-left"), SC = $("soft-center"), SR = $("soft-right");
function soft(a, b, c) { document.body.classList.toggle("inchat", !!document.getElementById("mi")); document.body.classList.toggle("oncall", page === "call"); SL.textContent = a || ""; SC.textContent = b || ""; SR.textContent = c || ""; }
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
function log(s) { if (window.WALog) WALog.add(s); }
function setStatus(s, html) { if (html || /^<span/.test(s)) statusEl.innerHTML = s; else statusEl.textContent = s; }

/* ---- saved settings: your server's WebSocket URL and access token ---- */
var USB_URL = "ws://127.0.0.1:8787/ws";
var cfg = { url: "", token: "", notify: true };
try { var s0 = JSON.parse(localStorage.getItem("wabridge") || "{}"); for (var k in s0) cfg[k] = s0[k]; } catch (e) {}
function saveCfg() { try { localStorage.setItem("wabridge", JSON.stringify(cfg)); } catch (e) {} }

/* ---- state ---- */
var ws = null, authed = false, page = "home", sel = 0, chats = [], msgs = {}, current = null, curName = "";
var qrValue = "", waState = "", manualClose = false, reconnectT = 0, backoff = 2000;

/* ================= WebSocket to YOUR server ================= */
function send(obj) { if (ws && ws.readyState === 1 && authed) { try { ws.send(JSON.stringify(obj)); return true; } catch (e) { log("send: " + e.message); } } return false; }
var hbWarned = false, C0 = window.WB_CONFIG || {}, tryN = 0, racers = [], hbT = 0, lastRx = 0, discovered = null;
/* ---- two transports with the same shape: { readyState, send(str), close(), onopen, onmessage(ev), onclose(ev) } ---- */
function WSx(url) { return new WebSocket(url); }
function HTTPx(base) {
	var T = { readyState: 0, url: base + "/poll", sid: "p" + Date.now() + Math.random().toString(36).slice(2, 7), out: [], busy: false, dead: false, fails: 0 };
	function xhr() { try { return new XMLHttpRequest({ mozSystem: true }); } catch (e) { return new XMLHttpRequest(); } }
	function loop() {
		if (T.dead || T.busy) return; T.busy = true;
		var x = xhr(), out = T.out.splice(0);
		x.open("POST", T.url, true); x.timeout = 30000; x.setRequestHeader("Content-Type", "application/json");
		x.onload = function () {
			T.busy = false; if (T.dead) return;
			if (x.status !== 200) return fail();
			T.fails = 0; if (T.readyState !== 1) { T.readyState = 1; T.onopen && T.onopen(); }
			var list = []; try { list = JSON.parse(x.responseText || "[]"); } catch (e) {}
			list.forEach(function (m) { T.onmessage && T.onmessage({ data: JSON.stringify(m) }); });
			setTimeout(loop, 0);
		};
		x.onerror = x.ontimeout = function () { T.busy = false; T.out = out.concat(T.out); fail(); };
		x.send(JSON.stringify({ sid: T.sid, out: out, hello: T.readyState !== 1 ? 1 : undefined }));
	}
	function fail() { if (++T.fails >= (T.readyState === 1 ? 3 : 1)) { T.close(); } else setTimeout(loop, 1000); }
	T.send = function (str) { try { T.out.push(JSON.parse(str)); } catch (e) {} if (!T.busy) loop(); else { /* kick the hanging poll */ var k = xhr(); k.open("POST", T.url, true); k.setRequestHeader("Content-Type", "application/json"); var o = T.out.splice(0); k.onload = function () { try { JSON.parse(k.responseText || "[]").forEach(function (m) { T.onmessage && T.onmessage({ data: JSON.stringify(m) }); }); } catch (e) {} }; k.send(JSON.stringify({ sid: T.sid, out: o })); } };
	T.close = function () { if (T.dead) return; T.dead = true; T.readyState = 3; T.onclose && T.onclose({ code: 1006 }); };
	setTimeout(loop, 0);
	return T;
}
function hostOf(u) { var m = /^wss?:\/\/([^\/:]+)(?::(\d+))?/i.exec(u || ""); return m ? { h: m[1], p: m[2] || "8787" } : null; }
function routes() {
	/* no servers: the WhatsApp engine runs inside this app (localserver.js) */
	return { list: [{ kind: "local", url: "local", label: "this phone" }], toks: ["local"] };
}
function stopRacers(keep) { racers.forEach(function (r) { if (r.t !== keep) { r.lost = true; try { r.t.onclose = null; r.t.close(); } catch (e) {} } }); racers = []; }
function connect() {
	manualClose = false; clearTimeout(reconnectT); stopRacers(null);
	if (ws) { try { ws.onclose = null; ws.close(); } catch (e) {} ws = null; }
	var R = routes(); tries++; opened = false; authed = false;
	cfg.url = R.list.map(function (r) { return r.label; }).join(", ");
	setStatus("connecting"); renderConnecting("Trying " + R.list.length + " routes at once...");
	var pending = 0, won = false, why = [];
	R.list.forEach(function (rt) {
		R.toks.forEach(function (tk) {
			
			var t; try { t = rt.kind === "local" ? LocalBridge() : rt.kind === "ws" ? WSx(rt.url) : HTTPx(rt.url); } catch (e) { why.push(rt.label + ": " + e.message); return; }
			var r = { t: t, rt: rt, ok: false }; racers.push(r); pending++;
			var to = rt.kind === "local" ? 0 : setTimeout(function () { if (!won && !r.ok) { why.push(rt.label + ": timeout"); try { t.close(); } catch (e) {} } }, 9000);
			t.onopen = function () { opened = true; try { t.send(JSON.stringify({ type: "auth", token: tk })); } catch (e) {} };
			t.onmessage = function (ev) {
				var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
				if (!won && m.type === "auth_ok") {
					won = true; r.ok = true; clearTimeout(to); stopRacers(t);
					ws = t; cfg.url = rt.url; cfg.token = tk; via = rt.label; lastFail = "";
					t.onmessage = function (e2) { var mm; try { mm = JSON.parse(e2.data); } catch (x) { return; } lastRx = Date.now(); if (mm.type !== "pong") handle(mm); };
					t.onclose = lost; lastRx = Date.now(); startHeartbeat(); log("connected via " + rt.label);
					handle(m); return;
				}
				if (!won && m.type === "auth_error") why.push(rt.label + ": token rejected");
			};
			t.onclose = function () { clearTimeout(to); if (won) return; if (!r.ok) why.push(rt.label + ": no answer"); if (--pending <= 0) allFailed(why); };
		});
	});
	if (!pending) allFailed(why);
	
}
var via = "";
function allFailed(why) {
	authed = false; setStatus("offline");
	lastFail = why.filter(function (w, i) { return why.indexOf(w) === i; }).slice(0, 4).join("; ") || "nothing answered";
	if (manualClose) return;
	backoff = Math.min(backoff * 1.4, 15000);
	reconnectT = setTimeout(connect, backoff);
	if (page !== "settings") renderConnecting("No route worked yet. Retrying...");
}
function lost(ev) {
	clearInterval(hbT); authed = false; ws = null; setStatus("offline");
	lastFail = "connection via " + via + " dropped (code " + (ev && ev.code) + ")";
	if (manualClose) return;
	backoff = 1500; reconnectT = setTimeout(connect, backoff);
	if (page !== "settings") renderConnecting("Connection lost. Reconnecting...");
}
/* heartbeat: keeps Wi-Fi/NAT from silently dropping the line, and notices a dead one fast */
function startHeartbeat() {
	clearInterval(hbT);
	hbT = setInterval(function () {
		if (!ws || ws.readyState !== 1) return;
		try { ws.send(JSON.stringify({ type: "ping" })); } catch (e) {}
		if (Date.now() - lastRx > 45000) {
			/* 1.6: in this phone's own engine (no server) a long quiet spell means the engine is busy, not gone:
			   tearing it down here restarted the WhatsApp connection over and over and the QR never came. */
			if (window.LocalBridge && (!ws.url || /local|phone/i.test(String(ws.url || via || "")))) { if (!hbWarned) { hbWarned = true; log("engine busy for " + Math.round((Date.now() - lastRx) / 1000) + " s - waiting (not restarting)"); } return; }
			log("no reply in 45 s - reconnecting"); var w = ws; ws = null; try { w.onclose = null; w.close(); } catch (e) {} lost({ code: "timeout" }); }
		else hbWarned = false;
	}, 15000);
}
/* find the server on the home network even if the computer's address changed: probe x.x.x.1-254:8787/hello */
var discovering = false;
function discover() {
	var base = hostOf(C0.url) || hostOf(cfg.manual ? cfg.url : "");
	if (discovering || !base || !/^\d+\.\d+\.\d+\.\d+$/.test(base.h)) return;
	discovering = true; var pre = base.h.split(".").slice(0, 3).join("."), n = 0, found = false;
	log("scanning " + pre + ".x for the server");
	function probe(i) {
		var x; try { x = new XMLHttpRequest({ mozSystem: true }); } catch (e) { x = new XMLHttpRequest(); }
		x.open("GET", "http://" + pre + "." + i + ":" + base.p + "/hello", true); x.timeout = 2500;
		x.onload = function () { if (!found && /wabridge/.test(x.responseText || "")) { found = true; discovered = { h: pre + "." + i, p: base.p }; log("found server at " + discovered.h); clearTimeout(reconnectT); connect(); } done(); };
		x.onerror = x.ontimeout = done; try { x.send(); } catch (e) { done(); }
	}
	var next = 1, live = 0;
	function done() { live--; if (next <= 254 && !found) start(); else if (live <= 0) discovering = false; }
	function start() { while (live < 24 && next <= 254) { live++; probe(next++); } }
	start();
}
function disconnect() { manualClose = true; clearTimeout(reconnectT); clearInterval(hbT); stopRacers(null); if (ws) try { ws.onclose = null; ws.close(); } catch (e) {} ws = null; authed = false; }

/* ================= data from the server ================= */
var wasSel = false, drafts = {}, typingT = 0, viewer = null, call = null, ringT = 0, rec = null, recT = 0, replyTo = null, selMode = false, msel = -1, filter = "";
var toastT = 0; function toast(t) {
	var el = $("toast"); if (!el) { el = document.createElement("div"); el.id = "toast"; document.body.appendChild(el); }
	el.textContent = t; el.className = "show"; clearTimeout(toastT); toastT = setTimeout(function () { el.className = ""; }, 2400);
}
var pres = {};   /* jid -> { online, lastSeen, state, t } */
function presText(j) {
	var p = pres[j]; if (!p) return "";
	if (p.state && Date.now() - p.t < 15000) return '<span class="typing">' + (p.state === "recording" ? "recording" : "typing") + '<i></i><i></i><i></i></span>';
	if (p.online) return "online";
	if (p.lastSeen) return "last seen " + when(p.lastSeen) + (new Date(tms(p.lastSeen)).toDateString() === new Date().toDateString() ? "" : " " + hhmm(new Date(tms(p.lastSeen))));
	return "";
}
function statusText() { return page === "chat" ? (waState === "open" ? presText(current) : "offline") : (waState === "open" ? "online" : waState || ""); }

function handle(m) {
	switch (m.type) {
	case "auth_ok": authed = true; backoff = 2000; waState = m.state || ""; loadCachedChats(); if (m.chats) setChats(m.chats);
		if (waState === "open") { if (page !== "chat") renderChats(); else renderChat(true); send({ type: "get_chats" }); if (current) send({ type: "get_history", jid: current, limit: 40 }); }
		else renderPair();
		setStatus(statusText()); break;
	case "auth_error": authed = false; lastFail = "token rejected - run ./install-phone.sh on the computer"; renderError(m.message || "The server rejected the token."); break;
	case "state": waState = m.state || ""; setStatus(statusText());
		if (m.qr) { qrValue = m.qr; if (page !== "chats" && page !== "chat") renderPair(); }
		if (waState === "open") { qrValue = ""; if (page === "pair" || page === "connecting") renderChats(); }
		else if (waState === "close" && m.qr && (page === "chats" || page === "chat") && !menu) { renderPair(); } break;
	case "qr": qrValue = m.value || ""; if (page !== "chats" && page !== "chat") renderPair(); break;
	case "logged_out": loggedOut = true; chats = []; msgs = {}; current = null; try { localStorage.removeItem(CHATS_KEY); } catch (e) {} break;
	case "merged": mergeLocal(m.from, m.to); break;
	case "chats": setChats(m.items || []); if (page === "chats" && !menu) renderChats(); break;
	case "message": addMessage(m.item); refreshFor(m.item.jid); notify(m.item); break;
	case "sent": addMessage(m.item); refreshFor(m.item.jid); break;
	case "ack": setAck(m.jid, m.id, m.ack); break;
	case "history": mergeHistory(m.jid, m.items || []); if (page === "chat" && current === m.jid && !menu) renderChat(selMode); break;
	case "deleted": var a = msgs[m.jid] || []; for (var i = 0; i < a.length; i++) if (a[i].id === m.id) { if (m.everyone) { a[i].type = "revoked"; a[i].text = "You deleted this message"; a[i].media = false; } else a.splice(i, 1); break; } refreshFor(m.jid); break;
	case "media": showMedia(m); break;
	case "toast": toast(m.text); break;
	case "mem_level": memLevel(m); break;
	case "number": if (m.jid) openChat({ jid: m.jid, name: "+" + String(m.number).replace(/\D/g, "") }); else toast("Not on WhatsApp"); break;
	case "call": incomingCall(m); break;
	case "call_end": if (call && call.id === m.id) endCall("Call ended"); break;
	case "error": log("server: " + m.message); if (viewer && viewer.loading) closeViewer(); if (page === "chat" || page === "chats" || page === "call") toast(m.message); else renderError(m.message); break;
	case "pong": break;
	case "presence": var pp = pres[m.jid] || (pres[m.jid] = {});
		if (m.state !== undefined) { pp.state = m.state; pp.t = Date.now(); } if (m.online !== undefined) { pp.online = m.online; if (m.lastSeen) pp.lastSeen = m.lastSeen; }
		if (page === "chat" && current === m.jid && !menu) { setStatus(statusText()); clearTimeout(pres.t0); pres.t0 = setTimeout(function () { if (page === "chat") setStatus(statusText()); }, 15500); } break;
	case "status": statusSeen = false; if (page === "chats") toast("New status from " + (m.item.author || "a contact")); break;
	case "status_list": showStatusList(m.items || []); break;
	case "starred": showMessageList("Starred messages", m.items || []); break;
	case "group_info": showGroupInfo(m.info); break;
	case "group_list": break;
	case "group_created": toast("Group created"); openChat({ jid: m.jid, name: m.name }); break;
	case "invite": showMenu("Invite link", [[m.link, function () {}], ["Reset link", function () { if (confirm("Make a new link? The old one stops working.")) send({ type: "group_invite", jid: m.jid, reset: true }); }]]); break;
	case "contact_info": showContactInfo(m.info); break;
	case "picture": if (m.data) { showViewerHTML('<img src="data:image/jpeg;base64,' + m.data + '">'); viewer = { pic: true }; soft("Back", "", ""); } else toast("No profile photo"); break;
	case "block_list": showMenu("Blocked (" + (m.items || []).length + ")", (m.items || []).map(function (b) { return [b.name, function () { if (confirm("Unblock " + b.name + "?")) send({ type: "block", jid: b.jid, on: false }); }]; }).concat(m.items && m.items.length ? [] : [["Nobody is blocked", function () {}]])); break;
	case "me": showProfile(m.info || {}); break;
	default: log("unknown server msg: " + m.type);
	}
}
var loggedOut = false;
/* the engine learned that a LID and a phone number are the same person: fold the two chats into one */
function mergeLocal(from, to) {
	var a = msgs[from] || [], b = msgs[to] || (msgs[to] = []);
	a.forEach(function (m) { m.jid = to; if (!b.some(function (x) { return x.id && x.id === m.id; })) b.push(m); });
	b.sort(function (x, y) { return tms(x.time) - tms(y.time); }); delete msgs[from];
	var fc = null, tc = null;
	for (var i = 0; i < chats.length; i++) { if (chats[i].jid === from) fc = chats[i]; if (chats[i].jid === to) tc = chats[i]; }
	if (fc) { if (!tc) fc.jid = to; else { if (tms(fc.time) > tms(tc.time)) { tc.time = fc.time; tc.last = fc.last; } tc.unread = (tc.unread || 0) + (fc.unread || 0); chats.splice(chats.indexOf(fc), 1); } }
	if (current === from) current = to;
	if (unseen[from]) { var u = unseen[to] || (unseen[to] = { n: 0 }); u.n += unseen[from].n; u.last = unseen[from].last; delete unseen[from]; }
	burst = burst.map(function (j) { return j === from ? to : j; });
	sortChats(); saveChatsSoon();
	if (page === "chat" && current === to && !menu) renderChat(true); else if (page === "chats" && !menu) renderChats();
}
function refreshFor(jid) { if (menu || viewer || page === "call") return; if (page === "chat" && current === jid) renderChat(true); else if (page === "chats") renderChats(); }
var CHATS_KEY = "walite-chats", chatsSaveT = 0;
function saveChatsSoon() {
	clearTimeout(chatsSaveT);
	chatsSaveT = setTimeout(function () {
		try { localStorage.setItem(CHATS_KEY, JSON.stringify(chats.slice(0, 60).map(function (c) {
			return { jid: c.jid, name: c.name, phone: c.phone, last: c.last, time: c.time, unread: c.unread || 0, group: c.group, pinned: c.pinned, muted: c.muted, archived: c.archived, lastMe: c.lastMe, lastAck: c.lastAck }; }))); } catch (e) {}
	}, 1500);
}
function loadCachedChats() { try { var a = JSON.parse(localStorage.getItem(CHATS_KEY) || "[]"); if (a.length && !chats.length) { chats = a; sortChats(); } } catch (e) {} }
function setChats(items) {
	if (!items.length && chats.length && !loggedOut) return;   /* an empty list while starting up is "not read yet", not "no chats" */
	setTimeout(function () { if (pendingOpen && chats.length) { var j = pendingOpen; pendingOpen = null; openFromNotification(j); } }, 0);
	var byJid = {}; chats.forEach(function (c) { byJid[c.jid] = c; });
	chats = items.map(function (c) { var o = byJid[c.jid]; if (o && o.lastMe !== undefined && !c.lastMe) { c.lastMe = o.lastMe; c.lastAck = o.lastAck; } return c; });
	sortChats(); saveChatsSoon();
}
function sortChats() { chats.sort(function (a, b) { return tms(b.time) - tms(a.time); }); if (sel >= chats.length) sel = Math.max(0, chats.length - 1); }
function tms(t) { return !t ? 0 : t < 1e12 ? t * 1000 : t; }
/* one message in, never twice: match by WhatsApp id, and match our own sends by the id we gave them (cid) */
function addMessage(it) {
	if (!it || !it.jid) return;
	var a = msgs[it.jid] || (msgs[it.jid] = []), found = -1;
	for (var i = 0; i < a.length; i++) { if ((it.id && a[i].id === it.id) || (it.cid && a[i].cid === it.cid)) { found = i; break; } }
	if (found >= 0) { var old = a[found], keepMedia = old.media && !it.media, ot = old.type, of = old.file; for (var k in it) if (it[k] !== undefined && it[k] !== null) old[k] = it[k]; if (keepMedia) { old.media = true; old.type = ot; old.file = of; } old.pending = false; if ((old.ack || 0) < (it.ack || 0)) old.ack = it.ack; }
	else { it._new = true; a.push(it); }
	a.sort(function (x, y) { return tms(x.time) - tms(y.time); });
	if (a.length > 300) a.splice(0, a.length - 300);
	var c = chatFor(it.jid, it.author || "");
	if (found < 0 || it.cid) { c.last = preview(it); c.lastMe = !!it.fromMe; c.lastAck = it.ack || 0; c.time = it.time || Date.now(); }
	saveChatsSoon();
	if (found < 0 && !it.fromMe && !(page === "chat" && current === it.jid && !document.hidden)) c.unread = (c.unread || 0) + 1;
	sortChats();
}
function scrollNear(el) {   /* Gecko 48 rejects scrollIntoView options; scroll the box by hand there */
	try { el.scrollIntoView({ block: "nearest" }); return; } catch (e) {}
	var box = el.parentNode; while (box && box !== document.body && box.scrollHeight <= box.clientHeight) box = box.parentNode;
	if (!box || box === document.body) { try { el.scrollIntoView(false); } catch (e2) {} return; }
	var top = el.offsetTop - box.offsetTop, bot = top + el.offsetHeight;
	if (top < box.scrollTop) box.scrollTop = top; else if (bot > box.scrollTop + box.clientHeight) box.scrollTop = bot - box.clientHeight;
}
function chatFor(jid) { for (var j = 0; j < chats.length; j++) if (chats[j].jid === jid) return chats[j]; var c = { jid: jid, name: "+" + jid.split("@")[0] }; chats.push(c); return c; }
function mergeHistory(jid, items) {
	/* keep what the history doesn't have yet: our unconfirmed sends, and anything newer than the history's last message */
	var lastT = items.length ? Math.max.apply(null, items.map(function (x) { return tms(x.time); })) : 0, ids = {};
	items.forEach(function (x) { if (x.id) ids[x.id] = 1; });
	var pend = (msgs[jid] || []).filter(function (x) { return x.pending || (x.id && !ids[x.id] && tms(x.time) >= lastT); });
	msgs[jid] = [];
	items.forEach(function (it) { it.jid = jid; addMessage(it); });
	(msgs[jid] || []).forEach(function (x) { x._new = false; });
	pend.forEach(function (p) { var dup = msgs[jid].some(function (x) { return (p.id && x.id === p.id) || (p.pending && x.fromMe && x.text === p.text && Math.abs(tms(x.time) - tms(p.time)) < 120000); }); if (!dup) msgs[jid].push(p); });
	msgs[jid].sort(function (x, y) { return tms(x.time) - tms(y.time); });
	var c = chatFor(jid); if (page === "chat" && current === jid) c.unread = 0;
}
function setAck(jid, id, ack) {
	var a = msgs[jid] || []; for (var i = 0; i < a.length; i++) if (a[i].id === id) { if ((a[i].ack || 0) < ack) a[i].ack = ack; break; }
	var c = null; for (var j = 0; j < chats.length; j++) if (chats[j].jid === jid) c = chats[j];
	if (c && c.lastMe && (c.lastAck || 0) < ack) c.lastAck = ack;
	refreshFor(jid);
}
function preview(m) {
	if (m.type === "revoked") return "This message was deleted";
	var ic = { image: "Photo", video: "Video", audio: "Audio", ptt: "Voice message", document: (m.file || "Document"), sticker: "Sticker", location: "Location", vcard: "Contact", poll: "Poll" }[m.type];
	return ic ? ic + (m.text && m.type !== "document" && m.text !== ic ? ": " + m.text : "") : (m.text || "");
}
/* ---- notifications (kaios.dev push-notification guide): persistent ones through the service worker when
   available (tap opens the chat even if the app was closed), plain Notification otherwise. One per chat (tag). */
var swReg = null;
try {
	/* on low-RAM (lite) phones start the service worker 20 s later, so it never loads at the same moment as the
	   WhatsApp engine - the two together were the biggest memory spike while starting */
	if (navigator.serviceWorker) setTimeout(function () { navigator.serviceWorker.register("sw.js").then(function (r) { swReg = r; log("service worker ready"); }, function (e) { log("service worker: " + e); }); }, (typeof WebAssembly !== "object" || window.__kaiLite) ? 20000 : 0);
	if (navigator.serviceWorker) navigator.serviceWorker.addEventListener("message", function (e) { if (e.data && e.data.type === "open_chat") openFromNotification(e.data.jid); });
	if (navigator.mozSetMessageHandler) {   /* KaiOS 2.5: clients.openApp({msg}) and old-style notification taps arrive as system messages */
		navigator.mozSetMessageHandler("serviceworker-notification", function (m) { openFromNotification(m && (m.msg || m)); });
		navigator.mozSetMessageHandler("notification", function (m) { if (m && m.clicked) openFromNotification(m.tag); });
	}
} catch (e) {}
var pendingOpen = (/#chat=([^&]+)/.exec(location.hash || "") || [])[1];
if (pendingOpen) pendingOpen = decodeURIComponent(pendingOpen);
function openFromNotification(jid) {
	if (!jid || typeof jid !== "string") return;
	if (!chats.length) { pendingOpen = jid; return; }
	closeMenuSilently(); openChat(chatFor(jid));
}
function closeMenuSilently() { if (menu) { menu = null; var mm = $("menu"); if (mm) mm.hidden = true; } }
/* settings: preview text, sound, vibration, background connection */
["notifyPreview", "notifySound", "notifyVibrate", "background"].forEach(function (k) { if (cfg[k] === undefined) cfg[k] = true; });
/* 3.7: waking a closed app is opt-in on KaiOS 3/4, because there the system brings the window to the front.
   KaiOS 2.5 wakes it hidden, so it stays on there. While the app is open (even in the background) it is always connected. */
if (cfg.wakeClosed === undefined) cfg.wakeClosed = !!navigator.mozAlarms;
function tellSW() {   /* sw.js can't read localStorage: leave the choice where it can see it */
	try { if (self.caches) caches.open("wab-cfg").then(function (c) { return c.put("/wake", new Response(cfg.background && cfg.wakeClosed ? "1" : "0")); }).catch(function () {}); } catch (e) {}
}
var unseen = {};            /* jid -> { n, last } messages not yet read, for "3 new messages" */
var burst = [], burstT = 0;  /* messages arriving together (after being offline) are summarised, not one buzz each */
function notifyOpts(tag, body, extra) {
	var o = { body: body, icon: "/icons/icon-112.png", tag: tag, data: { jid: tag }, silent: !cfg.notifySound,
		mozbehavior: { vibrationPattern: cfg.notifyVibrate ? [200, 120, 200] : [], noscreen: false, showOnlyOnce: false } };
	for (var k in extra || {}) o[k] = extra[k];
	return o;
}
/* KaiOS 2.5 (Gecko 48) often accepts a service-worker notification and then never shows it, so it gets
   plain notifications; KaiOS 3/4 use the service worker, which also works while the app is in the background.
   A notification asked for before permission is granted waits for the answer instead of being dropped. */
var oldKai = !!navigator.mozAlarms || typeof WebAssembly !== "object";
function plainNote(title, opts) {
	var n = new Notification(title, opts);
	n.onclick = function () { try { window.focus(); } catch (e) {} openFromNotification(opts.data && opts.data.jid); n.close(); };
}
function showNote(title, opts) {
	try {
		var N = window.Notification;
		if (N && N.permission === "default") {
			N.requestPermission(function (p) { if (p === "granted") showNote(title, opts); });
			return;
		}
		if (!oldKai && swReg && swReg.showNotification) { swReg.showNotification(title, opts).catch(function () { if (N && N.permission === "granted") plainNote(title, opts); }); return; }
		if (N && N.permission === "granted") return plainNote(title, opts);
		if (cfg.notifyVibrate && navigator.vibrate) navigator.vibrate([200, 120, 200]);
	} catch (e) { log("notification: " + e); }
}
/* ask once at start, while the person is looking at the app, not when the first message arrives */
setTimeout(function () { try { if (cfg.notify && window.Notification && Notification.permission === "default") Notification.requestPermission(function () {}); } catch (e) {} }, 4000);
function notify(it) {
	if (!it || it.fromMe || !cfg.notify) return;
	var c = chatFor(it.jid);
	if (c.muted) return;
	if (page === "chat" && current === it.jid && !document.hidden) return;
	var u = unseen[it.jid] || (unseen[it.jid] = { n: 0 });
	u.n++; u.last = it;
	burst.push(it.jid); clearTimeout(burstT);
	burstT = setTimeout(flushNotes, 900);   /* wait a moment: offline catch-up arrives as a burst */
}
function flushNotes() {
	var jids = burst.filter(function (j, i) { return burst.indexOf(j) === i; }); burst = [];
	if (!jids.length) return;
	if (jids.length > 4) {                     /* many chats at once: one summary instead of a flood */
		var total = 0; jids.forEach(function (j) { total += unseen[j] ? unseen[j].n : 0; });
		showNote("WA Core", notifyOpts("summary", total + " new messages in " + jids.length + " chats"));
		return;
	}
	jids.forEach(function (j) {
		var u = unseen[j]; if (!u) return;
		var c = null; for (var q = 0; q < chats.length; q++) if (chats[q].jid === j) c = chats[q];
		c = c || { name: "" }; var it = u.last, title = c.name || "WhatsApp user";
		var body = !cfg.notifyPreview ? (u.n > 1 ? u.n + " new messages" : "New message")
			: (it.author ? it.author + ": " : "") + preview(it).slice(0, 110) + (u.n > 1 ? "  (" + u.n + " new)" : "");
		showNote(title, notifyOpts(j, body));
	});
}
/* reading a chat clears its notification and its count */
function clearNotes(jid) {
	delete unseen[jid];
	try { if (swReg && swReg.getNotifications) swReg.getNotifications({ tag: jid }).then(function (l) { l.forEach(function (n) { n.close(); }); }); } catch (e) {}
	try { if (swReg && swReg.getNotifications) swReg.getNotifications({ tag: "summary" }).then(function (l) { l.forEach(function (n) { n.close(); }); }); } catch (e) {}
}
function notifyCall(m) {
	if (!cfg.notify) return;
	showNote("Incoming " + (m.video ? "video" : "voice") + " call", notifyOpts("call", (m.name || "WhatsApp user") + " - answer on your main phone",
		{ requireInteraction: true, mozbehavior: { vibrationPattern: [800, 400, 800, 400, 800], noscreen: false, showOnlyOnce: true } }));
}
function clearCallNote() { try { if (swReg && swReg.getNotifications) swReg.getNotifications({ tag: "call" }).then(function (l) { l.forEach(function (n) { n.close(); }); }); } catch (e) {} }

/* ---- background: keep the connection alive while the app is in the background, and on KaiOS 2.5 wake
   a closed app every 15 minutes with a system alarm to collect messages and notify (no server needed) ---- */
if (cfg.checkEvery === undefined) cfg.checkEvery = 10;   /* minutes between background checks */
var wakeLock = null, alarmLaunch = /#bg/.test(location.hash || ""), touched = false;
function cpuLock(on) {
	try {
		if (on && !wakeLock && cfg.background) {
			if (navigator.requestWakeLock) wakeLock = navigator.requestWakeLock("cpu");
			else if (navigator.b2g && navigator.b2g.requestWakeLock) wakeLock = navigator.b2g.requestWakeLock("cpu");
		} else if (!on && wakeLock) { if (wakeLock.unlock) wakeLock.unlock(); wakeLock = null; }
	} catch (e) { log("wake lock: " + e); }
}
function scheduleAlarm() {
	tellSW();
	var at = new Date(Date.now() + cfg.checkEvery * 60e3);
	try {
		if (navigator.mozAlarms) {                                   /* KaiOS 2.5 */
			var r = navigator.mozAlarms.getAll();
			r.onsuccess = function () {
				(r.result || []).forEach(function (a) { navigator.mozAlarms.remove(a.id); });
				/* 1.6.9: no background wake-ups while starts keep running out of memory (it only causes a restart loop) */
				var oomFails = +(localStorage.getItem("wac-fails") || 0);
				if (oomFails >= 2) log("background checks paused: the last " + oomFails + " starts ran out of memory");
				else if (cfg.background && cfg.wakeClosed) navigator.mozAlarms.add(at, "ignoreTimezone", { wabridge: 1, every: cfg.checkEvery });
			};
		} else if (navigator.b2g && navigator.b2g.alarmManager) {   /* KaiOS 3/4: delivered to sw.js */
			var am = navigator.b2g.alarmManager;
			am.getAll().then(function (list) {
				(list || []).forEach(function (a) { if (a && a.data && a.data.wabridge) am.remove(a.id); });
				if (cfg.background && cfg.wakeClosed) return am.add({ date: at, data: { wabridge: 1, every: cfg.checkEvery }, ignoreTimezone: false });
			}).catch(function (e) { log("alarm: " + e); });
			if (navigator.serviceWorker) navigator.serviceWorker.ready.then(function (reg) {
				if (reg.systemMessageManager) reg.systemMessageManager.subscribe("alarm").catch(function () {});
			});
		}
	} catch (e) { log("alarm: " + e); }
}
/* started by an alarm: collect messages, notify, and close again unless the user picks the phone up */
function backgroundCheck(why) {
	log("background check (" + why + ")");
	setTimeout(function () {
		/* 1.6: stay running, hidden, after an alarm start: the connection stays live, so messages arrive and
		   notifications reach the home screen at once. The next alarm (every minute) just re-arms. */
		if (alarmLaunch && !touched) { log("background check: staying connected, hidden"); cpuLock(true); }
	}, 75000);
}
document.addEventListener("keydown", function () { touched = true; alarmLaunch = false; }, true);
if (alarmLaunch) { document.documentElement.className += " lite"; try { history.replaceState(null, "", location.pathname); } catch (e) {} backgroundCheck("launched by alarm"); }
try { if (navigator.serviceWorker) navigator.serviceWorker.addEventListener("message", function (e) { if (e.data && e.data.type === "alarm") { scheduleAlarm(); log("alarm while running"); } }); } catch (e) {}
try {
	if (navigator.mozSetMessageHandler) navigator.mozSetMessageHandler("alarm", function () {
		scheduleAlarm();
		if (document.hidden && !touched) { alarmLaunch = true; backgroundCheck("KaiOS 2.5 alarm"); } else log("alarm while in use");
	});
} catch (e) {}
document.addEventListener("visibilitychange", function () {
	if (!document.hidden && touched) { alarmLaunch = false; if (page === "chat" && current) clearNotes(current); }
	cpuLock(document.hidden && authed);
});
scheduleAlarm();
/* Web Push subscription (needs a sender you run - see README). Shows the subscription to copy into it. */
function pushSetup() {
	if (!swReg || !swReg.pushManager) return toast("Push is not available on this phone");
	var key = prompt("VAPID public key from your push sender (leave empty to use none):", cfg.vapid || "");
	if (key === null) return; cfg.vapid = key.trim(); saveCfg();
	var u8 = null;
	if (cfg.vapid) { var b = atob(cfg.vapid.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((cfg.vapid.length + 3) % 4)); u8 = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u8[i] = b.charCodeAt(i); }
	swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: u8 }).then(function (sub) {
		var j = JSON.stringify(sub.toJSON ? sub.toJSON() : sub); log("push subscription: " + j);
		showMenu("Push subscription", [[{ icon: "info", text: "Copied to the log (#)" }, function () {}], [j, function () {}]]);
	}, function (e) { toast("Push subscribe failed: " + e); });
}
if (window.Notification && Notification.permission === "default") try { Notification.requestPermission(); } catch (e) {}

/* ================= look ================= */
var COLORS = ["#e26a6a", "#e8a33d", "#3fb68b", "#4aa3df", "#9b6fd6", "#d65a9a", "#2bb3a6", "#c27c4a"];
function initials(n) { var p = String(n || "?").replace(/[\u0000-\u001f!-\/:-@\[-`{-~\u00a0-\u00bf\u2000-\u2bff]/g, "").replace(/[\ud800-\udfff\ufe0f\u200d]/g, "").trim().split(/\s+/); return ((p[0] || "?")[0] + (p[1] ? p[1][0] : "")).toUpperCase(); }
function color(s) { var h = 0; s = String(s || ""); for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return COLORS[Math.abs(h) % COLORS.length]; }
function avatar(c, cls) { var g = /@g\.us$/.test(c.jid); return '<div class="av' + (cls ? " " + cls : "") + '" style="background:' + color(c.jid) + '">' + (g ? Ico("group") : (initials(c.name).replace(/[?+0-9]/g, "") ? esc(initials(c.name)) : Ico("person"))) + "</div>"; }
function hhmm(d) { return ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2); }
function when(t) {
	if (!t) return ""; var d = new Date(tms(t)), n = new Date();
	if (d.toDateString() === n.toDateString()) return hhmm(d);
	var y = new Date(n); y.setDate(n.getDate() - 1); if (d.toDateString() === y.toDateString()) return "Yesterday";
	if (n - d < 6 * 864e5) return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()];
	return d.getDate() + "/" + (d.getMonth() + 1) + "/" + String(d.getFullYear()).slice(2);
}
function dayLabel(t) { var d = new Date(tms(t)), n = new Date(), y = new Date(n); y.setDate(n.getDate() - 1);
	if (d.toDateString() === n.toDateString()) return "TODAY"; if (d.toDateString() === y.toDateString()) return "YESTERDAY";
	return d.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }).toUpperCase(); }
function ticks(m) {
	if (!m.fromMe) return "";
	if (m.pending) return '<span class="tk pend">' + Ico("clock") + "</span>";
	var a = m.ack || 0;
	return a >= 3 ? '<span class="tk read">' + Ico("ticks") + "</span>" : a === 2 ? '<span class="tk">' + Ico("ticks") + "</span>" : '<span class="tk">' + Ico("tick") + "</span>";
}

/* ================= chat list ================= */
var showArchived = false;
function visibleChats() {
	var f = filter.toLowerCase();
	var a = chats.filter(function (c) { return (showArchived ? c.archived : !c.archived) && (!f || String(c.name || c.jid).toLowerCase().indexOf(f) >= 0); });
	a.sort(function (x, y) { return (y.pinned ? 1 : 0) - (x.pinned ? 1 : 0) || tms(y.time) - tms(x.time); });
	return a;
}
function renderChats() {
	qrBig = false; document.body.classList.remove("qrbig"); selMode = false;
	page = "chats"; titleEl.textContent = filter ? "Search: " + filter : showArchived ? "Archived" : "Chats"; setStatus(statusText());
	var list = visibleChats(); if (sel >= list.length) sel = Math.max(0, list.length - 1);
	var h = "";
	if (!list.length) h = '<div class="empty">' + (filter ? "No chats match \"" + esc(filter) + '"' : waState === "open" ? "Loading your chats..." : "Not linked yet.") + "</div>";
	/* 3.8: draw only the rows near the selection (a 240x320 screen shows about 6) */
	var from = Math.max(0, sel - 15), to = Math.min(list.length, from + 40);
	if (from > 0) h += '<div class="empty more">' + from + " more above</div>";
	if (list.length) for (var i = from; i < to; i++) { var c = list[i], un = c.unread > 0;
		h += '<div class="row chat' + (i === sel ? " selected" : "") + '" data-i="' + i + '">' + avatar(c) +
			'<div class="rb"><div class="r1"><span class="nm">' + esc(c.name || "WhatsApp user") + (c.muted ? '<span class="flag">' + Ico("mute") + "</span>" : "") + (c.pinned ? '<span class="flag">' + Ico("pin") + "</span>" : "") + '</span><span class="tm' + (un ? " un" : "") + '">' + when(c.time) + "</span></div>" +
			'<div class="r2"><span class="pv">' + (c.lastMe ? ticks({ fromMe: true, ack: c.lastAck }) + " " : "") + esc(c.last || "") + "</span>" + (un ? '<span class="badge">' + c.unread + "</span>" : "") + "</div></div></div>";
	}
	if (to < list.length) h += '<div class="empty more">' + (list.length - to) + " more below</div>";
	screen.innerHTML = h;
	var r = screen.querySelectorAll(".row"); for (var j = 0; j < r.length; j++) r[j].onclick = function () { sel = +this.getAttribute("data-i"); openChat(visibleChats()[sel]); };
	var s = screen.querySelector(".row.selected"); if (s) scrollNear(s);
	soft(filter ? "Clear" : "New chat", list.length ? "Open" : "", "Options");
}

/* ================= conversation ================= */
function openChat(c) {
	if (!c) return; selMode = false; msel = -1; replyTo = null;
	current = c.jid; curName = c.name || "+" + c.jid.split("@")[0]; c.unread = 0;
	if (!msgs[current]) msgs[current] = [];
	renderChat(false);
	send({ type: "get_history", jid: current, limit: 40 }); send({ type: "seen", jid: current }); clearNotes(current);
	if (!/@g\.us$/.test(current)) send({ type: "watch", jid: current });
}
function bubble(m, i, a) {
	var prev = a[i - 1], first = !prev || prev.fromMe !== m.fromMe || prev.author !== m.author || new Date(tms(prev.time)).toDateString() !== new Date(tms(m.time)).toDateString();
	var cls = "bubble" + (m.fromMe ? " me" : "") + (first ? " tail" : "") + (i === msel ? " sel" : "") + (m.type === "revoked" ? " del" : "");
	if (m._new) { cls += " pop"; m._new = false; }
	var h = '<div class="' + cls + '" data-i="' + i + '">';
	if (first && m.author && !m.fromMe) h += '<div class="who" style="color:' + color(m.author) + '">' + esc(m.author) + "</div>";
	if (m.quote) h += '<div class="q">' + esc(m.quote.text) + "</div>";
	if (m.media && m.type !== "revoked") {
		var ic = Ico({ image: "image", video: "video", audio: "music", ptt: "mic", document: "doc", sticker: "sticker" }[m.type] || "clip");
		var lab = { image: "Photo", video: "Video", audio: "Audio", ptt: "Voice message", document: m.file || "Document", sticker: "Sticker" }[m.type] || "File";
		var thumbHtml = m.thumb && /^[A-Za-z0-9+\/=]+$/.test(m.thumb) && /^(image|video|sticker|document)$/.test(m.type) ? '<img class="mthumb" alt="" src="data:image/' + (m.type === "sticker" ? "png" : "jpeg") + ';base64,' + m.thumb + '">' : "";
		h += thumbHtml + '<div class="md"><span class="mi">' + ic + '</span><span>' + esc(lab) + (m.secs ? " · " + Math.floor(m.secs / 60) + ":" + ("0" + (m.secs % 60)).slice(-2) : "") + '</span></div>';
	}
	var txt = m.type === "revoked" ? (m.fromMe ? "You deleted this message" : "This message was deleted") : m.text;
	if (txt) h += '<span class="tx">' + esc(txt) + "</span>";
	var tags = (m.pinned ? "Pinned · " : "") + (m.viewOnce ? "View once · " : "") + (m.starred ? "Starred · " : "") + (m.edited ? "Edited · " : "");
	return h + '<span class="meta">' + esc(tags) + when(m.time).replace(/^(Yesterday|Sun|Mon|Tue|Wed|Thu|Fri|Sat|\d.*)$/, function () { return hhmm(new Date(tms(m.time))); }) + ticks(m) + "</span></div>";
}
/* 3.9: the engine's memory governor tells us how tight memory is; the screen side lightens up to match */
var memLv = 0;
function memLevel(m) {
	var was = memLv; memLv = m.level || 0;
	log("memory level " + memLv + " (" + (m.why || "") + ", engine " + (m.mb || 0) + " MB)");
	var h = document.documentElement;
	h.className = h.className.replace(/ ?mem[12]/g, "") + (memLv ? " mem" + memLv : "");
	if (memLv >= 1) {   /* drop cached messages of chats that aren't open */
		for (var j in msgs) if (j !== current && msgs[j].length > 5) msgs[j] = msgs[j].slice(-5);
	}
	if (memLv >= 2) {
		if (viewer) closeViewer();
		if (was < 2) toast("Low memory - saving power");
	}
	if (page === "chat" && !menu && memLv !== was) renderChat(true);
}
var showMore = {};
function renderChat(keep) {
	qrBig = false; document.body.classList.remove("qrbig");
	page = "chat"; var a = msgs[current] || [], c = chatFor(current);
	titleEl.innerHTML = avatar(c, "sm") + '<span class="tt">' + esc(curName) + "</span>";
	setStatus(rec ? '<span class="recdot"></span>recording' : statusText(), true);
	var oldIn = $("mi"), draft = oldIn ? oldIn.value : (drafts[current] || ""), hadFocus = !selMode && (!oldIn || document.activeElement === oldIn || wasSel);
	wasSel = selMode;
	var atBottom = screen.scrollTop + screen.clientHeight >= screen.scrollHeight - 30, keepTop = screen.scrollTop;
	var h = '<div id="messageList">', lastDay = "";
	if (!a.length) h += '<div class="empty">No messages here yet</div>';
	/* 3.8: only the newest messages are drawn; moving up past the first one shows more */
	var cap = (memLv >= 2 ? 15 : memLv ? 20 : document.documentElement.className.indexOf("lite") >= 0 ? 30 : 50) + (showMore[current] || 0), start = Math.max(0, a.length - cap);
	if (selMode && msel >= 0 && msel < start) { showMore[current] = (showMore[current] || 0) + (start - msel) + 20; start = Math.max(0, msel - 20); }
	if (start > 0) h += '<div class="day"><span>' + start + " older - select up to see them</span></div>";
	for (var i = start; i < a.length; i++) { var d = dayLabel(a[i].time); if (d !== lastDay) { lastDay = d; h += '<div class="day"><span>' + d + "</span></div>"; } h += bubble(a[i], i, a); }
	h += "</div>";
	h += '<div class="compose">' + (replyTo ? '<div class="rq">' + Ico("reply") + " " + esc(preview(replyTo)).slice(0, 60) + "</div>" : "") +
		'<div class="cr"><input id="mi" type="text" maxlength="4000" placeholder="Message" autocomplete="off"><div class="sendb' + (rec ? " rec" : "") + '">' + (rec ? '<span class="stopsq"></span>' : Ico("send")) + "</div></div></div>";
	screen.innerHTML = h;
	var mi = $("mi"); mi.value = draft;
	mi.addEventListener("input", function () { drafts[current] = mi.value; chatSoft(); typing(); });
	document.body.classList.toggle("reply", !!replyTo);
	if (selMode) { var s = screen.querySelector(".bubble.sel"); if (s) scrollNear(s); }
	else screen.scrollTop = (!keep || atBottom) ? screen.scrollHeight : keepTop;
	if (hadFocus && !menu) { mi.focus(); try { mi.selectionStart = mi.selectionEnd = mi.value.length; } catch (e) {} }
	chatSoft();
}
function chatSoft() {
	if (menu || page !== "chat" || viewer) return;
	if (rec) return soft("Cancel", "Send", "");
	if (selMode) { var m = (msgs[current] || [])[msel]; return soft("Back", m && m.media && m.type !== "revoked" ? "View" : "Reply", "Options"); }
	var v = $("mi"); soft(v && v.value ? "Clear" : "Back", v && v.value ? "Send" : "", "Options");
}
function typing() { if (typingT) return; send({ type: "typing", jid: current }); typingT = setTimeout(function () { typingT = 0; }, 8000); }
/* the ONE place a text gets sent. A short lock stops a double OK (or a key repeat) from sending it twice */
var lastSend = { t: 0, text: "" };
function sendCurrent() {
	var v = $("mi"); if (!v) return; var t = v.value; if (!t.trim()) return;
	var now = Date.now(); if (t === lastSend.text && now - lastSend.t < 1500) return; lastSend = { t: now, text: t };
	var cid = "c" + now + Math.random().toString(36).slice(2, 7);
	if (!send({ type: "send_text", jid: current, text: t, cid: cid, reply: replyTo ? replyTo.id : undefined })) { toast("Not connected - not sent"); return; }
	addMessage({ jid: current, cid: cid, text: t, fromMe: true, time: now, pending: true, type: "chat", quote: replyTo ? { text: preview(replyTo) } : null });
	v.value = ""; drafts[current] = ""; replyTo = null; renderChat(false);
}
function back() {
	/* 3.8: free what the chat used - keep the last 20 messages for a quick reopen, the rest come back from storage */
	if (current && msgs[current] && msgs[current].length > (memLv ? 5 : 20)) msgs[current] = msgs[current].slice(memLv ? -5 : -20);
	if (current) delete showMore[current];
	if (viewer) closeViewer();
	selMode = false; msel = -1; replyTo = null; current = null; renderChats();
}

/* ---- message actions ---- */
function selected() { return (msgs[current] || [])[msel]; }
function msgMenu(m) {
	var items = [];
	if (m.type !== "revoked") {
		items.push(["Reply", function () { replyTo = m; selMode = false; msel = -1; renderChat(true); }]);
		if (m.media) items.push(["View / play", function () { getMedia(m); }]);
		[["like", "Like", "\ud83d\udc4d"], ["heart", "Love", "\u2764\ufe0f"], ["laugh", "Haha", "\ud83d\ude02"], ["wow", "Wow", "\ud83d\ude2e"], ["sad", "Sad", "\ud83d\ude22"], ["thanks", "Thanks", "\ud83d\ude4f"]].forEach(function (r) {
			items.push([{ icon: r[0], text: "React: " + r[1] }, function () { send({ type: "react", id: m.id, emoji: r[2] }); }]); });
		if (m.text) items.push(["Copy into message box", function () { selMode = false; msel = -1; drafts[current] = ($("mi") ? $("mi").value : "") + m.text; renderChat(true); var x = $("mi"); if (x) x.value = drafts[current]; }]);
		if (m.id) items.push(["Forward", function () { forwardMsg(m); }]);
		if (m.id) items.push([m.starred ? "Unstar" : "Star", function () { send({ type: "star", id: m.id, on: !m.starred }); }]);
		if (m.id) items.push([m.pinned ? "Unpin" : "Pin for everyone", function () {
			if (m.pinned) return send({ type: "pin", id: m.id, days: 0 });
			showMenu("Pin for", [["24 hours", function () { send({ type: "pin", id: m.id, days: 1 }); }], ["7 days", function () { send({ type: "pin", id: m.id, days: 7 }); }], ["30 days", function () { send({ type: "pin", id: m.id, days: 30 }); }]]); }]);
		if (m.type === "poll" && m.poll && m.poll.options && m.poll.options.length) items.push(["Vote", function () { votePoll(m); }]);
		if (m.fromMe && m.id && m.text && !m.media && Date.now() - tms(m.time) < 15 * 60e3) items.push(["Edit", function () { var t = prompt("Edit message:", m.text); if (t && t !== m.text) send({ type: "edit", id: m.id, text: t }); }]);
		items.push(["Delete for me", function () { send({ type: "delete", jid: current, id: m.id, everyone: false }); }]);
		if (m.fromMe && Date.now() - tms(m.time) < 48 * 3600e3) items.push(["Delete for everyone", function () { send({ type: "delete", jid: current, id: m.id, everyone: true }); }]);
	}
	showMenu("Message", items);
}
function votePoll(m) {
	var mine = (m.poll.mine || []).slice(), multi = (m.poll.multi || 1) > 1;
	var draw = function () {
		var it = m.poll.options.map(function (o) { return [(mine.indexOf(o) >= 0 ? "[x] " : "[ ] ") + o, function () {
			var i = mine.indexOf(o);
			if (i >= 0) mine.splice(i, 1); else { if (!multi) mine = []; mine.push(o); }
			if (!multi) return send({ type: "vote", id: m.id, choices: mine });
			draw(); }]; });
		if (multi) it.push(["Send vote", function () { send({ type: "vote", id: m.id, choices: mine }); }]);
		if (mine.length) it.push(["Remove my vote", function () { send({ type: "vote", id: m.id, choices: [] }); }]);
		showMenu(multi ? "Vote (pick any)" : "Vote", it);
	};
	draw();
}
function disappearingMenu(j) {
	var set = function (s) { return function () { send({ type: "disappearing", jid: j, secs: s }); }; };
	showMenu("Disappearing messages", [["Off", set(0)], ["24 hours", set(86400)], ["7 days", set(604800)], ["90 days", set(7776000)]]);
}
function chatActions() {
	var c = chatFor(current), j = current, act = function (a) { return function () { send({ type: "chat_action", jid: j, action: a }); }; };
	return [[c.muted ? "Unmute" : "Mute notifications", act(c.muted ? "unmute" : "mute")], [c.pinned ? "Unpin chat" : "Pin chat", act(c.pinned ? "unpin" : "pin")],
		[c.archived ? "Unarchive chat" : "Archive chat", function () { act(c.archived ? "unarchive" : "archive")(); if (!c.archived) back(); }],
		["Mark as unread", function () { act("unread")(); back(); }],
		["Disappearing messages", function () { disappearingMenu(j); }],
		["Clear chat", function () { if (confirm("Delete all messages in this chat?")) { msgs[j] = []; act("clear")(); renderChat(true); } }],
		["Delete chat", function () { if (confirm("Delete this chat?")) { act("delete")(); chats = chats.filter(function (x) { return x.jid !== j; }); back(); } }]];
}
function forwardMsg(m) {
	var list = chats.slice(0, 60);
	showMenu("Forward to", list.map(function (c) { return [c.name || c.jid, function () { send({ type: "forward", id: m.id, to: c.jid, text: m.media ? "" : (m.text || "") }); }]; }));
}
function showMessageList(title, items) {
	if (!items.length) return showMenu(title, [["Nothing here yet", function () {}]]);
	showMenu(title, items.map(function (x) { var c = chatFor(x.jid); return [(c.name || x.jid.split("@")[0]) + ": " + preview(x), function () { openChat(c); }]; }));
}
/* ---- chat / contact / group info ---- */
function chatInfo() { if (/@g\.us$/.test(current)) send({ type: "group_info", jid: current }); else send({ type: "contact_info", jid: current }); toast("Loading..."); }
function info(t) { return [t, function () {}]; }
function showContactInfo(u) {
	var j = u.jid || current, items = [info(u.name || "+" + j.split("@")[0]), info("+" + String(u.phone || j).split("@")[0].split(":")[0])];
	if (u.about) items.push(info("About: " + u.about));
	if (u.business) items.push(info("Business account"));
	items.push(["Profile photo", function () { send({ type: "picture", jid: j, full: true }); }]);
	items.push([u.blocked ? "Unblock" : "Block", function () { if (confirm((u.blocked ? "Unblock " : "Block ") + (u.name || "this contact") + "?")) send({ type: "block", jid: j, on: !u.blocked }); }]);
	showMenu("Contact info", items);
}
function numbersFrom(t) { return String(t || "").split(/[,;\s]+/).map(function (x) { return x.replace(/\D/g, ""); }).filter(function (x) { return x.length >= 6; }); }
function showGroupInfo(g) {
	var items = [info(g.subject || "Group"), info(g.participants.length + " participants" + (g.created ? ", created " + new Date(g.created * 1000).toLocaleDateString() : ""))];
	items.push(["Group photo", function () { send({ type: "picture", jid: g.jid, full: true }); }]);
	items.push(["Invite link", function () { send({ type: "group_invite", jid: g.jid }); }]);
	if (g.admin) {
		items.push(["Rename group", function () { var t = prompt("Group name:", g.subject || ""); if (t) send({ type: "group_subject", jid: g.jid, subject: t }); }]);
		items.push(["Change description", function () { var t = prompt("Group description:", ""); if (t !== null) send({ type: "group_desc", jid: g.jid, text: t }); }]);
		items.push(["Add people", function () { var n = numbersFrom(prompt("Phone numbers with country code, separated by commas:")); if (n.length) send({ type: "group_participants", jid: g.jid, action: "add", members: n }); }]);
	}
	g.participants.forEach(function (p) {
		var label = p.name + (p.role !== "member" ? " (admin)" : "");
		items.push([label, function () { participantMenu(g, p); }]);
	});
	items.push(["Leave group", function () { if (confirm("Leave " + (g.subject || "this group") + "?")) send({ type: "group_leave", jid: g.jid }); }]);
	showMenu("Group info", items);
}
function participantMenu(g, p) {
	var it = [["Message " + p.name, function () { openChat({ jid: p.phone || p.jid, name: p.name }); }], ["Contact info", function () { send({ type: "contact_info", jid: p.phone || p.jid }); }]];
	if (g.admin) {
		it.push([p.role === "member" ? "Make admin" : "Dismiss as admin", function () { send({ type: "group_participants", jid: g.jid, action: p.role === "member" ? "promote" : "demote", members: [p.jid] }); }]);
		it.push(["Remove from group", function () { if (confirm("Remove " + p.name + "?")) send({ type: "group_participants", jid: g.jid, action: "remove", members: [p.jid] }); }]);
	}
	showMenu(p.name, it);
}
/* ---- profile, groups, status ---- */
function showProfile(me) {
	showMenu("My profile", [info(me.name || "(name not set here)"), info("+" + String(me.jid || "").split("@")[0]), info("About: " + (me.about || "-")),
		["Change name", function () { var t = prompt("Your name:", me.name || ""); if (t) send({ type: "set_name", name: t }); }],
		["Change about", function () { var t = prompt("About:", me.about || ""); if (t !== null) send({ type: "set_about", text: t }); }],
		["Change profile photo", function () { activity("pick", { type: ["image/*"] }, function (b) { shrink(b).then(function (r) { blobB64(r.blob).then(function (d) { send({ type: "set_picture", data: d }); toast("Uploading..."); }); }); }); }],
		["Remove profile photo", function () { if (confirm("Remove your profile photo?")) send({ type: "set_picture", data: "" }); }],
		["Blocked contacts", function () { send({ type: "block_list" }); }]]);
}
function newGroup() {
	var name = prompt("Group name:"); if (!name) return;
	var n = numbersFrom(prompt("Members' phone numbers with country code, separated by commas:"));
	if (!n.length) return toast("Add at least one number");
	send({ type: "group_create", subject: name, members: n }); toast("Creating group...");
}
function joinGroup() { var l = prompt("Paste the group invite link (chat.whatsapp.com/...):"); if (l) send({ type: "group_join", link: l }); }
var statusSeen = true;
function showStatusList(items) {
	var it = [["My status: write text", function () { var t = prompt("Status text (seen by your contacts for 24 h):"); if (t) send({ type: "status_text", text: t, color: 0xff128c7e }); }],
		["My status: post a video", function () { activity("pick", { type: ["video/*"] }, function (b) {
			if (b.size > 15 * 1024 * 1024) return toast("Too big - max 15 MB");
			blobB64(b).then(function (d) { var cap = prompt("Caption (optional):") || ""; send({ type: "status_video", data: d, thumb: "", secs: 0, caption: cap }); toast("Posting status..."); }); }); }],
		["My status: post a photo", function () { activity("pick", { type: ["image/*"] }, function (b) { shrink(b).then(function (r) { blobB64(r.blob).then(function (d) { var cap = prompt("Caption (optional):") || ""; send({ type: "status_image", data: d, thumb: r.thumb, caption: cap }); toast("Posting..."); }); }); }); }]];
	if (!items.length) it.push(info("No recent updates from contacts"));
	items.forEach(function (x) { it.push([(x.name || "") + " · " + when(x.time) + ": " + preview(x), function () { if (x.media) { getMedia(x); } else alert((x.name || "") + "\n\n" + (x.text || "")); }]); });
	statusSeen = true; showMenu("Status", it);
}
function sendLocation() {
	if (!navigator.geolocation) return toast("No location on this phone");
	toast("Finding your location...");
	navigator.geolocation.getCurrentPosition(function (p) {
		var cid = "c" + Date.now();
		addMessage({ jid: current, cid: cid, text: "Location " + p.coords.latitude.toFixed(5) + ", " + p.coords.longitude.toFixed(5), fromMe: true, time: Date.now(), pending: true, type: "location" }); refreshFor(current);
		send({ type: "send_location", jid: current, cid: cid, lat: p.coords.latitude, lon: p.coords.longitude });
	}, function () { toast("Couldn't get your location"); }, { enableHighAccuracy: true, timeout: 30000 });
}
function sendContactCard() {
	var name = prompt("Contact name:"); if (!name) return; var phone = prompt("Their phone number with country code:"); if (!phone) return;
	var cid = "c" + Date.now(); addMessage({ jid: current, cid: cid, text: "Contact card: " + name, fromMe: true, time: Date.now(), pending: true, type: "vcard" }); refreshFor(current);
	send({ type: "send_contact", jid: current, cid: cid, name: name, phone: phone });
}
function createPoll() {
	var q = prompt("Poll question:"); if (!q) return;
	var opts = String(prompt("Options, separated by commas (2-12):") || "").split(",").map(function (x) { return x.trim(); }).filter(Boolean);
	if (opts.length < 2) return toast("Need at least 2 options");
	var multi = confirm("Allow picking more than one option?"), cid = "c" + Date.now();
	addMessage({ jid: current, cid: cid, text: "Poll: " + q, fromMe: true, time: Date.now(), pending: true, type: "poll" }); refreshFor(current);
	send({ type: "send_poll", jid: current, cid: cid, question: q, options: opts.slice(0, 12), multi: multi });
}

/* ---- media: view received, send photo, voice messages ---- */
function getMedia(m) { if (!m.id) return; viewer = { loading: true, id: m.id }; showViewerHTML('<div class="vload">Downloading...</div>'); soft("Back", "", ""); send({ type: "get_media", id: m.id }); }
function showViewerHTML(h) { var v = $("viewer"); if (!v) { v = document.createElement("div"); v.id = "viewer"; document.body.appendChild(v); } v.innerHTML = h; v.hidden = false; }
function showMedia(r) {
	if (!viewer || viewer.id !== r.id) return;
	var bin = atob(r.data), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
	var blob = new Blob([u], { type: r.mime }), url = URL.createObjectURL(blob);
	viewer = { id: r.id, url: url, blob: blob, mime: r.mime, file: r.file };
	if (/^image\//.test(r.mime)) showViewerHTML('<img src="' + url + '">');
	else if (/^(audio|video)\//.test(r.mime)) { showViewerHTML((/^video/.test(r.mime) ? '<video id="vp" src="' + url + '" autoplay></video>' : '<div class="aud">' + Ico("music", "big") + '<div class="eq"><i></i><i></i><i></i><i></i><i></i></div><span id="apos">Playing</span></div><audio id="vp" src="' + url + '" autoplay></audio>')); viewer.play = true; }
	else showViewerHTML('<div class="vload">' + Ico("doc", "big") + "<br>" + esc(r.file || r.mime) + "<br><br>Save to open it in another app.</div>");
	soft("Back", viewer.play ? "Pause" : "", "Save");
}
function closeViewer() { var v = $("viewer"); if (v) { var p = $("vp"); if (p) p.pause(); v.hidden = true; v.innerHTML = ""; } if (viewer && viewer.url) URL.revokeObjectURL(viewer.url); viewer = null; chatSoft(); }
function saveMedia() {
	if (!viewer || !viewer.blob) return;
	var kind = /^image/.test(viewer.mime) ? "pictures" : /^video/.test(viewer.mime) ? "videos" : /^audio/.test(viewer.mime) ? "music" : "sdcard";
	var ext = (viewer.mime.split("/")[1] || "bin").split(";")[0].replace("jpeg", "jpg");
	try { var st = (navigator.b2g && navigator.b2g.getDeviceStorage ? navigator.b2g.getDeviceStorage(kind) : navigator.getDeviceStorage(kind));
		var rq = st.addNamed(viewer.blob, "WhatsApp/" + (viewer.file || "wa-" + Date.now() + "." + ext));
		var ok = function () { toast("Saved to " + kind); }, bad = function () { toast("Couldn't save"); };
		if (rq.then) rq.then(ok, bad); else { rq.onsuccess = ok; rq.onerror = bad; }
	} catch (e) { toast("Couldn't save"); }
}
function blobB64(b) { return new Promise(function (ok, no) { var r = new FileReader(); r.onload = function () { ok(String(r.result).split(",")[1]); }; r.onerror = no; r.readAsDataURL(b); }); }
var MAX_SEND = 15 * 1024 * 1024;
function kindOf(mime, voice) { return voice ? "ptt" : /^image\//.test(mime) ? "image" : /^video\//.test(mime) ? "video" : /^audio\//.test(mime) ? "audio" : "document"; }
function sendBlob(blob, mime, voice, file, extra) {
	extra = extra || {};
	if (!blob) return;
	if (blob.size > MAX_SEND) { toast("Too big - max 15 MB"); return; }
	var jid = current, cid = "c" + Date.now(), caption = $("mi") ? $("mi").value.trim() : "", kind = kindOf(mime, voice);
	addMessage({ jid: jid, cid: cid, text: caption || (kind === "document" ? (file || "") : ""), fromMe: true, time: Date.now(), pending: true, type: kind, media: true, file: file || "", secs: extra.secs || 0 });
	if (caption && $("mi")) { $("mi").value = ""; drafts[jid] = ""; }
	refreshFor(jid); toast("Sending " + (kind === "document" ? "file" : kind) + "...");
	blobB64(blob).then(function (b64) {
		if (!send({ type: "send_media", jid: jid, cid: cid, data: b64, mime: mime, file: file, caption: caption, voice: voice,
			secs: extra.secs || 0, thumb: extra.thumb || "", w: extra.w || 0, h: extra.h || 0, once: !!extra.once, sticker: !!extra.sticker })) toast("Not connected - not sent");
	});
}
/* small JPEG preview WhatsApp shows before the photo/video is downloaded */
function thumbOf(src, w, h) {
	try { var s = Math.min(1, 72 / Math.max(w, h)), c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
		c.getContext("2d").drawImage(src, 0, 0, c.width, c.height); return c.toDataURL("image/jpeg", 0.6).split(",")[1] || ""; } catch (e) { return ""; }
}
function sendImage(blob, name, once) {
	shrink(blob).then(function (r) { sendBlob(r.blob, "image/jpeg", false, name || "photo.jpg", { thumb: r.thumb, w: r.w, h: r.h, once: !!once }); });
}
function pickOnce() { activity("pick", { type: ["image/*"] }, function (b, n) { sendImage(b, baseName(n) || "photo.jpg", true); }); }
/* a sticker is a 512 x 512 WebP; anything else goes as a normal photo */
function pickSticker() { activity("pick", { type: ["image/webp", "image/*"] }, function (b, n) {
	if ((b.type || "") === "image/webp" || /\.webp$/i.test(n || "")) sendBlob(b, "image/webp", false, baseName(n) || "sticker.webp", { sticker: true, w: 512, h: 512 });
	else sendImage(b, baseName(n) || "photo.jpg"); }); }
function sendVideo(blob, name) {
	var u = URL.createObjectURL(blob), v = document.createElement("video"), done = false;
	var go = function (extra) { if (done) return; done = true; URL.revokeObjectURL(u); sendBlob(blob, blob.type || "video/mp4", false, name || "video.mp4", extra); };
	v.muted = true; v.preload = "metadata";
	v.onloadeddata = function () { go({ secs: Math.round(v.duration || 0), thumb: thumbOf(v, v.videoWidth, v.videoHeight), w: v.videoWidth, h: v.videoHeight }); };
	v.onerror = function () { go({}); };
	setTimeout(function () { go({ secs: Math.round(v.duration || 0) || 0 }); }, 4000);
	v.src = u;
}
function sendAny(blob, name) {
	var mime = blob.type || guessMime(name);
	if (/^image\//.test(mime) && !/gif$/.test(mime)) return sendImage(blob, name);
	if (/^video\//.test(mime)) return sendVideo(blob, name);
	if (/^audio\//.test(mime)) {
		var u = URL.createObjectURL(blob), a = document.createElement("audio"), done = false;
		var go = function (secs) { if (done) return; done = true; URL.revokeObjectURL(u); sendBlob(blob, mime, false, name, { secs: secs }); };
		a.onloadedmetadata = function () { go(Math.round(a.duration || 0)); }; a.onerror = function () { go(0); }; setTimeout(function () { go(0); }, 3000); a.src = u; return;
	}
	sendBlob(blob, mime || "application/octet-stream", false, name || "file");
}
function guessMime(n) {
	var e = String(n || "").split(".").pop().toLowerCase();
	return { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", mp4: "video/mp4", "3gp": "video/3gpp", webm: "video/webm",
		mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg", opus: "audio/ogg", amr: "audio/amr", wav: "audio/wav", aac: "audio/aac",
		pdf: "application/pdf", txt: "text/plain", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
		xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", zip: "application/zip", apk: "application/vnd.android.package-archive",
		vcf: "text/vcard" }[e] || "application/octet-stream";
}
function shrink(blob) {   /* phone photos are big: send at most 1280px JPEG, plus a tiny preview */
	return new Promise(function (ok) {
		var u = URL.createObjectURL(blob), im = new Image();
		im.onload = function () { var s = Math.min(1, 1280 / Math.max(im.width, im.height)), c = document.createElement("canvas"); c.width = Math.round(im.width * s); c.height = Math.round(im.height * s);
			c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u);
			var th = thumbOf(c, c.width, c.height);
			c.toBlob(function (b) { ok({ blob: b || blob, thumb: th, w: c.width, h: c.height }); }, "image/jpeg", 0.82); };
		im.onerror = function () { URL.revokeObjectURL(u); ok({ blob: blob, thumb: "", w: 0, h: 0 }); }; im.src = u;
	});
}
function activity(name, data, got) {
	var act;
	try { act = window.WebActivity ? new WebActivity(name, data) : new MozActivity({ name: name, data: data }); } catch (e) { toast("Not available on this phone"); return; }
	var ok = function (res) { var r = res && (res.blob ? res : res.result || res); var b = r && r.blob; if (b) got(b, r.name || b.name || ""); };
	if (act.start) act.start().then(ok, function () {}); else { act.onsuccess = function () { ok(act.result); }; act.onerror = function () {}; }
}
function baseName(n) { return String(n || "").split("/").pop(); }
function pickPhoto() { activity("pick", { type: ["image/*"] }, function (b, n) { sendImage(b, baseName(n) || "photo.jpg"); }); }
function takePhoto() { activity("record", { type: ["photos"] }, function (b) { sendImage(b, "photo.jpg"); }); }
function recordVideo() { activity("record", { type: ["videos"] }, function (b) { sendVideo(b, "video.3gp"); }); }
function pickVideo() { activity("pick", { type: ["video/*"] }, function (b, n) { sendVideo(b, baseName(n) || "video.mp4"); }); }
function pickAudio() { activity("pick", { type: ["audio/*"] }, function (b, n) { sendAny(b, baseName(n) || "audio"); }); }
/* any file: browse the phone's storage ourselves (KaiOS has no general file picker) */
function storageOf(kind) { try { return navigator.b2g && navigator.b2g.getDeviceStorage ? navigator.b2g.getDeviceStorage(kind) : navigator.getDeviceStorage(kind); } catch (e) { return null; } }
function listFiles(done) {
	var st = storageOf("sdcard"), out = [];
	if (!st) return done([]);
	var finish = function () { out.sort(function (a, b) { return (b.lastModified || 0) - (a.lastModified || 0); }); done(out); };
	try {
		var it = st.enumerate();
		if (it && typeof it.continue === "function") {            /* KaiOS 2.5: DOMCursor */
			it.onsuccess = function () { if (it.result) { if (!/\/\./.test(it.result.name)) out.push(it.result); if (out.length < 400) it.continue(); else finish(); } else finish(); };
			it.onerror = finish;
		} else if (it && it.values) {                               /* KaiOS 3/4: async iterator */
			var vals = it.values();
			var step = function () { vals.next().then(function (r) { if (r.done || out.length >= 400) return finish(); if (!/\/\./.test(r.value.name)) out.push(r.value); step(); }, finish); };
			step();
		} else finish();
	} catch (e) { finish(); }
}
function pickFile() {
	toast("Looking for files...");
	listFiles(function (files) {
		if (!files.length) { toast("No files found (allow storage access)"); return; }
		var items = files.slice(0, 80).map(function (f) {
			var kb = f.size > 1048576 ? (f.size / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(f.size / 1024)) + " KB";
			return [baseName(f.name) + " (" + kb + ")", function () { sendAny(f, baseName(f.name)); }];
		});
		showMenu("Send a file", items);
	});
}
function startVoice() {
	if (!navigator.mediaDevices || !window.MediaRecorder) { toast("Recording not supported"); return; }
	navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
		var type = MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported("audio/ogg; codecs=opus") ? "audio/ogg; codecs=opus" : "";
		var chunks = [], r = new MediaRecorder(stream, type ? { mimeType: type } : undefined), t0 = Date.now();
		rec = { r: r, stream: stream, cancel: false };
		r.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
		r.onstop = function () { stream.getTracks().forEach(function (t) { t.stop(); }); clearInterval(recT); var cancel = rec && rec.cancel; rec = null;
			if (!cancel && chunks.length) sendBlob(new Blob(chunks, { type: "audio/ogg; codecs=opus" }), "audio/ogg; codecs=opus", true, "voice.ogg", { secs: Math.round((Date.now() - t0) / 1000) }); renderChat(true); };
		r.start(); renderChat(true);
		recT = setInterval(function () { var s = Math.floor((Date.now() - t0) / 1000); setStatus('<span class="recdot"></span>' + Math.floor(s / 60) + ":" + ("0" + s % 60).slice(-2) + " recording"); }, 500);
	}, function () { toast("Microphone not allowed"); });
}
function stopVoice(cancel) { if (!rec) return; rec.cancel = !!cancel; try { rec.r.stop(); } catch (e) {} }

/* ---- calls: WhatsApp Web can see a call ringing but can't answer it, so: ring, show who, let you decline ---- */
function incomingCall(m) {
	call = { id: m.id, name: m.name, video: m.video, jid: m.from, back: page };
	page = "call";
	var c = { jid: m.from, name: m.name };
	titleEl.textContent = "Incoming call"; setStatus("");
	screen.innerHTML = '<div class="call"><div class="rings"><span></span><span></span><span></span>' + avatar(c, "big") + '</div><div class="cn">' + esc(m.name) + '</div><div class="ct">WhatsApp ' + (m.video ? "video" : "voice") + " call" + (m.group ? " (group)" : "") + '</div><div class="cr2">' + Ico(m.video ? "video" : "phone", "shake") + ' Incoming</div>' +
		'<div class="ch">Answer it on your main phone.<br>This phone can decline it.</div></div>';
	soft("Decline", "", "Silence");
	ring(true);
	notifyCall(m);
}
function ring(on) {
	clearInterval(ringT);
	if (!on) { try { navigator.vibrate && navigator.vibrate(0); } catch (e) {} return; }
	var buzz = function () { try { navigator.vibrate && navigator.vibrate([600, 400, 600]); } catch (e) {} };
	buzz(); ringT = setInterval(buzz, 2000);
}
function endCall(msg) {
	clearCallNote();
	ring(false); if (!call) return; var was = call.back; call = null;
	if (msg) toast(msg);
	if (was === "chat" && current) renderChat(true); else renderChats();
}

function renderError(msg) {
	page = "error"; titleEl.textContent = "WA Core"; setStatus("error");
	screen.innerHTML = '<div class="panel"><h1>Problem</h1><p class="error">' + esc(msg) + '</p><p class="muted">Check the server is running and the phone is on the same Wi-Fi. OK retries.</p></div>';
	soft("", "Retry", "Settings");
}
document.addEventListener("keydown", function (e) { if (page !== "error") return; if (e.key === "Enter") { e.preventDefault(); connect(); } else if (e.key === "SoftRight") { e.preventDefault(); connect(); } else if (e.key === "Backspace") { e.preventDefault(); renderHome(); } }, false);

/* ================= options menu ================= */
var menu = null;
/* WA Core has every feature, so every menu entry is shown */
function showMenu(title, items) { items = items || []; menu = { title: title, items: items, sel: 0 }; drawMenu(); }
var MENU_ICONS = [[/^(take photo|send photo|post a photo|change profile photo|profile photo|group photo|my status: post)/i, "camera"], [/video/i, "video"],
	[/voice|record/i, "mic"], [/music|audio/i, "music"], [/file/i, "clip"], [/location/i, "location"], [/contact card/i, "contact"], [/poll/i, "poll"],
	[/^reply/i, "reply"], [/^forward/i, "forward"], [/^(star|unstar|starred)/i, "star"], [/^edit/i, "edit"], [/^copy/i, "copy"], [/^delete|^clear|remove/i, "trash"],
	[/^view|play/i, "play"], [/mute|unmute/i, "mute"], [/pin/i, "pin"], [/archiv/i, "archive"], [/unread|mark/i, "bell"], [/block/i, "block"],
	[/invite|link/i, "link"], [/group info|new group|add people|admin|group/i, "group"], [/contact info|message |my profile|change name|about/i, "person"],
	[/status/i, "status"], [/search/i, "search"], [/new chat/i, "edit"], [/notification/i, "bell"], [/log out|leave/i, "back"], [/refresh/i, "status"], [/log/i, "info"]];
function menuIcon(t) { for (var i = 0; i < MENU_ICONS.length; i++) if (MENU_ICONS[i][0].test(t)) return MENU_ICONS[i][1]; return ""; }
function drawMenu() {
	var mm = $("menu"); if (!mm) { mm = document.createElement("div"); mm.id = "menu"; document.body.appendChild(mm); }
	var h = '<div class="mt">' + esc(menu.title) + "</div><div class=\"ml\">";
	for (var i = 0; i < menu.items.length; i++) {
		var lab = menu.items[i][0], ic = typeof lab === "object" ? lab.icon : menuIcon(lab), tx = typeof lab === "object" ? lab.text : lab;
		h += '<div class="mr' + (i === menu.sel ? " selected" : "") + (ic ? "" : " noic") + '" style="animation-delay:' + Math.min(i, 8) * 18 + 'ms">' + (ic ? Ico(ic) : "") + "<span>" + esc(tx) + "</span></div>";
	}
	mm.innerHTML = h + "</div>"; mm.hidden = false;
	var s = mm.querySelectorAll(".mr")[menu.sel]; if (s) scrollNear(s);
	soft("", "Select", "Close");
}
function closeMenu() { menu = null; var mm = $("menu"); if (mm) mm.hidden = true; if (page === "chat") chatSoft(); else if (page === "chats") renderChats(); }
function render() { if (page === "chats") renderChats(); else if (page === "chat") renderChat(true); else if (page === "home") renderHome(); else if (page === "pair") renderPair(); }
function newChat() { var n = prompt("Phone number with country code (e.g. 15551234567):"); if (!n) return; n = n.replace(/\D/g, ""); if (n.length < 6) return toast("Number too short"); send({ type: "check_number", number: n }); toast("Checking..."); }
function search() { var q = prompt("Search chats:", filter); if (q === null) return; filter = q.trim(); sel = 0; renderChats(); }
function asmOn() { try { return localStorage.getItem("wac-asm") !== "0"; } catch (e) { return true; } }
function asmLabel() { return "Use asm.js: " + (asmOn() ? "on" : "off"); }
function toggleAsm() {
	var v = !asmOn();
	if (!v && (/KAIOS\/2|rv:48/.test(navigator.userAgent) || localStorage.getItem("wac-noblob") === "1")) return alert("This phone (KaiOS 2.5) can't run the lighter mode, so asm.js stays on.");
	try { localStorage.setItem("wac-asm", v ? "1" : "0"); } catch (e) {}
	alert(v ? "asm.js on (recommended): fastest. The first start compiles the engine once (more memory), later starts reuse it.\n\nClose and reopen WA Core to apply."
		: "asm.js off: plain JavaScript. No compile step, but 3-5x slower every time. Only for phones where asm.js gives trouble.\n\nClose and reopen WA Core to apply.");
}
function optionsMenu() {
	if (page === "chats") return showMenu("Options", [["New chat", newChat], ["New group", newGroup], ["New community", function () { var n = prompt("Community name:"); if (n) send({ type: "community_create", name: n }); }], ["Join group by link", joinGroup], ["Status updates", function () { send({ type: "status_list" }); }],
		["Search", search], [showArchived ? "Back to chats" : "Archived chats", function () { showArchived = !showArchived; sel = 0; renderChats(); }],
		["Starred messages", function () { send({ type: "starred" }); }], ["My profile", function () { send({ type: "me" }); }], ["Refresh chats", function () { send({ type: "get_chats" }); }],
		["Notifications", notifySettings], [asmLabel(), toggleAsm], ["Default disappearing timer", function () { var set = function (s) { return function () { send({ type: "default_disappearing", secs: s }); }; }; showMenu("Timer for new chats", [["Off", set(0)], ["24 hours", set(86400)], ["7 days", set(604800)], ["90 days", set(7776000)]]); }],
		["Debug log (for bug reports)", function () { WALog.show(true); }], ["Log out of WhatsApp", function () { if (confirm("Log out of WhatsApp on this phone?")) send({ type: "logout" }); }],
		]);
	if (page === "chat") {
		if (selMode && selected()) return msgMenu(selected());
		return showMenu("Options", [["Take photo", takePhoto], ["Send photo", pickPhoto], ["Send photo (view once)", pickOnce], ["Send sticker", pickSticker], ["Record voice message", startVoice], ["Record video", recordVideo], ["Send video", pickVideo], ["Send music / audio", pickAudio], ["Send file", pickFile], ["Send location", sendLocation], ["Send contact card", sendContactCard], ["Create poll", createPoll],
			["Select a message (Up)", function () { enterSelect(); }], [/@g\.us$/.test(current) ? "Group info" : "Contact info", chatInfo]].concat(chatActions()).concat([
			["Refresh messages", function () { send({ type: "get_history", jid: current, limit: 80 }); }], ["Back to chats", back]]));
	}
}
function notifySettings() {
	var t = function (k, label) { return [label + ": " + (cfg[k] ? "on" : "off"), function () { cfg[k] = !cfg[k]; saveCfg(); if (k === "background" || k === "wakeClosed") { cpuLock(false); scheduleAlarm(); } notifySettings(); }]; };
	showMenu("Notifications", [t("notify", "Notifications"), t("notifyPreview", "Show message text"), t("notifySound", "Sound"), t("notifyVibrate", "Vibrate"),
		t("background", "Stay connected in background"), t("wakeClosed", navigator.mozAlarms ? "Check when closed" : "Check when closed (opens app briefly)"), ["Check every: " + cfg.checkEvery + " min", function () { var o = [5, 10, 15, 30]; cfg.checkEvery = o[(o.indexOf(cfg.checkEvery) + 1) % o.length]; saveCfg(); scheduleAlarm(); notifySettings(); }],
		[{ icon: "bell", text: "Send a test notification" }, function () { showNote("WA Core", notifyOpts("test", "Notifications are working")); }],
		["Push notifications setup (advanced)", pushSetup]]);
}
function enterSelect() { var a = msgs[current] || []; if (!a.length) return; selMode = true; msel = a.length - 1; var mi = $("mi"); if (mi) mi.blur(); renderChat(true); }

/* ================= keys ================= */
document.addEventListener("keydown", function (e) {
	var k = e.key;
	if (window.WALog && WALog.visible()) { if (k === "Backspace" || k === "SoftLeft" || k === "SoftRight") { e.preventDefault(); WALog.show(false); } return; }
	if (page === "call") { e.preventDefault();
		if (k === "SoftLeft" || k === "EndCall" || k === "Backspace") { send({ type: "call_reject", id: call && call.id }); endCall("Call declined"); }
		else if (k === "SoftRight") { if (call && call.silenced) endCall(""); else if (call) { call.silenced = true; ring(false); soft("Decline", "", "Hide"); } }
		return; }
	if (menu) { e.preventDefault();
		if (k === "ArrowUp") { menu.sel = (menu.sel + menu.items.length - 1) % menu.items.length; drawMenu(); }
		else if (k === "ArrowDown") { menu.sel = (menu.sel + 1) % menu.items.length; drawMenu(); }
		else if (k === "Enter") { var it = menu.items[menu.sel]; closeMenu(); it[1](); }
		else if (k === "SoftRight" || k === "SoftLeft" || k === "Backspace") closeMenu();
		return;
	}
	if (viewer) { e.preventDefault();
		if (k === "SoftLeft" || k === "Backspace") closeViewer();
		else if (k === "SoftRight") saveMedia();
		else if (k === "Enter" && viewer.play) { var p = $("vp"); if (p) { if (p.paused) { p.play(); soft("Back", "Pause", "Save"); } else { p.pause(); soft("Back", "Play", "Save"); } } }
		return; }
	if (k === "EndCall" && page !== "chat") { e.preventDefault(); window.close(); return; }
	if ((page === "home" || page === "connecting" || page === "error") && (k === "ArrowDown" || k === "ArrowUp")) { e.preventDefault(); screen.scrollTop += k === "ArrowDown" ? 50 : -50; return; }
	if (page === "home") {
		if (k === "SoftLeft") { e.preventDefault(); }
		else if (k === "Enter" || k === "SoftCenter") { e.preventDefault(); connect(); }
		else if (k === "Backspace" || k === "SoftRight") { e.preventDefault(); window.close(); }
	} else if (page === "settings") {
		var f = [].slice.call(document.querySelectorAll(".nav")), i = f.indexOf(document.activeElement);
		if (k === "ArrowDown" || k === "ArrowUp") { e.preventDefault(); var n = f[(Math.max(i, 0) + (k === "ArrowDown" ? 1 : f.length - 1)) % f.length]; n.focus(); n.scrollIntoView({ block: "center" }); try { n.selectionStart = n.selectionEnd = n.value.length; } catch (x) {} }
		else if (k === "Enter" || k === "SoftCenter") { e.preventDefault(); saveSettings(); }
		else if (k === "SoftLeft" || (k === "Backspace" && (i < 0 || !f[i].value))) { e.preventDefault(); renderHome(); }
	} else if (page === "connecting") {
		if (k === "SoftRight" || k === "Backspace") { e.preventDefault(); disconnect(); renderHome(); }
	} else if (page === "pair") {
		if (k === "ArrowDown" || k === "ArrowUp") { e.preventDefault(); screen.scrollTop += k === "ArrowDown" ? 50 : -50; }
		else if (k === "5" || (k === "SoftLeft" && !qrBig)) { e.preventDefault(); qrBig = !qrBig; renderPair(); }
		else if (qrBig && (k === "SoftRight" || k === "Backspace" || k === "SoftLeft")) { e.preventDefault(); qrBig = false; renderPair(); }
		else if (k === "SoftCenter" || k === "Enter") { e.preventDefault(); send({ type: "get_state" }); }
		else if (k === "SoftRight" || k === "Backspace") { e.preventDefault(); renderHome(); }
	} else if (page === "chats") {
		var L = visibleChats();
		if (k === "ArrowUp") { e.preventDefault(); sel = (sel + L.length - 1) % Math.max(1, L.length); renderChats(); }
		else if (k === "ArrowDown") { e.preventDefault(); sel = (sel + 1) % Math.max(1, L.length); renderChats(); }
		else if (k === "Enter") { e.preventDefault(); if (L[sel]) openChat(L[sel]); }
		else if (k === "SoftLeft") { e.preventDefault(); if (filter) { filter = ""; sel = 0; renderChats(); } else newChat(); }
		else if (k === "SoftRight") { e.preventDefault(); optionsMenu(); }
		else if (k === "Backspace") { e.preventDefault(); if (filter) { filter = ""; renderChats(); } else window.close(); }
		else if (k === "Call") { e.preventDefault(); toast("Calls start on your main phone"); }
	} else if (page === "chat") {
		var mi = $("mi"), empty = !(mi && mi.value);
		if (rec) { e.preventDefault(); if (k === "Enter") stopVoice(false); else if (k === "SoftLeft" || k === "Backspace" || k === "EndCall") stopVoice(true); return; }
		if (selMode) { e.preventDefault(); var a = msgs[current] || [];
			if (k === "ArrowUp") { msel = Math.max(0, msel - 1); renderChat(true); }
			else if (k === "ArrowDown") { if (msel >= a.length - 1) { selMode = false; msel = -1; renderChat(true); } else { msel++; renderChat(true); } }
			else if (k === "Enter") { var m = a[msel]; if (m && m.media && m.type !== "revoked") getMedia(m); else if (m) { replyTo = m; selMode = false; msel = -1; renderChat(true); } }
			else if (k === "SoftRight") optionsMenu();
			else if (k === "SoftLeft" || k === "Backspace") { selMode = false; msel = -1; renderChat(true); }
			return; }
		/* typing mode: only these keys are ours; letters / T9 / * / # go to the text box untouched */
		if (k === "Enter") { e.preventDefault(); e.stopPropagation(); sendCurrent(); }
		else if (k === "ArrowUp" && empty) { e.preventDefault(); enterSelect(); }
		else if (k === "ArrowUp" || k === "ArrowDown") { e.preventDefault(); screen.scrollTop += k === "ArrowDown" ? 60 : -60; }
		else if (k === "SoftRight") { e.preventDefault(); optionsMenu(); }
		else if (k === "SoftLeft") { e.preventDefault(); if (!empty) { mi.value = ""; drafts[current] = ""; } else if (replyTo) { replyTo = null; renderChat(true); } else back(); }
		else if ((k === "Backspace" || k === "EndCall") && empty) { e.preventDefault(); if (replyTo) { replyTo = null; renderChat(true); } else back(); }
		setTimeout(chatSoft, 0);
	}
}, true);

/* ================= screens ================= */
function renderHome(msg) {
	qrBig = false; document.body.classList.remove("qrbig");
	page = "home"; titleEl.textContent = "WA Core"; setStatus("");
	screen.innerHTML = '<div class="splash">' + Ico.mark("pop") + '<h1>WA Core</h1><p class="muted">Full WhatsApp for KaiOS. No server.</p>' +
		(msg ? '<p>' + esc(msg) + '</p>' : "") + '<div class="hint">' + Ico("lock", "sm") + " End-to-end encrypted. Press OK to start.</div></div>";
	soft("", "Start", "Exit");
}
function renderSettings(msg) {
	page = "settings"; titleEl.textContent = "Settings"; setStatus("");
	screen.innerHTML = '<div class="panel"><h1>Bridge settings</h1><p class="muted">From the server window: address and 6-digit token. Over USB leave the address as it is.</p></div>' +
		'<label>Server address</label><input class="field nav" id="url" type="text" autocapitalize="off" autocomplete="off" spellcheck="false" x-inputmode="verbatim" placeholder="ws://192.168.1.20:8787/ws" value="' + esc(cfg.url || USB_URL) + '">' +
		'<label>Token (numbers)</label><input class="field nav" id="token" type="tel" inputmode="numeric" autocomplete="off" placeholder="123456" value="' + esc(cfg.token === "usb" ? "" : cfg.token) + '">' +
		(msg ? '<p class="error" style="padding:0 1.4rem">' + esc(msg) + '</p>' : "") +
		'<div class="hint">Up/Down: move. OK: save &amp; connect.</div>';
	setTimeout(function () { var t = $("token"); if (t) t.focus(); }, 60);
	soft("Back", "Save", "");
}
function saveSettings() {
	var u = ($("url").value || "").replace(/\s/g, ""), t = ($("token").value || "").replace(/\s/g, "");
	if (u && !/^wss?:\/\//i.test(u)) u = "ws://" + u;                       /* typed just the IP? add the rest */
	if (/^wss?:\/\/[^\/:]+$/i.test(u)) u += ":8787/ws";
	else if (/^wss?:\/\/[^\/]+$/i.test(u)) u += "/ws";
	if (!u) u = USB_URL;
	var usb = /\/\/(127\.0\.0\.1|localhost)[:\/]/.test(u);
	if (!t && !usb) return renderSettings("Enter the token shown by the server.");
	cfg.url = u; cfg.token = t || "usb"; cfg.manual = true; saveCfg(); connect();
}
var lastFail = "", opened = false, tries = 0;
function renderConnecting(msg) {
	page = "connecting"; titleEl.textContent = "WA Core";
	screen.innerHTML = '<div class="splash">' + Ico.mark("think") + '<h1>Connecting</h1><p class="muted">' + esc(msg || "Starting the WhatsApp engine...") + '</p>' +
		'<div class="bar"><i></i></div>' + (lastFail ? '<p class="muted" style="font-size:1.15rem">' + esc(lastFail) + "</p>" : "") + "</div>";
	soft("", "", "Cancel");
}
var qrBig = false;
function renderPair() {
	var keep = page === "pair" ? screen.scrollTop : 0;
	page = "pair"; titleEl.textContent = "Link WhatsApp"; setStatus("linking");
	document.body.classList.toggle("qrbig", qrBig);
	screen.innerHTML = '<div class="qr-wrap"><div class="qrbox"><img id="qr" alt="" width="232" height="232">' + (qrValue ? '' : '<div class="qrwait">' + Ico.mark("think") + "</div>") + "</div></div>" +
		'<div class="panel center" style="padding-top:0"><p class="muted" id="pairMsg">' + (qrValue ? "Scan with WhatsApp on your main phone:" : "Starting WhatsApp, the QR comes in a moment...") + '</p>' +
		'<p><b>WhatsApp &rsaquo; Settings &rsaquo; Linked devices &rsaquo; Link a device</b></p>' +
		'<p class="muted">Hold the screen bright and steady, 15-25 cm from the camera.<br>5: full-screen QR &nbsp; Up/Down: scroll<br>The code refreshes by itself.</p></div>';
	if (qrValue && window.ZapQR) { try {
		/* fill the screen width (or the whole screen in full mode) with a 2-square white border, the quiet zone a camera
		   needs. Drawn sharp at 4 px a square, then shown at the screen's size with crisp edges (240 px wide on most 2.5 phones). */
		/* never taller than the space you can see, so the whole code is always on screen */
		var im = $("qr"), W = screen.clientWidth || window.innerWidth || 240, Hs = screen.clientHeight || 230;
		var room = Math.max(120, Math.min(W, Hs - 4));
		im.width = im.height = room;
		im.src = ZapQR.image(qrValue, room, 2);
	} catch (e) { $("pairMsg").textContent = "QR error: " + e.message; } }
	else $("qr").style.visibility = "hidden";
	screen.scrollTop = 0;   /* a new code always starts with the whole QR in view */
	soft(qrBig ? "" : "Full", "Refresh", "Back");
}

document.addEventListener("visibilitychange", function () { if (!document.hidden && !authed && !manualClose && cfg.url) connect(); });
window.addEventListener("online", function () { if (!authed && !manualClose && cfg.url) connect(); });

/* empty chat list while linked: keep asking (WhatsApp may still be downloading chats) */
setInterval(function () { if (authed && waState === "open" && !chats.length && page === "chats") send({ type: "get_chats" }); }, 6000);

/* debug handle for the diagnostics log / tests */
window.__wab = { cfg: cfg, memLevel: function () { return memLv; }, handle: function (m) { handle(m); }, msgs: function (j) { return (msgs[j] || []).length; }, openChat: function (j) { openChat(chatFor(j)); }, back: function () { back(); }, unseen: function (j) { return unseen[j]; } };
/* ================= start ================= */
connect();   /* no server set: tries the USB link (connect-phone.sh) automatically */
})();
