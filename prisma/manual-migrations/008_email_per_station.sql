-- 008: one email address can have an account at each station.
--
-- Until now users.email was unique across the whole portal, so a person could
-- belong to one station only. Now each user row records its station (always its
-- organization's station, kept in step by a trigger), and the email is unique per
-- station. A person with accounts at both stations has two separate accounts:
-- separate passwords, sessions, terms acceptances and usage.
--
-- Additive for the code deployed before it, as long as no email is reused yet:
--   - users.station is filled for existing rows, and the trigger fills it for rows
--     the older code inserts without it;
--   - lookups by email alone still find exactly one row until an email is added at
--     a second station, which only the newer code does.
-- So: apply this, deploy the newer code, and only then reuse an email.
--
-- Apply: node prisma/manual-migrations/run-migration.mjs prisma/manual-migrations/008_email_per_station.sql

BEGIN;

ALTER TABLE linehaulstation.users ADD COLUMN IF NOT EXISTS station text;
UPDATE linehaulstation.users u SET station = o.station
  FROM linehaulstation.orgs o
  WHERE o.id = u.org_id AND u.station IS DISTINCT FROM o.station;
ALTER TABLE linehaulstation.users ALTER COLUMN station SET NOT NULL;

-- A user's station is always its organization's station.
CREATE OR REPLACE FUNCTION linehaulstation.set_user_station() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
BEGIN
  SELECT o.station INTO NEW.station FROM linehaulstation.orgs o WHERE o.id = NEW.org_id;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS users_set_station ON linehaulstation.users;
CREATE TRIGGER users_set_station
  BEFORE INSERT OR UPDATE OF org_id, station ON linehaulstation.users
  FOR EACH ROW EXECUTE FUNCTION linehaulstation.set_user_station();

-- Unique per station instead of across the portal.
ALTER TABLE linehaulstation.users DROP CONSTRAINT IF EXISTS users_email_key;
CREATE UNIQUE INDEX IF NOT EXISTS users_email_station_key ON linehaulstation.users (email, station);

COMMIT;

-- No new tables: the row-level security and privileges from 006 still apply.
-- The function only runs as a trigger; nothing can call it through the API.
REVOKE ALL ON FUNCTION linehaulstation.set_user_station() FROM PUBLIC;
