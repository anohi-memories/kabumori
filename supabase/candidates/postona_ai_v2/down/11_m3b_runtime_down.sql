-- Reverses only M3b. Disposable PG17 only.
BEGIN;
SET LOCAL search_path='';
SET LOCAL lock_timeout='3s';
DO $$
BEGIN
  IF (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname=current_user) IS DISTINCT FROM false
     OR current_user IS DISTINCT FROM session_user
     OR (SELECT relowner FROM pg_catalog.pg_class WHERE oid='postona_x_resv.reservations'::regclass)
       IS DISTINCT FROM current_user::regrole::oid THEN RAISE EXCEPTION 'POSTONA_AI_V2_WORLD_OWNER_REQUIRED'; END IF;
END;
$$;
GRANT postona_ai_g5_owner,postona_ai_g3_owner,postona_ai_stop_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
SET LOCAL ROLE postona_ai_g5_owner;
DROP FUNCTION postona_ai.generation_claim_v2(int),postona_ai.generation_save_v2(uuid,jsonb),postona_ai.generation_fail_v2(uuid,text),postona_ai.generation_sweep_v2();
DROP FUNCTION postona_ai.slot_times_v2(jsonb,jsonb),postona_ai.m3b_consent_instance_matches(uuid,jsonb);
DROP TABLE postona_ai.generation_claims_v2;
RESET ROLE;
SET LOCAL ROLE postona_ai_g3_owner;
DROP FUNCTION postona_ai.due_runs_v2(int),postona_ai.threads_send_identity_v2(uuid,uuid),postona_ai.publish_check_v2(uuid,uuid);
DROP FUNCTION postona_ai.m3b_threads_context(uuid,uuid);
REVOKE EXECUTE ON FUNCTION postona_ai.x_quota_full_v2(uuid) FROM postona_ai_g5_owner;
RESET ROLE;
SET LOCAL ROLE postona_ai_stop_owner;
REVOKE EXECUTE ON FUNCTION postona_ai.ai_not_stopped_v2(uuid,text,text) FROM postona_ai_g5_owner;
RESET ROLE;
DROP FUNCTION postona_ai.m3b_threads_identity_internal(uuid,text,text,text);
REVOKE postona_ai_g5_owner,postona_ai_g3_owner,postona_ai_stop_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
COMMIT;
