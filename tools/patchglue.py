# Apply WA Core 1.2 changes to the assembled glue file (app/lib/whatsapp_rust.js) in place.
import sys
p=sys.argv[1]; s=open(p).read()
def rep(old,new,count=1):
    global s
    assert s.count(old)==count, (old[:60], s.count(old)); s=s.replace(old,new)
add=open('/root/b/tools/glue_addons.js').read()
add=add[add.index('*/')+2:].strip()   # drop the header comment
rep('};s.LocalBridge=', add+'};s.LocalBridge=')
rep('onMessage:function(e){if(e.time=cn(e.time)',
    'onMessage:function(e){if(e.type==="poll_vote"||e.type==="event_rsvp"){e.jid=M(e.jid);Fn.__addon(null,e);return}if(e.time=cn(e.time)')
rep('onHistory:function(e){',
    'onHistory:function(e){e.msgs=(e.msgs||[]).filter(function(t){if(t.type==="poll_vote"||t.type==="event_rsvp"){t.jid=M(t.jid);setTimeout(function(){Fn.__addon(null,t)},4e3);return!1}return!0});')
rep('function X(e){var n={};for(var t in e)t!=="proto"&&t!=="sender"&&(n[t]=e[t]);return',
    'function X(e){var n={};for(var t in e)t!=="proto"&&t!=="sender"&&t!=="pollVote"&&t!=="rsvp"&&(n[t]=e[t]);n.poll&&(n.poll=Object.assign({},n.poll),delete n.poll.secret);n.event&&(n.event=Object.assign({},n.event),delete n.event.secret);return')
rep('c=n.voice?"ptt":', 'c=n.sticker?"sticker":n.once?(/^video\\//.test(i)?"video-once":"image-once"):n.voice?"ptt":')
open(p,'w').write(s); print('glue patched')

# 1.6.4: forward a message that was never saved (old history) by its text; say clearly when that's impossible
import re as _re
_p='/root/b/app/lib/whatsapp_rust.js';_s=open(_p).read()
_o='forward:function(e,n){return U("msgs",n.id).then(function(t){if(!t)throw new Error("message not found");'
_n='forward:function(e,n){return U("msgs",n.id).then(function(t){if(!t&&n.text)t={text:n.text};if(!t)throw new Error("Can\'t forward: this message isn\'t saved on the phone (open the chat so it loads, then try again)");'
assert _o in _s; _s=_s.replace(_o,_n)
_o2=',create_event:function(e,n){if(!an(n.cid))return;return v().createEvent('
_n2=',create_event:function(e,n){if(!an(n.cid))return;return Promise.resolve().then(function(){return v().createEvent('
assert _o2 in _s; _s=_s.replace(_o2,_n2)
_i=_s.find(_n2); _j=_s.find('rsvps:{}}})})}',_i)
assert _j>0; _s=_s[:_j]+'rsvps:{}}})})}).catch(function(x){e.deliver({type:"error",message:"Event not sent: "+(x&&x.message||x)});e.deliver({type:"send_failed",cid:n.cid})})}'+_s[_j+len('rsvps:{}}})})}'):]
open(_p,'w').write(_s); print("1.6.4 glue patches applied")
