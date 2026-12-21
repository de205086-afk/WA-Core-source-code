#!/usr/bin/env node
/* WA Core relay: run it on any computer/server you own (Node 18+, `npm i ws`).
   node relay.js [port]      then in WA Core: Options > Connection > Relay: ws://your-address:port/
   - Passes the encrypted WhatsApp stream through unchanged (it can't read your messages).
   - Push wake-up: if the phone drops, it keeps listening to WhatsApp for 10 minutes; if anything
     arrives it sends an empty push to the phone so WA Core reconnects, then closes. */
const WebSocket = require('ws'), https = require('https'), { URL } = require('url');
const PORT = +process.argv[2] || 8899, KEEP_MS = 10 * 60e3, UP = 'wss://web.whatsapp.com/ws/chat';
function push(endpoint) {
  try { const u = new URL(endpoint); const r = (u.protocol === 'http:' ? require('http') : https).request(u, { method: 'POST', headers: { TTL: '120', 'Content-Length': 0 } }, res => { console.log('push sent:', res.statusCode); res.resume(); });
    r.on('error', e => console.log('push failed:', e.message)); r.end(); } catch (e) { console.log('bad push address'); }
}
new WebSocket.Server({ port: PORT }).on('connection', (phone, req) => {
  const pushTo = new URL(req.url, 'http://x').searchParams.get('push');
  let agent; if (process.env.HTTPS_PROXY) try { agent = new (require('https-proxy-agent').HttpsProxyAgent)(process.env.HTTPS_PROXY); } catch (e) {}
  const up = new WebSocket(UP, { agent, origin: 'https://web.whatsapp.com', headers: { 'User-Agent': 'Mozilla/5.0' } });
  const queue = []; let gone = false, timer;
  console.log('phone connected' + (pushTo ? ' (push wake-up on)' : ''));
  up.on('open', () => { queue.splice(0).forEach(m => up.send(m)); });
  phone.on('message', m => up.readyState === 1 ? up.send(m) : queue.push(m));
  up.on('message', m => {
    if (!gone) return phone.send(m);
    if (pushTo) { console.log('WhatsApp sent something while the phone was away - waking it'); push(pushTo); }
    clearTimeout(timer); up.close();
  });
  up.on('close', () => { if (!gone) phone.close(); });
  up.on('error', e => { console.log('WhatsApp side:', e.message); if (!gone) phone.close(); });
  phone.on('close', () => { gone = true;
    if (pushTo && up.readyState <= 1) { console.log('phone dropped - watching for 10 min'); timer = setTimeout(() => up.close(), KEEP_MS); } else up.close(); });
});
console.log('WA Core relay on port ' + PORT);
