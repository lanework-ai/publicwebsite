-- 006: Linehaul Station client portal (lanework.ai/linehaulstation)
--
-- Everything lives in its own schema, `linehaulstation`, not `public`:
--   * Supabase's Data API exposes `public` to anyone holding the project's anon key,
--     and this database is shared with rapidrelay.ai. This schema is not in the
--     Data API's exposed-schemas list, RLS is on with no policies, and the anon and
--     authenticated roles get no privileges at all: three independent locks.
--   * Prisma connects as the owner role, which bypasses RLS, so the app is unaffected.
--
-- Additive only: creates a schema and tables, touches nothing in `public`.
-- Apply BEFORE deploying the code that uses it (same convention as 004 and 005):
--   node prisma/manual-migrations/run-migration.mjs prisma/manual-migrations/006_linehaulstation.sql
-- or paste into the Supabase SQL editor. Safe to re-run.

BEGIN;

CREATE SCHEMA IF NOT EXISTS linehaulstation;

-- Client organizations ("Jeff's company").
CREATE TABLE IF NOT EXISTS linehaulstation.orgs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- One named person per account. password_hash is NULL until the invite is completed.
CREATE TABLE IF NOT EXISTS linehaulstation.users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES linehaulstation.orgs(id) ON DELETE CASCADE ON UPDATE CASCADE,
  email          text NOT NULL UNIQUE CHECK (email = lower(email)),
  name           text NOT NULL,
  password_hash  text,
  active         boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_seen_at   timestamptz
);
CREATE INDEX IF NOT EXISTS users_org_id_idx ON linehaulstation.users (org_id);

-- Single-use invite links. Only the SHA-256 of the token is stored.
CREATE TABLE IF NOT EXISTS linehaulstation.invites (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES linehaulstation.users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS invites_user_id_idx ON linehaulstation.invites (user_id);

-- Sign-in sessions. Only the SHA-256 of the cookie token is stored.
CREATE TABLE IF NOT EXISTS linehaulstation.sessions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES linehaulstation.users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  token_hash    text NOT NULL UNIQUE,
  expires_at    timestamptz NOT NULL,
  refreshed_at  timestamptz NOT NULL DEFAULT now(),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON linehaulstation.sessions (user_id);

-- Sign-in rate limiting. ip_hash is salted (RATE_LIMIT_SALT); raw IPs are not kept here.
CREATE TABLE IF NOT EXISTS linehaulstation.login_attempts (
  id       bigserial PRIMARY KEY,
  ip_hash  text NOT NULL,
  email    text NOT NULL,
  success  boolean NOT NULL,
  at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_attempts_ip_hash_at_idx ON linehaulstation.login_attempts (ip_hash, at);
CREATE INDEX IF NOT EXISTS login_attempts_email_at_idx ON linehaulstation.login_attempts (email, at);

-- Clickwrap record. Insert-only: rows are never updated or deleted by the app.
CREATE TABLE IF NOT EXISTS linehaulstation.terms_acceptances (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES linehaulstation.users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  terms_version    text NOT NULL,
  privacy_version  text NOT NULL,
  accepted_at      timestamptz NOT NULL DEFAULT now(),
  ip               text,
  user_agent       text
);
CREATE INDEX IF NOT EXISTS terms_acceptances_user_id_accepted_at_idx ON linehaulstation.terms_acceptances (user_id, accepted_at DESC);

-- The carrier dataset: a single row, replaced by the admin upload.
CREATE TABLE IF NOT EXISTS linehaulstation.dataset (
  id           smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  carriers     jsonb NOT NULL,
  version      text NOT NULL,
  row_count    integer NOT NULL,
  uploaded_at  timestamptz NOT NULL DEFAULT now()
);

-- Notes shared within an organization. Shape mirrors the shortlist page's own:
-- { id, text, by, at, kind, edited, editedBy, updatedAt }.
CREATE TABLE IF NOT EXISTS linehaulstation.notes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES linehaulstation.orgs(id) ON DELETE CASCADE ON UPDATE CASCADE,
  dot         text NOT NULL,
  text        text NOT NULL,
  by_name     text NOT NULL,
  by_user_id  uuid REFERENCES linehaulstation.users(id) ON DELETE SET NULL ON UPDATE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('web', 'reviewer')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  edited      boolean NOT NULL DEFAULT false,
  edited_by   text,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE INDEX IF NOT EXISTS notes_org_idx ON linehaulstation.notes (org_id) WHERE deleted_at IS NULL;

-- Review status per carrier per organization. A missing row means 'none'.
CREATE TABLE IF NOT EXISTS linehaulstation.statuses (
  org_id      uuid NOT NULL REFERENCES linehaulstation.orgs(id) ON DELETE CASCADE ON UPDATE CASCADE,
  dot         text NOT NULL,
  status      text NOT NULL CHECK (status IN ('none', 'to-contact', 'contacted', 'not-fit')),
  updated_by  text,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, dot)
);

-- Usage events (the source of truth for the admin activity view).
CREATE TABLE IF NOT EXISTS linehaulstation.events (
  id       bigserial PRIMARY KEY,
  user_id  uuid REFERENCES linehaulstation.users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  org_id   uuid REFERENCES linehaulstation.orgs(id) ON DELETE CASCADE ON UPDATE CASCADE,
  event    text NOT NULL,
  props    jsonb NOT NULL DEFAULT '{}'::jsonb,
  at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS events_user_id_at_idx ON linehaulstation.events (user_id, at);
CREATE INDEX IF NOT EXISTS events_at_idx ON linehaulstation.events (at);

-- Active (visible-tab) seconds per person per America/Chicago day.
CREATE TABLE IF NOT EXISTS linehaulstation.daily_active (
  user_id  uuid NOT NULL REFERENCES linehaulstation.users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  day      date NOT NULL,
  seconds  integer NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);

-- One row per digest day, so a digest is never sent twice.
CREATE TABLE IF NOT EXISTS linehaulstation.digest_runs (
  day      date PRIMARY KEY,
  ran_at   timestamptz NOT NULL DEFAULT now(),
  sent     boolean NOT NULL,
  summary  text
);

-- Lock it down: RLS on with no policies (deny-all for non-owner roles)...
ALTER TABLE linehaulstation.orgs              ENABLE ROW LEVEL SECURITY;
ALTER TABLE linehaulstation.users             ENABLE ROW LEVEL SECURITY;
ALTER TABLE linehaulstation.invites           ENABLE ROW LEVEL SECURITY;
ALTER TABLE linehaulstation.sessions          ENABLE ROW LEVEL SECURITY;
ALTER TABLE linehaulstation.login_attempts    ENABLE ROW LEVEL SECURITY;
ALTER TABLE linehaulstation.terms_acceptances ENABLE ROW LEVEL SECURITY;
ALTER TABLE linehaulstation.dataset           ENABLE ROW LEVEL SECURITY;
ALTER TABLE linehaulstation.notes             ENABLE ROW LEVEL SECURITY;
ALTER TABLE linehaulstation.statuses          ENABLE ROW LEVEL SECURITY;
ALTER TABLE linehaulstation.events            ENABLE ROW LEVEL SECURITY;
ALTER TABLE linehaulstation.daily_active      ENABLE ROW LEVEL SECURITY;
ALTER TABLE linehaulstation.digest_runs       ENABLE ROW LEVEL SECURITY;

-- ...and no privileges for anyone but the owner, now or for tables added later.
REVOKE ALL ON SCHEMA linehaulstation FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA linehaulstation FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA linehaulstation FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON SCHEMA linehaulstation FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA linehaulstation FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA linehaulstation FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA linehaulstation REVOKE ALL ON TABLES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA linehaulstation REVOKE ALL ON SEQUENCES FROM %I', r);
    END IF;
  END LOOP;
END $$;

COMMIT;
