import { randomBytes, createHash } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { verifyPassword } from "../media-api/_lib/auth.js";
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
      if (!await limit("owner-login", 12, 600000)) return json(429, {error:"Login rate limit; wait ten minutes"});
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      const password = typeof body.password === "string" ? body.password : "";
      const novaEmail = (process.env.NOVA_OWNER_EMAIL || process.env.OWNER_EMAIL || "").toLowerCase();
      if (!process.env.NOVA_OWNER_PASSWORD_HASH || !novaEmail) return json(503, {error:"Owner password setup required"});
      if (!password || password.length > 1024 || email !== novaEmail || !await verifyPassword(password, process.env.NOVA_OWNER_PASSWORD_HASH)) return json(401, {error:"Invalid credentials"});
      const token = randomBytes(32).toString("hex");
      await db`INSERT INTO nova_sessions (token_hash, kind, expires) VALUES (${hash(token)}, 'browser', NOW() + INTERVAL '12 hours')`;
      return json(200, {ok:true}, {"Set-Cookie":cookie(token,43200)});
    }
    const token = bearer ?? parseCookie(request.headers.get("cookie"), COOKIE);
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return json(401, {error:"Owner sign-in required"});
    const sessions = await db`SELECT kind FROM nova_sessions WHERE token_hash=${hash(token)} AND expires>NOW() AND revoked=false`;
    if (!sessions.length) return json(401, {error:"Session expired or revoked"});
    const kind = String(sessions[0].kind);
    if (!await limit(`session:${hash(token)}`,120,60000)) return json(429, {error:"Request limit reached"});
    if (endpoint === "logout" && request.method === "POST") {
      await db`UPDATE nova_sessions SET revoked=true WHERE token_hash=${hash(token)}`;
      return json(200,{ok:true},{"Set-Cookie":cookie("",0)});
    }
    if (endpoint === "revoke-all" && request.method === "POST" && kind === "browser") {
      await db`UPDATE nova_sessions SET revoked=true`;
      return json(200,{ok:true},{"Set-Cookie":cookie("",0)});
    }
    if (endpoint === "device" && request.method === "POST" && kind === "browser") {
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
      const rows=await db`SELECT seen,state FROM nova_presence WHERE id='desktop'`;
      const presence=rows[0];
      return json(200,{cloud:"cloud_connected",desktop:availability(presence?.seen ? String(presence.seen) : null,String(presence?.state ?? "")),
        shutdownEvidence:presence?.state === "shutdown" ? "Desktop reported shutdown" : "No confirmed shutdown report",
        inferenceConfigured:process.env.NOVA_GEMINI_FREE_TIER_CONFIRMED === "true" && !!process.env.NOVA_GEMINI_API_KEY && !!process.env.NOVA_GEMINI_MODEL,
        computerOperations:false});
    }
    if (endpoint === "sync" && kind !== "desktop") {
      if (request.method === "GET") return json(200,{items:await db`SELECT id,kind,content,updated FROM nova_items ORDER BY updated DESC LIMIT 100`});
      if (request.method === "POST" && validSync(body.kind,body.text,body.approved)) {
        const count=await db`SELECT count(*) AS n FROM nova_items`;
        if (Number(count[0].n)>=1000) return json(409,{error:"Storage item limit reached; remove approved items first"});
        await db`INSERT INTO nova_items(kind,content) VALUES (${String(body.kind)},${String(body.text)})`;
        return json(201,{ok:true});
      }
      if (request.method === "DELETE" && Number.isSafeInteger(body.id)) { await db`DELETE FROM nova_items WHERE id=${Number(body.id)}`; return json(200,{ok:true}); }
      return json(400,{error:"Explicit approval, supported kind and bounded text required"});
    }
    if (endpoint === "chat" && request.method === "POST" && kind !== "desktop") {
      if (body.cloudConsent !== true || typeof body.text !== "string" || !body.text.trim() || body.text.length>8000) return json(400,{error:"Text and explicit cloud consent required"});
      const model=process.env.NOVA_GEMINI_MODEL;
      if (process.env.NOVA_GEMINI_FREE_TIER_CONFIRMED !== "true" || !process.env.NOVA_GEMINI_API_KEY || !model || !/^[a-z0-9.-]+$/.test(model)) return json(503,{error:"Verified free-tier Gemini setup required"});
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
  } catch { return json(503,{error:"NOVA Cloud dependency unavailable"}); }
}
export default toNodeHandler(handler);
