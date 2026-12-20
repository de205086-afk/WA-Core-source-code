/* WA Core 1.2 glue commands, spliced into the local server's command table (Fn). Uses the local server's own
   helpers: U(store,key) read, d(store,[items]) write, v() engine, z(cid,msg) record a sent message,
   C(obj) tell every screen, X(msg) screen copy of a message, jn(b64)->bytes, Bn(bytes)->b64, An() status audience.
   ES5 only (KaiOS 2.5). */
,pin:function(e,n){return U("msgs",n.id).then(function(t){if(!t)throw new Error("message not found");
	return v().pinMessage(t.jid,t.id,!!t.fromMe,t.sender||"",+n.days||0).then(function(){t.pinned=(+n.days||0)>0;d("msgs",[t]);C({type:"sent",item:X(t)});e.deliver({type:"toast",text:t.pinned?"Pinned":"Unpinned"})})})}
,vote:function(e,n){return U("msgs",n.id).then(function(t){if(!t||!t.poll||!t.poll.secret)throw new Error("poll not found");
	var ch=n.choices||[];return v().votePoll(t.jid,t.id,!!t.fromMe,t.sender||"",t.fromMe?"":(t.sender||""),t.poll.secret,ch).then(function(){
	t.poll.mine=ch;t.poll.votes=t.poll.votes||{};if(ch.length)t.poll.votes.me=ch;else delete t.poll.votes.me;d("msgs",[t]);C({type:"sent",item:X(t)});e.deliver({type:"toast",text:ch.length?"Vote sent":"Vote removed"})})})}
,disappearing:function(e,n){return v().setDisappearing(n.jid,+n.secs||0).then(function(){e.deliver({type:"toast",text:+n.secs?"Disappearing messages on":"Disappearing messages off"})})}
,default_disappearing:function(e,n){return v().setDefaultDisappearing(+n.secs||0).then(function(){e.deliver({type:"toast",text:"Default timer set"})})}
,community_create:function(e,n){return v().communityCreate(String(n.name||"")).then(function(j){e.deliver({type:"toast",text:"Community created"});if(j)C({type:"group_created",jid:j,name:n.name})})}
,community_add_group:function(e,n){return v().communityAddGroup(n.parent,String(n.name||""),n.participants||[]).then(function(j){e.deliver({type:"toast",text:"Group added to the community"});if(j)C({type:"group_created",jid:j,name:n.name})})}
,status_video:function(e,n){return v().statusVideo(jn(n.data),jn(n.thumb||""),Math.max(0,Math.round(+n.secs||0)),n.caption||"",An()).then(function(){e.deliver({type:"toast",text:"Status posted"})})}
,avatar:function(e,n){if(!E||G!=="open")return e.deliver({type:"avatar",jid:n.jid,data:""});return E.profilePicture(n.jid,false).then(function(t){e.deliver({type:"avatar",jid:n.jid,data:t?Bn(t):""})},function(){e.deliver({type:"avatar",jid:n.jid,data:""})})}
,create_event:function(e,n){if(!an(n.cid))return;return v().createEvent(n.jid,String(n.name||""),n.description||"",+n.start||0,+n.end||0,n.location||"").then(function(r){
	z(n.cid,{jid:n.jid,id:r.id,text:"Event: "+n.name,type:"event",fromMe:true,time:Date.now(),ack:1,media:false,
		event:{name:n.name,description:n.description||"",start:+n.start||0,end:+n.end||0,location:n.location||"",link:"",canceled:false,secret:r.secret,rsvps:{}}})})}
,event_rsvp:function(e,n){return U("msgs",n.id).then(function(t){if(!t||!t.event||!t.event.secret)throw new Error("event not found");
	var r=+n.response||1;return v().respondEvent(t.jid,t.id,t.fromMe?"":(t.sender||""),t.event.secret,r).then(function(){
	t.event.mine=r;t.event.rsvps=t.event.rsvps||{};t.event.rsvps.me=r;d("msgs",[t]);C({type:"sent",item:X(t)});e.deliver({type:"toast",text:{1:"Going",2:"Not going",3:"Maybe"}[r]+" - sent"})})})}
/* incoming poll votes and RSVPs are not chat messages: open them and update the poll / event they belong to */
,__addon:function(e,m){
	var key=m.fromMe?"me":(m.sender||m.author||"?");
	if(m.type==="poll_vote"&&m.pollVote&&m.pollVote.poll)return U("msgs",m.pollVote.poll.id).then(function(p){if(!p||!p.poll||!p.poll.secret)return;
		return v().pollVoteOptions(p.poll.secret,p.id,p.fromMe?"":(p.sender||""),m.fromMe?"":(m.sender||""),m.pollVote.encPayload,m.pollVote.encIv,p.poll.options||[]).then(function(names){
			p.poll.votes=p.poll.votes||{};if(names.length)p.poll.votes[key]=names;else delete p.poll.votes[key];if(m.fromMe)p.poll.mine=names;
			d("msgs",[p]);C({type:"sent",item:X(p)})})}).catch(function(x){try{console.log("[poll] vote not opened: "+x)}catch(y){}});
	if(m.type==="event_rsvp"&&m.rsvp&&m.rsvp.event)return U("msgs",m.rsvp.event.id).then(function(p){if(!p||!p.event||!p.event.secret)return;
		var r=v().eventResponse(p.event.secret,p.id,p.fromMe?"":(p.sender||""),m.fromMe?"":(m.sender||""),m.rsvp.encPayload,m.rsvp.encIv);if(!r)return;
		p.event.rsvps=p.event.rsvps||{};p.event.rsvps[key]=r;if(m.fromMe)p.event.mine=r;d("msgs",[p]);C({type:"sent",item:X(p)})}).catch(function(){});
}
,business_profile:function(e,n){return v().businessProfile(n.jid).then(function(p){e.deliver({type:"business_profile",jid:n.jid,info:p})})}
,community_groups:function(e,n){return v().communityGroups(n.jid).then(function(l){e.deliver({type:"community_groups",jid:n.jid,name:n.name||"",groups:l})})}
,community_join:function(e,n){return v().joinCommunityGroup(n.parent,n.jid).then(function(j){C({type:"group_created",jid:j,name:n.name||""})})}
,pair_phone:function(e,n){if(!E)return e.deliver({type:"pair_code",error:"The engine is still starting - try again in a moment"});if(G==="open")return e.deliver({type:"pair_code",error:"Already linked"});
	return E.pairPhone(String(n.number||"")).then(function(c){e.deliver({type:"pair_code",code:c,number:n.number})},function(x){e.deliver({type:"pair_code",error:String(x&&x.message||x)})})}
