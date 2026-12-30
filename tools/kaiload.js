/* WA Core engine loader: 10 asm.js pieces + core.js, loaded one at a time so each piece compiles alone
   and Gecko can keep its compiled copy in the asm.js cache (later launches load it from the cache).
   "Use asm.js" (Settings, on by default): off loads the same pieces as plain JavaScript instead -
   less memory on the first launch, but 3-5x slower. ES5 only. */
(function (g) {
	var PIECES = g.__kaiPieces || 10;
	/* KaiOS 2.5 never allows blob: scripts in an app, so the lighter mode can't work there at all */
	try { if (/KAIOS\/2|rv:48\.0/.test(g.navigator.userAgent)) { g.localStorage.setItem("wac-noblob", "1"); if (g.localStorage.getItem("wac-asm") === "0") g.localStorage.setItem("wac-asm", "1"); } } catch (e) {}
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
			/* 1.6.6: KaiOS 2.5 apps are not allowed to run blob: scripts. If the phone says no, remember it,
			   turn asm.js back on and load the normal file instead of stopping with an error. */
			tag(u, function () { URL.revokeObjectURL(u); done(); }, function () {
				URL.revokeObjectURL(u);
				try { g.localStorage.setItem("wac-noblob", "1"); } catch (e) {}
				WACAsm.set(true); L("this phone can't use the lighter mode (blob scripts blocked) - using asm.js");
				tag(url, done, fail);
			});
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
	     3. the browser's WebSocket (also uses the phone's own proxy setting)
	     4. your network's proxy (HTTP CONNECT, then TLS inside the tunnel)   5. WhatsApp's app port 5222
	     6. your relay (Options > Connection > Relay), if set - it can also send push wake-ups
	   The way that worked last time goes first. Each connection attempt uses the next way; a way that fails, or
	   is silent for 12 s (relay 15 s), hands over to the next.
	   When every way fails: a quick internet check says why (no internet / WhatsApp not answering), then the
	   ladder runs again after 5 s, 15 s, 30 s, 1 min, 2 min, then every 5 min - and straight away when the
	   phone comes back online. Options > Connection: Auto, or one way only. ---- */
	function connPref() { try { return g.localStorage.getItem("wac-conn") || "auto"; } catch (e) { return "auto"; } }
	function relayUrl() { try { return g.localStorage.getItem("wac-relay") || ""; } catch (e) { return ""; } }
	var NAMES = { moz: "TCP socket", b2g: "TCP socket (KaiOS 3)", ws: "WebSocket", proxy: "your network's proxy", p5222: "WhatsApp port 5222", relay: "your relay" };
	/* proxy: one you typed in Options > Connection, else the phone's own proxy setting (KaiOS 2.5 settings, if readable) */
	var sysProxy = "";
	try { var ms = g.navigator && g.navigator.mozSettings; if (ms) { var lk = ms.createLock(), q = lk.get("browser.proxy.enabled");
		q.onsuccess = function () { if (!q.result["browser.proxy.enabled"]) return; var h = lk.get("browser.proxy.host"), pt = lk.get("browser.proxy.port");
			pt.onsuccess = function () { try { var H2 = h.result["browser.proxy.host"], P2 = pt.result["browser.proxy.port"]; if (H2 && P2) sysProxy = H2 + ":" + P2; } catch (e) {} }; }; } } catch (e) {}
	function proxyAddr() { var v = ""; try { v = g.localStorage.getItem("wac-proxy") || ""; } catch (e) {} v = v || sysProxy;
		var m = /^(?:https?:\/\/)?([^\/:\s]+):(\d+)/.exec(v); return m ? { host: m[1], port: +m[2], text: m[1] + ":" + m[2] } : null; }
	g.WACConn = { proxy: function () { var a = proxyAddr(); return a ? a.text : ""; }, sysProxy: function () { return sysProxy; },
		setProxy: function (v) { try { if (v) g.localStorage.setItem("wac-proxy", v); else g.localStorage.removeItem("wac-proxy"); } catch (e) {} }, get: connPref, set: function (v) { try { g.localStorage.setItem("wac-conn", v); } catch (e) {} },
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
			try { ok = g.localStorage.getItem("wac-conn-ok") || ""; if (ok === "p5222") { g.localStorage.removeItem("wac-conn-ok"); ok = ""; } } catch (e) {}
			if (nav.mozTCPSocket) list.push("moz");
			if (nav.TCPSocket && nav.TCPSocket !== nav.mozTCPSocket) list.push("b2g");
			var tcp = !!(REAL.moz || REAL.b2g || REAL.ctor);
			if (g.WebSocket) list.push("ws");
			if (tcp && proxyAddr()) list.push("proxy");
			/* 1.7.2: port 5222 answered but never gave a linked-device session (no QR) - left out */
			if (relayUrl()) list.push("relay");
			if (pref === "tcp") list = list.filter(function (w) { return w === "moz" || w === "b2g" || w === "proxy"; });
			else if (pref === "proxy") list = list.filter(function (w) { return w === "proxy"; });
			else if (pref === "ws") list = list.filter(function (w) { return w === "ws"; });
			else if (pref === "relay") list = list.filter(function (w) { return w === "relay"; });
			if (ok && list.indexOf(ok) > 0) { list.splice(list.indexOf(ok), 1); list.unshift(ok); }
			return list.length ? list : ["ws"];
		}
		/* open one way: hide the TCP flavours this way must not use, so the host's own picker lands on ours */
		var REAL = { moz: nav.mozTCPSocket && nav.mozTCPSocket.open ? nav.mozTCPSocket : null,
			b2g: nav.TCPSocket && nav.TCPSocket.open && nav.TCPSocket !== nav.mozTCPSocket ? nav.TCPSocket : null,
			ctor: typeof g.TCPSocket === "function" ? g.TCPSocket : (nav.b2g && typeof nav.b2g.TCPSocket === "function" ? nav.b2g.TCPSocket : null) };
		function realOpen(h, p, secure) {
			var o = { useSecureTransport: !!secure, binaryType: "arraybuffer" };
			if (REAL.moz) return REAL.moz.open(h, p, o);
			if (REAL.b2g) return REAL.b2g.open(h, p, o);
			if (REAL.ctor) return new REAL.ctor(h, p, o);
			throw new Error("no TCP socket on this phone");
		}
		function u8(ev) { return new Uint8Array(ev && ev.data !== undefined ? ev.data : ev); }
		/* a TCP socket that goes through an HTTP proxy: plain connection to the proxy, "CONNECT host:443",
		   then TLS is started inside the tunnel. It looks like a normal TLS socket to the WebSocket code. */
		function proxySocket(px) {
			return { open: function (host, port) {
				var F = { readyState: "connecting" }, real = realOpen(px.host, px.port, false), head = new Uint8Array(0), tunnel = false, over = false;
				function end(kind, ev) { if (over) return; over = true; F.readyState = "closed"; var f = F[kind] || F.onclose; if (f) f(ev || {}); }
				real.onopen = function () { var r = "CONNECT " + host + ":" + port + " HTTP/1.1\r\nHost: " + host + ":" + port + "\r\nUser-Agent: Mozilla/5.0\r\nProxy-Connection: keep-alive\r\n\r\n", b = new Uint8Array(r.length);
					for (var i = 0; i < r.length; i++) b[i] = r.charCodeAt(i) & 255; real.send(b.buffer, 0, b.length); };
				real.ondata = function (ev) {
					if (tunnel) { if (F.ondata) F.ondata(ev); return; }
					var d = u8(ev), n = new Uint8Array(head.length + d.length); n.set(head); n.set(d, head.length); head = n;
					for (var i = 3; i < head.length; i++) if (head[i - 3] === 13 && head[i - 2] === 10 && head[i - 1] === 13 && head[i] === 10) {
						var line = ""; for (var j = 0; j < head.length && head[j] !== 13; j++) line += String.fromCharCode(head[j]);
						if (!/^HTTP\/1\.[01] 2\d\d/.test(line)) { try { real.close(); } catch (e) {} return end("onerror", { data: { name: "proxy said: " + line } }); }
						try { real.upgradeToSecure(); } catch (e) { try { real.close(); } catch (x) {} return end("onerror", { data: { name: "TLS in tunnel: " + e } }); }
						tunnel = true; F.readyState = "open"; if (F.onopen) F.onopen({}); return;
					}
					if (head.length > 8192) { try { real.close(); } catch (e) {} end("onerror", { data: { name: "proxy sent junk" } }); }
				};
				real.onerror = function (e) { end("onerror", e); };
				real.onclose = function () { end("onclose"); };
				F.send = function (b, o, l) { return real.send(b, o, l); };
				F.close = function () { try { real.close(); } catch (e) {} };
				return F;
			} };
		}
		/* WhatsApp's own app port: the same encrypted frames as the web, straight over TCP (no TLS, no WebSocket) */
		function port5222(a, b, c) {
			var hosts = ["g.whatsapp.net", "e1.whatsapp.net", "e8.whatsapp.net"], hi = 0, real = null, open = false, over = false;
			function go() {
				real = realOpen(hosts[hi], 5222, false);
				real.onopen = function () { open = true; a(); };
				real.ondata = function (ev) { if (!over) b(u8(ev)); };
				real.onerror = real.onclose = function (e) { if (over) return;
					if (!open && hi + 1 < hosts.length) { hi++; L("port 5222: " + hosts[hi - 1] + " refused - trying " + hosts[hi]); return go(); }
					over = true; c("port 5222 " + (open ? "closed" : "refused") + ((e && e.data && e.data.name) ? " (" + e.data.name + ")" : "")); };
			}
			go();
			return { send: function (d) { if (open && !over) { var x = new Uint8Array(d); real.send(x.buffer, 0, x.length); } },
				close: function () { if (over) return; over = true; try { real.close(); } catch (e) {} c("closed by client"); } };
		}
		function openWay(w, url, a, b, c) {
			if (w === "p5222") return port5222(a, b, c);
			if (w === "proxy") {
				var px = proxyAddr(), sm = Object.getOwnPropertyDescriptor(nav, "mozTCPSocket") || null, st = Object.getOwnPropertyDescriptor(nav, "TCPSocket") || null;
				try { Object.defineProperty(nav, "mozTCPSocket", { value: proxySocket(px), configurable: true, writable: true });
					Object.defineProperty(nav, "TCPSocket", { value: undefined, configurable: true, writable: true }); } catch (e) {}
				try { return orig.call(H, url, a, b, c); }
				finally { try { if (sm) Object.defineProperty(nav, "mozTCPSocket", sm); else delete nav.mozTCPSocket; if (st) Object.defineProperty(nav, "TCPSocket", st); else delete nav.TCPSocket; } catch (e) {} }
			}
			var hideKeys = w === "moz" ? ["TCPSocket"] : w === "b2g" ? ["mozTCPSocket"] : ["mozTCPSocket", "TCPSocket"], saved = {};
			if (w === "relay") { url = relayUrl(); var pe = ""; try { pe = g.localStorage.getItem("wac-push") || ""; } catch (e) {} if (pe) url += (url.indexOf("?") < 0 ? "?" : "&") + "push=" + encodeURIComponent(pe); }
			if (w === "b2g") { saved.__moz = Object.getOwnPropertyDescriptor(nav, "mozTCPSocket") || null; }
			hideKeys.forEach(function (k) { try { saved[k] = Object.getOwnPropertyDescriptor(nav, k) || null; Object.defineProperty(nav, k, { value: undefined, configurable: true, writable: true }); } catch (e) {} });
			/* 1.7.4: KaiOS 2.5 also has window.TCPSocket - hide it too, or the "WebSocket" way quietly used TCP again */
			var winHide = (w === "ws" || w === "relay") && typeof g.TCPSocket === "function", winSaved = null;
			if (winHide) { try { winSaved = Object.getOwnPropertyDescriptor(g, "TCPSocket") || null; Object.defineProperty(g, "TCPSocket", { value: undefined, configurable: true, writable: true }); } catch (e) { winHide = false; } }
			try { return orig.call(H, url, a, b, c); }
			finally { hideKeys.forEach(function (k) { try { if (saved[k]) Object.defineProperty(nav, k, saved[k]); else delete nav[k]; } catch (e) {} });
				if (winHide) { try { if (winSaved) Object.defineProperty(g, "TCPSocket", winSaved); else delete g.TCPSocket; } catch (e) {} } }
		}
		/* the ladder lives across connection attempts: each attempt the engine makes uses the next way, so a
		   way that fails never blocks the others, and a full round of failures pauses before the next round */
		var L8 = { idx: 0, fails: 0, holdUntil: 0, holdTimer: 0, holdStart: null };
		g.__wacConnGood = function () { if (L8.confirm) L8.confirm(); };
		g.__wacKick = function (why) { if (L8.holdUntil > Date.now() || L8.holdStart) { L((why || "woken up") + " - trying again now"); L8.holdUntil = 0; if (L8.holdStart) { clearTimeout(L8.holdTimer); var f = L8.holdStart; L8.holdStart = null; f(); } } };
		try { g.addEventListener("online", function () { if (L8.holdUntil > Date.now() || L8.holdStart) { L("phone is back online - trying again now"); L8.holdUntil = 0; if (L8.holdStart) { clearTimeout(L8.holdTimer); var f = L8.holdStart; L8.holdStart = null; f(); } } }); } catch (e) {}
		H.openSocket = function (url, onOpen, onData, onClose) {
			var list = ways(); if (L8.idx >= list.length) L8.idx = 0;
			var w = list[L8.idx], cur = null, opened = false, heard = false, dead = false, done = false, timer = 0, limit = w === "relay" || w === "proxy" ? 15000 : w === "p5222" ? 8000 : 12000;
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
					if (!heard && cur) fail(NAMES[w] + ": stopped before WhatsApp answered", false); if (cur) { try { cur.close(); } catch (e) {} } } };
			function start() {
				if (dead) return;
				L("connecting by " + NAMES[w] + " (way " + (L8.idx + 1) + " of " + list.length + ")");
				try {
					cur = openWay(w, url, function () {
						if (dead || done) return; opened = true; clearTimeout(timer);
						/* open is not enough: the way only counts once WhatsApp answers the handshake */
						timer = setTimeout(function () { if (heard || dead || done) return; try { cur.close(); } catch (e) {} fail(NAMES[w] + ": opened but WhatsApp never answered", true); }, 10000);
						onOpen();
					}, function (d) { if (dead) return;
						if (!heard) { heard = true; clearTimeout(timer); L8.holdUntil = 0; g.WACConn.status = "connected by " + NAMES[w] + " (waiting for WhatsApp)";
							/* 1.7.2: an answer is not enough - the way only counts once WhatsApp sends a QR code or logs in */
							L8.confirm = function () { if (dead || done) return; clearTimeout(timer); L8.fails = 0; L8.confirm = null; g.WACConn.status = "connected by " + NAMES[w];
								try { g.localStorage.setItem("wac-conn-ok", w); } catch (e) {} L("WhatsApp is talking over " + NAMES[w] + " - remembered for next time"); };
							timer = setTimeout(function () { if (dead || done || !L8.confirm) return; L8.confirm = null; try { cur.close(); } catch (e) {}
								fail(NAMES[w] + ": connected but no QR code or login in 30 s", true); }, 30000);
							L("connected to WhatsApp by " + NAMES[w]); }
						onData(d); }, function (r) {
						if (dead) return;
						if (heard && L8.confirm) { L8.confirm = null; return fail(NAMES[w] + ": closed before any QR code or login (" + r + ")", true); }
						if (heard) return onClose(r);
						if (opened) return fail(NAMES[w] + ": closed before WhatsApp answered (" + r + ")", true);
						fail(NAMES[w] + " failed (" + r + ")", true);
					});
				} catch (e) { setTimeout(function () { fail(NAMES[w] + " could not open (" + e + ")", true); }, 0); return; }
				timer = setTimeout(function () { if (opened || heard || dead || done) return; try { cur.close(); } catch (e) {} fail(NAMES[w] + ": no answer in " + limit / 1000 + " s", true); }, limit);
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
			if (fails >= 2 && g.localStorage.getItem("wac-asm") !== "1!" && g.localStorage.getItem("wac-noblob") !== "1") {
				WACAsm.set(false); L("switching to plain JavaScript (lighter start)");
				msg("The last starts ran out of memory, so WA Core now uses its lighter mode (Options > Use asm.js to change).");
			}
		}
		try { if (!useAsm() && g.localStorage.getItem("wac-noblob") === "1") { WACAsm.set(true); L("lighter mode doesn't work on this phone - asm.js back on"); } } catch (e) {}
		var asm = useAsm(), i = 0, t0 = Date.now(), tp = t0;
		/* 1.6.9: a hidden start (KaiOS alarm / background wake) after a start that died while loading must not
		   load the engine again - on a 512 MB phone that is the restart loop: load, killed, alarm, load, killed.
		   Wait until the user actually opens WA Core. */
		if (fails >= 1 && typeof document !== "undefined" && document.hidden) {
			L("last start ran out of memory - waiting until WA Core is opened before loading the engine");
			return new Promise(function (ok) {
				function vis() { if (!document.hidden) { document.removeEventListener("visibilitychange", vis); ok(); } }
				document.addEventListener("visibilitychange", vis);
			}).then(function () { return g.__kaiLoad(base); });
		}
		L("loading " + PIECES + " pieces, asm.js " + (asm ? "on" : "off"));
		stage("piece 1");
		return new Promise(function (ok, fail) {
			(function next() {
				if (i > 0) { L("piece " + i + " of " + PIECES + " ready in " + (Date.now() - tp) + " ms"); tp = Date.now(); stage(i < PIECES ? "piece " + (i + 1) : "core"); }
				if (i === PIECES) return tag(base + "core.js", function () {
					L("engine loaded in " + Math.round((Date.now() - t0) / 1000) + " s, asking WhatsApp for a QR code");
					stage("ready"); try { g.localStorage.setItem("wac-fails", "0"); } catch (e) {} try { if (g.__wacArm) g.__wacArm(); } catch (e) {}
					msg("Asking WhatsApp for a QR code..."); ok();
				}, function (e) { L("core.js failed: " + e.message); fail(e); });
				msg("Loading the WhatsApp engine (" + (i + 1) + " of " + PIECES + ") - " + Math.round((Date.now() - t0) / 1000) + " s" + (i === 0 && asm ? "\nThe first start takes longest." : ""));
				(useAsm() ? tag : plain)(base + "p" + (i++) + ".js", function () { setTimeout(next, 300); }, function (e) { L("failed: " + e.message); fail(e); });
			})();
		});
	};
})(typeof window !== "undefined" ? window : self);
