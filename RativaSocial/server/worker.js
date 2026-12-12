const DEFAULT_AUTH_API = "https://ratopolis-api-dev-v30.juniorgmj69.workers.dev";
const ALLOWED_ORIGIN = "https://vt12gt.github.io";
const MAX_BODY = 12000;

function json(data, status = 200, origin = ALLOWED_ORIGIN) {
  return new Response(JSON.stringify(data), { status, headers: {
    "content-type":"application/json; charset=utf-8", "cache-control":"no-store",
    "access-control-allow-origin":origin, "access-control-allow-methods":"GET,POST,PATCH,DELETE,OPTIONS",
    "access-control-allow-headers":"Authorization,Content-Type", "vary":"Origin"
  }});
}
function originOf(req) { const o=req.headers.get("Origin")||""; return o===ALLOWED_ORIGIN?o:""; }
function tokenOf(req) { const m=(req.headers.get("Authorization")||"").match(/^Bearer\s+(.+)$/i); return m?m[1].trim():""; }
async function authenticate(req,env) {
  const token=tokenOf(req); if(!token||token.length>4096)return null;
  const base=String(env.AUTH_API_URL||DEFAULT_AUTH_API).replace(/\/+$/,"");
  const res=await fetch(base+"/api/me",{headers:{Authorization:"Bearer "+token,Accept:"application/json"},cf:{cacheTtl:0}});
  if(!res.ok)return null;
  const p=await res.json().catch(()=>null);
  if(!p||p.ok===false)return null;
  const queue=[p],seen=new Set(); let u=null;
  while(queue.length&&seen.size<12){
    const item=queue.shift(); if(!item||typeof item!=="object"||seen.has(item))continue; seen.add(item);
    const id=item.id??item.user_id??item.userId??item.player_id??item.playerId;
    const nickname=item.nickname??item.nick??item.username??item.nome??item.apelido;
    if(id!=null&&String(id).trim()&&nickname!=null&&String(nickname).trim()){u=item;break;}
    for(const key of ["jogador","player","user","usuario","perfil","data","result"])if(item[key]&&typeof item[key]==="object")queue.push(item[key]);
  }
  if(!u)return null; // /api/me already validated the session; do not reject valid users based on optional status labels.
  return {id:String(u.id??u.user_id??u.userId??u.player_id??u.playerId),nickname:String(u.nickname??u.nick??u.username??u.nome??u.apelido)};
}
async function ensure(db,u) {
  await db.prepare("INSERT INTO social_users(portal_user_id,nickname) VALUES(?,?) ON CONFLICT(portal_user_id) DO UPDATE SET nickname=excluded.nickname,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')").bind(u.id,u.nickname).run();
}
async function body(req) {
  const len=Number(req.headers.get("content-length")||0); if(len>MAX_BODY)throw new Error("payload_too_large");
  const b=await req.json().catch(()=>null); if(!b||typeof b!=="object"||Array.isArray(b))throw new Error("invalid_json"); return b;
}
const id=()=>crypto.randomUUID();
const nowSql="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
async function blocked(db,a,b) {
  const r=await db.prepare("SELECT 1 FROM social_blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?) LIMIT 1").bind(a,b,b,a).first(); return !!r;
}
async function friendship(db,a,b) {
  const r=await db.prepare("SELECT status FROM social_friendships WHERE (requester_id=? AND addressee_id=?) OR (requester_id=? AND addressee_id=?) LIMIT 1").bind(a,b,b,a).first(); return r?.status||"none";
}
async function notify(db,to,actor,kind,target) {
  if(to===actor)return;
  await db.prepare("INSERT INTO social_notifications(id,user_id,actor_id,kind,target_id) VALUES(?,?,?,?,?)").bind(id(),to,actor,kind,target||null).run();
}
async function visiblePost(db,viewer,postId) {
  const p=await db.prepare("SELECT p.id,p.author_id,p.visibility,u.profile_visibility FROM social_posts p JOIN social_users u ON u.portal_user_id=p.author_id WHERE p.id=? AND p.deleted_at IS NULL").bind(postId).first();
  if(!p)return null;
  if(p.author_id===viewer)return p;
  if(await blocked(db,viewer,p.author_id))return null;
  const follows=!!(await db.prepare("SELECT 1 FROM social_follows WHERE follower_id=? AND followed_id=? AND status='active'").bind(viewer,p.author_id).first());
  const friends=(await friendship(db,viewer,p.author_id))==="accepted";
  if(p.profile_visibility==="private"&&!follows&&!friends)return null;
  if(p.visibility==="public"&&(p.profile_visibility==="public"||follows||friends))return p;
  if(p.visibility==="followers"&&follows)return p;
  if(p.visibility==="friends"&&friends)return p;
  return null;
}
export default {
 async fetch(request,env) {
  const origin=originOf(request);
  if(request.method==="OPTIONS") return origin?new Response(null,{status:204,headers:{"access-control-allow-origin":origin,"access-control-allow-methods":"GET,POST,PATCH,DELETE,OPTIONS","access-control-allow-headers":"Authorization,Content-Type","access-control-max-age":"86400","vary":"Origin"}}):new Response(null,{status:403});
  if(!origin&&request.headers.has("Origin"))return json({ok:false,error:"origin_not_allowed"},403,"null");
  const url=new URL(request.url), path=url.pathname.replace(/\/+$/,"")||"/";
  if(request.method==="GET"&&path==="/health")return json({ok:true,service:"rativa-social",mode:"social-api-v1"});
  if(!env.SOCIAL_DB)return json({ok:false,error:"social_database_not_configured"},503,origin||ALLOWED_ORIGIN);
  try {
   if(path==="/api/social/me"&&request.method==="GET"){
    const u=await authenticate(request,env);if(!u)return json({ok:false,error:"authentication_required"},401,origin||ALLOWED_ORIGIN);
    await ensure(env.SOCIAL_DB,u);
    const profile=await env.SOCIAL_DB.prepare("SELECT portal_user_id,nickname,profile_visibility,bio,avatar_key,message_policy,created_at FROM social_users WHERE portal_user_id=?").bind(u.id).first();
    return json({ok:true,profile},200,origin||ALLOWED_ORIGIN);
   }
   const user=await authenticate(request,env);
   if(!user)return json({ok:false,error:"authentication_required"},401,origin||ALLOWED_ORIGIN);
   const db=env.SOCIAL_DB; await ensure(db,user);
   if(path==="/api/social/profile"&&request.method==="PATCH"){
    const b=await body(request),sets=[],vals=[];
    if(b.profile_visibility!==undefined){if(!["public","private"].includes(b.profile_visibility))return json({ok:false,error:"invalid_profile_visibility"},400,origin||ALLOWED_ORIGIN);sets.push("profile_visibility=?");vals.push(b.profile_visibility);}
    if(b.message_policy!==undefined){if(!["everyone","followers","friends","nobody"].includes(b.message_policy))return json({ok:false,error:"invalid_message_policy"},400,origin||ALLOWED_ORIGIN);sets.push("message_policy=?");vals.push(b.message_policy);}
    if(b.bio!==undefined){if(typeof b.bio!=="string"||b.bio.length>300)return json({ok:false,error:"invalid_bio"},400,origin||ALLOWED_ORIGIN);sets.push("bio=?");vals.push(b.bio.trim());}
    if(!sets.length)return json({ok:false,error:"no_valid_fields"},400,origin||ALLOWED_ORIGIN);
    sets.push("updated_at="+nowSql);vals.push(user.id);
    await db.prepare("UPDATE social_users SET "+sets.join(",")+" WHERE portal_user_id=?").bind(...vals).run();
    const profile=await db.prepare("SELECT portal_user_id,nickname,profile_visibility,bio,avatar_key,message_policy,created_at FROM social_users WHERE portal_user_id=?").bind(user.id).first();
    return json({ok:true,profile},200,origin||ALLOWED_ORIGIN);
   }
   if(path==="/api/social/search"&&request.method==="GET"){
    const q=(url.searchParams.get("q")||"").trim().slice(0,40);
    if(q.length<2)return json({ok:true,users:[]},200,origin||ALLOWED_ORIGIN);
    const rows=await db.prepare("SELECT u.portal_user_id,u.nickname,u.bio,u.profile_visibility FROM social_users u WHERE u.nickname LIKE ? AND u.portal_user_id<>? AND NOT EXISTS(SELECT 1 FROM social_blocks b WHERE (b.blocker_id=? AND b.blocked_id=u.portal_user_id) OR (b.blocker_id=u.portal_user_id AND b.blocked_id=?)) ORDER BY u.nickname COLLATE NOCASE LIMIT 20").bind("%"+q+"%",user.id,user.id,user.id).all();
    return json({ok:true,users:rows.results||[]},200,origin||ALLOWED_ORIGIN);
   }
   const publicProfile=path.match(/^\/api\/social\/users\/([^/]+)$/);
   if(publicProfile&&request.method==="GET"){
    const target=decodeURIComponent(publicProfile[1]);
    if(await blocked(db,user.id,target))return json({ok:false,error:"profile_unavailable"},404,origin||ALLOWED_ORIGIN);
    const p=await db.prepare("SELECT portal_user_id,nickname,bio,profile_visibility,message_policy,created_at FROM social_users WHERE portal_user_id=?").bind(target).first();
    if(!p)return json({ok:false,error:"user_not_found"},404,origin||ALLOWED_ORIGIN);
    const follows=!!(await db.prepare("SELECT 1 FROM social_follows WHERE follower_id=? AND followed_id=? AND status='active'").bind(user.id,target).first());
    const friends=(await friendship(db,user.id,target))==="accepted";
    if(p.profile_visibility==="private"&&target!==user.id&&!follows&&!friends)return json({ok:true,profile:{portal_user_id:p.portal_user_id,nickname:p.nickname,bio:p.bio,profile_visibility:"private"},locked:true,can_follow:true},200,origin||ALLOWED_ORIGIN);
    const posts=await db.prepare("SELECT id,body,visibility,created_at FROM social_posts WHERE author_id=? AND deleted_at IS NULL AND (?=1 OR visibility='public' OR (visibility='followers' AND ?) OR (visibility='friends' AND ?)) ORDER BY created_at DESC LIMIT 30").bind(target,target===user.id?1:0,follows?1:0,friends?1:0).all();
    return json({ok:true,profile:p,posts:posts.results||[],is_following:follows,is_friend:friends},200,origin||ALLOWED_ORIGIN);
   }
   if(path==="/api/social/posts"&&request.method==="POST"){
    const b=await body(request);if(typeof b.body!=="string"||!b.body.trim()||b.body.length>5000)return json({ok:false,error:"invalid_post"},400,origin||ALLOWED_ORIGIN);
    const visibility=b.visibility||"followers";if(!["public","followers","friends"].includes(visibility))return json({ok:false,error:"invalid_visibility"},400,origin||ALLOWED_ORIGIN);
    const postId=id();await db.prepare("INSERT INTO social_posts(id,author_id,body,visibility) VALUES(?,?,?,?)").bind(postId,user.id,b.body.trim(),visibility).run();
    return json({ok:true,post:{id:postId,author_id:user.id,body:b.body.trim(),visibility}},201,origin||ALLOWED_ORIGIN);
   }
   if(path==="/api/social/feed"&&request.method==="GET"){
    const limit=Math.min(50,Math.max(1,Number(url.searchParams.get("limit")||20)||20));
    const cursor=url.searchParams.get("before")||"9999";
    const rows=await db.prepare("SELECT p.id,p.author_id,p.body,p.visibility,p.created_at,u.nickname,u.profile_visibility,(SELECT COUNT(*) FROM social_likes l WHERE l.post_id=p.id) AS like_count,(SELECT COUNT(*) FROM social_comments c WHERE c.post_id=p.id) AS comment_count,EXISTS(SELECT 1 FROM social_likes ml WHERE ml.post_id=p.id AND ml.user_id=?) AS liked_by_me FROM social_posts p JOIN social_users u ON u.portal_user_id=p.author_id WHERE p.deleted_at IS NULL AND p.created_at<? AND (p.author_id=? OR ((u.profile_visibility='public' AND p.visibility='public') OR (p.visibility IN ('public','followers') AND EXISTS(SELECT 1 FROM social_follows f WHERE f.follower_id=? AND f.followed_id=p.author_id AND f.status='active')) OR (EXISTS(SELECT 1 FROM social_friendships x WHERE x.status='accepted' AND ((x.requester_id=? AND x.addressee_id=p.author_id) OR (x.requester_id=p.author_id AND x.addressee_id=?))) AND p.visibility IN ('public','followers','friends')))) AND NOT EXISTS(SELECT 1 FROM social_blocks z WHERE (z.blocker_id=? AND z.blocked_id=p.author_id) OR (z.blocker_id=p.author_id AND z.blocked_id=?)) ORDER BY p.created_at DESC LIMIT ?").bind(user.id,cursor,user.id,user.id,user.id,user.id,user.id,user.id,limit).all();
    return json({ok:true,posts:rows.results||[]},200,origin||ALLOWED_ORIGIN);
   }
   const postLike=path.match(/^\/api\/social\/posts\/([^/]+)\/like$/);
   if(postLike&&(request.method==="POST"||request.method==="DELETE")){
    const postId=decodeURIComponent(postLike[1]),p=await visiblePost(db,user.id,postId);
    if(!p)return json({ok:false,error:"post_unavailable"},404,origin||ALLOWED_ORIGIN);
    if(request.method==="POST"){
     const liked=await db.prepare("INSERT INTO social_likes(post_id,user_id) VALUES(?,?) ON CONFLICT(post_id,user_id) DO NOTHING").bind(postId,user.id).run();
     if((liked.meta?.changes||0)>0&&p.author_id!==user.id)await notify(db,p.author_id,user.id,"post_like",postId);
    }else await db.prepare("DELETE FROM social_likes WHERE post_id=? AND user_id=?").bind(postId,user.id).run();
    const count=await db.prepare("SELECT COUNT(*) AS total FROM social_likes WHERE post_id=?").bind(postId).first();
    return json({ok:true,liked:request.method==="POST",like_count:count?.total||0},200,origin||ALLOWED_ORIGIN);
   }
   const postComments=path.match(/^\/api\/social\/posts\/([^/]+)\/comments$/);
   if(postComments&&request.method==="GET"){
    const postId=decodeURIComponent(postComments[1]);if(!await visiblePost(db,user.id,postId))return json({ok:false,error:"post_unavailable"},404,origin||ALLOWED_ORIGIN);
    const rows=await db.prepare("SELECT c.id,c.author_id,c.body,c.created_at,u.nickname FROM social_comments c JOIN social_users u ON u.portal_user_id=c.author_id WHERE c.post_id=? ORDER BY c.created_at ASC LIMIT 100").bind(postId).all();
    return json({ok:true,comments:rows.results||[]},200,origin||ALLOWED_ORIGIN);
   }
   if(postComments&&request.method==="POST"){
    const postId=decodeURIComponent(postComments[1]),p=await visiblePost(db,user.id,postId),b=await body(request);
    if(!p)return json({ok:false,error:"post_unavailable"},404,origin||ALLOWED_ORIGIN);
    if(typeof b.body!=="string"||!b.body.trim()||b.body.length>1200)return json({ok:false,error:"invalid_comment"},400,origin||ALLOWED_ORIGIN);
    const commentId=id();await db.prepare("INSERT INTO social_comments(id,post_id,author_id,body) VALUES(?,?,?,?)").bind(commentId,postId,user.id,b.body.trim()).run();
    if(p.author_id!==user.id)await notify(db,p.author_id,user.id,"post_comment",postId);
    return json({ok:true,comment:{id:commentId,post_id:postId,author_id:user.id,body:b.body.trim()}},201,origin||ALLOWED_ORIGIN);
   }
   if(path==="/api/social/inbox"&&request.method==="GET"){
    const rows=await db.prepare("WITH threads AS (SELECT CASE WHEN sender_id=? THEN recipient_id ELSE sender_id END AS peer_id, id, sender_id, recipient_id, body, created_at, ROW_NUMBER() OVER(PARTITION BY CASE WHEN sender_id=? THEN recipient_id ELSE sender_id END ORDER BY created_at DESC) AS rn FROM social_messages WHERE sender_id=? OR recipient_id=?) SELECT t.peer_id,u.nickname,t.body AS last_message,t.created_at AS last_message_at,(SELECT COUNT(*) FROM social_messages unread WHERE unread.sender_id=t.peer_id AND unread.recipient_id=? AND unread.read_at IS NULL) AS unread_count FROM threads t JOIN social_users u ON u.portal_user_id=t.peer_id WHERE t.rn=1 AND NOT EXISTS(SELECT 1 FROM social_blocks b WHERE (b.blocker_id=? AND b.blocked_id=t.peer_id) OR (b.blocker_id=t.peer_id AND b.blocked_id=?)) ORDER BY t.created_at DESC LIMIT 50").bind(user.id,user.id,user.id,user.id,user.id,user.id,user.id).all();
    return json({ok:true,conversations:rows.results||[]},200,origin||ALLOWED_ORIGIN);
   }
   const postMatch=path.match(/^\/api\/social\/posts\/([a-f0-9-]+)$/i);
   if(postMatch&&request.method==="DELETE"){
    const r=await db.prepare("UPDATE social_posts SET deleted_at="+nowSql+" WHERE id=? AND author_id=? AND deleted_at IS NULL").bind(postMatch[1],user.id).run();
    return json({ok:true,deleted:(r.meta?.changes||0)>0},200,origin||ALLOWED_ORIGIN);
   }
   if(path==="/api/social/stories"&&request.method==="POST"){
    const b=await body(request);if(typeof b.caption!=="string"||b.caption.length>1000||!b.caption.trim())return json({ok:false,error:"invalid_story"},400,origin||ALLOWED_ORIGIN);
    const storyId=id();await db.prepare("INSERT INTO social_stories(id,author_id,caption,expires_at) VALUES(?,?,?,datetime('now','+24 hours'))").bind(storyId,user.id,b.caption.trim()).run();
    return json({ok:true,story:{id:storyId,caption:b.caption.trim(),expires_in_hours:24}},201,origin||ALLOWED_ORIGIN);
   }
   if(path==="/api/social/stories"&&request.method==="GET"){
    const rows=await db.prepare("SELECT s.id,s.author_id,s.caption,s.created_at,s.expires_at,u.nickname FROM social_stories s JOIN social_users u ON u.portal_user_id=s.author_id WHERE s.expires_at>datetime('now') AND (s.author_id=? OR u.profile_visibility='public' OR EXISTS(SELECT 1 FROM social_follows f WHERE f.follower_id=? AND f.followed_id=s.author_id AND f.status='active') OR EXISTS(SELECT 1 FROM social_friendships x WHERE x.status='accepted' AND ((x.requester_id=? AND x.addressee_id=s.author_id) OR (x.requester_id=s.author_id AND x.addressee_id=?))) ) AND NOT EXISTS(SELECT 1 FROM social_blocks z WHERE (z.blocker_id=? AND z.blocked_id=s.author_id) OR (z.blocker_id=s.author_id AND z.blocked_id=?)) ORDER BY s.created_at DESC LIMIT 100").bind(user.id,user.id,user.id,user.id,user.id,user.id).all();
    return json({ok:true,stories:rows.results||[]},200,origin||ALLOWED_ORIGIN);
   }
   const followMatch=path.match(/^\/api\/social\/users\/([^/]+)\/follow$/);
   if(followMatch&&request.method==="POST"){
    const target=decodeURIComponent(followMatch[1]);if(target===user.id)return json({ok:false,error:"cannot_follow_self"},400,origin||ALLOWED_ORIGIN);
    const dest=await db.prepare("SELECT profile_visibility FROM social_users WHERE portal_user_id=?").bind(target).first();if(!dest)return json({ok:false,error:"user_not_found"},404,origin||ALLOWED_ORIGIN);
    if(await blocked(db,user.id,target))return json({ok:false,error:"blocked"},403,origin||ALLOWED_ORIGIN);
    const status=dest.profile_visibility==="private"?"pending":"active";
    await db.prepare("INSERT INTO social_follows(follower_id,followed_id,status) VALUES(?,?,?) ON CONFLICT(follower_id,followed_id) DO UPDATE SET status=excluded.status").bind(user.id,target,status).run();
    if(status==="pending")await notify(db,target,user.id,"follow_request",null);else await notify(db,target,user.id,"new_follower",null);
    return json({ok:true,status},201,origin||ALLOWED_ORIGIN);
   }
   if(followMatch&&request.method==="DELETE"){
    const target=decodeURIComponent(followMatch[1]);await db.prepare("DELETE FROM social_follows WHERE follower_id=? AND followed_id=?").bind(user.id,target).run();return json({ok:true},200,origin||ALLOWED_ORIGIN);
   }
   if(path==="/api/social/follow-requests"&&request.method==="GET"){
    const rows=await db.prepare("SELECT f.follower_id,f.created_at,u.nickname FROM social_follows f JOIN social_users u ON u.portal_user_id=f.follower_id WHERE f.followed_id=? AND f.status='pending' ORDER BY f.created_at DESC").bind(user.id).all();return json({ok:true,requests:rows.results||[]},200,origin||ALLOWED_ORIGIN);
   }
   const followAccept=path.match(/^\/api\/social\/follow-requests\/([^/]+)\/accept$/);
   if(followAccept&&request.method==="POST"){
    const from=decodeURIComponent(followAccept[1]);const r=await db.prepare("UPDATE social_follows SET status='active' WHERE follower_id=? AND followed_id=? AND status='pending'").bind(from,user.id).run();return json({ok:true,accepted:(r.meta?.changes||0)>0},200,origin||ALLOWED_ORIGIN);
   }
   const friendMatch=path.match(/^\/api\/social\/users\/([^/]+)\/friend$/);
   if(friendMatch&&request.method==="POST"){
    const target=decodeURIComponent(friendMatch[1]);if(target===user.id)return json({ok:false,error:"cannot_friend_self"},400,origin||ALLOWED_ORIGIN);
    if(await blocked(db,user.id,target))return json({ok:false,error:"blocked"},403,origin||ALLOWED_ORIGIN);
    const exists=await db.prepare("SELECT 1 FROM social_users WHERE portal_user_id=?").bind(target).first();if(!exists)return json({ok:false,error:"user_not_found"},404,origin||ALLOWED_ORIGIN);
    const reverse=await db.prepare("SELECT status FROM social_friendships WHERE requester_id=? AND addressee_id=?").bind(target,user.id).first();
    if(reverse?.status==="pending"){await db.prepare("UPDATE social_friendships SET status='accepted',updated_at="+nowSql+" WHERE requester_id=? AND addressee_id=?").bind(target,user.id).run();await notify(db,target,user.id,"friend_accepted",null);return json({ok:true,status:"accepted"},200,origin||ALLOWED_ORIGIN);}
    await db.prepare("INSERT INTO social_friendships(requester_id,addressee_id,status) VALUES(?,?,'pending') ON CONFLICT(requester_id,addressee_id) DO NOTHING").bind(user.id,target).run();await notify(db,target,user.id,"friend_request",null);return json({ok:true,status:"pending"},201,origin||ALLOWED_ORIGIN);
   }
   if(path==="/api/social/friend-requests"&&request.method==="GET"){
    const rows=await db.prepare("SELECT f.requester_id,f.created_at,u.nickname FROM social_friendships f JOIN social_users u ON u.portal_user_id=f.requester_id WHERE f.addressee_id=? AND f.status='pending' ORDER BY f.created_at DESC").bind(user.id).all();return json({ok:true,requests:rows.results||[]},200,origin||ALLOWED_ORIGIN);
   }
   const friendAccept=path.match(/^\/api\/social\/friend-requests\/([^/]+)\/accept$/);
   if(friendAccept&&request.method==="POST"){
    const from=decodeURIComponent(friendAccept[1]);const r=await db.prepare("UPDATE social_friendships SET status='accepted',updated_at="+nowSql+" WHERE requester_id=? AND addressee_id=? AND status='pending'").bind(from,user.id).run();if((r.meta?.changes||0)>0)await notify(db,from,user.id,"friend_accepted",null);return json({ok:true,accepted:(r.meta?.changes||0)>0},200,origin||ALLOWED_ORIGIN);
   }
   if(path==="/api/social/friends"&&request.method==="GET"){
    const rows=await db.prepare("SELECT u.portal_user_id,u.nickname FROM social_friendships f JOIN social_users u ON u.portal_user_id=CASE WHEN f.requester_id=? THEN f.addressee_id ELSE f.requester_id END WHERE f.status='accepted' AND (f.requester_id=? OR f.addressee_id=?) ORDER BY u.nickname COLLATE NOCASE").bind(user.id,user.id,user.id).all();return json({ok:true,friends:rows.results||[]},200,origin||ALLOWED_ORIGIN);
   }
   const blockMatch=path.match(/^\/api\/social\/users\/([^/]+)\/block$/);
   if(blockMatch&&request.method==="POST"){
    const target=decodeURIComponent(blockMatch[1]);if(target===user.id)return json({ok:false,error:"cannot_block_self"},400,origin||ALLOWED_ORIGIN);
    await db.prepare("INSERT INTO social_blocks(blocker_id,blocked_id) VALUES(?,?) ON CONFLICT DO NOTHING").bind(user.id,target).run();
    await db.prepare("DELETE FROM social_follows WHERE (follower_id=? AND followed_id=?) OR (follower_id=? AND followed_id=?)").bind(user.id,target,target,user.id).run();
    await db.prepare("DELETE FROM social_friendships WHERE (requester_id=? AND addressee_id=?) OR (requester_id=? AND addressee_id=?)").bind(user.id,target,target,user.id).run();
    return json({ok:true},200,origin||ALLOWED_ORIGIN);
   }
   if(blockMatch&&request.method==="DELETE"){await db.prepare("DELETE FROM social_blocks WHERE blocker_id=? AND blocked_id=?").bind(user.id,decodeURIComponent(blockMatch[1])).run();return json({ok:true},200,origin||ALLOWED_ORIGIN);}
   const msgMatch=path.match(/^\/api\/social\/messages\/([^/]+)$/);
   if(msgMatch&&request.method==="GET"){
    const peer=decodeURIComponent(msgMatch[1]);if(await blocked(db,user.id,peer))return json({ok:false,error:"blocked"},403,origin||ALLOWED_ORIGIN);
    const rows=await db.prepare("SELECT id,sender_id,recipient_id,body,created_at,read_at FROM social_messages WHERE (sender_id=? AND recipient_id=?) OR (sender_id=? AND recipient_id=?) ORDER BY created_at DESC LIMIT 100").bind(user.id,peer,peer,user.id).all();
    await db.prepare("UPDATE social_messages SET read_at="+nowSql+" WHERE sender_id=? AND recipient_id=? AND read_at IS NULL").bind(peer,user.id).run();
    return json({ok:true,messages:(rows.results||[]).reverse()},200,origin||ALLOWED_ORIGIN);
   }
   if(path==="/api/social/messages"&&request.method==="POST"){
    const b=await body(request),peer=String(b.recipient_id||"");if(!peer||typeof b.body!=="string"||!b.body.trim()||b.body.length>4000)return json({ok:false,error:"invalid_message"},400,origin||ALLOWED_ORIGIN);
    if(await blocked(db,user.id,peer))return json({ok:false,error:"blocked"},403,origin||ALLOWED_ORIGIN);
    const recipient=await db.prepare("SELECT message_policy FROM social_users WHERE portal_user_id=?").bind(peer).first();if(!recipient)return json({ok:false,error:"user_not_found"},404,origin||ALLOWED_ORIGIN);
    const follows=await db.prepare("SELECT 1 FROM social_follows WHERE follower_id=? AND followed_id=? AND status='active'").bind(user.id,peer).first();
    const friends=await friendship(db,user.id,peer);
    const allowed=recipient.message_policy==="everyone"||(recipient.message_policy==="followers"&&!!follows)||(recipient.message_policy==="friends"&&friends==="accepted");
    if(!allowed)return json({ok:false,error:"message_not_allowed"},403,origin||ALLOWED_ORIGIN);
    const mid=id();await db.prepare("INSERT INTO social_messages(id,sender_id,recipient_id,body) VALUES(?,?,?,?)").bind(mid,user.id,peer,b.body.trim()).run();await notify(db,peer,user.id,"new_message",mid);
    return json({ok:true,message:{id:mid,sender_id:user.id,recipient_id:peer,body:b.body.trim()}},201,origin||ALLOWED_ORIGIN);
   }
   if(path==="/api/social/notifications"&&request.method==="GET"){
    const rows=await db.prepare("SELECT n.id,n.kind,n.target_id,n.read_at,n.created_at,u.nickname FROM social_notifications n LEFT JOIN social_users u ON u.portal_user_id=n.actor_id WHERE n.user_id=? ORDER BY n.created_at DESC LIMIT 50").bind(user.id).all();return json({ok:true,notifications:rows.results||[]},200,origin||ALLOWED_ORIGIN);
   }
   if(path==="/api/social/reports"&&request.method==="POST"){
    const b=await body(request);if(!["user","post","story","message"].includes(b.target_type)||!b.target_id||typeof b.reason!=="string"||!b.reason.trim()||b.reason.length>1200)return json({ok:false,error:"invalid_report"},400,origin||ALLOWED_ORIGIN);
    const rid=id();await db.prepare("INSERT INTO social_reports(id,reporter_id,target_type,target_id,reason,details) VALUES(?,?,?,?,?,?)").bind(rid,user.id,b.target_type,String(b.target_id),b.reason.trim(),String(b.details||"").slice(0,2000)).run();return json({ok:true,report_id:rid},201,origin||ALLOWED_ORIGIN);
   }
   return json({ok:false,error:"not_found"},404,origin||ALLOWED_ORIGIN);
  } catch(e) {
   console.error("RATIVA_SOCIAL_API_ERROR",String(e?.message||e),String(e?.stack||""));
   const known=["invalid_json","payload_too_large"].includes(e?.message);
   return json({ok:false,error:known?e.message:"internal_error"},known?400:500,origin||ALLOWED_ORIGIN);
  }
 }
};