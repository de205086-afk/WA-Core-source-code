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
	g.__kaiLoad = function (base) {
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
