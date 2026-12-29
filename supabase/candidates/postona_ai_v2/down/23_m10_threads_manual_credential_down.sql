-- Only after quiescence. A claim with a missing receipt must first expire into uncertain.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
LOCK TABLE postona_threads_resv.reservations IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF current_user <> session_user OR (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) IS DISTINCT FROM false
     OR EXISTS(SELECT FROM postona_threads_resv.reservations WHERE status='claimed' AND ai_run_id IS NULL)
  THEN RAISE EXCEPTION 'M10_THREADS_DRAIN_REQUIRED'; END IF;
END $$;
DROP FUNCTION postona_ai.threads_manual_credential_v2(uuid,uuid,text);
ALTER TABLE postona_threads_resv.reservations DROP COLUMN issued_for_lease;
COMMIT;
