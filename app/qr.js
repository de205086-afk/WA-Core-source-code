/* qr.js - small QR code encoder (byte mode, error correction L, versions 1-40) for the link screen.
   Based on the standard algorithm (ISO/IEC 18004); draws into a canvas. */
(function (G) {
"use strict";
var ECC_L = [7,10,15,20,26,18,20,24,30,18,20,24,26,30,22,24,28,30,28,28,28,28,30,30,26,28,30,30,30,30,30,30,30,30,30,30,30,30,30,30];
var BLK_L = [1,1,1,1,1,2,2,2,2,4,4,4,4,4,6,6,6,6,7,8,8,9,9,10,12,12,12,13,14,15,16,17,18,19,19,20,21,22,24,25];
function rawModules(v) { var r = (16 * v + 128) * v + 64; if (v >= 2) { var n = Math.floor(v / 7) + 2; r -= (25 * n - 10) * n - 55; if (v >= 7) r -= 36; } return r; }
function dataCodewords(v) { return Math.floor(rawModules(v) / 8) - ECC_L[v - 1] * BLK_L[v - 1]; }
function gmul(x, y) { var z = 0; for (var i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; } return z & 255; }
function rsDivisor(deg) { var r = []; for (var i = 0; i < deg - 1; i++) r.push(0); r.push(1); var root = 1;
	for (i = 0; i < deg; i++) { for (var j = 0; j < r.length; j++) { r[j] = gmul(r[j], root); if (j + 1 < r.length) r[j] ^= r[j + 1]; } root = gmul(root, 2); } return r; }
function rsRemainder(data, div) { var r = div.map(function () { return 0; });
	data.forEach(function (b) { var f = b ^ r.shift(); r.push(0); div.forEach(function (c, i) { r[i] ^= gmul(c, f); }); }); return r; }
function alignPos(v) { if (v === 1) return []; var n = Math.floor(v / 7) + 2, size = v * 4 + 17;
	var step = v === 32 ? 26 : Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2, r = [6];
	for (var p = size - 7; r.length < n; p -= step) r.splice(1, 0, p); return r; }
function encode(text) {
	var bytes = Array.prototype.slice.call(new TextEncoder().encode(text)), v;
	for (v = 1; v <= 40; v++) { var cap = dataCodewords(v) * 8, need = 4 + (v < 10 ? 8 : 16) + bytes.length * 8; if (need <= cap) break; }
	if (v > 40) throw new Error("QR: text too long");
	var bits = [];
	function put(val, n) { for (var i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); }
	put(4, 4); put(bytes.length, v < 10 ? 8 : 16); bytes.forEach(function (b) { put(b, 8); });
	var capBits = dataCodewords(v) * 8;
	put(0, Math.min(4, capBits - bits.length)); put(0, (8 - bits.length % 8) % 8);
	for (var pad = 0xEC; bits.length < capBits; pad ^= 0xEC ^ 0x11) put(pad, 8);
	var data = []; for (var i = 0; i < bits.length; i += 8) { var b = 0; for (var k = 0; k < 8; k++) b = (b << 1) | bits[i + k]; data.push(b); }
	/* split into blocks + error correction, interleave */
	var nb = BLK_L[v - 1], ecl = ECC_L[v - 1], raw = Math.floor(rawModules(v) / 8), nShort = nb - raw % nb, shortLen = Math.floor(raw / nb);
	var div = rsDivisor(ecl), blocks = [], off = 0;
	for (i = 0; i < nb; i++) { var len = shortLen - ecl + (i < nShort ? 0 : 1), dat = data.slice(off, off += len), ec = rsRemainder(dat, div); if (i < nShort) dat.push(0); blocks.push(dat.concat(ec)); }
	var all = [];
	for (i = 0; i < blocks[0].length; i++) for (var j = 0; j < blocks.length; j++) if (i !== shortLen - ecl || j >= nShort) all.push(blocks[j][i]);
	/* modules */
	var size = v * 4 + 17, M = [], F = [];
	for (i = 0; i < size; i++) { M.push(new Array(size).fill(false)); F.push(new Array(size).fill(false)); }
	function set(x, y, d) { M[y][x] = d; F[y][x] = true; }
	for (i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
	function finder(cx, cy) { for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) { var d = Math.max(Math.abs(dx), Math.abs(dy)), x = cx + dx, y = cy + dy; if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, d !== 2 && d !== 4); } }
	finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
	var ap = alignPos(v), na = ap.length;
	for (i = 0; i < na; i++) for (j = 0; j < na; j++) { if (i === 0 && j === 0 || i === 0 && j === na - 1 || i === na - 1 && j === 0) continue;
		for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) set(ap[i] + dx, ap[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1); }
	function format(mask) { var d = 1 << 3 | mask, r = d; for (var t = 0; t < 10; t++) r = (r << 1) ^ ((r >>> 9) * 0x537); var fb = (d << 10 | r) ^ 0x5412;
		for (var t2 = 0; t2 <= 5; t2++) set(8, t2, ((fb >>> t2) & 1) === 1);
		set(8, 7, ((fb >>> 6) & 1) === 1); set(8, 8, ((fb >>> 7) & 1) === 1); set(7, 8, ((fb >>> 8) & 1) === 1);
		for (t2 = 9; t2 < 15; t2++) set(14 - t2, 8, ((fb >>> t2) & 1) === 1);
		for (t2 = 0; t2 < 8; t2++) set(size - 1 - t2, 8, ((fb >>> t2) & 1) === 1);
		for (t2 = 8; t2 < 15; t2++) set(8, size - 15 + t2, ((fb >>> t2) & 1) === 1);
		set(8, size - 8, true); }
	format(0);
	if (v >= 7) { var r = v; for (i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1F25); var vb = v << 12 | r;
		for (i = 0; i < 18; i++) { var bit = ((vb >>> i) & 1) === 1, a = size - 11 + i % 3, c = Math.floor(i / 3); set(a, c, bit); set(c, a, bit); } }
	/* data, zigzag */
	var bi = 0;
	for (var right = size - 1; right >= 1; right -= 2) { if (right === 6) right = 5;
		for (var vert = 0; vert < size; vert++) for (j = 0; j < 2; j++) { var x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - vert : vert;
			if (!F[y][x] && bi < all.length * 8) { M[y][x] = ((all[bi >>> 3] >>> (7 - (bi & 7))) & 1) === 1; bi++; } } }
	/* mask: pick the lowest-penalty of the 8 */
	var MASKS = [function (x, y) { return (x + y) % 2 === 0; }, function (x, y) { return y % 2 === 0; }, function (x) { return x % 3 === 0; }, function (x, y) { return (x + y) % 3 === 0; },
		function (x, y) { return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; }, function (x, y) { return x * y % 2 + x * y % 3 === 0; },
		function (x, y) { return (x * y % 2 + x * y % 3) % 2 === 0; }, function (x, y) { return ((x + y) % 2 + x * y % 3) % 2 === 0; }];
	function applyMask(m) { for (var y = 0; y < size; y++) for (var x = 0; x < size; x++) if (!F[y][x] && MASKS[m](x, y)) M[y][x] = !M[y][x]; }
	function penalty() { var p = 0, x, y, run, dark = 0;
		for (y = 0; y < size; y++) { run = 1; for (x = 1; x < size; x++) { if (M[y][x] === M[y][x - 1]) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1; } }
		for (x = 0; x < size; x++) { run = 1; for (y = 1; y < size; y++) { if (M[y][x] === M[y - 1][x]) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1; } }
		for (y = 0; y < size - 1; y++) for (x = 0; x < size - 1; x++) { var c = M[y][x]; if (c === M[y][x + 1] && c === M[y + 1][x] && c === M[y + 1][x + 1]) p += 3; }
		for (y = 0; y < size; y++) for (x = 0; x < size; x++) if (M[y][x]) dark++;
		return p + Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10; }
	var best = 0, bestP = Infinity;
	for (var m = 0; m < 8; m++) { applyMask(m); format(m); var pp = penalty(); if (pp < bestP) { bestP = pp; best = m; } applyMask(m); }
	applyMask(best); format(best);
	return { size: size, version: v, get: function (x, y) { return M[y][x]; } };
}
function draw(canvas, text, px, qz) {
	var q = encode(text), quiet = qz == null ? 4 : qz, n = q.size + quiet * 2, s = px || Math.max(1, Math.floor(Math.min(canvas.width, canvas.height) / n));
	canvas.width = canvas.height = n * s;
	var g = canvas.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, n * s, n * s); g.fillStyle = "#000";
	for (var y = 0; y < q.size; y++) for (var x = 0; x < q.size; x++) if (q.get(x, y)) g.fillRect((x + quiet) * s, (y + quiet) * s, s, s);
	return q;
}

/* image(): the QR as a 1-bit BMP data URI, exactly px by px. No canvas, no scaling, so it looks the same on every
   phone (KaiOS 2.5 canvases can come out partly drawn when they are resized or scaled). */
function image(text, px, qz) {
	var q = encode(text), quiet = qz == null ? 4 : qz, n = q.size + quiet * 2, W = px, row = Math.ceil(W / 32) * 4;
	var head = 62, size = head + row * W, b = new Uint8Array(size), i, x, y;
	function u32(o, v) { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = (v >>> 24) & 255; }
	b[0] = 66; b[1] = 77; u32(2, size); u32(10, head); u32(14, 40); u32(18, W); u32(22, W); b[26] = 1; b[28] = 1; u32(34, row * W);
	u32(54, 0x000000); u32(58, 0xffffff);              /* palette: 0 = black, 1 = white */
	/* every square gets the same whole number of pixels (uneven 3/4-pixel squares are hard for cameras);
	   leftover space goes into the white border, which is never thinner than the asked quiet zone */
	var s = Math.max(1, Math.floor(W / n)), off = Math.floor((W - q.size * s) / 2);
	var map = []; for (x = 0; x < W; x++) map.push(Math.floor((x - off) / s) - ((x - off) < 0 ? 0 : 0));
	for (x = 0; x < W; x++) if (x < off || x >= off + q.size * s) map[x] = -1;
	for (y = 0; y < W; y++) {
		var my = map[W - 1 - y], o = head + y * row;     /* BMP rows go bottom-up */
		for (x = 0; x < W; x++) {
			var mx = map[x], dark = my >= 0 && mx >= 0 && my < q.size && mx < q.size && q.get(mx, my);
			if (!dark) b[o + (x >> 3)] |= 128 >> (x & 7);
		}
	}
	var s = ""; for (i = 0; i < size; i += 4096) s += String.fromCharCode.apply(null, b.subarray(i, Math.min(size, i + 4096)));
	return "data:image/bmp;base64," + btoa(s);
}
G.ZapQR = { encode: encode, draw: draw, image: image };
})(typeof self !== "undefined" ? self : this);
