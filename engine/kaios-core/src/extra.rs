//! The rest of the WhatsApp feature set for the phone UI: chats (pin/mute/archive/...), message edit/
//! forward/star, groups, contacts and profile, presence, status updates, location/contact cards, polls.
use super::*;
use whatsapp_rust::wacore_binary::JidExt;
use whatsapp_rust::features::{GroupCreateOptions, GroupParticipantOptions, GroupSubject, GroupDescription, PreviousDescription, ProfilePictureRequest, ProfilePictureTarget, ProfilePictureType, ProfilePictureLookup, TextStatusExpiry, StatusSendOptions};

fn jids(list: &[String]) -> Result<Vec<Jid>, JsValue> {
    list.iter().map(|s| jid(s)).collect()
}
fn arr<T>(items: impl IntoIterator<Item = T>, f: impl Fn(T) -> JsValue) -> JsValue {
    let a = Array::new();
    for x in items {
        a.push(&f(x));
    }
    a.into()
}

/// archive | unarchive | pin | unpin | mute | unmute | read | unread | delete | clear
#[wasm_bindgen(js_name = chatAction)]
pub async fn chat_action(chat: String, action: String) -> Result<(), JsValue> {
    let c = client()?;
    let j = jid(&chat)?;
    let a = c.chat_actions();
    match action.as_str() {
        "archive" => a.archive_chat(&j, None).await,
        "unarchive" => a.unarchive_chat(&j, None).await,
        "pin" => a.pin_chat(&j).await,
        "unpin" => a.unpin_chat(&j).await,
        "mute" => a.mute_chat(&j).await,
        "unmute" => a.unmute_chat(&j).await,
        "read" => a.mark_chat_as_read(&j, true, None).await,
        "unread" => a.mark_chat_as_read(&j, false, None).await,
        "delete" => a.delete_chat(&j, true, None).await,
        "clear" => a.clear_chat(&j, false, true, None).await,
        _ => return Err(err("unknown chat action")),
    }
    .map_err(err)
}

#[wasm_bindgen(js_name = starMessage)]
pub async fn star_message(chat: String, id: String, from_me: bool, sender: String, on: bool) -> Result<(), JsValue> {
    let c = client()?;
    let ch = jid(&chat)?;
    let s = opt_jid(&sender);
    let r = MessageRef::new(&ch, mid(&id)?, s.as_ref(), from_me).map_err(|e| err(format!("{e:?}")))?;
    if on { c.chat_actions().star_message(&r).await } else { c.chat_actions().unstar_message(&r).await }.map_err(err)
}

/// Edit one of your own text messages.
#[wasm_bindgen(js_name = editMessage)]
pub async fn edit_message(chat: String, id: String, text: String) -> Result<(), JsValue> {
    let c = client()?;
    let ch = jid(&chat)?;
    let r = MessageRef::new(&ch, mid(&id)?, None, true).map_err(|e| err(format!("{e:?}")))?;
    c.edit_message(whatsapp_rust::EditRequest::new(r, wa::Message::text(text))).await.map_err(err)?;
    Ok(())
}

/// Forward a stored message: proto = saved media record (empty for text), text = message text.
#[wasm_bindgen(js_name = forwardMessage)]
pub async fn forward_message(to: String, proto: Vec<u8>, text: String) -> Result<JsValue, JsValue> {
    let c = client()?;
    let t = jid(&to)?;
    let m = if proto.is_empty() {
        let mut ctx = wa::ContextInfo::default();
        ctx.is_forwarded = Some(true);
        ctx.forwarding_score = Some(1);
        wa::Message::text_with_context(text, ctx)
    } else {
        wa::Message::decode_from_slice(&proto).map_err(|e| err(format!("bad record: {e:?}")))?.prepare_for_forward()
    };
    let r = c.send_message(t.clone(), m.clone()).await.map_err(err)?;
    Ok(sent_js(&t.to_string(), r.message_id.as_str(), &m))
}

#[wasm_bindgen(js_name = sendLocation)]
pub async fn send_location(chat: String, lat: f64, lon: f64, name: String) -> Result<JsValue, JsValue> {
    let c = client()?;
    let t = jid(&chat)?;
    let mut l = wa::message::LocationMessage::default();
    l.degrees_latitude = Some(lat);
    l.degrees_longitude = Some(lon);
    if !name.is_empty() { l.name = Some(name); }
    let mut m = wa::Message::default();
    m.location_message = buffa::MessageField::some(l);
    let r = c.send_message(t.clone(), m.clone()).await.map_err(err)?;
    Ok(sent_js(&t.to_string(), r.message_id.as_str(), &m))
}

#[wasm_bindgen(js_name = sendContact)]
pub async fn send_contact(chat: String, name: String, phone: String) -> Result<JsValue, JsValue> {
    let c = client()?;
    let t = jid(&chat)?;
    let digits: String = phone.chars().filter(|x| x.is_ascii_digit()).collect();
    let vcard = format!("BEGIN:VCARD\nVERSION:3.0\nFN:{name}\nTEL;type=CELL;waid={digits}:+{digits}\nEND:VCARD");
    let mut cm = wa::message::ContactMessage::default();
    cm.display_name = Some(name);
    cm.vcard = Some(vcard);
    let mut m = wa::Message::default();
    m.contact_message = buffa::MessageField::some(cm);
    let r = c.send_message(t.clone(), m.clone()).await.map_err(err)?;
    Ok(sent_js(&t.to_string(), r.message_id.as_str(), &m))
}

#[wasm_bindgen(js_name = sendPoll)]
pub async fn send_poll(chat: String, question: String, options: Vec<String>, multi: bool) -> Result<JsValue, JsValue> {
    let c = client()?;
    let t = jid(&chat)?;
    let n = if multi { options.len() as u32 } else { 1 };
    let p = c.polls().create(t.clone(), &question, &options, n).await.map_err(err)?;
    let now = js_sys::Date::now() / 1000.0;
    Ok(obj(&[
        ("jid", t.to_string().into()),
        ("id", format!("{:?}", p).split('"').nth(1).unwrap_or("").into()),
        ("text", format!("Poll: {question}\n- {}", options.join("\n- ")).into()),
        ("type", "poll".into()),
        ("fromMe", true.into()),
        ("time", now.into()),
        ("ack", 1u32.into()),
    ]))
}

// ---------- groups ----------
#[wasm_bindgen(js_name = groupInfo)]
pub async fn group_info(group: String) -> Result<JsValue, JsValue> {
    let c = client()?;
    let g = jid(&group)?;
    let m = c.groups().fetch_metadata(&g).await.map_err(err)?;
    let me = c.pn().map(|j| j.user.clone()).unwrap_or_default();
    let mut i_am_admin = false;
    let parts = arr(m.participants.iter(), |p| {
        let role = format!("{:?}", p.participant_type).to_lowercase();
        let shown = p.phone_number.clone().unwrap_or_else(|| p.jid.clone());
        obj(&[("jid", p.jid.to_string().into()), ("phone", shown.to_string().into()), ("role", role.into())])
    });
    for p in m.participants.iter() {
        let pn = p.phone_number.as_ref().map(|j| j.user.clone()).unwrap_or_else(|| p.jid.user.clone());
        if pn == me && !format!("{:?}", p.participant_type).eq_ignore_ascii_case("member") {
            i_am_admin = true;
        }
    }
    Ok(obj(&[
        ("jid", m.id.to_string().into()),
        ("subject", m.subject.unwrap_or_default().into()),
        ("created", (m.creation_time.unwrap_or(0) as f64).into()),
        ("creator", m.creator.map(|j| j.to_string()).unwrap_or_default().into()),
        ("participants", parts),
        ("admin", i_am_admin.into()),
        ("community", m.is_parent_group.into()),
        ("parent", m.parent_group_jid.map(|j| j.to_string()).unwrap_or_default().into()),
        ("description", m.description.clone().unwrap_or_default().into()),
    ]))
}

#[wasm_bindgen(js_name = groupList)]
pub async fn group_list() -> Result<JsValue, JsValue> {
    let c = client()?;
    let l = c.groups().list_participating().await.map_err(err)?;
    Ok(arr(l.into_iter(), |g| obj(&[("jid", g.id.to_string().into()), ("name", g.subject.unwrap_or_default().into()), ("count", g.participant_count.unwrap_or(0).into())])))
}

#[wasm_bindgen(js_name = groupCreate)]
pub async fn group_create(subject: String, members: Vec<String>) -> Result<String, JsValue> {
    let c = client()?;
    let mut o = GroupCreateOptions::new(subject);
    o.participants = jids(&members)?.into_iter().map(GroupParticipantOptions::new).collect();
    let r = c.groups().create_group(o).await.map_err(err)?;
    Ok(r.metadata.id.to_string())
}

#[wasm_bindgen(js_name = groupSetSubject)]
pub async fn group_set_subject(group: String, subject: String) -> Result<(), JsValue> {
    let c = client()?;
    let s = GroupSubject::new(subject).map_err(err)?;
    c.groups().set_subject(jid(&group)?, s).await.map_err(err)
}

#[wasm_bindgen(js_name = groupSetDescription)]
pub async fn group_set_description(group: String, text: String) -> Result<(), JsValue> {
    let c = client()?;
    let d = if text.is_empty() { None } else { Some(GroupDescription::new(text).map_err(err)?) };
    c.groups().set_description(jid(&group)?, d, PreviousDescription::default()).await.map_err(err)
}

/// action: add | remove | promote | demote
#[wasm_bindgen(js_name = groupParticipants)]
pub async fn group_participants(group: String, action: String, members: Vec<String>) -> Result<JsValue, JsValue> {
    let c = client()?;
    let g = jid(&group)?;
    let list = jids(&members)?;
    let gr = c.groups();
    let r = match action.as_str() {
        "add" => gr.add_participants(g, &list).await,
        "remove" => gr.remove_participants(g, &list).await,
        "promote" => gr.promote_participants(g, &list).await,
        "demote" => gr.demote_participants(g, &list).await,
        _ => return Err(err("unknown action")),
    }
    .map_err(err)?;
    Ok(arr(r.into_iter(), |x| JsValue::from_str(&format!("{x:?}"))))
}

#[wasm_bindgen(js_name = groupLeave)]
pub async fn group_leave(group: String) -> Result<(), JsValue> {
    client()?.groups().leave(jid(&group)?).await.map_err(err)
}

#[wasm_bindgen(js_name = groupInvite)]
pub async fn group_invite(group: String, reset: bool) -> Result<String, JsValue> {
    client()?.groups().get_invite_link(jid(&group)?, reset).await.map_err(err)
}

#[wasm_bindgen(js_name = groupJoin)]
pub async fn group_join(link_or_code: String) -> Result<String, JsValue> {
    let code = link_or_code.trim().rsplit('/').next().unwrap_or("").to_string();
    let r = client()?.groups().join_with_invite_code(&code).await.map_err(err)?;
    Ok(format!("{r:?}"))
}

// ---------- contacts, profile, presence ----------
/// Profile picture bytes (JPEG) for a contact or group, or null.
#[wasm_bindgen(js_name = profilePicture)]
pub async fn profile_picture(who: String, full: bool) -> Result<JsValue, JsValue> {
    let c = client()?;
    let j = jid(&who)?;
    let target = if j.is_group() { ProfilePictureTarget::Group(&j) } else { ProfilePictureTarget::Contact(&j) };
    let kind = if full { ProfilePictureType::Full } else { ProfilePictureType::Preview };
    let r = c.pictures().lookup(ProfilePictureRequest::new(target, kind)).await.map_err(err)?;
    let ProfilePictureLookup::Found(p) = r else { return Ok(JsValue::NULL) };
    let resp = JsHttp.execute(HttpRequest::get(p.url)).await.map_err(err)?;
    if resp.status_code != 200 { return Ok(JsValue::NULL); }
    Ok(Uint8Array::from(&resp.body[..]).into())
}

#[wasm_bindgen(js_name = userInfo)]
pub async fn user_info(who: String) -> Result<JsValue, JsValue> {
    let c = client()?;
    let j = jid(&who)?;
    let m = c.contacts().get_user_info(std::slice::from_ref(&j)).await.map_err(err)?;
    let blocked = c.blocking().is_blocked(&j).await.unwrap_or(false);
    let u = m.into_values().next();
    Ok(obj(&[
        ("jid", j.to_string().into()),
        ("about", u.as_ref().and_then(|x| x.status.clone()).unwrap_or_default().into()),
        ("business", u.as_ref().map(|x| x.is_business).unwrap_or(false).into()),
        ("phone", u.as_ref().and_then(|x| x.pn_jid.clone()).map(|x| x.to_string()).unwrap_or_default().into()),
        ("blocked", blocked.into()),
    ]))
}

#[wasm_bindgen(js_name = setBlocked)]
pub async fn set_blocked(who: String, block: bool) -> Result<(), JsValue> {
    let c = client()?;
    let j = jid(&who)?;
    if block { c.blocking().block(&j).await } else { c.blocking().unblock(&j).await }.map_err(err)
}

#[wasm_bindgen(js_name = blockList)]
pub async fn block_list() -> Result<JsValue, JsValue> {
    let l = client()?.blocking().get_blocklist().await.map_err(err)?;
    Ok(arr(l.into_iter(), |e| JsValue::from_str(&e.jid.to_string())))
}

/// Ask to be told when this contact is online / their last seen.
#[wasm_bindgen(js_name = watchPresence)]
pub async fn watch_presence(who: String) -> Result<(), JsValue> {
    client()?.presence().subscribe(jid(&who)?).await.map_err(err)
}

#[wasm_bindgen(js_name = setOnline)]
pub async fn set_online(on: bool) -> Result<(), JsValue> {
    let c = client()?;
    if on { c.presence().set_available().await } else { c.presence().set_unavailable().await }.map_err(err)
}

#[wasm_bindgen(js_name = setMyName)]
pub async fn set_my_name(name: String) -> Result<(), JsValue> {
    client()?.profile().set_push_name(&name).await.map_err(err)?;
    Ok(())
}

#[wasm_bindgen(js_name = setMyAbout)]
pub async fn set_my_about(text: String) -> Result<(), JsValue> {
    client()?.profile().set_status_text(&text).await.map_err(err)
}

#[wasm_bindgen(js_name = setMyPicture)]
pub async fn set_my_picture(jpeg: Vec<u8>) -> Result<(), JsValue> {
    let c = client()?;
    if jpeg.is_empty() { c.profile().remove_profile_picture().await.map_err(err)?; } else { c.profile().set_profile_picture(jpeg).await.map_err(err)?; }
    Ok(())
}

#[wasm_bindgen(js_name = myInfo)]
pub fn my_info() -> Result<JsValue, JsValue> {
    let c = client()?;
    Ok(obj(&[("jid", c.pn().map(|j| j.to_non_ad().to_string()).unwrap_or_default().into())]))
}

// ---------- status updates ----------
/// Post a text status, shown to `audience` (your contacts' jids).
#[wasm_bindgen(js_name = statusText)]
pub async fn status_text(text: String, argb: u32, audience: Vec<String>) -> Result<(), JsValue> {
    let c = client()?;
    let to = jids(&audience)?;
    c.status().send_text(&text, argb, wa::message::extended_text_message::FontType::SYSTEM, &to, StatusSendOptions::default()).await.map_err(err)?;
    Ok(())
}

#[wasm_bindgen(js_name = statusImage)]
pub async fn status_image(jpeg: Vec<u8>, thumb: Vec<u8>, caption: String, audience: Vec<String>) -> Result<(), JsValue> {
    let c = client()?;
    let to = jids(&audience)?;
    let up = c.upload(jpeg, MediaType::Image, UploadOptions::default()).await.map_err(err)?;
    let cap = if caption.is_empty() { None } else { Some(caption.as_str()) };
    c.status().send_image(up, thumb, cap, &to, StatusSendOptions::default()).await.map_err(err)?;
    Ok(())
}

#[allow(dead_code)]
fn _unused(_: TextStatusExpiry) {}
