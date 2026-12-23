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

DROP FUNCTION postona_ai.social_account_ready_v2(text,text,text),postona_ai.social_account_find_v2(text,text,text),postona_ai.service_verdict_v2(uuid,text,text,bigint),postona_ai.brand_owner_v2(text),postona_ai.lifecycle_lock_v2(uuid);
DROP FUNCTION postona_ai.x_access_gate_v2(text),postona_ai.service_instance_v2(uuid);
DROP SCHEMA postona_ai;
DROP ROLE postona_ai_daily_runner,postona_ai_g4_owner,postona_ai_g3_owner,postona_ai_stop_owner,postona_ai_g5_owner;
COMMIT;
