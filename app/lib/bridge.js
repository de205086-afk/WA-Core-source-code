/* bridge.js - screen side of the engine Worker. Defines window.LocalBridge() (same WebSocket shape app.js
   always used), starts lib/engine-worker.js, and relays the phone's TCP socket and system HTTP for it.
   Low-RAM phones ("lite"): no animations, the QR screen is drawn first, then the engine is started.
   If the worker can't run, it falls back to the old in-page engine (lib/whatsapp_rust.js). ES5 only. */
(function (g) {
"use strict";
var W = null, wState = "", chans = {}, nextCh = 0, socks = {}, fallback = null, lite = false, memMB = 0;
function log(s) { try { if (g.log) g.log("[bridge] " + s); else console.log("[bridge] " + s); } catch (e) {} }

/* ---------- low-RAM detection ---------- */
function pref() { try { return g.localStorage.getItem("wab-lite"); } catch (e) { return null; } }   /* "1" / "0" forces it */
function detectMemory(done) {
	var fin = false;
	function end(mb) { if (fin) return; fin = true; memMB = mb || 0; done(); }
	try {
		var n = g.navigator, gf = n.getFeature ? n.getFeature.bind(n) : (n.b2g && n.b2g.getFeature ? n.b2g.getFeature.bind(n.b2g) : null);
		if (gf) gf("hardware.memory").then(function (v) { end(+v); }, function () { end(0); }); else end(0);
	} catch (e) { end(0); }
	setTimeout(function () { end(0); }, 400);
}
function decideLite() {
	var p = pref();
	if (p === "1") return true;
	if (p === "0") return false;
	if (memMB) return memMB <= 512;
	return typeof WebAssembly !== "object";      /* unknown memory on KaiOS 2.5: be careful */
}
g.WABLite = { on: function () { return lite; }, memoryMB: function () { return memMB; },
	set: function (v) { try { g.localStorage.setItem("wab-lite", v === null ? "" : v ? "1" : "0"); } catch (e) {} } };

function phase(n) {
	g.__wabPhase = n;
	var el = document.getElementById("pairMsg");
	if (el && !/Scan/.test(el.textContent)) el.textContent = n === 1 ? "Loading the WhatsApp engine (step 1 of 2)..." : "Asking WhatsApp for a QR code (step 2 of 2)...";
}

/* ---------- relays for the worker ---------- */
function tcpFactory() {
	var n = g.navigator || {};
	if (n.mozTCPSocket && n.mozTCPSocket.open) return function (h, p, o) { return n.mozTCPSocket.open(h, p, o); };
	if (n.TCPSocket && n.TCPSocket.open) return function (h, p, o) { return n.TCPSocket.open(h, p, o); };
	if (typeof g.TCPSocket === "function") return function (h, p, o) { return new g.TCPSocket(h, p, o); };
	if (n.b2g && typeof n.b2g.TCPSocket === "function") return function (h, p, o) { return new n.b2g.TCPSocket(h, p, o); };
	return null;
}
function onTcp(m) {
	if (m.op === "open") {
		var mk = tcpFactory();
		if (!mk) { W.postMessage({ t: "tcp", id: m.id, ev: "error", name: "no TCP socket (privileged app with tcp-socket permission needed)" }); W.postMessage({ t: "tcp", id: m.id, ev: "close" }); return; }
		var s;
		try { s = mk(m.host, m.port, { useSecureTransport: true, binaryType: "arraybuffer" }); }
		catch (e) { W.postMessage({ t: "tcp", id: m.id, ev: "error", name: String(e) }); W.postMessage({ t: "tcp", id: m.id, ev: "close" }); return; }
		socks[m.id] = s;
		s.onopen = function () { W.postMessage({ t: "tcp", id: m.id, ev: "open" }); };
		s.ondata = function (ev) { var d = ev.data; W.postMessage({ t: "tcp", id: m.id, ev: "data", d: d }, [d]); };
		s.onerror = function (ev) { W.postMessage({ t: "tcp", id: m.id, ev: "error", name: (ev && ev.data && ev.data.name) || "error" }); };
		s.onclose = function () { delete socks[m.id]; W.postMessage({ t: "tcp", id: m.id, ev: "close" }); };
	} else if (m.op === "send") {
		var t = socks[m.id]; if (t) try { t.send(m.d, 0, m.d.byteLength); } catch (e) {}
	} else if (m.op === "close") {
		var c = socks[m.id]; if (c) try { c.close(); } catch (e) {}
	}
}
function onHttp(m) {
	var x;
	try { x = new XMLHttpRequest({ mozSystem: true }); x.open(m.method, m.url, true); x.responseType = "arraybuffer"; }
	catch (e) { W.postMessage({ t: "http", id: m.id, err: String(e) }); return; }
	for (var k in m.headers) { try { x.setRequestHeader(k, m.headers[k]); } catch (e) {} }
	x.onload = function () { var b = x.response || new ArrayBuffer(0); W.postMessage({ t: "http", id: m.id, status: x.status, body: b }, [b]); };
	x.onerror = function () { W.postMessage({ t: "http", id: m.id, err: "network error" }); };
	x.send(m.body || null);
}

/* ---------- fallback: the old in-page engine ---------- */
function useFallback(why) {
	if (fallback) return;
	log("worker unavailable (" + why + "), running the engine on the page");
	try { if (W) W.terminate(); } catch (e) {}
	W = null; wState = "dead";
	fallback = new Promise(function (ok, no) {
		var mine = g.LocalBridge, el = document.createElement("script");
		g.__kaiLite = lite; g.__kaiMemMB = memMB;
		el.src = "lib/whatsapp_rust.js";
		el.onload = function () { var inner = g.LocalBridge; g.LocalBridge = mine; ok(inner); };
		el.onerror = function () { g.LocalBridge = mine; no(new Error("engine files missing")); };
		document.head.appendChild(el);
	});
	Object.keys(chans).forEach(function (k) { wireFallback(chans[k]); });
}
function wireFallback(T) {
	fallback.then(function (mk) {
		if (T.readyState === 3) return;
		var I = mk(); T._inner = I;
		I.onopen = function () { T.readyState = 1; if (T.onopen) T.onopen(); };
		I.onmessage = function (e) { onMsg(T, e.data); };
		I.onclose = function () { closed(T); };
	}, function (e) { closed(T); });
}

/* ---------- worker ---------- */
function startWorker() {
	if (W || fallback) return;
	if (typeof Worker !== "function") return useFallback("no Worker");
	/* 3.9.1: measured on Gecko 48 (KaiOS 2.5's engine): the 12.7 MB JS engine inside a Worker held about
	   110 MB more than on the page (+160 vs +50 MB) and peaked twice as high. KaiOS 2.5 has no WebAssembly,
	   so that is how we spot it: run on the page there. KaiOS 3/4 (WebAssembly) keep the worker. */
	/* KaiOS core: always one engine, on the page, on every phone. A worker would load the bridge code a
	   second time and keep its own copy of everything (about 110 MB more on Gecko 48), and asm.js's saved
	   machine code is shared with the page that compiled it. */
	return useFallback("one engine on the page");
	try { W = new Worker("lib/engine-worker.js"); } catch (e) { return useFallback(String(e)); }
	wState = "starting";
	W.onerror = function (e) {
		var msg = (e && e.message) || "error";
		log("worker error: " + msg);
		if (e && e.preventDefault) e.preventDefault();
		if (wState !== "up") useFallback(msg);           /* failed while loading: try the page instead */
	};
	W.onmessage = function (e) {
		var m = e.data || {};
		if (m.t === "tcp") return onTcp(m);
		if (m.t === "http") return onHttp(m);
		if (m.t === "msg") { var T = chans[m.ch]; if (T) onMsg(T, m.d); return; }
		if (m.t === "opened") { var O = chans[m.ch]; if (O && O.readyState === 0) { O.readyState = 1; if (O.onopen) O.onopen(); } return; }
		if (m.t === "closed") { var C = chans[m.ch]; if (C) closed(C); return; }
		if (m.t === "phase") { if (m.n === 2) wState = "up"; return phase(m.n); }
		if (m.t === "fail") return useFallback(m.why);
		if (m.t === "mem") return log("engine memory " + Math.round(m.b / 1048576) + " MB" + (m.why ? " (" + m.why + ")" : "") + ", phone " + (memMB || "?") + " MB" + (lite ? ", lite" : ""));
		if (m.t === "ready") { wState = "loaded"; Object.keys(chans).forEach(function (k) { if (!chans[k]._sent) openChan(chans[k]); }); }
	};
}
function openChan(T) { T._sent = true; W.postMessage({ t: "open", ch: T._ch, lite: lite, mem: memMB }); }
function onMsg(T, d) { if (T.readyState !== 1) return; if (T.onmessage) T.onmessage({ data: d }); }
function closed(T) { if (T.readyState === 3) return; T.readyState = 3; delete chans[T._ch]; if (T.onclose) T.onclose({ code: 1000 }); }

/* ---------- start-up order: draw first, engine second ---------- */
var booted = null;
function boot() {
	if (booted) return booted;
	booted = new Promise(function (ok) {
		detectMemory(function () {
			lite = decideLite();
			if (lite) document.documentElement.className += " lite";
			log("memory " + (memMB || "unknown") + " MB, " + (lite ? "lite start" : "normal start"));
			/* two frames so the QR screen is actually on the display, then a short breath for the GC */
			var raf = g.requestAnimationFrame || function (f) { return setTimeout(f, 16); };
			raf(function () { raf(function () { setTimeout(ok, lite ? 300 : 0); }); });
		});
	});
	return booted;
}

g.LocalBridge = function () {
	var T = { readyState: 0, _ch: ++nextCh };
	chans[T._ch] = T;
	T.send = function (s) {
		if (T._inner) return T._inner.send(s);
		if (W && T.readyState === 1) W.postMessage({ t: "send", ch: T._ch, d: s });
	};
	T.close = function () {
		if (T._inner) return T._inner.close();
		if (W && T._sent) W.postMessage({ t: "close", ch: T._ch });
		closed(T);
	};
	boot().then(function () {
		if (T.readyState === 3) return;
		phase(1);
		if (fallback) return wireFallback(T);
		startWorker();
		if (fallback) return;
		if (wState === "loaded" || wState === "up") openChan(T);   /* else sent when the worker says "ready" */
	});
	return T;
};

/* save the login whenever the app is hidden */
document.addEventListener("visibilitychange", function () { if (document.hidden && W) W.postMessage({ t: "save" }); });
g.addEventListener("pagehide", function () { if (W) W.postMessage({ t: "save" }); });
boot();
})(window);
