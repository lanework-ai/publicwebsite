-- 007: more than one station portal (lanework.ai/linehaulstation, /securedrophook).
--
-- Every organization belongs to exactly one station, and each station has its own
-- carrier dataset row. Users, sessions, notes, statuses and usage all hang off the
-- organization, so they follow its station without a column of their own.
--
-- Additive and safe to re-run. It also keeps the code deployed before it working:
--   - new columns default to 'linehaulstation', so the old code's inserts land there;
--   - West Memphis keeps dataset id = 1, which the old code reads and upserts by;
--     Secure Drop Hook takes id = 2.
-- Adding a column with a constant default is a catalog-only change (Postgres 11+),
-- so no table is rewritten or locked for long.
--
-- Apply: node prisma/manual-migrations/run-migration.mjs prisma/manual-migrations/007_station_key.sql
-- (or paste into the Supabase SQL editor). Before applying to production, check the
-- dataset constraint's name:
--   SELECT conname FROM pg_constraint WHERE conrelid = 'linehaulstation.dataset'::regclass;

BEGIN;

-- Organizations belong to one station.
ALTER TABLE linehaulstation.orgs ADD COLUMN IF NOT EXISTS station text NOT NULL DEFAULT 'linehaulstation';
DO $$ BEGIN
  ALTER TABLE linehaulstation.orgs
    ADD CONSTRAINT orgs_station_check CHECK (station IN ('linehaulstation', 'securedrophook'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS orgs_station_idx ON linehaulstation.orgs (station);

-- One carrier dataset row per station (was a single row, CHECK (id = 1)).
ALTER TABLE linehaulstation.dataset DROP CONSTRAINT IF EXISTS dataset_id_check;
ALTER TABLE linehaulstation.dataset ADD COLUMN IF NOT EXISTS station text NOT NULL DEFAULT 'linehaulstation';
DO $$ BEGIN
  ALTER TABLE linehaulstation.dataset
    ADD CONSTRAINT dataset_station_check CHECK (station IN ('linehaulstation', 'securedrophook'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE UNIQUE INDEX IF NOT EXISTS dataset_station_key ON linehaulstation.dataset (station);

-- Each station has its own Terms of Use and Privacy Notice, so an acceptance
-- records which station's documents were accepted.
ALTER TABLE linehaulstation.terms_acceptances ADD COLUMN IF NOT EXISTS station text NOT NULL DEFAULT 'linehaulstation';

COMMIT;

-- Row-level security and privileges from 006 cover these tables already: no new
-- tables, so nothing new is exposed to the anon or authenticated roles.
