-- POSTONA M2 v2.3 SOURCE CANDIDATE ONLY. Disposable PG17 only.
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
SET LOCAL ROLE postona_ai_g4_owner;
DROP FUNCTION postona_ai.x_credential_for_ai_start_v2(uuid,uuid);
DROP FUNCTION postona_ai.threads_credential_for_ai_start_v2(uuid,uuid);
DROP FUNCTION postona_ai.g4_send_credential_source_v2(uuid,text,text);
RESET ROLE;
REVOKE postona_ai_g4_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
COMMIT;
