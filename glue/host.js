// KaiHost: network/timer hooks used by the whatsapp-rust wasm engine.
// Socket priority: KaiOS mozTCPSocket (TLS) with a tiny WebSocket client that can send
// "Origin: https://web.whatsapp.com" (needed by WhatsApp), else a plain browser WebSocket.
(function (g) {
  if (typeof g.globalThis === 'undefined') g.globalThis = g;
  function log(s) { try { console.log('[KaiHost] ' + s); } catch (e) {} }

  function rand(n) { var a = new Uint8Array(n); crypto.getRandomValues(a); return a; }
  function b64(u8) { var s = ''; for (var i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s); }
  function concat(a, b) { var r = new Uint8Array(a.length + b.length); r.set(a, 0); r.set(b, a.length); return r; }

  function tcpApi() {
    var n = g.navigator || {};
    if (n.mozTCPSocket && n.mozTCPSocket.open) return function (h, p) { return n.mozTCPSocket.open(h, p, { useSecureTransport: true, binaryType: 'arraybuffer' }); };
    if (n.TCPSocket && n.TCPSocket.open) return function (h, p) { return n.TCPSocket.open(h, p, { useSecureTransport: true, binaryType: 'arraybuffer' }); };
    // KaiOS 3.x / 4.x (Gecko 84+): TCPSocket is a constructor, available to privileged apps with "tcp-socket"
    if (typeof g.TCPSocket === 'function') return function (h, p) { return new g.TCPSocket(h, p, { useSecureTransport: true, binaryType: 'arraybuffer' }); };
    if (n.b2g && typeof n.b2g.TCPSocket === 'function') return function (h, p) { return new n.b2g.TCPSocket(h, p, { useSecureTransport: true, binaryType: 'arraybuffer' }); };
    // inside the engine Worker: the screen thread owns the real socket and relays bytes (engine-worker.js)
    if (typeof g.__tcpProxy === 'function') return g.__tcpProxy;
    return null;
  }

  // ---- Minimal RFC6455 client over a raw TLS socket ----
  function TcpWs(url, onOpen, onData, onClose) {
    var m = /^wss:\/\/([^\/:]+)(?::(\d+))?(\/.*)?$/.exec(url);
    var host = m[1], port = +(m[2] || 443), path = m[3] || '/';
    var self = this, open = false, closed = false, hs = new Uint8Array(0), buf = new Uint8Array(0), frag = [];
    var sock = tcpApi()(host, port);
    this.sock = sock;
    function fail(r) { if (closed) return; closed = true; try { sock.close(); } catch (e) {} onClose(String(r || 'closed')); }
    sock.onopen = function () {
      var req = 'GET ' + path + ' HTTP/1.1\r\nHost: ' + host + '\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
        'Sec-WebSocket-Key: ' + b64(rand(16)) + '\r\nSec-WebSocket-Version: 13\r\nOrigin: https://web.whatsapp.com\r\n' +
        'User-Agent: Mozilla/5.0\r\n\r\n';
      var u = new Uint8Array(req.length); for (var i = 0; i < req.length; i++) u[i] = req.charCodeAt(i) & 255;
      sock.send(u.buffer, 0, u.length);
    };
    sock.onerror = function (e) { fail('tcp error ' + ((e && e.data && e.data.name) || '')); };
    sock.onclose = function () { fail('tcp closed'); };
    sock.ondata = function (ev) {
      var d = new Uint8Array(ev.data);
      if (closed) return;
      if (!open) {
        hs = concat(hs, d);
        for (var i = 3; i < hs.length; i++) {
          if (hs[i - 3] === 13 && hs[i - 2] === 10 && hs[i - 1] === 13 && hs[i] === 10) {
            var head = ''; for (var j = 0; j <= i; j++) head += String.fromCharCode(hs[j]);
            if (!/^HTTP\/1\.1 101/.test(head)) return fail('handshake: ' + head.split('\r\n')[0]);
            open = true; var rest = hs.subarray(i + 1); hs = null; onOpen();
            if (rest.length) parse(rest);
            return;
          }
        }
        return;
      }
      parse(d);
    };
    /* 1.7.3: incoming data is kept as a list of chunks and each frame is copied out exactly once.
       Before, every chunk was glued onto everything not yet used (concat), so a 2 MB history message arriving
       in 16 KB pieces made ~130 growing copies (~130 MB of garbage) - deadly on a 512 MB KaiOS 2.5 phone. */
    var q = [], qLen = 0, qOff = 0;                  /* chunks, bytes queued, read offset into q[0] */
    function byteAt(i) { i += qOff; for (var c = 0; c < q.length; c++) { if (i < q[c].length) return q[c][i]; i -= q[c].length; } return -1; }
    function take(n) {                                /* remove n bytes from the front, as one Uint8Array */
      var first = q[0];
      if (first.length - qOff >= n) { var v = first.subarray(qOff, qOff + n); qOff += n; if (qOff === first.length) { q.shift(); qOff = 0; } qLen -= n; return v; }
      var out = new Uint8Array(n), o = 0;
      while (o < n) { var c = q[0], k = Math.min(c.length - qOff, n - o); out.set(c.subarray(qOff, qOff + k), o); o += k; qOff += k; if (qOff === c.length) { q.shift(); qOff = 0; } }
      qLen -= n; return out;
    }
    function skip(n) { qLen -= n; while (n > 0) { var c = q[0], k = Math.min(c.length - qOff, n); n -= k; qOff += k; if (qOff === c.length) { q.shift(); qOff = 0; } } }
    var fragLen = 0;
    function parse(d) {
      if (d.length) { q.push(d); qLen += d.length; }
      while (!closed && qLen >= 2) {
        var b0 = byteAt(0), b1 = byteAt(1), op = b0 & 15, fin = b0 & 128, len = b1 & 127, off = 2;
        if (len === 126) { if (qLen < 4) return; len = (byteAt(2) << 8) | byteAt(3); off = 4; }
        else if (len === 127) { if (qLen < 10) return;
          if (byteAt(2) | byteAt(3) | byteAt(4) | byteAt(5)) return fail('frame too big');
          len = byteAt(6) * 16777216 + ((byteAt(7) << 16) | (byteAt(8) << 8) | byteAt(9)); off = 10; }
        if (len > 64 * 1048576) return fail('frame too big');
        var masked = b1 & 128; if (masked) off += 4;
        if (qLen < off + len) return;                 /* wait for the rest - nothing is copied meanwhile */
        var mk = null;
        if (masked) { skip(off - 4); mk = take(4).slice(0); } else skip(off);
        var p = len ? take(len) : new Uint8Array(0);
        if (mk) { for (var k = 0; k < p.length; k++) p[k] ^= mk[k & 3]; }
        if (op === 8) return fail('server close' + (p.length >= 2 ? ' ' + ((p[0] << 8) | p[1]) : ''));
        if (op === 9) { frame(10, p); continue; }      /* ping -> pong */
        if (op === 10) continue;                      /* pong */
        if (op !== 0 && frag.length) { frag = []; fragLen = 0; }   /* a new message: drop a broken fragment */
        if (fin && !frag.length) { onData(p); continue; }
        frag.push(p); fragLen += p.length;
        if (fin) { var t = new Uint8Array(fragLen), o = 0; for (var f = 0; f < frag.length; f++) { t.set(frag[f], o); o += frag[f].length; } frag = []; fragLen = 0; onData(t); }
      }
    }
    function frame(op, p) {
      var n = p.length, hl = n < 126 ? 2 : n < 65536 ? 4 : 10, f = new Uint8Array(hl + 4 + n);
      f[0] = 128 | op;
      if (n < 126) f[1] = 128 | n;
      else if (n < 65536) { f[1] = 254; f[2] = n >> 8; f[3] = n & 255; }
      else { f[1] = 255; f[6] = (n / 16777216) & 255; f[7] = (n >> 16) & 255; f[8] = (n >> 8) & 255; f[9] = n & 255; }
      var mk = rand(4); f.set(mk, hl);
      for (var i = 0; i < n; i++) f[hl + 4 + i] = p[i] ^ mk[i & 3];
      sock.send(f.buffer, 0, f.length);
    }
    this.send = function (u8) { if (open && !closed) frame(2, u8); };
    this.close = function () { if (closed) return; try { frame(8, new Uint8Array(0)); } catch (e) {} fail('closed by client'); };
  }

  function BrowserWs(url, onOpen, onData, onClose) {
    var ws = new WebSocket(url), done = false;
    ws.binaryType = 'arraybuffer';
    ws.onopen = function () { onOpen(); };
    ws.onmessage = function (e) { onData(new Uint8Array(e.data)); };
    ws.onclose = ws.onerror = function (e) { if (done) return; done = true; onClose('ws closed ' + (e && e.code || '')); };
    this.send = function (u8) { if (ws.readyState === 1) ws.send(u8); };
    this.close = function () { try { ws.close(); } catch (e) {} };
  }

  g.KaiHost = {
    openSocket: function (url, onOpen, onData, onClose) {
      var s;
      try {
        if (tcpApi()) { log('TCP socket ' + url); s = new TcpWs(url, onOpen, onData, onClose); }
        else { log('WebSocket ' + url); s = new BrowserWs(url, onOpen, onData, onClose); }
      } catch (e) { setTimeout(function () { onClose('open failed: ' + e); }, 0); s = { send: function () {}, close: function () {} }; }
      return s;
    },
    sendSocket: function (s, data) { s.send(new Uint8Array(data)); },
    closeSocket: function (s) { s.close(); },
    sleep: function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); },
    http: function (method, url, headers, body) {
      if (typeof g.__httpProxy === 'function') return g.__httpProxy(method, url, headers, body);
      return new Promise(function (res, rej) {
        var x = new XMLHttpRequest({ mozSystem: true });
        x.open(method, url, true); x.responseType = 'arraybuffer';
        for (var k in headers) { try { x.setRequestHeader(k, headers[k]); } catch (e) {} }
        x.onload = function () { res({ status: x.status, body: new Uint8Array(x.response || new ArrayBuffer(0)) }); };
        x.onerror = function () { rej(new Error('network error')); };
        x.send(body ? body : null);
      });
    }
  };
})(typeof window !== 'undefined' ? window : self);
