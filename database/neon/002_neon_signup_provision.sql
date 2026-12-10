-- Create the OLISKEY-side records after a verified Neon Managed Auth signup.
-- Run only after the application schemas have been restored to the isolated Neon branch.
-- This function reads neon_auth but never writes to Neon Managed Auth tables.

CREATE OR REPLACE FUNCTION app_private.provision_neon_user(
  p_app_user_id uuid,
  p_neon_auth_user_id text,
  p_email text,
  p_full_name text,
  p_phone text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, app_private
AS $$
DECLARE
  v_verified_email text;
  v_start numeric(20,2);
  v_demo uuid;
BEGIN
  SELECT u.email
    INTO v_verified_email
    FROM neon_auth."user" u
   WHERE u.id::text = p_neon_auth_user_id
     AND lower(u.email) = lower(p_email)
     AND u."emailVerified" = true
   LIMIT 1;

  IF v_verified_email IS NULL THEN
    RAISE EXCEPTION 'NEON_IDENTITY_NOT_VERIFIED';
  END IF;

  IF EXISTS (
    SELECT 1 FROM app_private.neon_auth_identity
     WHERE app_user_id = p_app_user_id OR neon_auth_user_id = p_neon_auth_user_id
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'NEON_IDENTITY_ALREADY_LINKED';
  END IF;

  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (
    p_app_user_id,
    lower(v_verified_email),
    jsonb_strip_nulls(jsonb_build_object('full_name', p_full_name, 'phone', p_phone))
  );

  INSERT INTO app_private.neon_auth_identity (app_user_id, neon_auth_user_id)
  VALUES (p_app_user_id, p_neon_auth_user_id);

  SELECT demo_start_balance
    INTO v_start
    FROM public.platform_settings
   WHERE id;

  v_start := coalesce(v_start, 10000);

  INSERT INTO public.profiles (id, full_name, phone)
  VALUES (p_app_user_id, nullif(trim(p_full_name), ''), nullif(trim(p_phone), ''));

  INSERT INTO public.accounts (user_id, type, currency, balance)
  VALUES (p_app_user_id, 'DEMO', 'ALPHA', v_start)
  RETURNING id INTO v_demo;

  INSERT INTO public.accounts (user_id, type, currency)
  VALUES (p_app_user_id, 'NGN', 'NGN'), (p_app_user_id, 'USDT', 'USDT');

  UPDATE public.profiles
     SET active_account_id = v_demo
   WHERE id = p_app_user_id;

  INSERT INTO public.transactions (
    user_id, account_id, type, amount, balance_after, completed_at, metadata
  )
  VALUES (
    p_app_user_id, v_demo, 'demo_reset', v_start, v_start, now(),
    '{"reason":"signup"}'::jsonb
  );

  INSERT INTO public.user_tasks (user_id, task_id)
  SELECT p_app_user_id, t.id
    FROM public.tasks t
   WHERE t.is_active;

  RETURN p_app_user_id;
END;
$$;

REVOKE ALL ON FUNCTION app_private.provision_neon_user(uuid, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.provision_neon_user(uuid, text, text, text, text)
  TO service_role;
