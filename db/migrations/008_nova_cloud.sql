-- REVIEW ONLY: not applied automatically. Existing single-owner KCxLabs database.
CREATE TABLE IF NOT EXISTS nova_sessions (token_hash text PRIMARY KEY, kind text NOT NULL CHECK(kind IN ('browser','android','desktop')), expires timestamptz NOT NULL, revoked boolean NOT NULL DEFAULT false);
CREATE TABLE IF NOT EXISTS nova_limits (key text PRIMARY KEY, count integer NOT NULL, expires timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS nova_presence (id text PRIMARY KEY, seen timestamptz NOT NULL, state text NOT NULL CHECK(state IN ('online','degraded','shutdown')));
CREATE TABLE IF NOT EXISTS nova_items (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, kind text NOT NULL CHECK(kind IN ('memory','preference','project','conversation')), content text NOT NULL CHECK(length(content)<=8000), updated timestamptz NOT NULL DEFAULT NOW());
-- Maintenance: remove expired rate-limit/session rows using a separately reviewed maintenance job.
