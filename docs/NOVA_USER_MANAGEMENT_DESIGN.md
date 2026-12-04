# NOVA User Management — Design

Branch: `feat/nova-users`
Status: Design — awaiting approval before implementation

## What it does

Owner-controlled access for invited users. No public registration. Owner is unchanged (env var credentials). Invited users have their own passwords and can use NOVA chat. Owner can create, list, and revoke invited users.

## What it does NOT do

- No public sign-up or self-registration
- No user-to-user visibility
- No role escalation (guests cannot invite others or manage users)
- No change to owner login path or owner session behavior
- No change to desktop/android device tokens

## Database change (migration 009)

```sql
CREATE TABLE IF NOT EXISTS nova_users (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email     text NOT NULL UNIQUE,
  label     text NOT NULL,                        -- display name set by owner
  pw_hash   text NOT NULL,                        -- scrypt hash, same format as NOVA_OWNER_PASSWORD_HASH
  enabled   boolean NOT NULL DEFAULT true,
  created   timestamptz NOT NULL DEFAULT NOW()
);
```

Sessions table gains a nullable `user_id` column linking to `nova_users`:

```sql
ALTER TABLE nova_sessions ADD COLUMN IF NOT EXISTS user_id bigint REFERENCES nova_users(id);
```

## Updated login flow

`POST /api/nova/login`:
1. If email matches `OWNER_EMAIL` env var → verify against `NOVA_OWNER_PASSWORD_HASH` (unchanged)
2. Otherwise → look up email in `nova_users` where `enabled=true`, verify password against stored hash
3. Session kind remains `'browser'`; owner sessions set `user_id = NULL`, guest sessions set `user_id = <id>`

## New owner-only endpoints

| Endpoint | Method | Auth | Purpose |
|---|---|---|---|
| `/api/nova/users` | GET | Owner browser session | List all invited users (id, email, label, enabled, created) |
| `/api/nova/users` | POST | Owner browser session | Create invited user `{email, label, password}` |
| `/api/nova/users/:id` | PATCH | Owner browser session | Enable/disable user `{enabled: bool}` |
| `/api/nova/users/:id` | DELETE | Owner browser session | Permanently remove user + revoke their sessions |

Owner-only check: `user_id IS NULL` on the authenticated session (owner sessions never have a user_id).

## Guest session constraints

Guests (user_id IS NOT NULL) cannot:
- Access `/api/nova/users` (any method)
- Call `/api/nova/device` (no device token issuance)
- Call `/api/nova/revoke-all`

Guests can:
- `/api/nova/status` (read-only)
- `/api/nova/chat` (Gemini, with daily cap shared across all sessions)
- `/api/nova/logout` (own session only)
- `/api/nova/sync` GET/POST/DELETE (own items only — requires adding `owner` column to nova_items, see below)

## nova_items ownership (optional — deferred)

For now, sync items remain owner-only (guests cannot access `/api/nova/sync`). Adding per-user sync is a separate task if needed.

## Rate limits

The existing `nova_limits` table covers all sessions. Guest daily Gemini cap shares the same `gemini-day` bucket as the owner — the 50 req/day cap covers all users combined. If per-user caps are needed, that is a separate task.

## Files to change

| File | Change |
|---|---|
| `db/migrations/009_nova_users.sql` | New — creates `nova_users`, alters `nova_sessions` |
| `server/nova-api/handler.ts` | Updated login, new `/users` and `/users/:id` routes, guest permission check |
| `src/components/pages/NovaPage.tsx` | Owner UI: user list, create form, enable/disable, delete |
| `docs/NOVA_MASTER_RUNBOOK.md` | Updated with user management section |

## Out of scope for this branch

- Email verification or invitation emails
- Password reset flow
- Per-user sync item isolation
- Per-user Gemini rate limits
- Audit log
