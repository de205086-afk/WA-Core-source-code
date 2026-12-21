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
	function msg(t) { var el = document.getElementById("pairMsg"); if (el && !/Scan/.test(el.textContent)) el.textContent = t; }
	/* startup stages are saved as they happen: if a start never got past compiling (the phone ran out of memory
	   and KaiOS closed the app), the next starts know it. Two such starts in a row -> use plain JavaScript. */
	function stage(s) { try { g.localStorage.setItem("wac-stage", JSON.stringify({ s: s, t: Date.now(), asm: useAsm() })); } catch (e) {} }
	g.WACStage = stage;

	/* ---- connection fallbacks: TCP socket (KaiOS) -> WebSocket, the way that worked last time first.
	   Options > Connection picks Auto, TCP only or WebSocket only. ---- */
	function connPref() { try { return g.localStorage.getItem("wac-conn") || "auto"; } catch (e) { return "auto"; } }
	g.WACConn = { get: connPref, set: function (v) { try { g.localStorage.setItem("wac-conn", v); } catch (e) {} } };
	function wrapHost() {
		var H = g.KaiHost; if (!H || H.__ladder) return; H.__ladder = 1;
		var orig = H.openSocket, nav = g.navigator || {};
		H.openSocket = function (url, onOpen, onData, onClose) {
			var hasTcp = !!(nav.mozTCPSocket || nav.TCPSocket), pref = connPref(), ok = "";
			try { ok = g.localStorage.getItem("wac-conn-ok") || ""; } catch (e) {}
			var order = !hasTcp || pref === "ws" ? ["ws"] : pref === "tcp" ? ["tcp"] : ok === "ws" ? ["ws", "tcp"] : ["tcp", "ws"];
			var i = 0, cur = null, opened = false, dead = false, timer = 0, token = 0;
			var wrap = { send: function (d) { if (cur) cur.send(d); }, close: function () { dead = true; clearTimeout(timer); if (cur) { try { cur.close(); } catch (e) {} } } };
			function next(why) { if (dead || opened) return; if (i + 1 < order.length) { i++; L(why + " - trying " + (order[i] === "tcp" ? "the TCP socket" : "a WebSocket")); attempt(); } else { L(why); onClose(why); } }
			function attempt() {
				var m = order[i], my = ++token, hide = m === "ws" && hasTcp;
				L("connecting by " + (m === "tcp" ? "TCP socket" : "WebSocket") + " (way " + (i + 1) + " of " + order.length + ")");
				var saved = {};
				if (hide) ["mozTCPSocket", "TCPSocket"].forEach(function (k) { try { saved[k] = Object.getOwnPropertyDescriptor(nav, k) || null; Object.defineProperty(nav, k, { value: undefined, configurable: true, writable: true }); } catch (e) {} });
				try {
					cur = orig.call(H, url, function () {
						if (my !== token || dead) return; opened = true; clearTimeout(timer);
						try { g.localStorage.setItem("wac-conn-ok", m); } catch (e) {}
						L("connected to WhatsApp by " + (m === "tcp" ? "TCP socket" : "WebSocket")); onOpen();
					}, function (d) { if (my === token) onData(d); }, function (r) {
						if (my !== token || dead) return; clearTimeout(timer);
						if (opened) return onClose(r);
						next((m === "tcp" ? "TCP socket" : "WebSocket") + " failed (" + r + ")");
					});
				} catch (e) { setTimeout(function () { next("could not open: " + e); }, 0); }
				finally { if (hide) ["mozTCPSocket", "TCPSocket"].forEach(function (k) { try { if (saved[k]) Object.defineProperty(nav, k, saved[k]); else delete nav[k]; } catch (e) {} }); }
				timer = setTimeout(function () { if (my !== token || opened || dead) return; var c = cur; token++; try { c.close(); } catch (e) {} next((m === "tcp" ? "TCP socket" : "WebSocket") + ": no answer in 20 s"); }, 20000);
			}
			attempt();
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
