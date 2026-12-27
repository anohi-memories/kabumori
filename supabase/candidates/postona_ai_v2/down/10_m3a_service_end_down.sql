-- POSTONA M3a candidate rollback. Disposable PG17 only.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
DO $$
BEGIN
  IF (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname=current_user) IS DISTINCT FROM false
     OR session_user IS DISTINCT FROM current_user
     OR (SELECT proowner FROM pg_catalog.pg_proc
         WHERE oid='public.postona_ai_service_end_erase(uuid)'::regprocedure)
         IS DISTINCT FROM current_user::regrole::oid THEN
    RAISE EXCEPTION 'POSTONA_AI_V2_WORLD_OWNER_REQUIRED';
  END IF;
END;
$$;
-- Block the evidence table while checking; a new witness cannot race the check.
LOCK TABLE postona_ai.unconfirmed_posts_v2 IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM postona_ai.unconfirmed_posts_v2) THEN
    RAISE EXCEPTION 'POSTONA_UNCONFIRMED_EVIDENCE_PRESENT';
  END IF;
END;
$$;
DROP TRIGGER postona_ai_v2_unconfirmed_keep ON postona_x_resv.reservations;
DROP TRIGGER postona_ai_v2_unconfirmed_keep ON postona_threads_resv.reservations;
DROP FUNCTION postona_ai.unconfirmed_keep_v2(),postona_ai.unconfirmed_purge_v2(integer);
DROP TABLE postona_ai.unconfirmed_posts_v2;
DROP TRIGGER postona_ai_v2_account_delete ON public.common_accounts;
DROP TRIGGER postona_ai_v2_service_end ON public.service_entitlements;
DROP TRIGGER postona_ai_v2_claimed_delete ON postona_x_resv.reservations;
DROP TRIGGER postona_ai_v2_claimed_delete ON postona_threads_resv.reservations;
DROP FUNCTION postona_ai.service_end_guard_v2(),postona_ai.claimed_delete_guard_v2(),
  public.postona_ai_service_end_erase(uuid),postona_ai.service_end_remains_v2(uuid);
GRANT postona_ai_stop_owner,postona_ai_g3_owner,postona_ai_g5_owner TO CURRENT_USER
  WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
SET LOCAL ROLE postona_ai_stop_owner;
DROP FUNCTION postona_ai.service_end_stop_v2(uuid,boolean);
SET LOCAL ROLE postona_ai_g3_owner;
DROP FUNCTION postona_ai.service_end_g3_v2(uuid,boolean);
SET LOCAL ROLE postona_ai_g5_owner;
DROP FUNCTION postona_ai.service_end_g5_v2(uuid,boolean);
RESET ROLE;
REVOKE postona_ai_stop_owner,postona_ai_g3_owner,postona_ai_g5_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
COMMIT;
