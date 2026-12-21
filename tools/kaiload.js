/* WA Core engine loader: 10 asm.js pieces + core.js, loaded one at a time so each piece compiles alone
   and Gecko can keep its compiled copy in the asm.js cache (later launches load it from the cache).
   "Use asm.js" (Settings, on by default): off loads the same pieces as plain JavaScript instead -
   less memory on the first launch, but 3-5x slower. ES5 only. */
(function (g) {
	var PIECES = 10;
	function useAsm() { try { return g.localStorage.getItem("wac-asm") !== "0"; } catch (e) { return true; } }
	g.WACAsm = { on: useAsm, set: function (v) { try { g.localStorage.setItem("wac-asm", v ? "1" : "0"); } catch (e) {} } };
	function tag(url, done, fail) {
		var s = document.createElement("script"); s.src = url;
		s.onload = function () { s.parentNode && s.parentNode.removeChild(s); done(); };
		s.onerror = function () { fail(new Error(url + " failed to load")); };
		document.head.appendChild(s);
	}
	function plain(url, done, fail) {     /* same file without 'use asm': no ahead-of-time compile */
		var x = new XMLHttpRequest(); x.open("GET", url, true);
		x.onload = function () {
			var t = x.responseText.replace("'use asm';", "");
			var u = URL.createObjectURL(new Blob([t], { type: "application/javascript" })); t = null;
			tag(u, function () { URL.revokeObjectURL(u); done(); }, fail);
		};
		x.onerror = function () { fail(new Error(url + " failed to load")); };
		x.send();
	}
	function L(t) { try { if (g.WALog) g.WALog.add("[engine] " + t); else console.log("[engine] " + t); } catch (e) {} }
	function msg(t) { if (typeof document === "undefined") return; var el = document.getElementById("pairMsg"); if (el && !/Scan/.test(el.textContent)) el.textContent = t; }
	/* startup stages are saved as they happen: if a start never got past compiling (the phone ran out of memory
	   and KaiOS closed the app), the next starts know it. Two such starts in a row -> use plain JavaScript. */
	function stage(s) { try { g.localStorage.setItem("wac-stage", JSON.stringify({ s: s, t: Date.now(), asm: useAsm() })); } catch (e) {} }
	g.WACStage = stage;

	/* ---- connection fallbacks. Every connection walks a ladder of ways to reach WhatsApp, best first:
	     1. KaiOS TCP socket (mozTCPSocket, KaiOS 2.5)      2. KaiOS TCP socket (TCPSocket, KaiOS 3/4)
	     3. the browser's WebSocket                       4. your relay (Options > Connection > Relay), if set
	   The way that worked last time goes first. Each connection attempt uses the next way; a way that fails, or
	   is silent for 12 s (relay 15 s), hands over to the next.
	   When every way fails: a quick internet check says why (no internet / WhatsApp not answering), then the
	   ladder runs again after 5 s, 15 s, 30 s, 1 min, 2 min, then every 5 min - and straight away when the
	   phone comes back online. Options > Connection: Auto, or one way only. ---- */
	function connPref() { try { return g.localStorage.getItem("wac-conn") || "auto"; } catch (e) { return "auto"; } }
	function relayUrl() { try { return g.localStorage.getItem("wac-relay") || ""; } catch (e) { return ""; } }
	var NAMES = { moz: "TCP socket", b2g: "TCP socket (KaiOS 3)", ws: "WebSocket", relay: "your relay" };
	g.WACConn = { get: connPref, set: function (v) { try { g.localStorage.setItem("wac-conn", v); } catch (e) {} },
		relay: relayUrl, setRelay: function (u) { try { if (u) g.localStorage.setItem("wac-relay", u); else g.localStorage.removeItem("wac-relay"); } catch (e) {} },
		status: "" };
	var BACKOFF = [5, 15, 30, 60, 120, 300];
	function probe(done) {   /* is there internet at all, and does web.whatsapp.com answer over HTTPS? */
		var answered = false, finish = function (r) { if (!answered) { answered = true; done(r); } };
		try {
			var x = new XMLHttpRequest({ mozSystem: true }); x.open("HEAD", "https://web.whatsapp.com/?wac=" + Date.now(), true); x.timeout = 10000;
			x.onload = function () { finish("internet works and WhatsApp's website answers (HTTP " + x.status + ")"); };
			x.onerror = function () { finish(g.navigator && g.navigator.onLine === false ? "the phone is offline" : "no answer from WhatsApp - no internet, or WhatsApp is blocked on this network"); };
			x.ontimeout = function () { finish("the internet check timed out - the connection is very slow or blocked"); };
			x.send();
		} catch (e) { finish("could not check the internet (" + e + ")"); }
		setTimeout(function () { finish("the internet check timed out"); }, 12000);
	}
	function wrapHost() {
		var H = g.KaiHost; if (!H || H.__ladder) return; H.__ladder = 1;
		var orig = H.openSocket, nav = g.navigator || {};
		function ways() {
			var list = [], pref = connPref(), ok = "";
			try { ok = g.localStorage.getItem("wac-conn-ok") || ""; } catch (e) {}
			if (nav.mozTCPSocket) list.push("moz");
			if (nav.TCPSocket && nav.TCPSocket !== nav.mozTCPSocket) list.push("b2g");
			if (g.WebSocket) list.push("ws");
			if (relayUrl()) list.push("relay");
			if (pref === "tcp") list = list.filter(function (w) { return w === "moz" || w === "b2g"; });
			else if (pref === "ws") list = list.filter(function (w) { return w === "ws"; });
			else if (pref === "relay") list = list.filter(function (w) { return w === "relay"; });
			if (ok && list.indexOf(ok) > 0) { list.splice(list.indexOf(ok), 1); list.unshift(ok); }
			return list.length ? list : ["ws"];
		}
		/* open one way: hide the TCP flavours this way must not use, so the host's own picker lands on ours */
		function openWay(w, url, a, b, c) {
			var hideKeys = w === "moz" ? ["TCPSocket"] : w === "b2g" ? ["mozTCPSocket"] : ["mozTCPSocket", "TCPSocket"], saved = {};
			if (w === "relay") url = relayUrl();
			if (w === "b2g") { saved.__moz = Object.getOwnPropertyDescriptor(nav, "mozTCPSocket") || null; }
			hideKeys.forEach(function (k) { try { saved[k] = Object.getOwnPropertyDescriptor(nav, k) || null; Object.defineProperty(nav, k, { value: undefined, configurable: true, writable: true }); } catch (e) {} });
			try { return orig.call(H, url, a, b, c); }
			finally { hideKeys.forEach(function (k) { try { if (saved[k]) Object.defineProperty(nav, k, saved[k]); else delete nav[k]; } catch (e) {} }); }
		}
		/* the ladder lives across connection attempts: each attempt the engine makes uses the next way, so a
		   way that fails never blocks the others, and a full round of failures pauses before the next round */
		var L8 = { idx: 0, fails: 0, holdUntil: 0, holdTimer: 0, holdStart: null };
		try { g.addEventListener("online", function () { if (L8.holdUntil > Date.now() || L8.holdStart) { L("phone is back online - trying again now"); L8.holdUntil = 0; if (L8.holdStart) { clearTimeout(L8.holdTimer); var f = L8.holdStart; L8.holdStart = null; f(); } } }); } catch (e) {}
		H.openSocket = function (url, onOpen, onData, onClose) {
			var list = ways(); if (L8.idx >= list.length) L8.idx = 0;
			var w = list[L8.idx], cur = null, opened = false, dead = false, done = false, timer = 0, limit = w === "relay" ? 15000 : 12000;
			function fail(why, tell) {
				if (done) return; done = true; clearTimeout(timer);
				L8.fails++; L8.idx = (L8.idx + 1) % list.length;
				if (L8.fails % list.length === 0) {
					var round = L8.fails / list.length, wait = BACKOFF[Math.min(round - 1, BACKOFF.length - 1)];
					L8.holdUntil = Date.now() + wait * 1000;
					L("every way failed (" + why + ") - checking the internet");
					probe(function (r) { g.WACConn.status = r; L("internet check: " + r + ". Next try in " + wait + " s");
						msg("Can't reach WhatsApp: " + r + ".\nTrying again in " + wait + " s (Options > Connection for other ways)."); });
				} else L(why + " - next try: " + NAMES[list[L8.idx]]);
				if (tell) onClose(why);
			}
			var wrap = { send: function (d) { if (cur) cur.send(d); },
				close: function () { if (dead) return; dead = true; clearTimeout(timer); if (L8.holdStart === start) { clearTimeout(L8.holdTimer); L8.holdStart = null; }
					if (!opened && cur) fail(NAMES[w] + ": stopped before it connected", false); if (cur) { try { cur.close(); } catch (e) {} } } };
			function start() {
				if (dead) return;
				L("connecting by " + NAMES[w] + " (way " + (L8.idx + 1) + " of " + list.length + ")");
				try {
					cur = openWay(w, url, function () {
						if (dead || done) return; opened = true; clearTimeout(timer); L8.fails = 0; L8.holdUntil = 0; g.WACConn.status = "connected by " + NAMES[w];
						try { g.localStorage.setItem("wac-conn-ok", w); } catch (e) {}
						L("connected to WhatsApp by " + NAMES[w]); onOpen();
					}, function (d) { if (!dead) onData(d); }, function (r) {
						if (dead) return;
						if (opened) return onClose(r);
						fail(NAMES[w] + " failed (" + r + ")", true);
					});
				} catch (e) { setTimeout(function () { fail(NAMES[w] + " could not open (" + e + ")", true); }, 0); return; }
				timer = setTimeout(function () { if (opened || dead || done) return; try { cur.close(); } catch (e) {} fail(NAMES[w] + ": no answer in " + limit / 1000 + " s", true); }, limit);
			}
			var hold = L8.holdUntil - Date.now();
			if (hold > 0) { L("waiting " + Math.ceil(hold / 1000) + " s before the next try"); L8.holdStart = start; L8.holdTimer = setTimeout(function () { if (L8.holdStart === start) { L8.holdStart = null; start(); } }, hold); }
			else start();
			return wrap;
		};
	}
	g.__wacWrapHost = wrapHost;
	g.__kaiLoad = function (base) {
		wrapHost();
		if (g.__kaiAsm) return Promise.resolve();
		var prev = null, fails = 0;
		try { prev = JSON.parse(g.localStorage.getItem("wac-stage") || "null"); fails = +(g.localStorage.getItem("wac-fails") || 0); } catch (e) {}
		if (prev && prev.asm && /^(piece|core)/.test(prev.s)) {
			fails++; try { g.localStorage.setItem("wac-fails", String(fails)); } catch (e) {}
			L("last start stopped at " + prev.s + " (" + fails + " time" + (fails > 1 ? "s" : "") + ") - probably out of memory");
			if (fails >= 2 && g.localStorage.getItem("wac-asm") !== "1!") {
				WACAsm.set(false); L("switching to plain JavaScript (lighter start)");
				msg("The last starts ran out of memory, so WA Core now uses its lighter mode (Options > Use asm.js to change).");
			}
		}
		var asm = useAsm(), i = 0, t0 = Date.now(), tp = t0;
		L("loading 10 pieces, asm.js " + (asm ? "on" : "off"));
		stage("piece 1");
		return new Promise(function (ok, fail) {
			(function next() {
				if (i > 0) { L("piece " + i + " of " + PIECES + " ready in " + (Date.now() - tp) + " ms"); tp = Date.now(); stage(i < PIECES ? "piece " + (i + 1) : "core"); }
				if (i === PIECES) return tag(base + "core.js", function () {
					L("engine loaded in " + Math.round((Date.now() - t0) / 1000) + " s, asking WhatsApp for a QR code");
					stage("ready"); try { g.localStorage.setItem("wac-fails", "0"); } catch (e) {}
					msg("Asking WhatsApp for a QR code..."); ok();
				}, function (e) { L("core.js failed: " + e.message); fail(e); });
				msg("Loading the WhatsApp engine (" + (i + 1) + " of " + PIECES + ") - " + Math.round((Date.now() - t0) / 1000) + " s" + (i === 0 && asm ? "\nThe first start takes longest." : ""));
				(asm ? tag : plain)(base + "p" + (i++) + ".js", function () { setTimeout(next, 300); }, function (e) { L("failed: " + e.message); fail(e); });
			})();
		});
	};
})(typeof window !== "undefined" ? window : self);
