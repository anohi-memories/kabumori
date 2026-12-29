-- PG17 candidate only. Stop all candidate readers first.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
DO $$
BEGIN
  IF session_user <> current_user OR (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) IS DISTINCT FROM false
    OR (SELECT proowner FROM pg_proc WHERE oid='postona_ai.due_runs_v2(int)'::regprocedure)
       IS DISTINCT FROM 'postona_ai_g3_owner'::regrole::oid
  THEN RAISE EXCEPTION 'QUEUE_OWNER_REQUIRED'; END IF;
END $$;
GRANT postona_ai_g5_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
GRANT postona_ai_g3_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
GRANT CREATE ON SCHEMA postona_ai TO postona_ai_g5_owner,postona_ai_g3_owner;
SET LOCAL ROLE postona_ai_g3_owner;
DROP FUNCTION postona_ai.due_provider_runs_v2(text[],int);
RESET ROLE;
SET LOCAL ROLE postona_ai_g5_owner;
DROP FUNCTION postona_ai.reservation_matches_v2(uuid,text,uuid,uuid);
RESET ROLE;
REVOKE CREATE ON SCHEMA postona_ai FROM postona_ai_g5_owner,postona_ai_g3_owner;
REVOKE postona_ai_g5_owner,postona_ai_g3_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
COMMIT;
