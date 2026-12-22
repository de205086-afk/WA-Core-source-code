/* localserver.js - the WA Bridge "server", running inside the phone.
   Same JSON protocol as PROTOCOL.md, answered by the whatsapp-rust engine built into this app.
   Chats and messages are kept in IndexedDB so they stay readable offline and after restarts.
   window.LocalBridge() returns a WebSocket-shaped transport: {readyState, send, close, onopen, onmessage, onclose}. */
(function (g) {
"use strict";
var KEEP = 300;   /* messages kept per chat; 150 on lite (low-RAM) phones - see start() */

/* ---------- storage ---------- */
var dbp = null;
function db() {
	if (dbp) return dbp;
	dbp = new Promise(function (ok, no) {
		var r = indexedDB.open("wabridge-local", 1);
		r.onupgradeneeded = function () {
			var d = r.result;
			d.createObjectStore("chats", { keyPath: "jid" });
			d.createObjectStore("msgs", { keyPath: "id" }).createIndex("jid", "jid");
			d.createObjectStore("names", { keyPath: "jid" });
			d.createObjectStore("kv");
		};
		r.onsuccess = function () { ok(r.result); };
		r.onerror = function () { no(r.error); };
	});
	return dbp;
}
function rq(r) { return new Promise(function (ok, no) { r.onsuccess = function () { ok(r.result); }; r.onerror = function () { no(r.error); }; }); }
/* 1.6.3: open the transaction and place the request in the SAME callback. KaiOS 2.5 (Gecko 48) closes a
   transaction before promise callbacks run, so handing a store across .then() failed every time
   ("TransactionInactiveError"). A closed database connection ("InvalidStateError") reopens and retries. */
function op(n, mode, f, k) { k = k || 0;
	return db().then(function (d) { return new Promise(function (ok, no) { try { var r = f(d.transaction(n, mode || "readonly").objectStore(n));
		r.onsuccess = function () { ok(r.result); }; r.onerror = function (e) { try { e.preventDefault(); } catch (x) {} no(r.error); }; } catch (x) { no(x); } }); })
	["catch"](function (e) { var m = e && e.name || ""; if (k < 2 && /InvalidState|TransactionInactive|Abort/.test(m)) { if (/InvalidState/.test(m)) dbp = null; return op(n, mode, f, k + 1); } throw e; }); }
function getAll(n) { return op(n, 0, function (s) { return s.getAll(); }); }
function getOne(n, k) { return op(n, 0, function (s) { return s.get(k); }); }
function putMany(n, items) {
	if (!items.length) return Promise.resolve();
	return db().then(function (d) { return new Promise(function (ok) {
		var tx = d.transaction(n, "readwrite"), s = tx.objectStore(n);
		items.forEach(function (x) { s.put(x); });
		tx.oncomplete = tx.onerror = tx.onabort = function () { ok(); };
	}); });
}
function delOne(n, k) { return op(n, "readwrite", function (s) { return s.delete(k); }); }
function msgsOf(jid) {
	return op("msgs", 0, function (s) { return s.index("jid").getAll(jid); })
		.then(function (a) { a.sort(function (x, y) { return x.time - y.time; }); return a; });
}
function kvGet(k) { return op("kv", 0, function (s) { return s.get(k); }); }
function kvSet(k, v) { return op("kv", "readwrite", function (s) { return s.put(v, k); }); }
function wipe() {
	return db().then(function (d) { return new Promise(function (ok) {
		var list = ["chats", "msgs", "names", "kv"], tx = d.transaction(list, "readwrite");
		list.forEach(function (n) { tx.objectStore(n).clear(); });
		tx.oncomplete = tx.onerror = function () { ok(); };
	}); });
}

/* ---------- shapes ---------- */
/* Names. WhatsApp now addresses many people by a hidden "LID" (123...@lid) instead of their phone
   number, and sends names under either id. So: keep every lid<->phone pair we learn (alias), look a
   name up under both ids, prefer the name saved in your phone's contacts over the person's own
   WhatsApp name, and never show a LID's digits as if they were a phone number. */
var names = {}, saved = {}, alias = {};
function bare(j) { return String(j || "").replace(/:\d+@/, "@"); }
function other(j) { return alias[bare(j)] || ""; }
function nameFor(j) {
	var a = bare(j), b = other(j);
	return saved[a] || (b && saved[b]) || names[a] || (b && names[b]) || "";
}
function phoneOf(j) { var a = bare(j); if (/@lid$/.test(a)) a = other(a); return /@s\.whatsapp\.net$/.test(a) ? a : ""; }
function plain(j) { var p = phoneOf(j); return p ? "+" + p.split("@")[0] : /@g\.us$/.test(j) ? "Group" : "WhatsApp user"; }
var aliasT = 0;
function addAlias(lid, pn) {
	lid = bare(lid); pn = bare(pn);
	if (!/@lid$/.test(lid) || !/@s\.whatsapp\.net$/.test(pn) || alias[lid] === pn) return false;
	alias[lid] = pn; alias[pn] = lid;
	clearTimeout(aliasT); aliasT = setTimeout(function () { kvSet("alias", alias); }, 1500);
	return true;
}
function setName(j, n, isSaved) {
	j = bare(j); if (!j || !n) return;
	if (isSaved) { if (saved[j] === n) return; saved[j] = n; }
	else { if (names[j] === n) return; names[j] = n; }
	putMany("names", [{ jid: j, name: names[j] || "", saved: saved[j] || "" }]);
}
var resolving = false;
function resolveUnknown() {
	if (LV) return setTimeout(resolveUnknown, 30000);   /* governor: names can wait */
	if (!E || state !== "open" || resolving) return;
	var want = []; for (var k in chatMap) if (/@lid$/.test(k) && !alias[bare(k)]) want.push(k);
	if (!want.length || !E.resolvePn) return;
	resolving = true;
	E.resolvePn(want.slice(0, 200)).then(function (l) {
		resolving = false; var n = 0;
		(l || []).forEach(function (x) { if (addAlias(x.lid, x.pn)) n++; });
		if (n) pushChatsSoon();
	}, function () { resolving = false; });
}
function sec(t) { return !t ? 0 : t > 1e12 ? Math.floor(t / 1000) : t; }
function previewOf(m) {
	if (m.type === "revoked") return "This message was deleted";
	if (m.text) return m.text;
	var p = { image: "Photo", video: "Video", ptt: "Voice message", audio: "Audio", document: "Document", sticker: "Sticker" }[m.type];
	return p ? "[" + p + "]" : "[" + m.type + "]";
}
function toPhone(m) {
	var o = {}; for (var k in m) if (k !== "proto" && k !== "sender") o[k] = m[k];
	if (!m.fromMe && m.sender && /@g\.us$/.test(m.jid)) o.author = nameFor(m.sender) || m.author || plain(m.sender);
	return o;
}
function chatOut(c) {
	return { jid: c.jid, name: (/@g\.us$/.test(c.jid) && c.name) || nameFor(c.jid) || c.name || plain(c.jid), phone: phoneOf(c.jid), last: String(c.last || "").slice(0, 80), time: c.time || 0, unread: c.unread || 0,
		pinned: !!c.pinned, muted: !!c.muted, archived: !!c.archived, group: /@g\.us$/.test(c.jid) };
}

/* ---------- state ---------- */
var started = false, state = "connecting", qr = "", peers = [];
var chatMap = {}, outbox = [], cids = {};
function bc(o) { peers.forEach(function (p) { p.deliver(o); }); }
function setState(s, q) {
	state = s; if (q !== undefined) qr = q;
	bc({ type: "state", state: state, qr: state === "open" ? undefined : (qr || undefined) });
}
function sortedChats() {
	var a = []; for (var k in chatMap) a.push(chatOut(chatMap[k]));
	a.sort(function (x, y) { return y.time - x.time; });
	return a.slice(0, g.__kaiLite ? 150 : 300);
}
var chatsT = 0;
function pushChatsSoon() { clearTimeout(chatsT); chatsT = setTimeout(function () { bc({ type: "chats", items: sortedChats() }); }, LV >= 2 ? 5000 : LV ? 2000 : 700); }
function touchChat(m, countUnread) {
	var c = chatMap[m.jid] || (chatMap[m.jid] = { jid: m.jid, name: "", time: 0, unread: 0, last: "" });
	if (m.time >= c.time) { c.time = m.time; c.last = (m.fromMe ? "You: " : "") + previewOf(m); }
	if (countUnread && !m.fromMe) c.unread = (c.unread || 0) + 1;
	return c;
}
var trimCount = {};
function trim(jid, now) {
	trimCount[jid] = (trimCount[jid] || 0) + 1;
	if (!now && trimCount[jid] % 20 !== 1) return Promise.resolve();   /* 3.8: checking every message re-read the whole chat each time */
	return msgsOf(jid).then(function (a) {
		var K = keepN(); if (a.length <= K) return;
		return db().then(function (d) { return new Promise(function (ok) {
			var tx = d.transaction("msgs", "readwrite"), s = tx.objectStore("msgs");
			a.slice(0, a.length - K).forEach(function (x) { s.delete(x.id); });
			tx.oncomplete = tx.onerror = function () { ok(); };
		}); });
	});
}

/* ---------- memory governor (3.9) ----------
   KaiOS gives apps no "free RAM" number, so we watch the signs instead, every 2 s:
     - how fast the engine's own memory grows (it never shrinks, so growth is what matters)
     - timer lag: when the phone is short of memory, garbage collection stalls this thread and timers fire late
     - how much chat history is still waiting to be written
   Level 0 normal, 1 tight (slow down), 2 critical (pause everything that can wait). Going up is immediate;
   coming down needs 60 s of calm, one level at a time. */
var LV = 0, lvSince = 0, memHist = [], lagHist = [], govNext = 0;
g.__kaiLevel = 0;
function avg(a) { var t = 0; for (var i = 0; i < a.length; i++) t += a[i]; return a.length ? t / a.length : 0; }
function govTick() {
	var now = Date.now(), lag = govNext ? Math.max(0, now - govNext) : 0; govNext = now + 2000;
	if (lag > 10000) lag = 0;   /* a gap that long is the phone sleeping, not a memory stall */
	lagHist.push(lag); if (lagHist.length > 5) lagHist.shift();
	var mb = 0; try { mb = WhatsAppEngine.memBytes ? WhatsAppEngine.memBytes() / 1048576 : 0; } catch (e) {}
	memHist.push({ t: now, mb: mb });
	while (memHist.length > 1 && now - memHist[0].t > 30000) memHist.shift();        /* last 30 s, by the clock */
	var grow = memHist.length > 1 ? mb - memHist[0].mb : 0;
	var total = g.__kaiMemMB || 0, budget = total ? total * (g.__kaiLite ? 0.12 : 0.2) : (g.__kaiLite ? 48 : 96);
	var lagA = avg(lagHist), want = 0, why = "";
	if (mb > budget * 0.7) { want = 1; why = "engine at " + Math.round(mb) + " of ~" + Math.round(budget) + " MB"; }
	if (grow > budget * 0.15) { want = 1; why = "memory growing fast (+" + Math.round(grow) + " MB in 30 s)"; }
	if (lagA > 400) { want = 1; why = "phone is struggling (timers " + Math.round(lagA) + " ms late)"; }
	if (histQ.length > 2000) { want = Math.max(want, 1); why = why || "big history backlog"; }
	if (grow > budget * 0.3) { want = 2; why = "memory growing very fast (+" + Math.round(grow) + " MB in 30 s)"; }
	if (lagA > 1200) { want = 2; why = "phone is nearly out of memory (timers " + Math.round(lagA) + " ms late)"; }
	if (want > LV) setLevel(want, why, mb);
	else if (want < LV && now - lvSince > 60000) setLevel(LV - 1, "calm again", mb);
}
function setLevel(l, why, mb) {
	LV = l; g.__kaiLevel = l; lvSince = Date.now();
	try { console.log("[governor] level " + l + " - " + why); } catch (e) {}
	bc({ type: "mem_level", level: l, why: why, mb: Math.round(mb || 0) });
	if (l === 0) pumpHistory();
}
function keepN() { return LV ? Math.min(KEEP, 100) : KEEP; }

/* ---------- history arrives in big chunks right after the QR scan: write it in small pieces with
   pauses, so memory never holds one huge transaction (3.8) ---------- */
var histQ = [], histBusy = false, histJids = {};
function pumpHistory() {
	if (histBusy || !histQ.length) return;
	if (LV >= 2) return setTimeout(pumpHistory, 3000);          /* critical: wait */
	histBusy = true;
	var n = LV ? 15 : g.__kaiLite ? 40 : 150, part = histQ.splice(0, n);
	part.forEach(function (m) { histJids[m.jid] = 1; });
	putMany("msgs", part).then(function () {
		part = null; histBusy = false;
		if (histQ.length) return setTimeout(pumpHistory, LV ? 600 : g.__kaiLite ? 120 : 10);
		/* all written: cut each chat back to KEEP, one chat at a time, so opening a chat never loads more than that */
		var js = Object.keys(histJids); histJids = {};
		(function next() { var j = js.shift(); if (j) trim(j, true).then(next, next); })();
	}, function () { histBusy = false; setTimeout(pumpHistory, 200); });
}

/* ---------- engine events ---------- */
var E = null, openJid = null;
var handlers = {
	onStatus: function (s) { if (/stopped|failed/.test(s)) bc({ type: "toast", text: s }); },
	onQr: function (c) { setState("close", c); bc({ type: "qr", value: c }); },
	onPaired: function () { kvSet("linked", 1); setState("open", ""); setTimeout(resolveUnknown, 4000); bc({ type: "chats", items: sortedChats() }); flushOutbox(); },
	onLoggedOut: function () { wipe().then(function () { chatMap = {}; names = {}; saved = {}; alias = {}; setState("close", ""); bc({ type: "chats", items: [] }); bc({ type: "toast", text: "Logged out" }); }); },
	onMessage: function (m) {
		m.time = sec(m.time);
		if (m.jid === "status@broadcast") { m.jid = "status@broadcast"; putMany("msgs", [m]); bc({ type: "status", item: toPhone(m) }); return; }
		if (m.fromMe && cids[m.id]) m.cid = cids[m.id];
		var c = touchChat(m, m.jid !== openJid);
		putMany("msgs", [m]); putMany("chats", [c]); trim(m.jid);
		bc({ type: "message", item: toPhone(m) }); pushChatsSoon();
		if (m.jid === openJid && !m.fromMe) markRead(m.jid, [m]);
	},
	onHistory: function (h) {
		(h.aliases || []).forEach(function (a) { addAlias(a.lid, a.pn); });
		(h.names || []).forEach(function (n) { setName(n.jid, n.name, false); });
		(h.saved || []).forEach(function (n) { setName(n.jid, n.name, true); });
		setTimeout(resolveUnknown, 2000);
		var changed = [];
		(h.chats || []).forEach(function (hc) {
			var c = chatMap[hc.jid] || (chatMap[hc.jid] = { jid: hc.jid, name: "", time: 0, unread: 0, last: "" });
			if (hc.name) c.name = hc.name;
			if (hc.time >= c.time) { c.time = hc.time; if (hc.last) c.last = hc.last; }
			if (hc.unread) c.unread = hc.unread;
			changed.push(c);
		});
		(h.msgs || []).forEach(function (m) { m.time = sec(m.time); var c = chatMap[m.jid]; if (c && m.time >= c.time) { c.time = m.time; c.last = (m.fromMe ? "You: " : "") + previewOf(m); } });
		putMany("chats", changed);
		histQ.push.apply(histQ, h.msgs || []); h.msgs = null;
		pumpHistory();
		pushChatsSoon();
	},
	onAck: function (a) {
		getOne("msgs", a.id).then(function (m) {
			if (m && (m.ack || 0) < a.ack) { m.ack = a.ack; putMany("msgs", [m]); }
			bc({ type: "ack", jid: m ? m.jid : a.jid, id: a.id, ack: a.ack });
		});
	},
	onDeleted: function (d) {
		getOne("msgs", d.id).then(function (m) {
			if (!m) return;
			m.type = "revoked"; m.text = ""; m.media = false; delete m.proto;
			putMany("msgs", [m]); bc({ type: "message", item: toPhone(m) });
		});
	},
	onEdited: function (d) {
		getOne("msgs", d.id).then(function (m) {
			if (!m) return;
			m.text = d.text; putMany("msgs", [m]); bc({ type: "message", item: toPhone(m) });
		});
	},
	onCall: function (c) { bc({ type: "call", id: c.id, from: c.from, name: nameFor(c.from) || c.name, video: c.video, group: c.group }); },
	onCallEnd: function (c) { bc({ type: "call_end", id: c.id }); },
	onPresence: function (p) { bc({ type: "presence", jid: p.jid, who: p.who, state: p.state, online: p.online, lastSeen: p.lastSeen }); },
	onName: function (n) { setName(n.jid, n.name, !!n.saved); pushChatsSoon(); },
	onAlias: function (a) { if (addAlias(a.lid, a.pn)) pushChatsSoon(); }
};

function loadSaved() {
	Promise.all([getAll("chats"), getAll("names"), kvGet("outbox"), kvGet("alias")]).then(function (r) {
		r[0].forEach(function (c) { chatMap[c.jid] = c; });
		r[1].forEach(function (n) { if (n.name) names[n.jid] = n.name; if (n.saved) saved[n.jid] = n.saved; });
		outbox = r[2] || []; alias = r[3] || {};
		bc({ type: "chats", items: sortedChats() });
	}).catch(function () {});
}
function start() {
	if (started) return; started = true;
	setInterval(govTick, 2000);
	if (g.__kaiLite) KEEP = 150;
	/* low-RAM phones: bring the engine up (and the QR) first, then read saved chats - never both at once */
	if (g.__kaiLite) WhatsAppEngine.api().then(loadSaved, loadSaved); else loadSaved();
	WhatsAppEngine.connect(handlers).then(function () { E = g.wasm_bindgen; flushOutbox(); },
		function (e) { bc({ type: "error", message: "Engine failed to start: " + e }); });
	if (g.addEventListener) g.addEventListener("online", flushOutbox);
}

/* ---------- commands from the phone UI ---------- */
function ready() { if (!E || state !== "open") throw new Error("WhatsApp is not connected yet"); return E; }
function markRead(jid, list) {
	if (!E || state !== "open") return;
	var bySender = {};
	list.forEach(function (m) { if (!m.fromMe && m.id && !m.readSent) { m.readSent = 1; var k = m.sender || ""; (bySender[k] = bySender[k] || []).push(m.id); } });
	Object.keys(bySender).forEach(function (s) { E.markRead(jid, s, bySender[s]).catch(function () {}); });
	putMany("msgs", list.filter(function (m) { return m.readSent; }));
}
function saveOutbox() { kvSet("outbox", outbox); }
function flushOutbox() {
	if (!E || state !== "open" || !outbox.length) return;
	var q = outbox; outbox = []; saveOutbox();
	q.forEach(function (o) { doSendText(null, o); });
}
function quoteFor(id) {
	if (!id) return Promise.resolve(null);
	return getOne("msgs", id).then(function (m) { return m ? { id: m.id, fromMe: !!m.fromMe, sender: m.sender || "", text: previewOf(m) } : null; });
}
function storeSent(cid, item) {
	if (!item) return;
	item.time = sec(item.time); item.cid = cid; cids[item.id] = cid;
	var c = touchChat(item, false);
	putMany("msgs", [item]); putMany("chats", [c]); pushChatsSoon();
	bc({ type: "sent", cid: cid, item: toPhone(item) });
}
function queue(peer, m, why) {
	outbox.push({ jid: m.jid, text: m.text, cid: m.cid, reply: m.reply }); saveOutbox();
	if (peer) peer.deliver({ type: "toast", text: why });
}
function doSendText(peer, m) {
	return quoteFor(m.reply).then(function (q) {
		if (!E || state !== "open" || navigator.onLine === false) return queue(peer, m, "Offline - will send when connected");
		return E.sendText(m.jid, String(m.text), q || undefined).then(function (item) { storeSent(m.cid, item); },
			function (e) { queue(peer, m, "Not sent yet - will retry"); });
	});
}
function b64ToBytes(s) { var bin = atob(s), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
function bytesToB64(u) { var s = "", CH = 0x8000; for (var i = 0; i < u.length; i += CH) s += String.fromCharCode.apply(null, u.subarray(i, i + CH)); return btoa(s); }
function once(cid) { if (!cid) return true; if (cids["c:" + cid]) return false; cids["c:" + cid] = 1; return true; }

function onCmd(peer, m) {
	var t = m.type;
	if (t === "auth") {
		peer.deliver({ type: "auth_ok", state: state, chats: sortedChats(), via: "phone" });
		if (state !== "open" && qr) peer.deliver({ type: "qr", value: qr });
		return;
	}
	if (t === "ping") return peer.deliver({ type: "pong" });
	if (t === "get_state") {
		peer.deliver({ type: "state", state: state, qr: state === "open" ? undefined : (qr || undefined) });
		if (state !== "open" && qr) peer.deliver({ type: "qr", value: qr });
		return;
	}
	if (t === "get_chats") return peer.deliver({ type: "chats", items: sortedChats() });
	if (t === "get_history") {
		openJid = m.jid;
		return msgsOf(m.jid).then(function (a) {
			var lim = Math.min(+m.limit || 40, KEEP);
			peer.deliver({ type: "history", jid: m.jid, items: a.slice(-lim).map(toPhone) });
			var c = chatMap[m.jid]; if (c && c.unread) { c.unread = 0; putMany("chats", [c]); }
			markRead(m.jid, a.slice(-30));
		});
	}
	if (t === "seen") {
		var c0 = chatMap[m.jid]; if (c0) { c0.unread = 0; putMany("chats", [c0]); }
		return msgsOf(m.jid).then(function (a) { markRead(m.jid, a.slice(-30)); });
	}
	if (t === "send_text") {
		if (!m.jid || !m.text) throw new Error("jid and text needed");
		if (!once(m.cid)) return;
		return doSendText(peer, m);
	}
	if (t === "send_media") {
		if (!once(m.cid)) return;
		var mime = m.mime || "application/octet-stream";
		var kind = m.voice ? "ptt" : /^image\//.test(mime) ? "image" : /^video\//.test(mime) ? "video" : /^audio\//.test(mime) ? "audio" : "document";
		var bytes = b64ToBytes(m.data);
		if (bytes.length > 15 * 1024 * 1024) throw new Error("File too big (max 15 MB on this phone)");
		return ready().sendMedia(m.jid, kind, bytes, mime, m.file || "", m.caption || "", Math.max(0, Math.round(+m.secs || 0)),
			b64ToBytes(m.thumb || ""), +m.w || 0, +m.h || 0).then(function (item) { storeSent(m.cid, item); });
	}
	if (t === "get_media") {
		return getOne("msgs", m.id).then(function (rec) {
			if (!rec || !rec.proto) throw new Error("media not available");
			return ready().downloadMedia(rec.proto).then(function (r) {
				if (r.data.length > 7e6) throw new Error("too big for the phone");
				peer.deliver({ type: "media", id: m.id, mime: r.mime, data: bytesToB64(r.data), file: r.file || rec.file || "" });
			});
		});
	}
	if (t === "react") {
		return getOne("msgs", m.id).then(function (rec) {
			if (!rec) throw new Error("message not found");
			return ready().react(rec.jid, rec.id, !!rec.fromMe, rec.sender || "", m.emoji || "")
				.then(function () { peer.deliver({ type: "toast", text: "Reacted " + (m.emoji || "") }); });
		});
	}
	if (t === "delete") {
		return getOne("msgs", m.id).then(function (rec) {
			if (!rec) throw new Error("message not found");
			return ready().deleteMessage(rec.jid, rec.id, !!rec.fromMe, rec.sender || "", !!m.everyone, rec.time || 0).then(function () {
				if (m.everyone) { rec.type = "revoked"; rec.text = ""; rec.media = false; delete rec.proto; putMany("msgs", [rec]); }
				else delOne("msgs", rec.id);
				peer.deliver({ type: "deleted", jid: rec.jid, id: rec.id, everyone: !!m.everyone });
			});
		});
	}
	if (t === "typing") { if (E && state === "open") E.typing(m.jid, !!m.stop).catch(function () {}); return; }
	if (t === "call_reject") { if (E) E.rejectCall(String(m.id || "")).catch(function () {}); bc({ type: "call_end", id: m.id }); return; }
	if (t === "check_number") {
		var num = String(m.number || "").replace(/\D/g, "");
		return ready().checkNumber(num).then(function (j) { peer.deliver({ type: "number", number: m.number, jid: j }); });
	}
	if (EXTRA[t]) return EXTRA[t](peer, m);
	if (t === "logout") {
		return WhatsAppEngine.logout().then(wipe).then(function () {
			chatMap = {}; names = {}; saved = {}; alias = {}; outbox = [];
			setState("close", ""); bc({ type: "chats", items: [] });
			setTimeout(function () { location.reload(); }, 800);
		});
	}
}

/* ---------- the rest of WhatsApp ---------- */
function setChat(jid, f) { var c = chatMap[jid]; if (c) { f(c); putMany("chats", [c]); pushChatsSoon(); } return c; }
function rmChatMsgs(jid) { return msgsOf(jid).then(function (a) { return Promise.all(a.map(function (x) { return delOne("msgs", x.id); })); }); }
function storeOwn(item) { if (!item) return; item.time = sec(item.time); var c = touchChat(item, false); putMany("msgs", [item]); putMany("chats", [c]); pushChatsSoon(); return item; }
function myAudience() { var a = []; for (var k in chatMap) if (/@s\.whatsapp\.net$/.test(k)) a.push(k); return a; }
var meP = null;   /* one in-memory profile record, so quick edits never overwrite each other */
function meRec() { if (!meP) meP = kvGet("me").then(function (x) { return x || {}; }, function () { return {}; }); return meP; }
var EXTRA = {
	chat_action: function (peer, m) {
		var a = m.action, j = m.jid;
		/* WA Lite has no chat syncing: clear / delete happen on this phone only */
		var p = E && typeof E.chatAction === "function" ? ready().chatAction(j, a) : Promise.resolve();
		return p.then(function () {
			if (a === "delete") { delete chatMap[j]; delOne("chats", j); rmChatMsgs(j); pushChatsSoon(); }
			else if (a === "clear") { rmChatMsgs(j); setChat(j, function (c) { c.last = ""; }); peer.deliver({ type: "history", jid: j, items: [] }); }
			else setChat(j, function (c) {
				if (a === "pin" || a === "unpin") c.pinned = a === "pin";
				if (a === "mute" || a === "unmute") c.muted = a === "mute";
				if (a === "archive" || a === "unarchive") c.archived = a === "archive";
				if (a === "unread") c.unread = Math.max(1, c.unread || 0);
				if (a === "read") c.unread = 0;
			});
			peer.deliver({ type: "toast", text: { pin: "Pinned", unpin: "Unpinned", mute: "Muted", unmute: "Unmuted", archive: "Archived", unarchive: "Unarchived", unread: "Marked unread", read: "Marked read", delete: "Chat deleted", clear: "Chat cleared" }[a] || "Done" });
		});
	},
	star: function (peer, m) {
		return getOne("msgs", m.id).then(function (r) {
			if (!r) throw new Error("message not found");
			return ready().starMessage(r.jid, r.id, !!r.fromMe, r.sender || "", !!m.on).then(function () {
				r.starred = !!m.on; putMany("msgs", [r]); peer.deliver({ type: "message", item: toPhone(r) }); peer.deliver({ type: "toast", text: m.on ? "Starred" : "Unstarred" });
			});
		});
	},
	starred: function (peer) {
		return getAll("msgs").then(function (a) { peer.deliver({ type: "starred", items: a.filter(function (x) { return x.starred; }).map(toPhone) }); });
	},
	edit: function (peer, m) {
		return getOne("msgs", m.id).then(function (r) {
			if (!r || !r.fromMe) throw new Error("you can only edit your own messages");
			return ready().editMessage(r.jid, r.id, String(m.text)).then(function () { r.text = String(m.text); r.edited = true; putMany("msgs", [r]); peer.deliver({ type: "message", item: toPhone(r) }); });
		});
	},
	forward: function (peer, m) {
		return getOne("msgs", m.id).then(function (r) {
			if (!r) throw new Error("message not found");
			return ready().forwardMessage(m.to, r.proto || new Uint8Array(0), r.text || "").then(function (item) { storeOwn(item); peer.deliver({ type: "toast", text: "Forwarded" }); });
		});
	},
	send_location: function (peer, m) { if (!once(m.cid)) return; return ready().sendLocation(m.jid, +m.lat, +m.lon, m.name || "").then(function (it) { storeSent(m.cid, it); }); },
	send_contact: function (peer, m) { if (!once(m.cid)) return; return ready().sendContact(m.jid, m.name || "", m.phone || "").then(function (it) { storeSent(m.cid, it); }); },
	send_poll: function (peer, m) { if (!once(m.cid)) return; return ready().sendPoll(m.jid, m.question, m.options || [], !!m.multi).then(function (it) { storeSent(m.cid, it); }); },
	group_info: function (peer, m) { return ready().groupInfo(m.jid).then(function (g) {
		g.participants.forEach(function (p) { if (p.phone && p.jid && p.phone !== p.jid) addAlias(p.jid, p.phone); p.name = nameFor(p.phone) || nameFor(p.jid) || plain(p.phone || p.jid); });
		if (g.subject) setChat(m.jid, function (c) { c.name = g.subject; });
		peer.deliver({ type: "group_info", info: g }); }); },
	group_list: function (peer) { return ready().groupList().then(function (l) { peer.deliver({ type: "group_list", items: l }); }); },
	group_create: function (peer, m) { return ready().groupCreate(m.subject, m.members || []).then(function (j) {
		chatMap[j] = { jid: j, name: m.subject, time: Math.floor(Date.now() / 1000), unread: 0, last: "Group created" }; putMany("chats", [chatMap[j]]); pushChatsSoon();
		peer.deliver({ type: "group_created", jid: j, name: m.subject }); }); },
	group_subject: function (peer, m) { return ready().groupSetSubject(m.jid, m.subject).then(function () { setChat(m.jid, function (c) { c.name = m.subject; }); peer.deliver({ type: "toast", text: "Group renamed" }); }); },
	group_desc: function (peer, m) { return ready().groupSetDescription(m.jid, m.text || "").then(function () { peer.deliver({ type: "toast", text: "Description saved" }); }); },
	group_participants: function (peer, m) { return ready().groupParticipants(m.jid, m.action, m.members || []).then(function () {
		peer.deliver({ type: "toast", text: { add: "Added", remove: "Removed", promote: "Now admin", demote: "No longer admin" }[m.action] || "Done" }); return EXTRA.group_info(peer, m); }); },
	group_leave: function (peer, m) { return ready().groupLeave(m.jid).then(function () { setChat(m.jid, function (c) { c.last = "You left"; }); peer.deliver({ type: "toast", text: "You left the group" }); }); },
	group_invite: function (peer, m) { return ready().groupInvite(m.jid, !!m.reset).then(function (l) { peer.deliver({ type: "invite", jid: m.jid, link: l }); }); },
	group_join: function (peer, m) { return ready().groupJoin(m.link).then(function () { peer.deliver({ type: "toast", text: "Joined - the chat appears shortly" }); }); },
	contact_info: function (peer, m) { return ready().userInfo(m.jid).then(function (u) { u.name = nameFor(m.jid) || plain(m.jid); peer.deliver({ type: "contact_info", info: u }); }); },
	picture: function (peer, m) { if (LV >= 2) return peer.deliver({ type: "toast", text: "Low memory - try again in a minute" }); return ready().profilePicture(m.jid, !!m.full).then(function (d) {
		peer.deliver({ type: "picture", jid: m.jid, data: d ? bytesToB64(d) : "" }); }); },
	block: function (peer, m) { return ready().setBlocked(m.jid, !!m.on).then(function () { peer.deliver({ type: "toast", text: m.on ? "Blocked" : "Unblocked" }); }); },
	block_list: function (peer) { return ready().blockList().then(function (l) { peer.deliver({ type: "block_list", items: l.map(function (j) { return { jid: j, name: nameFor(j) || plain(j) }; }) }); }); },
	watch: function (peer, m) { if (E && state === "open" && LV < 2) E.watchPresence(m.jid).catch(function () {}); },
	me: function (peer) { return meRec().then(function (me) { me.jid = ready().myInfo().jid; peer.deliver({ type: "me", info: me }); }); },
	set_name: function (peer, m) { return ready().setMyName(m.name).then(meRec).then(function (me) { me.name = m.name; kvSet("me", me); peer.deliver({ type: "toast", text: "Name saved" }); }); },
	set_about: function (peer, m) { return ready().setMyAbout(m.text).then(meRec).then(function (me) { me.about = m.text; kvSet("me", me); peer.deliver({ type: "toast", text: "About saved" }); }); },
	set_picture: function (peer, m) { return ready().setMyPicture(b64ToBytes(m.data || "")).then(function () { peer.deliver({ type: "toast", text: m.data ? "Profile photo updated" : "Profile photo removed" }); }); },
	status_list: function (peer) {
		return msgsOf("status@broadcast").then(function (a) {
			var day = Date.now() / 1000 - 86400;
			peer.deliver({ type: "status_list", items: a.filter(function (x) { return x.time > day; }).map(function (x) { var o = toPhone(x); o.name = nameFor(x.sender) || plain(x.sender || ""); return o; }).reverse() });
		});
	},
	status_text: function (peer, m) { return ready().statusText(m.text, m.color >>> 0 || 0xff128c7e, myAudience()).then(function () { peer.deliver({ type: "toast", text: "Status posted" }); }); },
	status_image: function (peer, m) { return ready().statusImage(b64ToBytes(m.data), b64ToBytes(m.thumb || ""), m.caption || "", myAudience()).then(function () { peer.deliver({ type: "toast", text: "Status posted" }); }); }
};

/* ---------- WebSocket-shaped transport ---------- */
g.LocalBridge = function () {
	var T = { readyState: 0 };
	var peer = { deliver: function (o) { if (T.readyState !== 1) return; var s = JSON.stringify(o); setTimeout(function () { if (T.onmessage) T.onmessage({ data: s }); }, 0); } };
	T.send = function (str) {
		var m; try { m = JSON.parse(str); } catch (e) { return; }
		var r;
		try { r = onCmd(peer, m); } catch (e) { peer.deliver({ type: "error", message: e.message || String(e) }); return; }
		if (r && r.then) r.then(null, function (e) { peer.deliver({ type: "error", message: (e && e.message) || String(e) }); });
	};
	T.close = function () {
		if (T.readyState === 3) return; T.readyState = 3;
		peers = peers.filter(function (p) { return p !== peer; });
		if (T.onclose) T.onclose({ code: 1000 });
	};
	setTimeout(function () { T.readyState = 1; peers.push(peer); start(); if (T.onopen) T.onopen(); }, 0);
	return T;
};
})(typeof window !== 'undefined' ? window : self);
