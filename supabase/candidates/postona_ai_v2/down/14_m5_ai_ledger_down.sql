-- Reverse only the M5 claim-bound ledger wrappers. Common ledger is unchanged.
BEGIN;
SET LOCAL search_path='';
SET LOCAL lock_timeout='3s';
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
DROP FUNCTION postona_ai.generation_ai_reserve_v2(uuid,integer,text,numeric);
DROP FUNCTION postona_ai.generation_ai_mark_sent_v2(uuid,integer);
DROP FUNCTION postona_ai.generation_ai_settle_v2(uuid,integer,jsonb);
DROP FUNCTION postona_ai.generation_ai_release_v2(uuid,integer);
DROP FUNCTION postona_ai.generation_ai_authorize_v2(uuid);
RESET ROLE;
REVOKE postona_ai_g5_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
DROP FUNCTION postona_ai.generation_ai_ledger_internal_v2(text,uuid,integer,uuid,timestamptz,text,numeric,jsonb);
COMMIT;
