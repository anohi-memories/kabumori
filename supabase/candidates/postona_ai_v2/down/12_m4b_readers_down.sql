-- Reverses only M4b. Disposable PG17 only.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
DO $$
BEGIN
  IF (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname=current_user) IS DISTINCT FROM false
     OR session_user IS DISTINCT FROM current_user
     OR (SELECT proowner FROM pg_catalog.pg_proc WHERE oid='postona_ai.ai_overview_v2(text)'::regprocedure)
       IS DISTINCT FROM current_user::regrole::oid THEN
    RAISE EXCEPTION 'POSTONA_AI_V2_WORLD_OWNER_REQUIRED';
  END IF;
END;
$$;
DROP FUNCTION postona_ai.ai_overview_v2(text),postona_ai.ai_posts_v2(text,timestamptz,timestamptz);
DROP FUNCTION postona_ai.m4b_connection_v2(uuid,text,text),postona_ai.m4b_reader_user_v2(text),
  postona_ai.m4b_active_instance_v2(uuid,text);
GRANT postona_ai_stop_owner,postona_ai_g3_owner,postona_ai_g5_owner TO CURRENT_USER
  WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
SET LOCAL ROLE postona_ai_stop_owner;
DROP FUNCTION postona_ai.m4b_read_controls_v2(uuid,text);
SET LOCAL ROLE postona_ai_g3_owner;
DROP FUNCTION postona_ai.m4b_read_quota_v2(uuid,date),
  postona_ai.m4b_read_reservations_v2(uuid,text,timestamptz,timestamptz);
SET LOCAL ROLE postona_ai_g5_owner;
DROP FUNCTION postona_ai.m4b_read_settings_v2(uuid,text,text,text,text,timestamptz),
  postona_ai.m4b_read_bodies_v2(uuid,text,uuid[]),postona_ai.m4b_read_skips_v2(uuid,text,timestamptz,timestamptz);
RESET ROLE;
REVOKE postona_ai_stop_owner,postona_ai_g3_owner,postona_ai_g5_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
COMMIT;
