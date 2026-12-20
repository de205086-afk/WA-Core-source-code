//! Features added for WA Core: pinning, poll votes, disappearing messages, communities, video status.
use super::*;
use whatsapp_rust::features::{CreateCommunityOptions, StatusSendOptions};
use whatsapp_rust::{MessageSecret, PinDuration, PollRef};

fn msg_ref<'a>(ch: &'a Jid, id: &str, from_me: bool, sender: Option<&'a Jid>) -> Result<MessageRef<'a>, JsValue> {
    MessageRef::new(ch, mid(id)?, sender, from_me).map_err(|e| err(format!("{e:?}")))
}

/// Pin a message for everyone in the chat. days: 1, 7 or 30; 0 unpins.
#[wasm_bindgen(js_name = pinMessage)]
pub async fn pin_message(chat: String, id: String, from_me: bool, sender: String, days: u32) -> Result<(), JsValue> {
    let c = client()?;
    let ch = jid(&chat)?;
    let s = opt_jid(&sender);
    let r = msg_ref(&ch, &id, from_me, s.as_ref())?;
    if days == 0 {
        c.unpin_message(&r).await.map_err(err)?;
    } else {
        let d = match days { 1 => PinDuration::Hours24, 30 => PinDuration::Days30, _ => PinDuration::Days7 };
        c.pin_message(&r, d).await.map_err(err)?;
    }
    Ok(())
}

/// Vote in a poll. creator = who made the poll (jid), secret = the poll's message secret, choices = option names.
#[wasm_bindgen(js_name = votePoll)]
#[allow(clippy::too_many_arguments)]
pub async fn vote_poll(chat: String, id: String, from_me: bool, sender: String, creator: String, secret: Vec<u8>, choices: Vec<String>) -> Result<(), JsValue> {
    let c = client()?;
    let ch = jid(&chat)?;
    let s = opt_jid(&sender);
    let cr = if creator.is_empty() { c.pn().map(|j| j.to_non_ad()).ok_or_else(|| err("not logged in"))? } else { jid(&creator)? };
    let sec = MessageSecret::try_from(&secret[..]).map_err(|e| err(format!("{e:?}")))?;
    let r = msg_ref(&ch, &id, from_me, s.as_ref())?;
    let pr = PollRef::new(r, &cr, &sec).map_err(|e| err(format!("{e:?}")))?;
    c.polls().vote(&pr, &choices).await.map_err(err)?;
    Ok(())
}

/// Disappearing messages for one chat or group, in seconds (0 = off; 86400, 604800, 7776000).
#[wasm_bindgen(js_name = setDisappearing)]
pub async fn set_disappearing(chat: String, secs: u32) -> Result<(), JsValue> {
    let c = client()?;
    let ch = jid(&chat)?;
    if ch.is_group() {
        c.groups().set_ephemeral(ch, secs).await.map_err(err)?;
    } else {
        c.set_chat_disappearing_timer(ch, secs).await.map_err(err)?;
    }
    Ok(())
}

/// Default timer for new chats, in seconds (0 = off).
#[wasm_bindgen(js_name = setDefaultDisappearing)]
pub async fn set_default_disappearing(secs: u32) -> Result<(), JsValue> {
    client()?.set_default_disappearing_mode(secs).await.map_err(err)
}

/// Create a community. Returns its jid.
#[wasm_bindgen(js_name = communityCreate)]
pub async fn community_create(name: String) -> Result<String, JsValue> {
    let c = client()?;
    let o = CreateCommunityOptions::new(name).map_err(err)?;
    let r = c.community().create(o).await.map_err(err)?;
    Ok(format!("{:?}", r).split('"').nth(1).unwrap_or("").to_string())
}

/// Create a group inside a community. Returns the new group's jid.
#[wasm_bindgen(js_name = communityAddGroup)]
pub async fn community_add_group(parent: String, name: String, participants: Vec<String>) -> Result<String, JsValue> {
    let c = client()?;
    let p = jid(&parent)?;
    let list: Vec<Jid> = participants.iter().map(|s| jid(s)).collect::<Result<_, _>>()?;
    let r = c.community().create_subgroup(name, &list, p).await.map_err(err)?;
    Ok(format!("{:?}", r).split('"').nth(1).unwrap_or("").to_string())
}

/// Post a video status to `audience`.
#[wasm_bindgen(js_name = statusVideo)]
pub async fn status_video(data: Vec<u8>, thumb: Vec<u8>, secs: u32, caption: String, audience: Vec<String>) -> Result<(), JsValue> {
    let c = client()?;
    let to: Vec<Jid> = audience.iter().map(|s| jid(s)).collect::<Result<_, _>>()?;
    let up = c.upload(data, MediaType::Video, UploadOptions::default()).await.map_err(err)?;
    let cap = if caption.is_empty() { None } else { Some(caption.as_str()) };
    c.status().send_video(up, thumb, secs, cap, &to, StatusSendOptions::default()).await.map_err(err)?;
    Ok(())
}

/// Self-test of the handshake crypto: same inputs always give the same output, so the
/// WebAssembly build and the asm.js build can be compared line by line.
#[wasm_bindgen::prelude::wasm_bindgen(js_name = selfTest)]
pub fn self_test() -> String {
    use sha2::Digest;
    use wacore::libsignal::core::PrivateKey;
    let hex = |b: &[u8]| b.iter().map(|x| format!("{:02x}", x)).collect::<String>();
    let mut out = Vec::new();
    let data: Vec<u8> = (0..1000u32).map(|i| (i * 31 + 7) as u8).collect();
    out.push(format!("sha256 {}", hex(&sha2::Sha256::digest(&data))));
    let hk = hkdf::Hkdf::<sha2::Sha256>::new(Some(b"salt"), &data[..64]);
    let mut okm = [0u8; 64]; let _ = hk.expand(b"info", &mut okm);
    out.push(format!("hkdf {}", hex(&okm)));
    let key: [u8; 32] = okm[..32].try_into().unwrap();
    match wacore::noise::NoiseCipher::new(&key).and_then(|c| c.encrypt_with_counter(3, &data[..100])) {
        Ok(ct) => out.push(format!("aesgcm {}", hex(&ct))),
        Err(e) => out.push(format!("aesgcm err {e}")),
    }
    let a = PrivateKey::deserialize(&[7u8; 32]).unwrap();
    let b = PrivateKey::deserialize(&[9u8; 32]).unwrap();
    let pa = a.public_key().unwrap(); let pb = b.public_key().unwrap();
    out.push(format!("pubA {}", hex(&pa.serialize())));
    out.push(format!("x25519 {}", hex(&a.calculate_agreement(&pb).unwrap())));
    let mut rng = <rand::rngs::StdRng as rand::SeedableRng>::seed_from_u64(1);
    let sig = a.calculate_signature(&data[..200], &mut rng).unwrap();
    out.push(format!("sign {}", hex(&sig)));
    out.push(format!("verify {} {}", pa.verify_signature(&data[..200], &sig), pa.verify_signature(&data[..199], &sig)));
    out.join("\n")
}

/// Which options a poll vote picked. Returns the option names (empty if it could not be opened).
#[wasm_bindgen(js_name = pollVoteOptions)]
#[allow(clippy::too_many_arguments)]
pub async fn poll_vote_options(secret: Vec<u8>, poll_id: String, creator: String, voter: String, enc_payload: Vec<u8>, enc_iv: Vec<u8>, options: Vec<String>) -> Result<Vec<String>, JsValue> {
    let c = client()?;
    let cr = if creator.is_empty() { c.pn().map(|j| j.to_non_ad()).ok_or_else(|| err("not logged in"))? } else { jid(&creator)? };
    let vo = if voter.is_empty() { c.pn().map(|j| j.to_non_ad()).ok_or_else(|| err("not logged in"))? } else { jid(&voter)? };
    let ct = whatsapp_rust::PollVoteCiphertext { enc_payload: &enc_payload, enc_iv: &enc_iv };
    let hashes = c.polls().decrypt_vote_raw(ct, &secret, &poll_id, &cr, &vo).await.map_err(err)?;
    Ok(options.into_iter().filter(|o| { let h = wacore::poll::compute_option_hash(o); hashes.iter().any(|x| x[..] == h[..]) }).collect())
}

/// Create an event in a chat. start/end are unix seconds (end 0 = none). Returns {id, secret}.
#[wasm_bindgen(js_name = createEvent)]
pub async fn create_event(chat: String, name: String, description: String, start: f64, end: f64, location: String) -> Result<JsValue, JsValue> {
    use whatsapp_rust::features::EventCreationParams;
    let c = client()?;
    let ch = jid(&chat)?;
    let loc = if location.is_empty() { None } else { let mut l = wa::message::LocationMessage::default(); l.name = Some(location); Some(l) };
    let params = EventCreationParams::builder().name(name)
        .maybe_description(if description.is_empty() { None } else { Some(description) })
        .maybe_start_time(if start > 0.0 { Some(start as i64) } else { None })
        .maybe_end_time(if end > 0.0 { Some(end as i64) } else { None })
        .maybe_location(loc).build();
    let r = c.events().create(ch, params).await.map_err(err)?;
    Ok(obj(&[("id", r.send_result().message_id.as_str().into()), ("secret", Uint8Array::from(r.secret().as_bytes().as_slice()).into())]))
}

/// RSVP to an event: response 1 = going, 2 = not going, 3 = maybe.
#[wasm_bindgen(js_name = respondEvent)]
pub async fn respond_event(chat: String, id: String, creator: String, secret: Vec<u8>, response: u32) -> Result<(), JsValue> {
    use whatsapp_rust::features::EventResponseType;
    let c = client()?;
    let cr = if creator.is_empty() { c.pn().map(|j| j.to_non_ad()).ok_or_else(|| err("not logged in"))? } else { jid(&creator)? };
    let r = match response { 2 => EventResponseType::NOT_GOING, 3 => EventResponseType::MAYBE, _ => EventResponseType::GOING };
    c.events().respond_raw(jid(&chat)?, &id, &cr, &secret, r, None).await.map_err(err)?;
    Ok(())
}

/// Open someone's RSVP: returns 1 going, 2 not going, 3 maybe, 0 if it could not be opened.
#[wasm_bindgen(js_name = eventResponse)]
pub fn event_response(secret: Vec<u8>, event_id: String, creator: String, responder: String, enc_payload: Vec<u8>, enc_iv: Vec<u8>) -> u32 {
    let own = client().ok().and_then(|c| c.pn()).map(|j| j.to_non_ad().to_string()).unwrap_or_default();
    let strip = |s: &str| if s.is_empty() { own.clone() } else { jid(s).map(|j| j.to_non_ad().to_string()).unwrap_or_else(|_| s.to_string()) };
    match wacore::event::decrypt_event_response_with_secret(&enc_payload, &enc_iv, &secret, &event_id, &strip(&creator), &strip(&responder)) {
        Ok(m) => m.response.map(|r| r as u32).unwrap_or(0),
        Err(_) => 0,
    }
}

/// Decode a WebP sticker into small RGBA frames (KaiOS 2.5 cannot show WebP).
/// The longest side is scaled to at most `max` pixels; animated stickers keep at most 24 frames.
/// Returns {w, h, frames: [{rgba, delay}]} or null.
#[wasm_bindgen(js_name = decodeWebp)]
pub fn decode_webp(data: Vec<u8>, max: u32) -> JsValue {
    use image_webp::WebPDecoder;
    let Ok(mut d) = WebPDecoder::new(std::io::Cursor::new(&data[..])) else { return JsValue::NULL };
    let (w, h) = d.dimensions();
    if w == 0 || h == 0 || w > 2048 || h > 2048 { return JsValue::NULL; }
    let alpha = d.has_alpha();
    let bpp = if alpha { 4 } else { 3 };
    let max = max.clamp(16, 512);
    let scale = (max as f32 / w.max(h) as f32).min(1.0);
    let (ow, oh) = (((w as f32 * scale).round() as u32).max(1), ((h as f32 * scale).round() as u32).max(1));
    let shrink = |src: &[u8]| -> Vec<u8> {
        let mut out = vec![0u8; (ow * oh * 4) as usize];
        for y in 0..oh {
            for x in 0..ow {
                // box filter over the source pixels this output pixel covers
                let (x0, x1) = (x * w / ow, ((x + 1) * w / ow).max(x * w / ow + 1));
                let (y0, y1) = (y * h / oh, ((y + 1) * h / oh).max(y * h / oh + 1));
                let mut acc = [0u32; 4]; let mut n = 0u32;
                for sy in y0..y1.min(h) { for sx in x0..x1.min(w) {
                    let i = ((sy * w + sx) * bpp) as usize;
                    acc[0] += src[i] as u32; acc[1] += src[i + 1] as u32; acc[2] += src[i + 2] as u32;
                    acc[3] += if alpha { src[i + 3] as u32 } else { 255 }; n += 1;
                } }
                let o = ((y * ow + x) * 4) as usize;
                for k in 0..4 { out[o + k] = (acc[k] / n.max(1)) as u8; }
            }
        }
        out
    };
    let frames = Array::new();
    let Some(size) = d.output_buffer_size() else { return JsValue::NULL };
    let mut buf = vec![0u8; size];
    if d.is_animated() {
        let total = d.num_frames().max(1);
        let step = total.div_ceil(24);
        let mut delay_acc = 0u32;
        for i in 0..total {
            let Ok(delay) = d.read_frame(&mut buf) else { break };
            delay_acc += delay;
            if i % step == 0 {
                frames.push(&obj(&[("rgba", Uint8Array::from(&shrink(&buf)[..]).into()), ("delay", (delay_acc.max(40)).into())]));
                delay_acc = 0;
            }
        }
    } else {
        if d.read_image(&mut buf).is_err() { return JsValue::NULL; }
        frames.push(&obj(&[("rgba", Uint8Array::from(&shrink(&buf)[..]).into()), ("delay", 0u32.into())]));
    }
    obj(&[("w", ow.into()), ("h", oh.into()), ("frames", frames.into())])
}

/// A WhatsApp Business profile: {description, category, address, email, websites, hours} or null.
#[wasm_bindgen(js_name = businessProfile)]
pub async fn business_profile(who: String) -> Result<JsValue, JsValue> {
    let c = client()?;
    let Some(p) = c.get_business_profile(&jid(&who)?).await.map_err(err)? else { return Ok(JsValue::NULL) };
    let cats = p.categories.iter().map(|x| x.name.clone()).filter(|s| !s.is_empty()).collect::<Vec<_>>().join(", ");
    let sites = Array::new(); for w in &p.website { sites.push(&w.as_str().into()); }
    let hm = |m: u32| format!("{:02}:{:02}", m / 60, m % 60);
    let hours = p.business_hours.business_config.as_ref().map(|v| v.iter().map(|h| {
        let day = format!("{:?}", h.day_of_week); let day = &day[..day.len().min(3)];
        let mode = format!("{:?}", h.mode);
        match (h.open_time, h.close_time) { (Some(o), Some(c)) => format!("{day} {}-{}", hm(o), hm(c)), _ => format!("{day} {}", mode.to_lowercase().replace('_', " ")) }
    }).collect::<Vec<_>>().join("\n")).unwrap_or_default();
    Ok(obj(&[("description", p.description.as_str().into()), ("category", cats.into()), ("address", p.address.unwrap_or_default().into()),
        ("email", p.email.unwrap_or_default().into()), ("websites", sites.into()), ("hours", hours.into())]))
}

/// The groups of a community: [{jid, name, members, general, hidden}].
#[wasm_bindgen(js_name = communityGroups)]
pub async fn community_groups(community: String) -> Result<JsValue, JsValue> {
    let c = client()?;
    let list = c.community().get_subgroups(&jid(&community)?).await.map_err(err)?;
    let out = Array::new();
    for g in list {
        out.push(&obj(&[("jid", g.id.to_string().into()), ("name", g.subject.into()), ("members", (g.participant_count.unwrap_or(0) as f64).into()),
            ("general", (g.is_general_chat || g.is_default_sub_group).into()), ("hidden", g.is_hidden_group.into())]));
    }
    Ok(out.into())
}

/// Join one of a community's groups (you must be in the community). Returns the group jid.
#[wasm_bindgen(js_name = joinCommunityGroup)]
pub async fn join_community_group(community: String, group: String) -> Result<String, JsValue> {
    let c = client()?;
    let g = c.community().join_subgroup(jid(&community)?, jid(&group)?).await.map_err(err)?;
    Ok(g.id.to_string())
}

/// Link with a phone number instead of the QR code: returns the 8-character code to type on the main
/// phone (WhatsApp > Linked devices > Link a device > Link with phone number instead).
#[wasm_bindgen(js_name = pairPhone)]
pub async fn pair_phone(number: String) -> Result<String, JsValue> {
    let c = client()?;
    let digits: String = number.chars().filter(|c| c.is_ascii_digit()).collect::<String>().trim_start_matches('0').to_string();
    if digits.len() < 7 { return Err(err("enter the full number with country code")); }
    let mut o = whatsapp_rust::pair_code::PairCodeOptions::default();
    o.phone_number = digits; o.show_push_notification = true;
    c.pair_with_code(o).await.map_err(|e| err(format!("{e}")))
}
