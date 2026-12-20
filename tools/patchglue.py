import os
WAC = os.environ.get('WAC') or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# Apply WA Core 1.2 changes to the assembled glue file (app/lib/whatsapp_rust.js) in place.
import sys
p=sys.argv[1]; s=open(p).read()
def rep(old,new,count=1):
    global s
    assert s.count(old)==count, (old[:60], s.count(old)); s=s.replace(old,new)
add=open(WAC+'/tools/glue_addons.js').read()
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
