-- OLISKEY Alpha Neon Auth compatibility layer.
-- Run only on the isolated alpha-migration-clean branch before restoring app schemas.
-- Never create or write to tables inside neon_auth: Neon Managed Better Auth owns them.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
  END IF;
END
$$;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS app_private;

-- Stable OLISKEY UUIDs remain the owners of all existing financial and trading rows.
-- This is an app-owned compatibility table, NOT a copy of Neon Managed Auth's schema.
CREATE TABLE IF NOT EXISTS auth.users (
  id uuid PRIMARY KEY,
  email text UNIQUE,
  encrypted_password text,
  raw_user_meta_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Link a verified Neon Auth identity to one stable OLISKEY UUID.
-- The backend alone may write this table after verifying a Neon Auth session.
CREATE TABLE IF NOT EXISTS app_private.neon_auth_identity (
  app_user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  neon_auth_user_id text NOT NULL UNIQUE,
  linked_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON SCHEMA app_private FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL TABLES IN SCHEMA app_private FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SCHEMA auth FROM PUBLIC, anon, authenticated;
REVOKE ALL ON auth.users FROM PUBLIC, anon, authenticated;

-- Neon Data API passes verified JWT claims as request.jwt.claims.
-- Support request.jwt.claim.sub as well for PostgREST-compatible callers.
CREATE OR REPLACE FUNCTION auth.jwt()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  raw_claims text;
BEGIN
  raw_claims := current_setting('request.jwt.claims', true);
  IF raw_claims IS NULL OR raw_claims = '' THEN
    RETURN '{}'::jsonb;
  END IF;
  RETURN raw_claims::jsonb;
EXCEPTION WHEN invalid_text_representation THEN
  RETURN '{}'::jsonb;
END;
$$;

CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app_private, auth
AS $$
DECLARE
  v_sub text;
  v_claims jsonb;
  v_id uuid;
BEGIN
  v_claims := auth.jwt();
  v_sub := COALESCE(
    NULLIF(current_setting('request.jwt.claim.sub', true), ''),
    NULLIF(v_claims ->> 'sub', '')
  );
  IF v_sub IS NULL THEN
    RETURN NULL;
  END IF;

  -- Neon Auth user IDs are UUIDs too, so resolve the Neon-to-OLISKEY mapping first.
  SELECT app_user_id INTO v_id
  FROM app_private.neon_auth_identity
  WHERE neon_auth_user_id = v_sub;
  IF FOUND THEN
    RETURN v_id;
  END IF;

  -- Local UUID-subject compatibility for trusted app JWT integrations.
  IF v_sub ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}
END;
$$;

CREATE OR REPLACE FUNCTION auth.role()
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(auth.jwt() ->> 'role', '')
  );
$$;

REVOKE ALL ON FUNCTION auth.jwt() FROM PUBLIC;
REVOKE ALL ON FUNCTION auth.uid() FROM PUBLIC;
REVOKE ALL ON FUNCTION auth.role() FROM PUBLIC;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.jwt() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.role() TO anon, authenticated, service_role;

-- No identity mapping is inserted here. It must be created only after a verified Neon session.
 THEN
    RETURN v_sub::uuid;
  END IF;

  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION auth.role()
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(auth.jwt() ->> 'role', '')
  );
$$;

REVOKE ALL ON FUNCTION auth.jwt() FROM PUBLIC;
REVOKE ALL ON FUNCTION auth.uid() FROM PUBLIC;
REVOKE ALL ON FUNCTION auth.role() FROM PUBLIC;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.jwt() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.role() TO anon, authenticated, service_role;

-- No identity mapping is inserted here. It must be created only after a verified Neon session.
