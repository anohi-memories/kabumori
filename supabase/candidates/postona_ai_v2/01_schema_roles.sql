-- POSTONA M2 v2.2 SOURCE CANDIDATE ONLY. Disposable PG17 only.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
DO $$
BEGIN
  IF (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname = current_user) IS DISTINCT FROM false
     OR (SELECT relowner FROM pg_catalog.pg_class WHERE oid = 'postona_x_resv.reservations'::regclass)
        IS DISTINCT FROM current_user::regrole::oid THEN
    RAISE EXCEPTION 'POSTONA_AI_V2_WORLD_OWNER_REQUIRED';
  END IF;
END;
$$;

CREATE ROLE postona_ai_g5_owner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE postona_ai_stop_owner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE postona_ai_g3_owner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE postona_ai_g4_owner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE postona_ai_daily_runner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

CREATE SCHEMA postona_ai;
REVOKE ALL ON SCHEMA postona_ai FROM PUBLIC, anon, authenticated, service_role;
-- Temporary SET membership is confined to the respective DDL transaction.
GRANT USAGE ON SCHEMA postona_ai TO postona_ai_g5_owner, postona_ai_stop_owner, postona_ai_g3_owner, postona_ai_g4_owner;
-- v2.5: existing G5 private functions stay owner-only (G4 006/007 and the G3/G5 preflights pin that ACL).
CREATE FUNCTION postona_ai.lifecycle_lock_v2(p_user uuid) RETURNS public.common_accounts
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
  SELECT private.account_lifecycle_lock(p_user,false);
$$;
CREATE FUNCTION postona_ai.brand_owner_v2(p_brand text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
  SELECT private.account_lifecycle_brand_owner(p_brand);
$$;
CREATE FUNCTION postona_ai.service_verdict_v2(p_user uuid,p_brand text,p_service text,p_lifecycle_version bigint) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
  SELECT private.postona_personal_worker_verdict(p_user,p_brand,p_service,p_lifecycle_version);
$$;
-- M3a: one enrollment of the service. It never repeats: an ended service reopens with a new activated_at.
CREATE FUNCTION postona_ai.service_instance_v2(p_user uuid) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
  SELECT e.activated_at FROM public.service_entitlements e WHERE e.user_id=p_user AND e.service_key='x_autopost' AND e.status='active';
$$;
REVOKE ALL ON FUNCTION postona_ai.service_instance_v2(uuid) FROM PUBLIC,anon,authenticated,service_role;
-- public.social_accounts has RLS and no policy for the M2 roles: read it only through the table owner.
CREATE FUNCTION postona_ai.social_account_find_v2(p_brand text,p_provider text,p_preferred text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
  SELECT s.id FROM public.social_accounts s WHERE s.brand_id=p_brand AND s.platform=p_provider AND (p_preferred IS NULL OR s.id=p_preferred); $$;
CREATE FUNCTION postona_ai.social_account_ready_v2(p_brand text,p_provider text,p_social_account_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
  SELECT EXISTS(SELECT 1 FROM public.social_accounts s WHERE s.id=p_social_account_id AND s.brand_id=p_brand AND s.platform=p_provider
    AND s.connection_status='identity_verified' AND s.verified_at IS NOT NULL AND s.platform_user_id IS NOT NULL
    AND s.last_connection_error_code IS NULL AND (s.platform<>'x' OR s.publish_enabled)); $$;
REVOKE ALL ON FUNCTION postona_ai.social_account_find_v2(text,text,text),postona_ai.social_account_ready_v2(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION postona_ai.lifecycle_lock_v2(uuid),postona_ai.brand_owner_v2(text),postona_ai.service_verdict_v2(uuid,text,text,bigint)
  FROM PUBLIC,anon,authenticated,service_role;
-- M2g: earlier worlds have no physical refresh coordination. 09 replaces this body.
CREATE FUNCTION postona_ai.x_access_gate_v2(p_social_account_id text) RETURNS text
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
  SELECT 'ready'::text;
$$;
REVOKE ALL ON FUNCTION postona_ai.x_access_gate_v2(text) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
