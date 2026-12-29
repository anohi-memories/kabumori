-- Remove before SQL26. Never discard retention timestamps on rollback.
BEGIN;
SET LOCAL search_path='';
SET LOCAL lock_timeout='3s';
LOCK TABLE postona_meta.receipts IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF session_user<>current_user OR NOT EXISTS(SELECT FROM pg_catalog.pg_proc WHERE oid='postona_meta.resume(uuid)'::regprocedure
      AND proowner=current_user::regrole AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='3733f074c1f76b72d08dec4aaf8b93cf169650b374adc6b16234e144f653b37c')
  THEN RAISE EXCEPTION 'META_27_PREDECESSOR'; END IF;
END $$;
DO $$
BEGIN
  IF EXISTS(SELECT FROM postona_meta.receipts) THEN RAISE EXCEPTION 'META_RECEIPTS_EXIST'; END IF;
END $$;
DROP FUNCTION postona_meta.pending_summary(),postona_meta.retry_pending(integer),postona_meta.purge(integer);
REVOKE USAGE ON SCHEMA postona_meta FROM postona_meta_maintenance;
DROP ROLE postona_meta_maintenance;
CREATE OR REPLACE FUNCTION postona_meta.resume(p_code uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE
  r postona_meta.receipts;
  a public.social_accounts;
  answer jsonb;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'META_ISOLATION'; END IF;
  SELECT * INTO STRICT r FROM postona_meta.receipts WHERE action='erase' AND code=p_code FOR UPDATE;
  IF r.state='completed' OR r.generation IS NULL THEN RETURN r.state; END IF;
  a:=postona_meta.lock_subject(r.subject_hash);
  IF a.id IS NULL THEN RETURN 'received'; END IF;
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
  IF EXISTS(SELECT FROM public.social_accounts s WHERE s.platform='threads'
    AND encode(sha256(convert_to('threads:'||s.platform_user_id,'UTF8')),'hex')=r.subject_hash)
  THEN RETURN 'received'; END IF;
  UPDATE postona_meta.receipts SET state='completed' WHERE code=r.code;
  IF NOT FOUND THEN RAISE EXCEPTION 'META_NOT_RECORDED'; END IF;
  RETURN 'completed';
END $$;
DROP INDEX postona_meta.meta_open_queue,postona_meta.meta_retention;
ALTER TABLE postona_meta.receipts DROP CONSTRAINT meta_completion_time, DROP COLUMN completed_at, DROP COLUMN last_checked_at;
COMMIT;
