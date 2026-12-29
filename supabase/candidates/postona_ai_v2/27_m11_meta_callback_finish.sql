-- Local candidate, after SQL26. No scheduling or login membership.
BEGIN;
SET LOCAL search_path='';
SET LOCAL lock_timeout='3s';
LOCK TABLE postona_meta.receipts IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF session_user<>current_user OR NOT EXISTS(SELECT FROM pg_catalog.pg_proc WHERE oid='postona_meta.resume(uuid)'::regprocedure
      AND proowner=current_user::regrole AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='9d471fb5a3f9bd4263c8e908c0f6f13fed79edf8529020c090c615f11f849a9e')
    OR NOT EXISTS(SELECT FROM pg_catalog.pg_proc WHERE oid='postona_meta.lock_subject(text)'::regprocedure
      AND proowner=current_user::regrole AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='14100a4c10e8bd187d78274576444c9b7dddf3adf0b50c65ecdb7bf8b760df58')
    OR NOT EXISTS(SELECT FROM pg_catalog.pg_proc WHERE oid='postona_meta.receive(text,text,text,bigint)'::regprocedure
      AND proowner=current_user::regrole AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='f5bf7bb33520beec4ca03d35870263b8403d8c0b4ec012063bbb5acdaa27d738')
  THEN RAISE EXCEPTION 'META_27_PREDECESSOR'; END IF;
END $$;

ALTER TABLE postona_meta.receipts ADD COLUMN completed_at timestamptz;
-- The actual completion of legacy rows is unknown. Preserve the entire new window.
UPDATE postona_meta.receipts SET completed_at=statement_timestamp()
 WHERE action='erase' AND state='completed' AND completed_at IS NULL;
ALTER TABLE postona_meta.receipts ADD CONSTRAINT meta_completion_time
  CHECK ((action='erase' AND state='completed') = (completed_at IS NOT NULL)
    AND (completed_at IS NULL OR isfinite(completed_at)));
ALTER TABLE postona_meta.receipts ADD COLUMN last_checked_at timestamptz;
CREATE INDEX meta_open_queue ON postona_meta.receipts
 (last_checked_at NULLS FIRST,recorded_at,code) WHERE action='erase' AND state='received';
CREATE INDEX meta_retention ON postona_meta.receipts
 ((coalesce(completed_at,recorded_at)),code) WHERE action='stop' OR (action='erase' AND state='completed');

CREATE OR REPLACE FUNCTION postona_meta.resume(p_code uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE
  r postona_meta.receipts;
  a public.social_accounts;
  answer jsonb;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'META_ISOLATION'; END IF;
  SELECT * INTO STRICT r FROM postona_meta.receipts WHERE action='erase' AND code=p_code FOR UPDATE;
  IF r.state='completed' THEN RETURN r.state; END IF;
  a:=postona_meta.lock_subject(r.subject_hash);
  IF a.id IS NOT NULL THEN
    IF r.generation IS NULL THEN RETURN 'received'; END IF;
    IF postona_meta.generation(a) IS DISTINCT FROM r.generation OR a.connection_status IS DISTINCT FROM 'failed'
       OR a.last_connection_error_code IS DISTINCT FROM 'THREADS_DEAUTHORIZED' THEN RETURN 'received'; END IF;
    IF EXISTS(SELECT FROM postona_threads_resv.reservations q WHERE q.social_account_id=a.id AND q.status IN ('claimed','uncertain'))
       OR postona_ai.threads_send_unresolved_v26(a.id)
       OR EXISTS(SELECT FROM postona_ai.threads_refresh_ops_v2 o WHERE o.social_account_id=a.id AND o.outcome IN ('started','uncertain'))
       OR EXISTS(SELECT FROM public.threads_manual_publish_attempts t WHERE t.social_account_id=a.id
          AND t.status NOT IN ('published','published_unidentified','failed'))
       OR a.vault_refresh_token_secret_id IS NOT NULL
       OR EXISTS(SELECT FROM public.social_account_oauth_states own_state
         WHERE own_state.social_account_id=a.id AND own_state.code_verifier_vault_secret_id IS NOT NULL
           AND (EXISTS(SELECT FROM public.social_account_oauth_states sibling
                WHERE sibling.social_account_id<>a.id AND sibling.code_verifier_vault_secret_id=own_state.code_verifier_vault_secret_id)
             OR EXISTS(SELECT FROM public.social_accounts other
                WHERE own_state.code_verifier_vault_secret_id IN (other.vault_access_token_secret_id,other.vault_refresh_token_secret_id))))
       OR EXISTS(SELECT FROM public.social_account_oauth_states s WHERE s.code_verifier_vault_secret_id=a.vault_access_token_secret_id)
    THEN RETURN 'received'; END IF;
    answer:=postona_meta.disconnect_locked(a);
    IF answer->>'local_credentials' IS DISTINCT FROM 'removed' THEN RETURN 'received'; END IF;
  END IF;
  -- A missing row has no owner lock. Serialize only this final absence check with
  -- writers, fail fast on a concurrent bind and re-read in a fresh RC snapshot.
  BEGIN
    LOCK TABLE public.social_accounts IN SHARE MODE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION 'META_BIND_BUSY';
  END;
  IF EXISTS(SELECT FROM public.social_accounts s WHERE s.platform='threads'
    AND encode(sha256(convert_to('threads:'||s.platform_user_id,'UTF8')),'hex')=r.subject_hash)
  THEN RETURN 'received'; END IF;
  UPDATE postona_meta.receipts SET state='completed',completed_at=clock_timestamp() WHERE code=r.code;
  IF NOT FOUND THEN RAISE EXCEPTION 'META_NOT_RECORDED'; END IF;
  RETURN 'completed';
END $$;

-- Private, separate login grant by later approval. Never grant this to the HTTP role.
CREATE ROLE postona_meta_maintenance NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA postona_meta TO postona_meta_maintenance;
REVOKE ALL ON TABLE postona_meta.receipts FROM postona_meta_maintenance;

CREATE FUNCTION postona_meta.pending_summary()
RETURNS TABLE(pending bigint, oldest timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT count(*), min(recorded_at) FROM postona_meta.receipts WHERE action='erase' AND state='received';
$$;

-- Bounded retry. Read only the three counters, never receipt data or exception text.
CREATE FUNCTION postona_meta.retry_pending(p_limit integer)
RETURNS TABLE(completed integer, pending integer, failed integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE
  item uuid;
  outcome text;
BEGIN
  completed:=0;
  pending:=0;
  failed:=0;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'META_BATCH'; END IF;
  IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'META_ISOLATION'; END IF;
  FOR item IN SELECT code FROM postona_meta.receipts WHERE action='erase' AND state='received'
    ORDER BY last_checked_at NULLS FIRST,recorded_at,code LIMIT p_limit FOR UPDATE SKIP LOCKED
  LOOP
    -- Keep the row lock and rotate even if resume fails. A failed row's changes
    -- to the binding and receipt roll back together in the inner subtransaction.
    UPDATE postona_meta.receipts SET last_checked_at=clock_timestamp() WHERE code=item;
    IF NOT FOUND THEN RAISE EXCEPTION 'META_NOT_RECORDED'; END IF;
    BEGIN
      outcome:=postona_meta.resume(item);
      IF outcome='completed' THEN
        completed:=completed+1;
      ELSIF outcome='received' THEN
        pending:=pending+1;
      ELSE
        RAISE EXCEPTION 'META_INVALID_OUTCOME';
      END IF;
    EXCEPTION
      -- Let cancellation, statement/lock timeouts, shutdown and serialization
      -- abort the batch. NOWAIT contention is a normal deferral.
      WHEN query_canceled OR assert_failure OR transaction_rollback OR insufficient_resources
        OR operator_intervention OR system_error OR internal_error OR connection_exception THEN RAISE;
      WHEN lock_not_available THEN RAISE;
      WHEN raise_exception THEN
        IF SQLERRM IN ('CALLBACK_BUSY','CALLBACK_LIFECYCLE','META_CHANGED','META_BIND_BUSY') THEN
          pending:=pending+1;
        ELSE
          failed:=failed+1;
        END IF;
      WHEN OTHERS THEN
        failed:=failed+1;
    END;
  END LOOP;
  RETURN NEXT;
END $$;

-- Exactly 90 elapsed days, independent of the caller's timezone and DST.
CREATE FUNCTION postona_meta.purge(p_limit integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE
  n integer;
  cutoff timestamptz:=statement_timestamp()-interval '2160 hours';
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'META_BATCH'; END IF;
  WITH due AS (
    SELECT code FROM postona_meta.receipts
    WHERE (action='stop' OR (action='erase' AND state='completed'))
      AND coalesce(completed_at,recorded_at)<=cutoff
    ORDER BY coalesce(completed_at,recorded_at),code LIMIT p_limit FOR UPDATE SKIP LOCKED
  )
  DELETE FROM postona_meta.receipts r USING due WHERE r.code=due.code;
  GET DIAGNOSTICS n=ROW_COUNT;
  RETURN n;
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA postona_meta FROM postona_meta_maintenance;
REVOKE ALL ON FUNCTION postona_meta.pending_summary(),postona_meta.retry_pending(integer),postona_meta.purge(integer)
  FROM PUBLIC,anon,authenticated,service_role,postona_meta_callback;
GRANT EXECUTE ON FUNCTION postona_meta.pending_summary(),postona_meta.retry_pending(integer),postona_meta.purge(integer)
  TO postona_meta_maintenance;
COMMIT;
