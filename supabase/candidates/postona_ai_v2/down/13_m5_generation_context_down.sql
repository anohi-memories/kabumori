-- Reverses only M5 generation context. Disposable PG17 only.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
DO $$
BEGIN
  IF (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname=current_user) IS DISTINCT FROM false
     OR session_user IS DISTINCT FROM current_user
     OR (SELECT relowner FROM pg_catalog.pg_class WHERE oid='postona_x_resv.reservations'::regclass)
       IS DISTINCT FROM current_user::regrole::oid THEN
    RAISE EXCEPTION 'POSTONA_AI_V2_WORLD_OWNER_REQUIRED';
  END IF;
END;
$$;
GRANT postona_ai_g5_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
SET LOCAL ROLE postona_ai_g5_owner;
DROP FUNCTION postona_ai.generation_context_v2(uuid);
RESET ROLE;
REVOKE postona_ai_g5_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
REVOKE EXECUTE ON FUNCTION postona_ai.m4b_active_instance_v2(uuid,text) FROM postona_ai_g5_owner;
COMMIT;
