-- Migration 010: NOVA mandatory password change
-- Invited accounts must replace their temporary password.

ALTER TABLE nova_users
  ADD COLUMN IF NOT EXISTS must_change_password
  boolean NOT NULL DEFAULT true;

-- Invalidate sessions when account security settings change.

ALTER TABLE nova_users
  ADD COLUMN IF NOT EXISTS session_version
  bigint NOT NULL DEFAULT 1;

ALTER TABLE nova_sessions
  ADD COLUMN IF NOT EXISTS session_version bigint;
