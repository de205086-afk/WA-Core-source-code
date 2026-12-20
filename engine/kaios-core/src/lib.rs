//! KaiOS bridge: exposes whatsapp-rust to JavaScript via wasm-bindgen.
//! Network, HTTP and timers are delegated to small JS hooks (see host.js).
//! Everything runs inside the phone: no relay/bridge server is involved.
#![allow(clippy::arc_with_non_send_sync)]

mod extra;
mod more;

use std::cell::RefCell;
use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use buffa::Message as _;
use bytes::Bytes;
use futures::channel::oneshot;
use js_sys::{Array, Function, Object, Promise, Reflect, Uint8Array};
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::{JsFuture, spawn_local};

use whatsapp_rust::bot::Bot;
use whatsapp_rust::download::{DownloadLimits, MediaType};
use wacore::store::InMemoryBackend;
use whatsapp_rust::types::events::Event;
use whatsapp_rust::wacore::net::{
    DisconnectReason, HttpClient, HttpRequest, HttpResponse, Transport, TransportEvent,
    TransportFactory, WHATSAPP_WEB_WS_URL,
};
use whatsapp_rust::wacore::proto_helpers::{MessageBuilderExt, MessageExt};
use whatsapp_rust::wacore::runtime::{AbortHandle, Runtime};
use whatsapp_rust::waproto::whatsapp as wa;
use whatsapp_rust::{Client, Jid, MessageId, MessageRef, UploadOptions};
use whatsapp_rust::wacore_binary::JidExt as _;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = KaiHost, js_name = openSocket)]
    fn host_open_socket(url: &str, on_open: &Function, on_data: &Function, on_close: &Function) -> JsValue;
    #[wasm_bindgen(js_namespace = KaiHost, js_name = sendSocket)]
    fn host_send_socket(sock: &JsValue, data: &[u8]);
    #[wasm_bindgen(js_namespace = KaiHost, js_name = closeSocket)]
    fn host_close_socket(sock: &JsValue);
    #[wasm_bindgen(js_namespace = KaiHost, js_name = sleep)]
    fn host_sleep(ms: f64) -> Promise;
    #[wasm_bindgen(js_namespace = KaiHost, js_name = http)]
    fn host_http(method: &str, url: &str, headers: &JsValue, body: Option<Vec<u8>>) -> Promise;
}

thread_local! {
    /* the login and encryption state, in memory; saved and restored as one snapshot by the glue */
    static STORE: Arc<InMemoryBackend> = Arc::new(InMemoryBackend::new());
    static CALLBACKS: RefCell<Option<JsValue>> = const { RefCell::new(None) };
    static CLIENT: RefCell<Option<Arc<Client>>> = const { RefCell::new(None) };
    static CALLS: RefCell<HashMap<String, whatsapp_rust::wacore::types::call::IncomingCall>> = RefCell::new(HashMap::new());
}

fn emit(name: &str, arg: JsValue) {
    CALLBACKS.with(|c| {
        if let Some(cb) = c.borrow().as_ref()
            && let Ok(f) = Reflect::get(cb, &JsValue::from_str(name))
            && let Some(f) = f.dyn_ref::<Function>()
        {
            let _ = f.call1(&JsValue::NULL, &arg);
        }
    });
}
fn err(e: impl std::fmt::Display) -> JsValue {
    JsValue::from_str(&e.to_string())
}

// ---------------- Runtime ----------------
struct JsRuntime;

impl Runtime for JsRuntime {
    fn spawn(&self, future: Pin<Box<dyn Future<Output = ()> + 'static>>) -> AbortHandle {
        let (fut, handle) = futures::future::abortable(future);
        spawn_local(async move {
            let _ = fut.await;
        });
        AbortHandle::new(move || handle.abort())
    }
    fn sleep(&self, d: Duration) -> Pin<Box<dyn Future<Output = ()>>> {
        let p = host_sleep(d.as_millis() as f64);
        Box::pin(async move {
            let _ = JsFuture::from(p).await;
        })
    }
    fn spawn_blocking(&self, f: Box<dyn FnOnce() + 'static>) -> Pin<Box<dyn Future<Output = ()>>> {
        Box::pin(async move { f() })
    }
    fn yield_now(&self) -> Option<Pin<Box<dyn Future<Output = ()>>>> {
        let p = host_sleep(0.0);
        Some(Box::pin(async move {
            let _ = JsFuture::from(p).await;
        }))
    }
    fn yield_frequency(&self) -> u32 {
        1
    }
}

// ---------------- Transport ----------------
struct JsTransport {
    sock: JsValue,
    _keep: Vec<JsValue>,
}

#[async_trait(?Send)]
impl Transport for JsTransport {
    async fn send(&self, data: Bytes) -> Result<(), anyhow::Error> {
        host_send_socket(&self.sock, &data);
        Ok(())
    }
    async fn disconnect(&self) {
        host_close_socket(&self.sock);
    }
}

struct JsTransportFactory;

#[async_trait(?Send)]
impl TransportFactory for JsTransportFactory {
    async fn create_transport(
        &self,
    ) -> Result<(Arc<dyn Transport>, async_channel::Receiver<TransportEvent>), anyhow::Error> {
        let (tx, rx) = async_channel::unbounded::<TransportEvent>();
        let (open_tx, open_rx) = oneshot::channel::<Result<(), String>>();
        let open_tx = std::rc::Rc::new(RefCell::new(Some(open_tx)));

        let o2 = open_tx.clone();
        let on_open = Closure::<dyn FnMut()>::new(move || {
            if let Some(t) = o2.borrow_mut().take() {
                let _ = t.send(Ok(()));
            }
        })
        .into_js_value();
        let tx_d = tx.clone();
        let on_data = Closure::<dyn FnMut(Uint8Array)>::new(move |a: Uint8Array| {
            let _ = tx_d.try_send(TransportEvent::DataReceived(Bytes::from(a.to_vec())));
        })
        .into_js_value();
        let o3 = open_tx.clone();
        let tx_c = tx.clone();
        let on_close = Closure::<dyn FnMut(String)>::new(move |reason: String| {
            if let Some(t) = o3.borrow_mut().take() {
                let _ = t.send(Err(reason));
                return;
            }
            let _ = tx_c.try_send(TransportEvent::Disconnected(DisconnectReason::ReadError(reason)));
            tx_c.close();
        })
        .into_js_value();

        let sock = host_open_socket(WHATSAPP_WEB_WS_URL, on_open.unchecked_ref(), on_data.unchecked_ref(), on_close.unchecked_ref());
        match open_rx.await {
            Ok(Ok(())) => {}
            Ok(Err(e)) => return Err(anyhow::anyhow!("socket failed: {e}")),
            Err(_) => return Err(anyhow::anyhow!("socket dropped")),
        }
        let _ = tx.try_send(TransportEvent::Connected);
        Ok((Arc::new(JsTransport { sock, _keep: vec![on_open, on_data, on_close] }), rx))
    }
}

// ---------------- HTTP ----------------
struct JsHttp;

#[async_trait(?Send)]
impl HttpClient for JsHttp {
    async fn execute(&self, req: HttpRequest) -> anyhow::Result<HttpResponse> {
        let h = Object::new();
        for (k, v) in req.headers.iter() {
            let _ = Reflect::set(&h, &k.into(), &v.into());
        }
        let p = host_http(&req.method, &req.url, &h, req.body.map(|b| b.to_vec()));
        let r = JsFuture::from(p).await.map_err(|e| anyhow::anyhow!("{:?}", e))?;
        let status = Reflect::get(&r, &"status".into()).ok().and_then(|v| v.as_f64()).unwrap_or(0.0) as u16;
        let body = Reflect::get(&r, &"body".into()).ok().map(|b| Uint8Array::new(&b).to_vec()).unwrap_or_default();
        Ok(HttpResponse::new(status, body))
    }
}

// ---------------- message conversion ----------------
fn obj(pairs: &[(&str, JsValue)]) -> JsValue {
    let o = Object::new();
    for (k, v) in pairs {
        let _ = Reflect::set(&o, &JsValue::from_str(k), v);
    }
    o.into()
}
/// "123:4@lid" -> "123@lid" (drop the device part).
fn bare(j: &str) -> String {
    match (j.find(':'), j.find('@')) {
        (Some(c), Some(a)) if c < a => format!("{}{}", &j[..c], &j[a..]),
        _ => j.to_string(),
    }
}
fn short(j: &str) -> String {
    j.split('@').next().unwrap_or("").split(':').next().unwrap_or("").to_string()
}

struct Parsed {
    kind: &'static str,
    text: String,
    media: bool,
    file: String,
    secs: u32,
    quote: Option<String>,
}

fn parse_content(m: &wa::Message) -> Option<Parsed> {
    let m = m.get_base_message();
    let mut p = Parsed { kind: "chat", text: String::new(), media: false, file: String::new(), secs: 0, quote: None };
    if let Some(t) = &m.conversation {
        p.text = t.clone();
    } else if let Some(x) = m.extended_text_message.as_option() {
        p.text = x.text.clone().unwrap_or_default();
    } else if let Some(x) = m.image_message.as_option() {
        p.kind = "image";
        p.media = true;
        p.text = x.caption.clone().unwrap_or_default();
    } else if let Some(x) = m.video_message.as_option() {
        p.kind = "video";
        p.media = true;
        p.text = x.caption.clone().unwrap_or_default();
        p.secs = x.seconds.unwrap_or(0);
    } else if let Some(x) = m.audio_message.as_option() {
        p.kind = if x.ptt.unwrap_or(false) { "ptt" } else { "audio" };
        p.media = true;
        p.secs = x.seconds.unwrap_or(0);
    } else if let Some(x) = m.document_message.as_option() {
        p.kind = "document";
        p.media = true;
        p.file = x.file_name.clone().or_else(|| x.title.clone()).unwrap_or_default();
        p.text = x.caption.clone().unwrap_or_else(|| p.file.clone());
    } else if m.sticker_message.is_set() {
        p.kind = "sticker";
        p.media = true;
    } else if let Some(x) = m.location_message.as_option() {
        p.kind = "location";
        p.text = format!("Location {:.5}, {:.5}", x.degrees_latitude.unwrap_or(0.0), x.degrees_longitude.unwrap_or(0.0));
    } else if let Some(x) = m.contact_message.as_option() {
        p.kind = "vcard";
        p.text = format!("Contact card: {}", x.display_name.clone().unwrap_or_default());
    } else if m.contacts_array_message.is_set() {
        p.kind = "multi_vcard";
        p.text = "Contact cards".into();
    } else if m.poll_update_message.is_set() {
        p.kind = "poll_vote";
    } else if m.enc_event_response_message.is_set() {
        p.kind = "event_rsvp";
    } else if let Some(x) = m.event_message.as_option() {
        p.kind = "event";
        p.text = format!("Event: {}", x.name.clone().unwrap_or_default());
    } else if m.poll_creation_message.is_set() || m.poll_creation_message_v3.is_set() {
        p.kind = "poll";
        let pc = m.poll_creation_message.as_option().or(m.poll_creation_message_v3.as_option());
        if let Some(pc) = pc {
            let opts: Vec<String> = pc.options.iter().filter_map(|o| o.option_name.clone()).collect();
            p.text = format!("{}\n- {}", pc.name.clone().unwrap_or_default(), opts.join("\n- "));
        }
    } else {
        return None;
    }
    if let Some(ctx) = m.context_info()
        && let Some(q) = ctx.quoted_message.as_option()
    {
        p.quote = Some(parse_content(q).map(|x| if x.text.is_empty() { format!("[{}]", x.kind) } else { x.text }).unwrap_or_default());
    }
    Some(p)
}

#[allow(clippy::too_many_arguments)]
fn msg_js(chat: &str, id: &str, from_me: bool, author: &str, sender: &str, ts_secs: i64, ack: u32, m: &wa::Message, is_group: bool) -> Option<JsValue> {
    let p = parse_content(m)?;
    let mut pairs: Vec<(&str, JsValue)> = vec![
        ("jid", chat.into()),
        ("id", id.into()),
        ("text", p.text.into()),
        ("type", p.kind.into()),
        ("fromMe", from_me.into()),
        ("time", (ts_secs as f64).into()),
        ("ack", ack.into()),
        ("media", p.media.into()),
        ("file", p.file.into()),
        ("secs", p.secs.into()),
        ("author", (if is_group && !from_me { author.to_string() } else { String::new() }).into()),
        ("sender", sender.into()),
    ];
    if let Some(q) = p.quote {
        pairs.push(("quote", obj(&[("text", q.into())])));
    }
    let base = m.get_base_message();
    if p.media {
        pairs.push(("proto", Uint8Array::from(&base.encode_to_vec()[..]).into()));
    }
    if m.view_once_message.is_set() || m.view_once_message_v2.is_set() || m.view_once_message_v2_extension.is_set() {
        pairs.push(("viewOnce", true.into()));
    }
    let key_js = |k: Option<&wa::MessageKey>| {
        let k = k.cloned().unwrap_or_default();
        obj(&[("id", k.id.unwrap_or_default().into()), ("fromMe", k.from_me.unwrap_or(false).into()), ("participant", k.participant.unwrap_or_default().into())])
    };
    if p.kind == "poll_vote"
        && let Some(u) = base.poll_update_message.as_option()
    {
        let v = u.vote.as_option().cloned().unwrap_or_default();
        pairs.push(("pollVote", obj(&[
            ("poll", key_js(u.poll_creation_message_key.as_option())),
            ("encPayload", Uint8Array::from(&v.enc_payload.unwrap_or_default()[..]).into()),
            ("encIv", Uint8Array::from(&v.enc_iv.unwrap_or_default()[..]).into()),
        ])));
    }
    if p.kind == "event_rsvp"
        && let Some(u) = base.enc_event_response_message.as_option()
    {
        pairs.push(("rsvp", obj(&[
            ("event", key_js(u.event_creation_message_key.as_option())),
            ("encPayload", Uint8Array::from(&u.enc_payload.clone().unwrap_or_default()[..]).into()),
            ("encIv", Uint8Array::from(&u.enc_iv.clone().unwrap_or_default()[..]).into()),
        ])));
    }
    if p.kind == "event"
        && let Some(e) = base.event_message.as_option()
    {
        let secret = m.message_context_info.as_option().and_then(|c| c.message_secret.clone()).unwrap_or_default();
        let loc = e.location.as_option().map(|l| l.name.clone().or_else(|| l.address.clone()).unwrap_or_default()).unwrap_or_default();
        pairs.push(("event", obj(&[
            ("name", e.name.clone().unwrap_or_default().into()),
            ("description", e.description.clone().unwrap_or_default().into()),
            ("start", (e.start_time.unwrap_or(0) as f64).into()),
            ("end", (e.end_time.unwrap_or(0) as f64).into()),
            ("location", loc.into()),
            ("link", e.join_link.clone().unwrap_or_default().into()),
            ("canceled", e.is_canceled.unwrap_or(false).into()),
            ("secret", Uint8Array::from(&secret[..]).into()),
        ])));
    }
    if p.kind == "poll" {
        let pc = base.poll_creation_message.as_option().or(base.poll_creation_message_v3.as_option());
        let opts = Array::new();
        let mut multi = 1u32;
        if let Some(pc) = pc {
            for o in pc.options.iter() { if let Some(n) = &o.option_name { opts.push(&n.as_str().into()); } }
            multi = pc.selectable_options_count.unwrap_or(1);
        }
        let secret = m.message_context_info.as_option().and_then(|c| c.message_secret.clone()).unwrap_or_default();
        pairs.push(("poll", obj(&[("options", opts.into()), ("multi", multi.into()), ("secret", Uint8Array::from(&secret[..]).into())])));
    }
    Some(obj(&pairs))
}

fn handle_protocol(chat: &str, m: &wa::Message, ts: i64) -> bool {
    let base = m.get_base_message();
    let Some(pm) = base.protocol_message.as_option() else { return false };
    let id = pm.key.as_option().and_then(|k| k.id.clone()).unwrap_or_default();
    let t = pm.r#type.map(|x| x as i32).unwrap_or(-1);
    if t == 0 {
        emit("onDeleted", obj(&[("jid", chat.into()), ("id", id.into()), ("everyone", true.into())]));
        return true;
    }
    if t == 14
        && let Some(e) = pm.edited_message.as_option()
        && let Some(p) = parse_content(e)
    {
        emit("onEdited", obj(&[("jid", chat.into()), ("id", id.into()), ("text", p.text.into()), ("time", (ts as f64).into())]));
        return true;
    }
    true // other protocol messages are internal: never show them
}

fn status_to_ack(s: Option<i32>) -> u32 {
    match s.unwrap_or(0) { 2 => 1, 3 => 2, 4 | 5 => 3, _ => 0 }
}

fn on_history(hs: &wa::HistorySync) {
    let chats = Array::new();
    let msgs = Array::new();
    for c in hs.conversations.iter() {
        let jid = c.new_jid.clone().unwrap_or_else(|| c.id.clone());
        if jid.ends_with("@broadcast") || jid.ends_with("@newsletter") {
            continue;
        }
        let is_group = jid.ends_with("@g.us");
        let mut last = String::new();
        let mut last_t: i64 = 0;
        for hm in c.messages.iter().take(60) {
            let Some(w) = hm.message.as_option() else { continue };
            let Some(m) = w.message.as_option() else { continue };
            let key = w.key.as_option();
            let id = key.and_then(|k| k.id.clone()).unwrap_or_default();
            let from_me = key.and_then(|k| k.from_me).unwrap_or(false);
            let sender = w.participant.clone().or_else(|| key.and_then(|k| k.participant.clone())).unwrap_or_default();
            let ts = w.message_timestamp.unwrap_or(0) as i64;
            let author_name = w.push_name.clone().unwrap_or_else(|| short(&sender));
            if let Some(js) = msg_js(&jid, &id, from_me, &author_name, &sender, ts, status_to_ack(w.status.map(|s| s as i32)), m, is_group) {
                if ts >= last_t {
                    if let Some(p) = parse_content(m) {
                        last = if p.text.is_empty() { format!("[{}]", p.kind) } else { p.text };
                    }
                    last_t = ts;
                }
                msgs.push(&js);
            }
        }
        if last_t == 0 {
            last_t = c.conversation_timestamp.or(c.last_msg_timestamp).unwrap_or(0) as i64;
        }
        chats.push(&obj(&[
            ("jid", jid.as_str().into()),
            ("name", c.name.clone().unwrap_or_default().into()),
            ("unread", c.unread_count.unwrap_or(0).into()),
            ("time", (last_t as f64).into()),
            ("last", last.chars().take(80).collect::<String>().into()),
        ]));
    }
    let names = Array::new();
    for p in hs.pushnames.iter() {
        if let (Some(id), Some(n)) = (&p.id, &p.pushname) {
            names.push(&obj(&[("jid", id.as_str().into()), ("name", n.as_str().into())]));
        }
    }
    let aliases = Array::new();
    for m in hs.phone_number_to_lid_mappings.iter() {
        if let (Some(pn), Some(lid)) = (&m.pn_jid, &m.lid_jid) {
            aliases.push(&obj(&[("pn", pn.as_str().into()), ("lid", lid.as_str().into())]));
        }
    }
    let saved = Array::new();
    for ic in hs.inline_contacts.iter() {
        let name = ic.full_name.clone().or_else(|| ic.first_name.clone()).or_else(|| ic.username.clone());
        if let (Some(pn), Some(lid)) = (&ic.pn_jid, &ic.lid_jid) {
            aliases.push(&obj(&[("pn", pn.as_str().into()), ("lid", lid.as_str().into())]));
        }
        if let Some(n) = name {
            for j in [&ic.pn_jid, &ic.lid_jid].into_iter().flatten() {
                saved.push(&obj(&[("jid", j.as_str().into()), ("name", n.as_str().into())]));
            }
        }
    }
    emit("onHistory", obj(&[("chats", chats.into()), ("msgs", msgs.into()), ("names", names.into()), ("saved", saved.into()),
        ("aliases", aliases.into()), ("progress", hs.progress.unwrap_or(0).into())]));
}

fn on_event(ev: &Event) {
    match ev {
        Event::HistorySync(h) => {
            if let Some(hs) = h.get() {
                on_history(hs);
            }
            emit("onDirty", JsValue::UNDEFINED);
        }
        Event::Receipt(r) => {
            let ack: u32 = match format!("{:?}", r.r#type).as_str() {
                "Delivered" => 2,
                "Read" | "ReadSelf" | "Played" | "PlayedSelf" => 3,
                _ => return,
            };
            let chat = r.source.chat.to_string();
            for id in r.message_ids.iter() {
                emit("onAck", obj(&[("jid", chat.as_str().into()), ("id", id.as_str().into()), ("ack", ack.into())]));
            }
        }
        Event::IncomingCall(c) => {
            let id = c.action.call_id().to_string();
            let dbg = format!("{:?}", c.action);
            if !dbg.starts_with("Offer") {
                emit("onCallEnd", obj(&[("id", id.as_str().into())]));
                return;
            }
            let from = c.from.to_string();
            let name = c.notify.clone().unwrap_or_else(|| format!("+{}", short(&from)));
            CALLS.with(|m| m.borrow_mut().insert(id.clone(), (**c).clone()));
            emit("onCall", obj(&[("id", id.into()), ("from", from.into()), ("name", name.into()), ("video", dbg.contains("is_video: true").into()), ("group", false.into())]));
        }
        Event::ChatPresence(p) => {
            let st = format!("{:?}", p.state);
            let what = if st == "Typing" { "typing" } else if st == "RecordingAudio" { "recording" } else { "" };
            emit("onPresence", obj(&[("jid", p.source.chat.to_string().into()), ("who", p.source.sender.to_string().into()), ("state", what.into())]));
        }
        Event::Presence(p) => {
            let online = format!("{:?}", p.status) == "Available";
            emit("onPresence", obj(&[("jid", p.from.to_string().into()), ("online", online.into()),
                ("lastSeen", p.last_seen.map(|t| t.timestamp() as f64).unwrap_or(0.0).into())]));
        }
        Event::CallEndedElsewhere(_) | Event::MissedCall(_) => emit("onCallEnd", obj(&[("id", "".into())])),
        Event::ContactUpdate(c) => {
            let a = &c.action;
            let mut ids = vec![c.jid.to_string()];
            ids.extend(a.lid_jid.clone());
            ids.extend(a.pn_jid.clone());
            if let Some(n) = a.full_name.clone().or_else(|| a.first_name.clone()).or_else(|| a.username.clone()) {
                for j in ids.iter() {
                    emit("onName", obj(&[("jid", j.as_str().into()), ("name", n.as_str().into()), ("saved", true.into())]));
                }
            }
            let (mut lid, mut pn) = (a.lid_jid.clone(), a.pn_jid.clone());
            let me = c.jid.to_string();
            if me.ends_with("@lid") { lid = lid.or(Some(me)); } else if me.ends_with("@s.whatsapp.net") { pn = pn.or(Some(me)); }
            if let (Some(l), Some(p)) = (lid, pn) {
                emit("onAlias", obj(&[("lid", l.into()), ("pn", p.into())]));
            }
        }
        _ => {}
    }
}

// ---------------- exports ----------------
#[wasm_bindgen]
pub async fn connect(callbacks: JsValue) -> Result<(), JsValue> {
    CALLBACKS.with(|c| *c.borrow_mut() = Some(callbacks));
    emit("onStatus", "starting engine".into());

    let store: Arc<dyn wacore::store::traits::Backend> = STORE.with(|s| s.clone());
    let bot = Bot::builder()
        .with_backend_arc(store)
        .with_transport_factory(JsTransportFactory)
        .with_http_client(JsHttp)
        .with_runtime(JsRuntime)
        .with_device_props(
            wacore::store::DevicePropsOverride::new()
                .with_os("Windows")
                .with_platform_type(wa::device_props::PlatformType::CHROME),
        )
        .on_qr_code(|code, _t| {
            emit("onQr", code.into());
            async {}
        })
        .on_connected(|_c| {
            emit("onPaired", JsValue::UNDEFINED);
            emit("onDirty", JsValue::UNDEFINED);
            async {}
        })
        .on_logged_out(|_i| {
            emit("onLoggedOut", JsValue::UNDEFINED);
            async {}
        })
        .on_event(|ev, _c| {
            on_event(&ev);
            async {}
        })
        .on_message(|ctx| {
            let src = &ctx.info.source;
            let chat = src.chat.to_string();
            let ts = ctx.info.timestamp.timestamp();
            if !handle_protocol(&chat, &ctx.message, ts) {
                let name = ctx.info.push_name.to_string();
                let sender = src.sender.to_string();
                if let Some(alt) = &src.sender_alt {
                    let (a, b) = (sender.clone(), alt.to_non_ad().to_string());
                    let (lid, pn) = if a.contains("@lid") { (a, b) } else { (b, a) };
                    emit("onAlias", obj(&[("lid", bare(&lid).into()), ("pn", bare(&pn).into())]));
                }
                if !src.is_from_me && !name.is_empty() {
                    emit("onName", obj(&[("jid", sender.as_str().into()), ("name", name.as_str().into())]));
                }
                let author = if name.is_empty() { short(&sender) } else { name };
                if let Some(m) = msg_js(&chat, ctx.info.id.as_str(), src.is_from_me, &author, &sender, ts, if src.is_from_me { 1 } else { 0 }, &ctx.message, src.is_group) {
                    emit("onMessage", m);
                }
            }
            emit("onDirty", JsValue::UNDEFINED);
            async {}
        })
        .build()
        .await
        .map_err(|e| err(format!("build failed: {e}")))?;

    CLIENT.with(|c| *c.borrow_mut() = Some(bot.client()));
    spawn_local(async move {
        let r = bot.run().await;
        emit("onStatus", format!("stopped: {r:?}").into());
    });
    Ok(())
}

fn client() -> Result<Arc<Client>, JsValue> {
    CLIENT.with(|c| c.borrow().clone()).ok_or_else(|| JsValue::from_str("not connected yet"))
}
fn jid(s: &str) -> Result<Jid, JsValue> {
    let s = if s.contains('@') { s.to_string() } else { format!("{}@s.whatsapp.net", s.chars().filter(|c| c.is_ascii_digit()).collect::<String>()) };
    s.parse().map_err(|e| err(format!("bad jid {s}: {e:?}")))
}
fn sent_js(chat: &str, id: &str, m: &wa::Message) -> JsValue {
    let now = (js_sys::Date::now() / 1000.0) as i64;
    msg_js(chat, id, true, "", "", now, 1, m, false).unwrap_or(JsValue::NULL)
}

/// Send text, optionally as a reply: quote = { id, fromMe, sender (jid), text }.
#[wasm_bindgen(js_name = sendText)]
pub async fn send_text(chat: String, text: String, quote: JsValue) -> Result<JsValue, JsValue> {
    let c = client()?;
    let to = jid(&chat)?;
    let mentions: Vec<String> = if to.is_group() {
        text.split(|c: char| c.is_whitespace()).filter_map(|w| w.strip_prefix('@')).map(|w| w.trim_end_matches(|c: char| !c.is_ascii_digit()))
            .filter(|d| d.len() >= 6 && d.chars().all(|c| c.is_ascii_digit())).map(|d| format!("{d}@s.whatsapp.net")).collect()
    } else { Vec::new() };
    let mut msg = if quote.is_object() {
        let g = |k: &str| Reflect::get(&quote, &k.into()).ok();
        let mut ctx = wa::ContextInfo::default();
        ctx.stanza_id = g("id").and_then(|v| v.as_string());
        let sender = g("sender").and_then(|v| v.as_string()).unwrap_or_default();
        if !sender.is_empty() {
            ctx.participant = Some(sender);
        } else if !g("fromMe").and_then(|v| v.as_bool()).unwrap_or(false) {
            ctx.participant = Some(to.to_string());
        }
        let mut qm = wa::Message::default();
        qm.conversation = g("text").and_then(|v| v.as_string());
        ctx.quoted_message = buffa::MessageField::some(qm);
        wa::Message::text_with_context(text, ctx)
    } else {
        wa::Message::text(text)
    };
    if !mentions.is_empty() {
        let mut ctx = msg.context_info().cloned().unwrap_or_default();
        ctx.mentioned_jid = mentions;
        if msg.conversation.is_some() {
            msg = wa::Message::text_with_context(msg.conversation.take().unwrap_or_default(), ctx);
        } else {
            msg.set_context_info(ctx);
        }
    }
    let r = c.send_message(to.clone(), msg.clone()).await.map_err(err)?;
    Ok(sent_js(&to.to_string(), r.message_id.as_str(), &msg))
}

/// Send media. kind: "image" | "video" | "audio" | "ptt" | "document".
#[wasm_bindgen(js_name = sendMedia)]
#[allow(clippy::too_many_arguments)]
pub async fn send_media(chat: String, kind: String, data: Vec<u8>, mime: String, file: String, caption: String, secs: u32, thumb: Vec<u8>, width: u32, height: u32) -> Result<JsValue, JsValue> {
    let thumb = if thumb.is_empty() { None } else { Some(thumb) };
    let (w, h) = if width > 0 && height > 0 { (Some(width), Some(height)) } else { (None, None) };
    let c = client()?;
    let to = jid(&chat)?;
    let once = kind.ends_with("-once");
    let kind = kind.trim_end_matches("-once").to_string();
    let mt = match kind.as_str() {
        "sticker" => MediaType::Sticker,
        "image" => MediaType::Image,
        "video" => MediaType::Video,
        "audio" | "ptt" => MediaType::Audio,
        _ => MediaType::Document,
    };
    let len = data.len() as u64;
    let up = c.upload(data, mt, UploadOptions::default()).await.map_err(err)?;
    let cap = if caption.is_empty() { None } else { Some(caption) };
    let mut m = wa::Message::default();
    match kind.as_str() {
        "image" => {
            let mut x = wa::message::ImageMessage::default();
            x.url = Some(up.url); x.direct_path = Some(up.direct_path); x.media_key = Some(up.media_key.to_vec());
            x.file_enc_sha256 = Some(up.file_enc_sha256.to_vec()); x.file_sha256 = Some(up.file_sha256.to_vec());
            x.file_length = Some(len); x.mimetype = Some(mime); x.caption = cap; x.media_key_timestamp = Some(up.media_key_timestamp);
            x.jpeg_thumbnail = thumb; x.width = w; x.height = h; if once { x.view_once = Some(true); }
            m.image_message = buffa::MessageField::some(x);
        }
        "video" => {
            let mut x = wa::message::VideoMessage::default();
            x.url = Some(up.url); x.direct_path = Some(up.direct_path); x.media_key = Some(up.media_key.to_vec());
            x.file_enc_sha256 = Some(up.file_enc_sha256.to_vec()); x.file_sha256 = Some(up.file_sha256.to_vec());
            x.file_length = Some(len); x.mimetype = Some(mime); x.caption = cap; x.seconds = Some(secs); x.media_key_timestamp = Some(up.media_key_timestamp);
            x.streaming_sidecar = up.streaming_sidecar;
            x.jpeg_thumbnail = thumb; x.width = w; x.height = h; if once { x.view_once = Some(true); }
            m.video_message = buffa::MessageField::some(x);
        }
        "sticker" => {
            let mut x = wa::message::StickerMessage::default();
            x.url = Some(up.url); x.direct_path = Some(up.direct_path); x.media_key = Some(up.media_key.to_vec());
            x.file_enc_sha256 = Some(up.file_enc_sha256.to_vec()); x.file_sha256 = Some(up.file_sha256.to_vec());
            x.file_length = Some(len); x.mimetype = Some(mime); x.media_key_timestamp = Some(up.media_key_timestamp);
            x.width = w; x.height = h;
            m.sticker_message = buffa::MessageField::some(x);
        }
        "audio" | "ptt" => {
            let mut x = wa::message::AudioMessage::default();
            x.url = Some(up.url); x.direct_path = Some(up.direct_path); x.media_key = Some(up.media_key.to_vec());
            x.file_enc_sha256 = Some(up.file_enc_sha256.to_vec()); x.file_sha256 = Some(up.file_sha256.to_vec());
            x.file_length = Some(len); x.mimetype = Some(mime); x.seconds = Some(secs); x.ptt = Some(kind == "ptt"); x.media_key_timestamp = Some(up.media_key_timestamp);
            x.streaming_sidecar = up.streaming_sidecar;
            m.audio_message = buffa::MessageField::some(x);
        }
        _ => {
            let mut x = wa::message::DocumentMessage::default();
            x.url = Some(up.url); x.direct_path = Some(up.direct_path); x.media_key = Some(up.media_key.to_vec());
            x.file_enc_sha256 = Some(up.file_enc_sha256.to_vec()); x.file_sha256 = Some(up.file_sha256.to_vec());
            x.file_length = Some(len); x.mimetype = Some(mime); x.file_name = Some(file.clone()); x.title = Some(file); x.caption = cap; x.media_key_timestamp = Some(up.media_key_timestamp);
            x.jpeg_thumbnail = thumb;
            m.document_message = buffa::MessageField::some(x);
        }
    }
    if once {
        let mut wrap = wa::Message::default();
        let mut fut = wa::message::FutureProofMessage::default();
        fut.message = buffa::MessageField::some(m);
        wrap.view_once_message_v2 = buffa::MessageField::some(fut);
        m = wrap;
    }
    let r = c.send_message(to.clone(), m.clone()).await.map_err(err)?;
    Ok(sent_js(&to.to_string(), r.message_id.as_str(), &m))
}

/// Download the media of a stored message (proto = the bytes saved with it). Returns { mime, data, file }.
#[wasm_bindgen(js_name = downloadMedia)]
pub async fn download_media(proto: Vec<u8>) -> Result<JsValue, JsValue> {
    let c = client()?;
    let m = wa::Message::decode_from_slice(&proto).map_err(|e| err(format!("bad media record: {e:?}")))?;
    let lim = DownloadLimits::default();
    let (bytes, mime, file) = if let Some(x) = m.image_message.as_option() {
        (c.download(x, lim).await, x.mimetype.clone(), String::new())
    } else if let Some(x) = m.video_message.as_option() {
        (c.download(x, lim).await, x.mimetype.clone(), String::new())
    } else if let Some(x) = m.audio_message.as_option() {
        (c.download(x, lim).await, x.mimetype.clone(), String::new())
    } else if let Some(x) = m.document_message.as_option() {
        (c.download(x, lim).await, x.mimetype.clone(), x.file_name.clone().unwrap_or_default())
    } else if let Some(x) = m.sticker_message.as_option() {
        (c.download(x, lim).await, x.mimetype.clone(), String::new())
    } else {
        return Err(err("no media in this message"));
    };
    let bytes = bytes.map_err(|e| err(format!("download failed: {e}")))?;
    Ok(obj(&[
        ("mime", mime.unwrap_or_else(|| "application/octet-stream".into()).into()),
        ("data", Uint8Array::from(&bytes[..]).into()),
        ("file", file.into()),
    ]))
}

fn opt_jid(s: &str) -> Option<Jid> {
    if s.contains('@') { s.parse().ok() } else { None }
}
fn mid(id: &str) -> Result<MessageId, JsValue> {
    MessageId::new(id).map_err(|e| err(format!("{e:?}")))
}

#[wasm_bindgen]
pub async fn react(chat: String, id: String, from_me: bool, sender: String, emoji: String) -> Result<(), JsValue> {
    let c = client()?;
    let ch = jid(&chat)?;
    let s = opt_jid(&sender);
    let r = MessageRef::new(&ch, mid(&id)?, s.as_ref(), from_me).map_err(|e| err(format!("{e:?}")))?;
    c.send_reaction(&r, &emoji).await.map_err(err)?;
    Ok(())
}

#[wasm_bindgen(js_name = deleteMessage)]
pub async fn delete_message(chat: String, id: String, from_me: bool, sender: String, everyone: bool, ts: f64) -> Result<(), JsValue> {
    let c = client()?;
    let ch = jid(&chat)?;
    let s = opt_jid(&sender);
    let r = MessageRef::new(&ch, mid(&id)?, s.as_ref(), from_me).map_err(|e| err(format!("{e:?}")))?;
    if everyone {
        c.revoke_message(&r).await.map_err(err)?;
    } else {
        c.chat_actions().delete_message_for_me(&r, true, Some(ts as i64)).await.map_err(err)?;
    }
    Ok(())
}

#[wasm_bindgen(js_name = markRead)]
pub async fn mark_read(chat: String, sender: String, ids: Vec<String>) -> Result<(), JsValue> {
    let c = client()?;
    let ch = jid(&chat)?;
    let s = opt_jid(&sender);
    let refs: Vec<&str> = ids.iter().map(|x| x.as_str()).collect();
    c.mark_as_read(&ch, s.as_ref(), &refs).await.map_err(err)
}

#[wasm_bindgen]
pub async fn typing(chat: String, stop: bool) -> Result<(), JsValue> {
    let c = client()?;
    let ch = jid(&chat)?;
    if stop { c.chatstate().send_paused(&ch).await.map_err(err) } else { c.chatstate().send_composing(&ch).await.map_err(err) }
}

#[wasm_bindgen(js_name = checkNumber)]
pub async fn check_number(number: String) -> Result<String, JsValue> {
    let c = client()?;
    let j = jid(&number)?;
    let r = c.contacts().is_on_whatsapp(&[j]).await.map_err(err)?;
    Ok(r.into_iter().find(|x| x.is_registered).map(|x| x.jid.to_string()).unwrap_or_default())
}

#[wasm_bindgen(js_name = rejectCall)]
pub async fn reject_call(id: String) -> Result<(), JsValue> {
    let c = client()?;
    let call = CALLS.with(|m| m.borrow_mut().remove(&id));
    if let Some(call) = call {
        c.voip().reject(&call).await.map_err(err)?;
    }
    Ok(())
}

/// For LID ids, the phone number the engine knows: [{lid, pn}].
#[wasm_bindgen(js_name = resolvePn)]
pub async fn resolve_pn(list: Vec<String>) -> Result<JsValue, JsValue> {
    let c = client()?;
    let out = Array::new();
    for s in list.iter() {
        let Ok(j) = jid(s) else { continue };
        if let Ok(Some(e)) = c.get_lid_pn_entry(&j).await {
            out.push(&obj(&[("lid", format!("{}@lid", e.lid).into()), ("pn", format!("{}@s.whatsapp.net", e.phone_number).into())]));
        }
    }
    Ok(out.into())
}

#[wasm_bindgen]
pub async fn logout() -> Result<(), JsValue> {
    let c = client()?;
    let _ = c.logout().await;
    CLIENT.with(|x| *x.borrow_mut() = None);
    Ok(())
}

// ---------------- persistent login: one snapshot of the in-memory store ----------------
#[wasm_bindgen]
pub async fn restore(bytes: Vec<u8>) -> Result<(), JsValue> {
    let st = STORE.with(|s| s.clone());
    st.import_snapshot(&bytes).await.map_err(err)
}

#[wasm_bindgen]
pub async fn snapshot() -> Result<Vec<u8>, JsValue> {
    let st = STORE.with(|s| s.clone());
    st.export_snapshot().await.map_err(err)
}

#[wasm_bindgen]
pub fn version() -> String {
    "WA Core 1.1 engine / whatsapp-rust 0.7".into()
}
