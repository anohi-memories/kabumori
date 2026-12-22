-- POSTONA M2 v2.5 candidate rollback. Disposable PG17 only.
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
GRANT postona_ai_g4_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
GRANT CREATE ON SCHEMA postona_ai TO postona_ai_g4_owner;
SET LOCAL ROLE postona_ai_g4_owner;
CREATE OR REPLACE FUNCTION postona_ai.g4_send_credential_source_v2(p_user uuid,p_provider text,p_social_account_id text)
RETURNS TABLE(code text,access_token text,refresh_generation bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
  SELECT 'CREDENTIAL_SOURCE_NOT_READY'::text,NULL::text,NULL::bigint;
$$;
RESET ROLE;
REVOKE CREATE ON SCHEMA postona_ai FROM postona_ai_g4_owner;
REVOKE postona_ai_g4_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
DROP FUNCTION postona_ai.send_credential_read_v2(uuid,text,text);
DROP FUNCTION postona_ai.x_access_expiry_v2(text);
COMMIT;
