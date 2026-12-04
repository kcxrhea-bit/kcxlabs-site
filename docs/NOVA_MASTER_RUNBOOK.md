# NOVA Cloud — Master Runbook

**Canonical infrastructure reference:** [`G:\KCxProjects\10-Infrastructure\KCxLabs-unification\docs\KCXLABS_INFRASTRUCTURE_RUNBOOK.md`](G:\KCxProjects\10-Infrastructure\KCxLabs-unification\docs\KCXLABS_INFRASTRUCTURE_RUNBOOK.md)

This document covers NOVA-specific configuration, deployment, and operations. It does not duplicate infrastructure facts already in the centralized runbook — read that first.

---

## 1. What NOVA Cloud Is

NOVA Cloud is a private owner-auth assistant at `/nova` on `kcxlabs.org`. It provides:

- Browser-based chat with a Gemini-powered assistant (`/api/nova/chat`)
- Desktop presence heartbeat (JARVIS PC reports online/offline/degraded state)
- Device token issuance for Android and Desktop clients
- Sync storage for memories, preferences, project context, and conversations

NOVA is a single-owner, private system. All endpoints require authentication. It is **not** a public feature.

---

## 2. Architecture

| Layer | Location |
|---|---|
| Frontend page | `src/components/pages/NovaPage.tsx` ⚠️ (inferred) |
| API handler | `server/nova-api/handler.ts` |
| Policy / identity | `server/nova-api/policy.ts` |
| Router registration | `api/router.ts` — `nova/*` routes |
| Database tables | `nova_sessions`, `nova_presence`, `nova_items`, `nova_limits` |
| Migration | `db/migrations/008_nova_cloud.sql` |
| Auth model | Separate from Media Center — own password hash and session table |

---

## 3. Environment Variables

All NOVA-specific. See `§7` of the centralized runbook for the full site-wide list.

| Variable | Type | Value / Source | Required |
|---|---|---|---|
| `NOVA_ENABLED` | Config | `"true"` | ✅ Required — absent or false returns 503 |
| `NOVA_OWNER_PASSWORD_HASH` | Secret | `G:\KCxProjects\02-AI-Knowledge\Mark-LVII-main\config\private\nova-cloud-owner-password.hash` | ✅ Required |
| `NOVA_GEMINI_API_KEY` | Secret | Google AI Studio — user provides | ✅ Required for `/chat` |
| `NOVA_GEMINI_MODEL` | Config | `gemini-3.5-flash-lite` | ✅ Required for `/chat` |
| `NOVA_GEMINI_FREE_TIER_CONFIRMED` | Config | `"true"` — intentional gate against paid usage | ✅ Required for `/chat` |
| `OWNER_EMAIL` | Secret | Same as site-wide `OWNER_EMAIL` (production value) | ✅ Required — used by NOVA login |
| `DATABASE_URL` | Secret | Neon preview branch connection string | ✅ Required |

**Security notes:**
- `NOVA_ENABLED` is a master gate. Remove or set to `"false"` to disable all NOVA endpoints with a safe 503.
- `NOVA_GEMINI_FREE_TIER_CONFIRMED` prevents accidental paid Gemini usage. Never set it without confirming free-tier eligibility.
- `NOVA_OWNER_PASSWORD_HASH` must start with `scrypt$`. Generate with `npm run auth:hash` or use the existing hash file.
- Daily rate limit: 50 Gemini requests per 24-hour window (hardcoded in `handler.ts`).

---

## 4. Database

### Tables (from `008_nova_cloud.sql`)

| Table | Purpose |
|---|---|
| `nova_sessions` | Auth sessions — browser (12h), android/desktop (30d). Stores token hash, never raw token. |
| `nova_limits` | Rate limiting buckets (login, per-session, gemini-day) |
| `nova_presence` | Desktop heartbeat — `desktop` row, `seen` timestamp, `state` enum (online/degraded/shutdown) |
| `nova_items` | Sync storage — kind, content, updated. Max 1000 rows, 8000 chars per item. |

### Migration

Applied manually via Neon Console → SQL Editor:
1. Open: [https://console.neon.tech](https://console.neon.tech) → project `kcxlabs-media`
2. Select the target branch (preview or production)
3. Paste and run `db/migrations/008_nova_cloud.sql`
4. Verify with: `SELECT table_name FROM information_schema.tables WHERE table_name LIKE 'nova_%';`

Migration 008 was applied to the **production** Neon branch on 2026-12-03. ✅

---

## 5. API Endpoints

Base path: `/api/nova/`

| Endpoint | Method | Auth | Purpose |
|---|---|---|---|
| `/api/nova/login` | POST | None | Owner login (email + password) → sets `__Secure-nova` cookie |
| `/api/nova/logout` | POST | Session | Revoke current session |
| `/api/nova/revoke-all` | POST | Browser session | Revoke all sessions |
| `/api/nova/device` | POST | Browser session | Issue 30-day device token (kind: `android` or `desktop`) |
| `/api/nova/heartbeat` | POST | Desktop token | Report desktop state (online/degraded/shutdown) |
| `/api/nova/status` | GET | Any session | Get cloud/desktop availability and inference config status |
| `/api/nova/sync` | GET | Non-desktop session | List sync items (last 100) |
| `/api/nova/sync` | POST | Non-desktop session | Add sync item (kind, text, approved=true required) |
| `/api/nova/sync` | DELETE | Non-desktop session | Delete sync item by id |
| `/api/nova/chat` | POST | Non-desktop session | Gemini chat (requires cloudConsent: true) |

### Auth details

- **Browser auth:** Cookie `__Secure-nova` — HttpOnly, Secure, SameSite=Strict, Path=/api/nova
- **Device/Desktop auth:** Bearer token in `Authorization: Bearer <64-hex-chars>`
- **Origin check:** Only `https://kcxlabs.org`, `https://www.kcxlabs.org`, `https://nova.kcxlabs.org` allowed

---

## 6. Gemini Model Configuration

Selected model: **`gemini-3.5-flash-lite`**

| Property | Value |
|---|---|
| Model ID | `gemini-3.5-flash-lite` |
| Tier | Free (confirmed) |
| RPM | 15 |
| RPD | 500 |
| TPM | 250,000 |
| NOVA daily cap | 50 requests (hardcoded in `handler.ts:89`) |

**Quota caution:** The 50 req/day cap is designed for text models. The 500 RPD free limit is the binding constraint, not the NOVA app-level cap. Do not raise the NOVA cap above 500.

API key source: Google AI Studio ([https://aistudio.google.com](https://aistudio.google.com)) → project "Vesper PC Assistant" (free tier confirmed).

---

## 7. Preview Deployment Procedure

### Step 1: Neon preview branch

1. Open [Neon Console](https://console.neon.tech) → project `kcxlabs-media` → **Branches**
2. Create branch from `production`, name it `feat/nova-cloud`
3. Apply migration 008 to the preview branch (it was applied to production, but preview branches fork from production after the last migration, so it should already be present — verify with `SELECT * FROM nova_sessions LIMIT 1;`)
4. Copy the connection string for the preview branch (`postgres://...`)

### Step 2: Configure env vars for `feat/nova-cloud`

Run these from the nova-cloud-branch directory:

```powershell
# Config values (not secrets — safe to pass inline)
# Already added automatically if setup script ran

# Secrets — run interactively, paste values when prompted
vercel env add DATABASE_URL preview --git-branch=feat/nova-cloud --type secret
vercel env add NOVA_OWNER_PASSWORD_HASH preview --git-branch=feat/nova-cloud --type secret
vercel env add OWNER_EMAIL preview --git-branch=feat/nova-cloud --type secret
vercel env add NOVA_GEMINI_API_KEY preview --git-branch=feat/nova-cloud --type secret
```

### Step 3: Push branch and test

```powershell
# From nova-cloud-branch directory
git push origin feat/nova-cloud
```

Vercel will generate a preview URL. Test:

```powershell
# Replace <PREVIEW_URL> with the actual Vercel preview URL
# 1. Status endpoint (no auth required... actually requires session, expect 401)
curl https://<PREVIEW_URL>/api/nova/status

# 2. Login
curl -X POST https://<PREVIEW_URL>/api/nova/login \
  -H "Content-Type: application/json" \
  -d '{"email":"<OWNER_EMAIL>","password":"<PASSWORD>"}'

# 3. Status with cookie
curl https://<PREVIEW_URL>/api/nova/status \
  -H "Cookie: __Secure-nova=<token>"

# 4. Chat (requires cloudConsent: true)
curl -X POST https://<PREVIEW_URL>/api/nova/chat \
  -H "Content-Type: application/json" \
  -H "Cookie: __Secure-nova=<token>" \
  -d '{"text":"Hello","cloudConsent":true}'
```

---

## 8. JARVIS Integration

NOVA presence is reported from JARVIS (the desktop PC assistant, `G:\KCxProjects\02-AI-Knowledge\Mark-LVII-main`).

The JARVIS plugin for NOVA heartbeats uses a Desktop device token (`kind: "desktop"`) issued via `/api/nova/device`. To set it up:

1. Log in via `/api/nova/login` from a browser session
2. POST to `/api/nova/device` with `{"kind":"desktop"}` to get a 30-day token
3. Store the token in JARVIS's config (never in source code)
4. JARVIS plugin sends `POST /api/nova/heartbeat` with `{"state":"online"}` periodically

---

## 9. Rollback and Disable

**Disable NOVA immediately (no redeploy):** Set `NOVA_ENABLED` to anything other than `"true"` → all NOVA endpoints return 503. The existing site and all other APIs are unaffected.

**Full removal:** Remove NOVA routes from `api/router.ts`, remove `server/nova-api/`, remove NOVA env vars. The 4 `nova_*` tables can remain in Neon (they don't affect other tables).

---

## 10. Deployment Status — feat/nova-cloud Preview

### Vercel env vars configured for `feat/nova-cloud` preview

| Variable | Status | Notes |
|---|---|---|
| `NOVA_ENABLED` | ✅ Added (Config, `true`) | 2026-12-03 |
| `NOVA_GEMINI_MODEL` | ✅ Added (Config, `gemini-3.5-flash-lite`) | 2026-12-03 |
| `NOVA_GEMINI_FREE_TIER_CONFIRMED` | ✅ Added (Config, `true`) | 2026-12-03 |
| `NOVA_OWNER_PASSWORD_HASH` | ✅ Added (Secret, from `config/private/nova-cloud-owner-password.hash`) | 2026-12-03 |
| `DATABASE_URL` | ⏳ **Pending — requires Neon preview branch** | See §7 step 1 |
| `OWNER_EMAIL` | ⏳ **Pending — same value as production `OWNER_EMAIL`** | See §7 step 2 |
| `NOVA_GEMINI_API_KEY` | ⏳ **Pending — from AI Studio "Vesper PC Assistant"** | See §7 step 3 |

### Remaining steps to complete preview deployment

1. **Neon preview branch:** Create from `production` in Neon Console → project `kcxlabs-media`. Name: `feat/nova-cloud`. Verify `nova_*` tables exist (migration 008 inherited from production). Copy connection string.
2. **Add 3 secrets** (from nova-cloud-branch directory):
   ```
   vercel env add DATABASE_URL preview --git-branch=feat/nova-cloud --type secret
   vercel env add OWNER_EMAIL preview --git-branch=feat/nova-cloud --type secret
   vercel env add NOVA_GEMINI_API_KEY preview --git-branch=feat/nova-cloud --type secret
   ```
3. **Push branch:** `git push origin feat/nova-cloud` — Vercel auto-builds preview.
4. **Test endpoints** (see §7 Step 3 above for curl commands).
5. **After preview passes:** apply migration 008 to Neon production (already done ✅), merge to `main`, push.

### Resume point for next session

- Working directory: `C:\Users\right\Documents\Codex\2026-11-17\inspect-my-kcxlabs-website-project-and\work\nova-cloud-branch`
- Branch: `feat/nova-cloud`
- Vercel project: `kcxrhea-5455s-projects/kcxlabs-site`
- Infrastructure runbook: `G:\KCxProjects\10-Infrastructure\KCxLabs-unification\docs\KCXLABS_INFRASTRUCTURE_RUNBOOK.md`
- Next action: add 3 secrets above, then push and test.

## 11. Change Log

| Date | Change |
|---|---|
| 2026-12-03 | Migration 008 applied to Neon production |
| 2026-12-03 | Runbook created; 4 env vars added to `feat/nova-cloud` preview; 3 secrets pending operator input |
| 2026-12-04 | NOVA Cloud live in production; owner login + chat verified |
| 2026-12-04 | NOVA_OWNER_EMAIL hotfix merged to main |
| 2026-12-04 | feat/nova-users: migration 009, user management endpoints, NovaPage Manage Users panel |

---

## 12. User Management (migration 009)

### Overview

Owner can invite users via the **Manage Users** panel at `/nova`. Each user has independent conversation history and sync items invisible to all others. No public registration.

### Database changes (migration 009)

Apply to Neon **preview** branch first, then **production** after preview passes.

```sql
-- paste contents of db/migrations/009_nova_users.sql
```

Steps:
1. Open Neon Console → project `kcxlabs-media` → select branch
2. Paste and run `db/migrations/009_nova_users.sql`
3. Verify: `SELECT column_name FROM information_schema.columns WHERE table_name='nova_sessions';` should include `user_id`

### New API endpoint

`GET /api/nova/users` — list users (owner only)
`POST /api/nova/users` — actions: `create`, `disable`, `enable`, `delete`, `reset-password`, `revoke-sessions` (owner only)

Registered in `api/router.ts` as `nova/users`.

### Auth changes

- Login now checks owner email first; falls back to `nova_users` table if email doesn't match owner
- Sessions carry `user_id` (NULL = owner); disabled accounts rejected immediately
- Device tokens and revoke-all restricted to owner only

### Sync isolation

- Owner sees only items where `user_id IS NULL`
- Users see only their own items (by `user_id`)
- Cross-user access is prevented server-side

### Rate limits

- Shared Gemini cap: 50 req/UTC day (all accounts combined)
- Per-user sub-cap: `daily_limit` column (default 10, max 50, configurable by owner)
- Owner has no per-user sub-cap (uses shared cap directly)
- User login: 5 attempts per 10 minutes per email (independent of owner-login bucket)

### Deployment checklist for user management

- [ ] Apply migration 009 to Neon **preview** branch
- [ ] Push `feat/nova-users` branch → Vercel preview build
- [ ] Log in as owner, verify Manage Users panel loads
- [ ] Create a test user account, log in as that user, verify chat works
- [ ] Verify owner conversation history not visible to test user
- [ ] Disable test user, verify their session is rejected
- [ ] Delete test user, verify cleanup
- [ ] Request approval to merge to main and apply migration 009 to production

---

## 13. Production Status (as of 2026-12-04)

| Item | Status |
|---|---|
| NOVA Cloud live at kcxlabs.org/nova | ✅ Verified 2026-12-04 |
| Owner login + Gemini chat on production | ✅ Verified by operator 2026-12-04 |
| Migration 008 on production Neon | ✅ Applied 2026-12-03 |
| Migration 009 on production Neon | ⏳ Pending — apply after preview passes |
| feat/nova-users preview deployment | ⏳ Pending — operator must push branch |
| User management preview tested | ⏳ Pending |

