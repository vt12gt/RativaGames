const DEFAULT_AUTH_API = "https://ratopolis-api-dev-v30.juniorgmj69.workers.dev";
const ALLOWED_ORIGIN = "https://vt12gt.github.io";

function response(data, status = 200, origin = ALLOWED_ORIGIN) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": origin,
      "access-control-allow-methods": "GET,POST,PATCH,OPTIONS",
      "access-control-allow-headers": "Authorization,Content-Type",
      "vary": "Origin"
    }
  });
}

function getOrigin(request) {
  const origin = request.headers.get("Origin") || "";
  return origin === ALLOWED_ORIGIN ? origin : "";
}

function bearer(request) {
  const value = request.headers.get("Authorization") || "";
  const match = value.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

async function authenticate(request, env) {
  const token = bearer(request);
  if (!token || token.length > 4096) return null;

  // Validate the central session against the existing identity API.
  // The social service never reads or writes the games' databases.
  const authApi = String(env.AUTH_API_URL || DEFAULT_AUTH_API).replace(/\/+$/, "");
  const upstream = await fetch(authApi + "/api/me", {
    method: "GET",
    headers: { "Authorization": "Bearer " + token, "Accept": "application/json" },
    redirect: "error",
    cf: { cacheTtl: 0 }
  });
  if (!upstream.ok) return null;
  const payload = await upstream.json().catch(() => null);
  const player = payload?.jogador || payload?.player || payload?.user || null;
  if (!payload || payload.ok === false || !player?.id || !player?.nickname) return null;
  if (player.status && player.status !== "active") return null;
  return { id: String(player.id), nickname: String(player.nickname) };
}

async function ensureSocialUser(db, user) {
  await db.prepare(
    "INSERT INTO social_users (portal_user_id,nickname) VALUES (?,?) " +
    "ON CONFLICT(portal_user_id) DO UPDATE SET nickname=excluded.nickname, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')"
  ).bind(user.id, user.nickname).run();
}

export default {
  async fetch(request, env) {
    const origin = getOrigin(request);
    if (request.method === "OPTIONS") {
      if (!origin) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers: {
        "access-control-allow-origin": origin,
        "access-control-allow-methods": "GET,POST,PATCH,OPTIONS",
        "access-control-allow-headers": "Authorization,Content-Type",
        "access-control-max-age": "86400",
        "vary": "Origin"
      }});
    }
    if (!origin && request.headers.has("Origin")) return response({ ok:false, error:"origin_not_allowed" }, 403, "null");

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if (request.method === "GET" && path === "/health") {
      return response({ ok:true, service:"rativa-social", mode:"isolated-backend-foundation" }, 200, origin || ALLOWED_ORIGIN);
    }
    if (!env.SOCIAL_DB) return response({ ok:false, error:"social_database_not_configured" }, 503, origin || ALLOWED_ORIGIN);

    try {
      if (path === "/api/social/me" && request.method === "GET") {
        const user = await authenticate(request, env);
        if (!user) return response({ ok:false, error:"authentication_required" }, 401, origin || ALLOWED_ORIGIN);
        await ensureSocialUser(env.SOCIAL_DB, user);
        const profile = await env.SOCIAL_DB.prepare(
          "SELECT portal_user_id,nickname,profile_visibility,bio,avatar_key,message_policy,created_at " +
          "FROM social_users WHERE portal_user_id=?"
        ).bind(user.id).first();
        return response({ ok:true, profile }, 200, origin || ALLOWED_ORIGIN);
      }

      if (path === "/api/social/profile" && request.method === "PATCH") {
        const user = await authenticate(request, env);
        if (!user) return response({ ok:false, error:"authentication_required" }, 401, origin || ALLOWED_ORIGIN);
        const body = await request.json().catch(() => null);
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return response({ ok:false, error:"invalid_json" }, 400, origin || ALLOWED_ORIGIN);
        }
        const updates = [];
        const values = [];
        if (body.profile_visibility !== undefined) {
          if (!["public","private"].includes(body.profile_visibility)) return response({ ok:false, error:"invalid_profile_visibility" }, 400, origin || ALLOWED_ORIGIN);
          updates.push("profile_visibility=?"); values.push(body.profile_visibility);
        }
        if (body.message_policy !== undefined) {
          if (!["everyone","followers","friends","nobody"].includes(body.message_policy)) return response({ ok:false, error:"invalid_message_policy" }, 400, origin || ALLOWED_ORIGIN);
          updates.push("message_policy=?"); values.push(body.message_policy);
        }
        if (body.bio !== undefined) {
          if (typeof body.bio !== "string" || body.bio.length > 300) return response({ ok:false, error:"invalid_bio" }, 400, origin || ALLOWED_ORIGIN);
          updates.push("bio=?"); values.push(body.bio.trim());
        }
        if (!updates.length) return response({ ok:false, error:"no_valid_fields" }, 400, origin || ALLOWED_ORIGIN);
        await ensureSocialUser(env.SOCIAL_DB, user);
        updates.push("updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')");
        values.push(user.id);
        await env.SOCIAL_DB.prepare("UPDATE social_users SET " + updates.join(",") + " WHERE portal_user_id=?").bind(...values).run();
        const profile = await env.SOCIAL_DB.prepare(
          "SELECT portal_user_id,nickname,profile_visibility,bio,avatar_key,message_policy,created_at " +
          "FROM social_users WHERE portal_user_id=?"
        ).bind(user.id).first();
        return response({ ok:true, profile }, 200, origin || ALLOWED_ORIGIN);
      }

      return response({ ok:false, error:"not_found" }, 404, origin || ALLOWED_ORIGIN);
    } catch (error) {
      return response({ ok:false, error:"internal_error" }, 500, origin || ALLOWED_ORIGIN);
    }
  }
};
