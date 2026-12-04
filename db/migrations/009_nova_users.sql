-- Migration 009: NOVA user accounts
-- Adds invited-user accounts, scopes sessions and sync items to users

CREATE TABLE IF NOT EXISTS nova_users (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email       text NOT NULL UNIQUE,
  label       text NOT NULL,
  pw_hash     text NOT NULL,
  enabled     boolean NOT NULL DEFAULT true,
  daily_limit integer NOT NULL DEFAULT 10,
  created     timestamptz NOT NULL DEFAULT NOW()
);

ALTER TABLE nova_sessions
  ADD COLUMN IF NOT EXISTS user_id bigint REFERENCES nova_users(id) ON DELETE CASCADE;

ALTER TABLE nova_items
  ADD COLUMN IF NOT EXISTS user_id bigint REFERENCES nova_users(id) ON DELETE CASCADE;
