/* log.js - on-screen log and compatibility check. Loaded first, so it catches every error.
   Options > Debug log shows it. The last 300 lines are kept in localStorage ("waweb-log") between runs. */
(function () {
"use strict";
var lines = [], panel = null, MAX = 300, saveT = 0;
function save() { try { localStorage.setItem("waweb-log", JSON.stringify(lines)); } catch (e) {} }
try { lines = JSON.parse(localStorage.getItem("waweb-log") || "[]").slice(-100); lines.push("---- previous run above ----"); } catch (e) {}
function ts() { var d = new Date(); return ("0" + d.getMinutes()).slice(-2) + ":" + ("0" + d.getSeconds()).slice(-2); }
function add(kind, args) {
	var s = Array.prototype.map.call(args, function (a) {
		if (a instanceof Error) return a.name + ": " + a.message + (a.stack ? " @" + String(a.stack).split("\n")[0] : "");
		if (typeof a === "object") { try { return JSON.stringify(a); } catch (e) { return String(a); } }
		return String(a);
	}).join(" ");
	lines.push(ts() + " " + kind + " " + s);
	if (lines.length > MAX) lines.splice(0, lines.length - MAX);
	/* write at most every 3 s (and on errors): saving 300 lines on every line was a lot of work for a 2.5 phone */
	clearTimeout(saveT); saveT = setTimeout(save, kind === "E" ? 0 : 3000);
	if (panel && panel.style.display !== "none") render();
}
["log", "info", "warn", "error"].forEach(function (k) {
	var o = console[k] ? console[k].bind(console) : function () {};
	console[k] = function () { add(k === "log" ? "I" : k[0].toUpperCase(), arguments); o.apply(null, arguments); };
});
window.addEventListener("pagehide", save);
document.addEventListener("visibilitychange", function () { if (document.hidden) save(); });
window.addEventListener("error", function (e) { add("E", [(e.message || "error") + " " + (e.filename || "").split("/").pop() + ":" + (e.lineno || "")]); });
window.addEventListener("unhandledrejection", function (e) { add("E", ["promise: " + (e.reason && (e.reason.message || e.reason))]); });
function render() {
	panel.textContent = lines.slice(-60).join("\n");
	panel.scrollTop = panel.scrollHeight;
}
function show(on) {
	if (!panel) {
		panel = document.createElement("pre");
		panel.style.cssText = "position:fixed;left:0;top:0;right:0;bottom:30px;margin:0;padding:4px;background:#000;color:#9f9;font:9px/11px monospace;white-space:pre-wrap;word-break:break-all;overflow:auto;z-index:99";
		document.body.appendChild(panel);
	}
	panel.style.display = on ? "block" : "none";
	if (on) render();
}
window.WALog = { add: function () { add("I", arguments); }, show: show, visible: function () { return panel && panel.style.display !== "none"; },
	scroll: function (d) { if (panel) panel.scrollTop += d; }, clear: function () { lines = []; try { localStorage.removeItem("waweb-log"); } catch (e) {} if (panel) render(); } };

/* ---- compatibility check ---- */
window.WACheck = function () {
	var R = [];
	function t(name, ok, info) { R.push((ok ? "OK  " : "NO  ") + name + (info ? " (" + info + ")" : "")); }
	t("user agent", true, navigator.userAgent);
	t("OffscreenCanvas", typeof OffscreenCanvas === "function");
	t("canvas.transferControlToOffscreen", !!HTMLCanvasElement.prototype.transferControlToOffscreen);
	t("Worker", typeof Worker === "function");
	t("Comlink", typeof Comlink === "object");
	t("customElements", !!window.customElements);
	var ce = window.customElements && customElements.get("web-view");
	t("web-view registered", !!ce, ce ? ce.name : "not defined yet");
	var wv = document.createElement("web-view");
	t("web-view element class", wv.constructor !== HTMLElement && wv.constructor !== HTMLUnknownElement, wv.constructor && wv.constructor.name);
	["goBack", "goForward", "reload", "stop", "getCanGoBack", "getScreenshot", "zoom", "setVisible", "focus", "executeScript"].forEach(function (m) { if (typeof wv[m] === "function") t("web-view." + m, true); });
	t("navigator.b2g", !!navigator.b2g, navigator.b2g ? Object.keys(Object.getPrototypeOf(navigator.b2g) || {}).slice(0, 12).join(",") : "");
	t("Notification", typeof Notification === "function", typeof Notification === "function" ? Notification.permission : "");
	t("getDeviceStorage", !!(navigator.b2g && navigator.b2g.getDeviceStorage) || !!navigator.getDeviceStorage);
	var sx = false; try { var x = new XMLHttpRequest({ mozSystem: true }); sx = x.mozSystem === true; } catch (e) {} t("systemXHR (mozSystem)", sx);
	t("MozActivity / WebActivity", typeof MozActivity === "function" || typeof WebActivity === "function");
	t("scripts on page", true, Array.prototype.map.call(document.scripts, function (s) { return s.src.split("/").pop(); }).join(","));
	R.forEach(function (r) { add("C", [r]); });
	return R;
};
document.addEventListener("keydown", function (e) {
	if (e.key === "#") { e.preventDefault(); e.stopImmediatePropagation(); show(!(panel && panel.style.display !== "none")); }
	else if (panel && panel.style.display !== "none") {
		if (e.key === "ArrowUp") { e.preventDefault(); e.stopImmediatePropagation(); panel.scrollTop -= 40; }
		else if (e.key === "ArrowDown") { e.preventDefault(); e.stopImmediatePropagation(); panel.scrollTop += 40; }
		else if (e.key === "0") { e.preventDefault(); e.stopImmediatePropagation(); window.WALog.clear(); }
	}
}, true);
add("I", ["start " + location.href]);
})();
