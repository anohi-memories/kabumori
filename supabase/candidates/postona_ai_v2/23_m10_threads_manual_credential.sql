-- Local PG17 candidate. Install after 22. No automatic invocation.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
DO $$
BEGIN
  IF current_user <> session_user OR (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) IS DISTINCT FROM false
    OR (SELECT relowner FROM pg_class WHERE oid='postona_threads_resv.reservations'::regclass) <> current_user::regrole
    OR NOT EXISTS (SELECT FROM pg_proc WHERE oid='postona_threads_resv.claim_due(text,integer,integer)'::regprocedure
      AND prosrc LIKE '%r.ai_run_id is null%' AND prosrc LIKE '%threads_access_gate_v2%')
    OR NOT EXISTS (SELECT FROM pg_proc WHERE oid='postona_ai.send_credential_read_v2(uuid,text,text)'::regprocedure
      AND proowner=current_user::regrole AND prosecdef AND prosrc LIKE '%threads_account_credential_expires_at%' AND prosrc LIKE '%threads_publish_credential_verdict%')
    OR EXISTS (SELECT FROM pg_roles WHERE rolname='postona_resv_worker'
      AND (rolsuper OR rolbypassrls OR rolcanlogin OR rolcreaterole))
  THEN RAISE EXCEPTION 'M10_THREADS_WORLD_MISMATCH'; END IF;
END $$;

-- One marker per reservation, independent of the number of claims. A new claim
-- gets a fresh UUID. Neither the reservation body nor any token is copied here.
ALTER TABLE postona_threads_resv.reservations ADD COLUMN issued_for_lease uuid;

CREATE FUNCTION postona_ai.threads_manual_credential_v2(
  p_id uuid, p_lease uuid, p_account text)
RETURNS TABLE(social_account_id text, threads_user_id text, access_token text, generation text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE
  r postona_threads_resv.reservations;
  src record;
  uid text;
BEGIN
  SELECT q.* INTO r FROM postona_threads_resv.reservations q
    WHERE q.id=p_id AND q.lease_token=p_lease AND q.social_account_id=p_account
      AND q.ai_run_id IS NULL AND q.status='claimed' AND q.claimed_by='postona-threads-worker'
      AND q.issued_for_lease IS DISTINCT FROM p_lease AND q.lease_expires_at>clock_timestamp()
      AND q.scheduled_at<=clock_timestamp() AND q.bound_generation IS NOT NULL
    FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN; END IF;
  IF postona_ai.threads_access_gate_v2(p_account) IS DISTINCT FROM 'ready'
     OR postona_threads_resv.refresh_in_progress(p_account) IS NOT FALSE
     OR postona_threads_resv.fence(r.user_id,p_account) IS DISTINCT FROM r.brand_id
     OR postona_threads_resv.g5_bound_state(r) IS DISTINCT FROM 'active'
     OR postona_threads_resv.threads_credential_generation(p_account) IS DISTINCT FROM r.bound_generation
  THEN RETURN; END IF;
  SELECT a.platform_user_id INTO STRICT uid FROM public.social_accounts a
    WHERE a.id=p_account AND a.platform='threads' AND a.brand_id=r.brand_id;
  IF uid IS NULL OR uid !~ '^[1-9][0-9]{0,31}$' THEN RETURN; END IF;
  SELECT * INTO STRICT src FROM postona_ai.send_credential_read_v2(r.user_id,'threads',p_account);
  IF src.code IS DISTINCT FROM 'ok' OR src.access_token IS NULL
     OR postona_threads_resv.threads_credential_generation(p_account) IS DISTINCT FROM r.bound_generation
     OR (public.threads_account_credential_expires_at(p_account)>clock_timestamp()+interval '5 minutes') IS NOT TRUE
  THEN RETURN; END IF;
  UPDATE postona_threads_resv.reservations q SET issued_for_lease=p_lease
    WHERE q.id=p_id AND q.status='claimed' AND q.lease_token=p_lease
      AND q.issued_for_lease IS DISTINCT FROM p_lease AND q.lease_expires_at>clock_timestamp();
  IF FOUND THEN RETURN QUERY SELECT p_account,uid,src.access_token,r.bound_generation; END IF;
EXCEPTION WHEN OTHERS THEN RETURN;
END $$;
REVOKE ALL ON FUNCTION postona_ai.threads_manual_credential_v2(uuid,uuid,text)
 FROM PUBLIC,anon,authenticated,service_role,postona_resv_worker,postona_resv_api;
GRANT EXECUTE ON FUNCTION postona_ai.threads_manual_credential_v2(uuid,uuid,text) TO postona_resv_worker;
COMMIT;
