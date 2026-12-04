import { randomBytes, createHash } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { hashPassword, verifyPassword } from "../media-api/_lib/auth.js";
import { json, parseCookie, toNodeHandler } from "../media-api/_lib/http.js";
import { availability, NOVA_IDENTITY, validSync } from "./policy.js";

const COOKIE = "__Secure-nova";
const hash = (v: string) => createHash("sha256").update(v).digest("hex");
const cookie = (value: string, age: number) => `${COOKIE}=${value}; Path=/api/nova; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
const origins = new Set(["https://kcxlabs.org", "https://www.kcxlabs.org", "https://nova.kcxlabs.org",
  ...(process.env.NOVA_EXTRA_ORIGIN ? [process.env.NOVA_EXTRA_ORIGIN] : [])]);

export async function handler(request: Request): Promise<Response> {
  try {
    if (process.env.NOVA_ENABLED !== "true" || !process.env.DATABASE_URL) return json(503, {error:"NOVA Cloud awaits reviewed setup"});
    const db = neon(process.env.DATABASE_URL);
    const endpoint = new URL(request.url).pathname.split("/").at(-1);
    const origin = request.headers.get("origin");
    const bearer = request.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if (origin && !origins.has(origin)) return json(403, {error:"Origin denied"});
    if (request.method !== "GET" && !bearer && !origin) return json(403, {error:"Browser origin required"});
    const bodyText = request.method === "GET" ? "{}" : await request.text();
    if (Buffer.byteLength(bodyText) > 12000) return json(413, {error:"Request too large"});
    let body: Record<string, unknown>;
    try { body = JSON.parse(bodyText); } catch { return json(400, {error:"Invalid JSON"}); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return json(400, {error:"Invalid body"});
    async function limit(key: string, max: number, window: number) {
      const bucket = `${key}:${Math.floor(Date.now()/window)}`;
      const rows = await db`INSERT INTO nova_limits (key, count, expires) VALUES (${bucket}, 1, NOW() + INTERVAL '2 days') ON CONFLICT (key) DO UPDATE SET count=nova_limits.count+1 RETURNING count`;
      return Number(rows[0].count) <= max;
    }
    if (endpoint === "login" && request.method === "POST") {
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      const password = typeof body.password === "string" ? body.password : "";
      const novaEmail = (process.env.NOVA_OWNER_EMAIL || process.env.OWNER_EMAIL || "").toLowerCase();
      if (!process.env.NOVA_OWNER_PASSWORD_HASH || !novaEmail) return json(503, {error:"Owner password setup required"});
      if (email === novaEmail) {
        if (!await limit("owner-login", 12, 600000)) return json(429, {error:"Login rate limit; wait ten minutes"});
        if (!password || password.length > 1024 || !await verifyPassword(password, process.env.NOVA_OWNER_PASSWORD_HASH)) return json(401, {error:"Invalid credentials"});
        const token = randomBytes(32).toString("hex");
        await db`INSERT INTO nova_sessions (token_hash, kind, expires) VALUES (${hash(token)}, 'browser', NOW() + INTERVAL '12 hours')`;
        return json(200, {ok:true}, {"Set-Cookie":cookie(token,43200)});
      }
      if (!email || !password || password.length > 1024) return json(401, {error:"Invalid credentials"});
      if (!await limit(`user-login:${email}`, 5, 600000)) return json(429, {error:"Login rate limit; wait ten minutes"});
      const userRows = await db`SELECT id, pw_hash, session_version FROM nova_users WHERE email=${email} AND enabled=true`;
      if (!userRows.length || !await verifyPassword(password, String(userRows[0].pw_hash))) return json(401, {error:"Invalid credentials"});
      const token = randomBytes(32).toString("hex");
      await db`INSERT INTO nova_sessions (token_hash, kind, expires, user_id, session_version) VALUES (${hash(token)}, 'browser', NOW() + INTERVAL '12 hours', ${String(userRows[0].id)}, ${String(userRows[0].session_version)})`;
      return json(200, {ok:true}, {"Set-Cookie":cookie(token,43200)});
    }
    const token = bearer ?? parseCookie(request.headers.get("cookie"), COOKIE);
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return json(401, {error:"Sign-in required"});
    const sessions = await db`SELECT kind, user_id, session_version FROM nova_sessions WHERE token_hash=${hash(token)} AND expires>NOW() AND revoked=false`;
    if (!sessions.length) return json(401, {error:"Session expired or revoked"});
    const kind = String(sessions[0].kind);
    const userId = sessions[0].user_id as number | null;
    const isOwner = userId === null;
    let mustChangePassword = false;

    if (!isOwner) {
      const activeUser = await db`SELECT enabled,must_change_password,session_version FROM nova_users WHERE id=${userId}`;

      if (!activeUser.length || !activeUser[0].enabled)
        return json(401, {error:"Account disabled"});

      if (sessions[0].session_version == null ||
          String(sessions[0].session_version) !== String(activeUser[0].session_version))
        return json(401,{error:"Session expired or revoked"});

      mustChangePassword = activeUser[0].must_change_password === true;

      if (mustChangePassword && !["status","logout","change-password"].includes(endpoint ?? ""))
        return json(403, {error:"Password change required"});
    }
    if (!await limit(`session:${hash(token)}`,120,60000)) return json(429, {error:"Request limit reached"});
    if (endpoint === "logout" && request.method === "POST") {
      await db`UPDATE nova_sessions SET revoked=true WHERE token_hash=${hash(token)}`;
      return json(200,{ok:true},{"Set-Cookie":cookie("",0)});
    }
    if (endpoint === "change-password" && request.method === "POST" && kind === "browser" && !isOwner) {
      const current = typeof body.currentPassword === "string" ? body.currentPassword : "";
      const next = typeof body.newPassword === "string" ? body.newPassword : "";

      if (!current || current.length > 1024 || next.length < 8 || next.length > 1024)
        return json(400,{error:"Current password and new password (8-1024 chars) required"});

      if (current === next)
        return json(400,{error:"New password must differ from the current password"});

      if (!await limit(`password-change:${userId}`,5,600000))
        return json(429,{error:"Password change rate limit; wait ten minutes"});

      const rows = await db`SELECT pw_hash FROM nova_users WHERE id=${userId} AND enabled=true`;

      if (!rows.length || !await verifyPassword(current,String(rows[0].pw_hash)))
        return json(403,{error:"Current password is incorrect"});

      const nextHash = await hashPassword(next);

      const changed = await db`WITH updated AS (
        UPDATE nova_users
        SET pw_hash=${nextHash},must_change_password=false,session_version=session_version+1
        WHERE id=${userId} AND enabled=true
        AND pw_hash=${String(rows[0].pw_hash)}
        AND session_version=${String(sessions[0].session_version)}
        RETURNING id
      ), revoked AS (
        UPDATE nova_sessions SET revoked=true
        WHERE user_id IN (SELECT id FROM updated)
      )
      SELECT id FROM updated`;

      if (!changed.length)
        return json(409,{error:"Account changed; sign in again"});

      return json(200,{ok:true},{"Set-Cookie":cookie("",0)});
    }

    if (endpoint === "revoke-all" && request.method === "POST" && kind === "browser" && isOwner) {
      await db`UPDATE nova_sessions SET revoked=true`;
      return json(200,{ok:true},{"Set-Cookie":cookie("",0)});
    }
    if (endpoint === "device" && request.method === "POST" && kind === "browser" && isOwner) {
      if (!["android","desktop"].includes(String(body.kind))) return json(400,{error:"Select android or desktop"});
      const deviceToken=randomBytes(32).toString("hex");
      await db`INSERT INTO nova_sessions (token_hash, kind, expires) VALUES (${hash(deviceToken)}, ${String(body.kind)}, NOW()+INTERVAL '30 days')`;
      return json(201,{token:deviceToken,expiresInDays:30});
    }
    if (endpoint === "heartbeat" && request.method === "POST" && kind === "desktop") {
      if (!["online","degraded","shutdown"].includes(String(body.state))) return json(400,{error:"Invalid state"});
      await db`INSERT INTO nova_presence (id, seen, state) VALUES ('desktop', NOW(), ${String(body.state)}) ON CONFLICT(id) DO UPDATE SET seen=NOW(),state=EXCLUDED.state`;
      return json(200,{ok:true});
    }
    if (endpoint === "status" && request.method === "GET") {
      if (!isOwner) {
        return json(200,{
          cloud:"cloud_connected",
          inferenceConfigured:
            process.env.NOVA_GEMINI_FREE_TIER_CONFIRMED === "true" &&
            !!process.env.NOVA_GEMINI_API_KEY &&
            !!process.env.NOVA_GEMINI_MODEL,
          computerOperations:false,
          isOwner:false,mustChangePassword
        });
      }
      const rows=await db`SELECT seen,state FROM nova_presence WHERE id='desktop'`;
      const presence=rows[0];
      return json(200,{cloud:"cloud_connected",desktop:availability(presence?.seen ? String(presence.seen) : null,String(presence?.state ?? "")),
        shutdownEvidence:presence?.state === "shutdown" ? "Desktop reported shutdown" : "No confirmed shutdown report",
        inferenceConfigured:process.env.NOVA_GEMINI_FREE_TIER_CONFIRMED === "true" && !!process.env.NOVA_GEMINI_API_KEY && !!process.env.NOVA_GEMINI_MODEL,
        computerOperations:false,isOwner});
    }
    if (endpoint === "users" && isOwner) {
      if (request.method === "GET")
        return json(200,{users:await db`SELECT id,email,label,enabled,daily_limit,created FROM nova_users ORDER BY created`});
      if (request.method === "POST") {
        const action = typeof body.action === "string" ? body.action : "";
        if (action === "create") {
          const uemail = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
          const label = typeof body.label === "string" ? body.label.trim() : "";
          const upassword = typeof body.password === "string" ? body.password : "";
          const daily_limit = typeof body.daily_limit === "number" ? Math.min(Math.max(1, Math.floor(body.daily_limit)), 50) : 10;
          if (!uemail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(uemail)) return json(400,{error:"Valid email required"});
          if (!label || label.length > 100) return json(400,{error:"Display name required (max 100 chars)"});
          if (!upassword || upassword.length < 8 || upassword.length > 1024) return json(400,{error:"Password required (8–1024 chars)"});
          const ownerEmail = (process.env.NOVA_OWNER_EMAIL || process.env.OWNER_EMAIL || "").toLowerCase();
          if (uemail === ownerEmail) return json(409,{error:"Cannot create a user account for the owner email"});
          const existing = await db`SELECT id FROM nova_users WHERE email=${uemail}`;
          if (existing.length) return json(409,{error:"Email already registered"});
          const count = await db`SELECT count(*) AS n FROM nova_users`;
          if (Number(count[0].n) >= 50) return json(409,{error:"User account limit reached (50)"});
          const pw_hash = await hashPassword(upassword);
          await db`INSERT INTO nova_users (email, label, pw_hash, daily_limit) VALUES (${uemail}, ${label}, ${pw_hash}, ${daily_limit})`;
          return json(201,{ok:true});
        }

        const rawId = body.id;
        const parsedId = typeof rawId === "number"
          ? rawId
          : typeof rawId === "string" && /^[1-9][0-9]*$/.test(rawId)
            ? Number(rawId)
            : NaN;

        const id = Number.isSafeInteger(parsedId) && parsedId > 0
          ? parsedId
          : null;

        if (id === null) return json(400,{error:"User id required"});

        if (action === "disable") {
          await db`WITH disabled AS (
            UPDATE nova_users SET enabled=false,session_version=session_version+1
            WHERE id=${id} RETURNING id
          )
          UPDATE nova_sessions SET revoked=true
          WHERE user_id IN (SELECT id FROM disabled)`;
          return json(200,{ok:true});
        }

        if (action === "enable") {
          await db`UPDATE nova_users SET enabled=true WHERE id=${id}`;
          return json(200,{ok:true});
        }

        if (action === "revoke-sessions") {
          await db`WITH changed AS (
            UPDATE nova_users
            SET session_version=session_version+1
            WHERE id=${id} RETURNING id
          )
          UPDATE nova_sessions SET revoked=true
          WHERE user_id IN (SELECT id FROM changed)`;
          return json(200,{ok:true});
        }

        if (action === "reset-password") {
          const np = typeof body.password === "string" ? body.password : "";

          if (!np || np.length < 8 || np.length > 1024)
            return json(400,{error:"New password required (8–1024 chars)"});

          await db`WITH changed AS (
            UPDATE nova_users
            SET pw_hash=${await hashPassword(np)},must_change_password=true,session_version=session_version+1
            WHERE id=${id} RETURNING id
          )
          UPDATE nova_sessions SET revoked=true
          WHERE user_id IN (SELECT id FROM changed)`;

          return json(200,{ok:true});
        }

        if (action === "delete") {
          await db`UPDATE nova_sessions SET revoked=true WHERE user_id=${id}`;
          await db`DELETE FROM nova_items WHERE user_id=${id}`;
          await db`DELETE FROM nova_users WHERE id=${id}`;
          return json(200,{ok:true});
        }
        return json(400,{error:"Unknown action"});
      }
    }
    if (endpoint === "sync" && kind !== "desktop") {
      if (request.method === "GET") {
        if (isOwner) return json(200,{items:await db`SELECT id,kind,content,updated FROM nova_items WHERE user_id IS NULL ORDER BY updated DESC LIMIT 100`});
        return json(200,{items:await db`SELECT id,kind,content,updated FROM nova_items WHERE user_id=${userId} ORDER BY updated DESC LIMIT 100`});
      }
      if (request.method === "POST" && validSync(body.kind,body.text,body.approved)) {
        const countRows = isOwner
          ? await db`SELECT count(*) AS n FROM nova_items WHERE user_id IS NULL`
          : await db`SELECT count(*) AS n FROM nova_items WHERE user_id=${userId}`;
        if (Number(countRows[0].n)>=1000) return json(409,{error:"Storage item limit reached; remove approved items first"});
        if (isOwner) await db`INSERT INTO nova_items(kind,content) VALUES (${String(body.kind)},${String(body.text)})`;
        else await db`INSERT INTO nova_items(kind,content,user_id) VALUES (${String(body.kind)},${String(body.text)},${userId})`;
        return json(201,{ok:true});
      }
      if (request.method === "DELETE" && Number.isSafeInteger(body.id)) {
        if (isOwner) await db`DELETE FROM nova_items WHERE id=${Number(body.id)} AND user_id IS NULL`;
        else await db`DELETE FROM nova_items WHERE id=${Number(body.id)} AND user_id=${userId}`;
        return json(200,{ok:true});
      }
      return json(400,{error:"Explicit approval, supported kind and bounded text required"});
    }
    if (endpoint === "chat" && request.method === "POST" && kind !== "desktop") {
      if (body.cloudConsent !== true || typeof body.text !== "string" || !body.text.trim() || body.text.length>8000) return json(400,{error:"Text and explicit cloud consent required"});
      const model=process.env.NOVA_GEMINI_MODEL;
      if (process.env.NOVA_GEMINI_FREE_TIER_CONFIRMED !== "true" || !process.env.NOVA_GEMINI_API_KEY || !model || !/^[a-z0-9.-]+$/.test(model)) return json(503,{error:"Verified free-tier Gemini setup required"});
      if (!isOwner && userId !== null) {
        const uRows = await db`SELECT daily_limit FROM nova_users WHERE id=${userId} AND enabled=true`;
        if (!uRows.length) return json(401,{error:"Account disabled"});
        const userLimit = Math.min(Number(uRows[0].daily_limit) || 10, 50);
        if (!await limit(`gemini-day-user:${userId}`,userLimit,86400000)) return json(429,{error:"Your daily message limit reached; contact the account owner"});
      }
      if (!await limit("gemini-day",50,86400000)) return json(429,{error:"Local daily cap reached; no paid fallback"});
      const response=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,{
        method:"POST",headers:{"Content-Type":"application/json","x-goog-api-key":process.env.NOVA_GEMINI_API_KEY},
        signal:AbortSignal.timeout(25000),body:JSON.stringify({systemInstruction:{parts:[{text:NOVA_IDENTITY}]},contents:[{role:"user",parts:[{text:body.text}]}],generationConfig:{maxOutputTokens:2048}})});
      if (!response.ok) return json(response.status===429 ? 429 : 503,{error:"Gemini unavailable or quota exhausted; no provider fallback"});
      const data=await response.json() as {candidates?:{content?:{parts?:{text?:string}[]}}[]};
      const text=(data.candidates?.[0]?.content?.parts ?? []).map((p:{text?:string})=>p.text ?? "").join("").slice(0,16000);
      if (!text) return json(503,{error:"Gemini returned no answer"});
      return json(200,{text,stored:false});
    }
    return json(404,{error:"Capability unavailable"});
  } catch (error: unknown) {
    const err = error as { code?: unknown };
    const code = typeof err?.code === "string"
      && /^[A-Z0-9]{5}$/.test(err.code)
      ? err.code : "UNKNOWN";

    console.error("[NOVA] Dependency failure", {
      endpoint: new URL(request.url).pathname.split("/").at(-1),
      code
    });

    return json(503, {
      error: "NOVA Cloud dependency unavailable"
    });
  }
}
export default toNodeHandler(handler);
