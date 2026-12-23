-- POSTONA M6 candidate; isolated PG17 only. Design 47 supersedes 42 §2.4.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
DO $$
DECLARE v record; v_owner oid:=current_user::regrole::oid;
BEGIN
  IF session_user IS DISTINCT FROM current_user OR (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) IS DISTINCT FROM false
     OR (SELECT relowner FROM pg_class WHERE oid='public.social_accounts'::regclass) IS DISTINCT FROM v_owner THEN
    RAISE EXCEPTION 'POSTONA_M6_WORLD_OWNER_REQUIRED'; END IF;
  FOR v IN SELECT * FROM (VALUES
    ('postona_ai.start_v2(uuid,uuid)','6e3f30b18b6aa6ed5d5862d5eda96a15','g3'),
    ('postona_threads_resv.claim_due(text,integer,integer)','e30ea308b94345a0b2dff8bdd0cfb207','world'),
    ('postona_threads_resv.preflight(uuid,uuid)','a4039ae627132b01484e6892274ff7af','world'),
    ('public.threads_manual_publish_authorize(uuid,text,boolean)','f31f16d6ccbb4fc64946337325e93a35','world'),
    ('postona_ai.service_end_remains_v2(uuid)','50c310f158d5ac2df4fd84bce7fbc774','world'),
    ('public.postona_ai_service_end_erase(uuid)','82e65a7d34b5b9efd11cf681eb619fec','world'),
    ('postona_ai.m4b_connection_v2(uuid,text,text)','a2f3d70a6ec1f8b1396b6737ca9c3e12','world'),
    ('postona_ai.ai_overview_v2(text)','3426480c6f88c0284b8c4f25125b5a79','world'),
    ('postona_g4_credential.threads_publish_credential_verdict(uuid,text)','fb93a0ad84c44c6781521eec4618fff4','world')
  ) AS t(signature,body_md5,owner_kind) LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure(v.signature) AND md5(p.prosrc)=v.body_md5
      AND p.prosecdef AND p.proconfig @> ARRAY['search_path=""']
      AND p.proowner=CASE WHEN v.owner_kind='g3' THEN 'postona_ai_g3_owner'::regrole::oid ELSE v_owner END) THEN
      RAISE EXCEPTION 'POSTONA_M6_PRECONDITION_MISMATCH: %',v.signature; END IF;
  END LOOP;
END;
$$;

-- The operation record contains only identifiers, timestamps and fixed outcomes.
-- No provider credential, Vault reference or provider response is retained.
CREATE TABLE postona_ai.threads_refresh_ops_v2 (
  id uuid PRIMARY KEY,
  social_account_id text NOT NULL,
  user_id uuid NOT NULL,
  oauth_state_id uuid NOT NULL,
  lifecycle_version bigint NOT NULL,
  credential_recorded_at timestamptz NOT NULL,
  credential_expires_at timestamptz NOT NULL,
  lease_token uuid NOT NULL UNIQUE,
  started_at timestamptz NOT NULL,
  lease_expires_at timestamptz NOT NULL,
  finished_at timestamptz,
  outcome text NOT NULL CHECK (outcome IN ('started','refreshed','not_rotated','reauth_required','uncertain')),
  outcome_code text CHECK (outcome_code IN ('THREADS_REFRESH_TOKEN_INVALID','THREADS_REFRESH_REJECTED',
    'THREADS_REFRESH_UNAVAILABLE','THREADS_REFRESH_RESPONSE_MALFORMED','THREADS_REFRESH_LEASE_STALE','THREADS_REFRESH_ACCOUNT_CHANGED')),
  CHECK ((outcome='started')=(finished_at IS NULL)),
  CHECK (lease_expires_at=started_at+interval '60 seconds')
);
CREATE UNIQUE INDEX threads_refresh_one_started ON postona_ai.threads_refresh_ops_v2(social_account_id) WHERE outcome='started';
CREATE INDEX threads_refresh_account_started ON postona_ai.threads_refresh_ops_v2(social_account_id,started_at DESC);
CREATE INDEX threads_refresh_user ON postona_ai.threads_refresh_ops_v2(user_id);
ALTER TABLE postona_ai.threads_refresh_ops_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON postona_ai.threads_refresh_ops_v2 FROM PUBLIC,anon,authenticated,service_role;
CREATE ROLE postona_threads_refresh_runner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA postona_ai TO postona_threads_refresh_runner;

-- The G3 owner alone can inspect its own start ledger. The world owner
-- receives a boolean, not a cross-owner table grant.
GRANT postona_ai_g3_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
GRANT CREATE ON SCHEMA postona_ai TO postona_ai_g3_owner;
SET LOCAL ROLE postona_ai_g3_owner;
CREATE FUNCTION postona_ai.threads_send_inflight_v2(p_account text) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
  SELECT EXISTS(SELECT 1 FROM postona_ai.daily_starts_v2 s WHERE s.social_account_id=p_account AND s.provider='threads' AND s.outcome='started');
$$;
REVOKE ALL ON FUNCTION postona_ai.threads_send_inflight_v2(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.threads_send_inflight_v2(text) TO SESSION_USER;
RESET ROLE;
REVOKE CREATE ON SCHEMA postona_ai FROM postona_ai_g3_owner;
REVOKE postona_ai_g3_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;

CREATE FUNCTION postona_ai.threads_access_gate_v2(p_social_account_id text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
BEGIN
  PERFORM 1 FROM public.social_accounts s WHERE s.id=p_social_account_id AND s.platform='threads' FOR SHARE SKIP LOCKED;
  IF NOT FOUND THEN RETURN 'busy'; END IF;
  -- Fresh statement after acquiring the account row (READ COMMITTED).
  IF EXISTS(SELECT 1 FROM postona_ai.threads_refresh_ops_v2 o WHERE o.social_account_id=p_social_account_id
      AND o.outcome='started' AND o.lease_expires_at>clock_timestamp()) THEN RETURN 'busy'; END IF;
  RETURN 'ready';
EXCEPTION WHEN lock_not_available THEN RETURN 'busy';
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.threads_access_gate_v2(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.threads_access_gate_v2(text) TO postona_ai_g3_owner;

-- Only a verified, active, personal connection with an exclusive custody
-- reference is eligible. The account is locked before this is re-read by begin/commit.
CREATE FUNCTION postona_ai.threads_refresh_lineage_v2(p_account text)
RETURNS TABLE(user_id uuid,oauth_state_id uuid,lifecycle_version bigint,recorded_at timestamptz,expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
  SELECT b.bound_by,b.oauth_state_id,a.lifecycle_version,c.recorded_at,c.expires_at
  FROM public.social_accounts s JOIN postona_threads_binding.bindings b ON b.social_account_id=s.id AND b.brand_id=s.brand_id
    AND b.threads_user_id=s.platform_user_id
  JOIN public.common_accounts a ON a.user_id=b.bound_by AND a.status='active' AND a.lifecycle_version=b.lifecycle_version
  JOIN public.threads_account_credential_custody c ON c.social_account_id=s.id AND c.vault_secret_id=s.vault_access_token_secret_id
  WHERE s.id=p_account AND s.platform='threads' AND s.connection_status='identity_verified' AND s.verified_at IS NOT NULL
    AND s.last_connection_error_code IS NULL AND c.recorded_at>=s.verified_at AND c.recorded_by=b.bound_by
    AND isfinite(c.recorded_at) AND isfinite(c.expires_at)
    AND private.account_lifecycle_brand_owner(s.brand_id)=b.bound_by
    AND postona_ai.service_verdict_v2(b.bound_by,s.brand_id,'x_autopost',a.lifecycle_version)='active'
    AND EXISTS(SELECT 1 FROM postona_g4_credential.threads_publish_credential_verdict(b.bound_by,s.id) v WHERE v.verified AND v.code='VERIFIED')
    AND s.vault_refresh_token_secret_id IS NULL
    AND EXISTS(SELECT 1 FROM vault.secrets v WHERE v.id=s.vault_access_token_secret_id AND v.name=s.id||'_access_token')
    AND NOT EXISTS(SELECT 1 FROM public.social_accounts another WHERE another.id<>s.id AND
      (another.vault_access_token_secret_id=s.vault_access_token_secret_id OR another.vault_refresh_token_secret_id=s.vault_access_token_secret_id));
$$;
CREATE FUNCTION postona_ai.threads_refresh_eligible_v2(p_account text,p_now timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
  SELECT EXISTS(SELECT 1 FROM postona_ai.threads_refresh_lineage_v2(p_account) c
    WHERE c.expires_at>p_now AND c.expires_at<=p_now+interval '14 days' AND c.recorded_at<=p_now-interval '24 hours'
      AND NOT EXISTS(SELECT 1 FROM postona_ai.threads_refresh_ops_v2 o WHERE o.social_account_id=p_account
        AND (o.outcome='started' OR o.started_at>p_now-interval '20 hours')));
$$;
CREATE FUNCTION postona_ai.threads_refresh_candidates_v2(p_limit int) RETURNS TABLE(social_account_id text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
  SELECT s.id FROM public.social_accounts s JOIN public.threads_account_credential_custody c ON c.social_account_id=s.id
    WHERE s.platform='threads' AND postona_ai.threads_refresh_eligible_v2(s.id,statement_timestamp())
  ORDER BY c.expires_at,s.id LIMIT least(greatest(coalesce(p_limit,0),0),5);
$$;
CREATE FUNCTION postona_ai.threads_refresh_begin_v2(p_social_account_id text,p_op_id uuid)
RETURNS TABLE(code text,lease_token uuid,access_token text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE v_user uuid; v_account public.social_accounts; v_lineage record; v_now timestamptz; v_lease uuid; v_token text;
BEGIN
  IF p_social_account_id IS NULL OR p_op_id IS NULL THEN RETURN QUERY SELECT 'INVALID_ARGUMENT'::text,NULL::uuid,NULL::text; RETURN; END IF;
  SELECT private.account_lifecycle_brand_owner(s.brand_id) INTO v_user FROM public.social_accounts s WHERE s.id=p_social_account_id AND s.platform='threads';
  IF v_user IS NULL THEN RETURN QUERY SELECT 'not_due'::text,NULL::uuid,NULL::text; RETURN; END IF;
  PERFORM private.account_lifecycle_lock(v_user,false);
  SELECT * INTO v_account FROM public.social_accounts s WHERE s.id=p_social_account_id AND s.platform='threads' FOR UPDATE;
  IF NOT FOUND OR private.account_lifecycle_brand_owner(v_account.brand_id) IS DISTINCT FROM v_user THEN
    RETURN QUERY SELECT 'not_due'::text,NULL::uuid,NULL::text; RETURN; END IF;
  -- Fresh statements after the exclusive account lock. No send/refresh may
  -- cross its transaction boundary concurrently with this claim.
  v_now:=clock_timestamp();
  IF EXISTS(SELECT 1 FROM postona_threads_resv.reservations r WHERE r.social_account_id=v_account.id AND r.status='claimed')
    OR postona_ai.threads_send_inflight_v2(v_account.id)
    OR EXISTS(SELECT 1 FROM public.threads_manual_publish_attempts a WHERE a.social_account_id=v_account.id
      AND a.status NOT IN ('published','published_unidentified','failed') AND a.updated_at>v_now-interval '10 minutes') THEN
    RETURN QUERY SELECT 'busy'::text,NULL::uuid,NULL::text; RETURN; END IF;
  IF EXISTS(SELECT 1 FROM postona_ai.threads_refresh_ops_v2 o WHERE o.social_account_id=v_account.id AND o.outcome='started') THEN
    RETURN QUERY SELECT 'busy'::text,NULL::uuid,NULL::text; RETURN; END IF;
  IF NOT postona_ai.threads_refresh_eligible_v2(v_account.id,v_now) THEN RETURN QUERY SELECT 'not_due'::text,NULL::uuid,NULL::text; RETURN; END IF;
  SELECT * INTO v_lineage FROM postona_ai.threads_refresh_lineage_v2(v_account.id);
  IF v_lineage.user_id IS DISTINCT FROM v_user THEN RETURN QUERY SELECT 'not_due'::text,NULL::uuid,NULL::text; RETURN; END IF;
  SELECT d.decrypted_secret INTO v_token FROM vault.decrypted_secrets d WHERE d.id=v_account.vault_access_token_secret_id;
  IF v_token IS NULL OR (length(v_token) NOT BETWEEN 20 AND 2048 OR v_token !~ '^[A-Za-z0-9._|-]+$') THEN RETURN QUERY SELECT 'credential_unavailable'::text,NULL::uuid,NULL::text; RETURN; END IF;
  v_lease:=gen_random_uuid();
  INSERT INTO postona_ai.threads_refresh_ops_v2(id,social_account_id,user_id,oauth_state_id,lifecycle_version,
    credential_recorded_at,credential_expires_at,lease_token,started_at,lease_expires_at,outcome)
  VALUES(p_op_id,v_account.id,v_user,v_lineage.oauth_state_id,v_lineage.lifecycle_version,v_lineage.recorded_at,v_lineage.expires_at,
    v_lease,v_now,v_now+interval '60 seconds','started');
  RETURN QUERY SELECT 'ok'::text,v_lease,v_token;
EXCEPTION WHEN unique_violation OR lock_not_available OR deadlock_detected THEN RETURN QUERY SELECT 'busy'::text,NULL::uuid,NULL::text;
  WHEN OTHERS THEN RETURN QUERY SELECT 'unavailable'::text,NULL::uuid,NULL::text;
END;
$$;
CREATE FUNCTION postona_ai.threads_refresh_commit_v2(p_op_id uuid,p_lease_token uuid,p_access_token text,p_expires_at timestamptz)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE v_op postona_ai.threads_refresh_ops_v2; v_account public.social_accounts; v_lineage record; v_now timestamptz;
BEGIN
  IF p_access_token IS NULL OR (length(p_access_token) NOT BETWEEN 20 AND 2048 OR p_access_token !~ '^[A-Za-z0-9._|-]+$') OR p_expires_at IS NULL OR NOT isfinite(p_expires_at) THEN RETURN 'invalid_argument'; END IF;
  SELECT * INTO v_op FROM postona_ai.threads_refresh_ops_v2 o WHERE o.id=p_op_id AND o.lease_token=p_lease_token;
  IF NOT FOUND THEN RETURN 'lease_lost'; END IF;
  -- L1 before L9; account and operation re-read before any mutation.
  PERFORM private.account_lifecycle_lock(v_op.user_id,false);
  SELECT * INTO v_account FROM public.social_accounts s WHERE s.id=v_op.social_account_id FOR UPDATE;
  SELECT * INTO v_op FROM postona_ai.threads_refresh_ops_v2 o WHERE o.id=p_op_id AND o.lease_token=p_lease_token FOR UPDATE;
  IF NOT FOUND THEN RETURN 'lease_lost'; END IF;
  IF v_op.outcome='refreshed' THEN RETURN 'committed'; END IF;
  v_now:=clock_timestamp();
  IF v_op.outcome<>'started' OR v_op.lease_expires_at<=v_now THEN RETURN 'lease_lost'; END IF;
  SELECT * INTO v_lineage FROM postona_ai.threads_refresh_lineage_v2(v_op.social_account_id);
  IF v_account.id IS NULL OR (v_lineage.user_id,v_lineage.oauth_state_id,v_lineage.lifecycle_version,v_lineage.recorded_at,v_lineage.expires_at)
     IS DISTINCT FROM (v_op.user_id,v_op.oauth_state_id,v_op.lifecycle_version,v_op.credential_recorded_at,v_op.credential_expires_at) THEN
    UPDATE postona_ai.threads_refresh_ops_v2 SET outcome='uncertain',outcome_code='THREADS_REFRESH_ACCOUNT_CHANGED',finished_at=v_now WHERE id=p_op_id;
    RETURN 'account_changed'; END IF;
  IF p_expires_at<=v_now OR p_expires_at>v_op.started_at+interval '61 days' OR p_expires_at<=v_lineage.expires_at THEN RETURN 'invalid_argument'; END IF;
  -- Same connection generation; atomic custody + value write; no token is returned or persisted in the operation log.
  PERFORM vault.update_secret(v_account.vault_access_token_secret_id,p_access_token);
  UPDATE public.threads_account_credential_custody SET expires_at=p_expires_at,recorded_at=v_now
    WHERE social_account_id=v_account.id AND recorded_at=v_lineage.recorded_at;
  IF NOT FOUND THEN RAISE EXCEPTION 'THREADS_REFRESH_PERSIST_FAILED'; END IF;
  UPDATE postona_ai.threads_refresh_ops_v2 SET outcome='refreshed',finished_at=v_now WHERE id=p_op_id;
  RETURN 'committed';
EXCEPTION WHEN lock_not_available OR deadlock_detected THEN RETURN 'busy';
  WHEN OTHERS THEN RAISE EXCEPTION 'THREADS_REFRESH_PERSIST_FAILED' USING errcode='P0001';
END;
$$;
-- The result code is an exact allow-list, never a user/provider string.
CREATE FUNCTION postona_ai.threads_refresh_release_v2(p_op_id uuid,p_lease_token uuid,p_code text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE v_op postona_ai.threads_refresh_ops_v2; v_state text;
BEGIN
  v_state:=CASE p_code WHEN 'THREADS_REFRESH_TOKEN_INVALID' THEN 'reauth_required'
    WHEN 'THREADS_REFRESH_REJECTED' THEN 'not_rotated' WHEN 'THREADS_REFRESH_UNAVAILABLE' THEN 'uncertain'
    WHEN 'THREADS_REFRESH_RESPONSE_MALFORMED' THEN 'uncertain' END;
  IF v_state IS NULL THEN RETURN 'invalid_argument'; END IF;
  SELECT * INTO v_op FROM postona_ai.threads_refresh_ops_v2 o WHERE o.id=p_op_id AND o.lease_token=p_lease_token;
  IF NOT FOUND THEN RETURN 'lease_lost'; END IF;
  PERFORM private.account_lifecycle_lock(v_op.user_id,false);
  PERFORM 1 FROM public.social_accounts s WHERE s.id=v_op.social_account_id FOR UPDATE;
  SELECT * INTO v_op FROM postona_ai.threads_refresh_ops_v2 o WHERE o.id=p_op_id AND o.lease_token=p_lease_token FOR UPDATE;
  IF NOT FOUND OR v_op.outcome<>'started' OR v_op.lease_expires_at<=clock_timestamp() THEN RETURN 'lease_lost'; END IF;
  UPDATE postona_ai.threads_refresh_ops_v2 SET outcome=v_state,outcome_code=p_code,finished_at=clock_timestamp() WHERE id=p_op_id;
  RETURN v_state;
EXCEPTION WHEN lock_not_available OR deadlock_detected THEN RETURN 'busy';
  WHEN OTHERS THEN RAISE EXCEPTION 'THREADS_REFRESH_RELEASE_FAILED' USING errcode='P0001';
END;
$$;
CREATE FUNCTION postona_ai.threads_refresh_op_v2(p_op_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
 SELECT o.outcome FROM postona_ai.threads_refresh_ops_v2 o WHERE o.id=p_op_id;
$$;
CREATE FUNCTION postona_ai.threads_refresh_sweep_v2() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE n integer;
BEGIN
  WITH expired AS (SELECT id FROM postona_ai.threads_refresh_ops_v2 o WHERE o.outcome='started' AND o.lease_expires_at<=clock_timestamp()
    ORDER BY o.id FOR UPDATE SKIP LOCKED)
  UPDATE postona_ai.threads_refresh_ops_v2 o SET outcome='uncertain',outcome_code='THREADS_REFRESH_LEASE_STALE',finished_at=clock_timestamp()
    FROM expired e WHERE o.id=e.id AND o.outcome='started';
  GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.threads_refresh_lineage_v2(text),postona_ai.threads_refresh_eligible_v2(text,timestamptz),
  postona_ai.threads_refresh_candidates_v2(int),postona_ai.threads_refresh_begin_v2(text,uuid),
  postona_ai.threads_refresh_commit_v2(uuid,uuid,text,timestamptz),postona_ai.threads_refresh_release_v2(uuid,uuid,text),
  postona_ai.threads_refresh_op_v2(uuid),postona_ai.threads_refresh_sweep_v2() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.threads_refresh_candidates_v2(int),postona_ai.threads_refresh_begin_v2(text,uuid),
  postona_ai.threads_refresh_commit_v2(uuid,uuid,text,timestamptz),postona_ai.threads_refresh_release_v2(uuid,uuid,text),
  postona_ai.threads_refresh_op_v2(uuid),postona_ai.threads_refresh_sweep_v2() TO postona_threads_refresh_runner;

GRANT postona_ai_g3_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;

GRANT CREATE ON SCHEMA postona_ai TO postona_ai_g3_owner;

SET LOCAL ROLE postona_ai_g3_owner;

CREATE OR REPLACE FUNCTION postona_ai.start_v2(p_run_id uuid,p_attempt_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_context jsonb;
  v_id uuid;
  v_user uuid;
  v_provider text;
  v_brand text;
  v_social text;
  v_status text;
  v_slot timestamptz;
  v_expires timestamptz;
  v_row_run uuid;
  v_lifecycle bigint;
  v_existing postona_ai.daily_starts_v2;
  v_now timestamptz;
  v_xid xid8;
  v_quota jsonb;
  v_gate text;
BEGIN
  IF p_run_id IS NULL OR p_attempt_token IS NULL THEN RETURN jsonb_build_object('code','INVALID_ARGUMENT'); END IF;
  v_context:=postona_ai.lock_context_v2(p_run_id);
  IF v_context->>'code' IS DISTINCT FROM 'ok' THEN RETURN v_context; END IF;
  v_id:=(v_context->>'reservationId')::uuid; v_user:=(v_context->>'userId')::uuid;
  v_provider:=v_context->>'provider'; v_brand:=v_context->>'brandId'; v_social:=v_context->>'socialAccountId';
  IF v_provider='x' THEN
    SELECT status,scheduled_at,expires_at,ai_run_id,bound_lifecycle_version INTO v_status,v_slot,v_expires,v_row_run,v_lifecycle FROM postona_x_resv.reservations
      WHERE id=v_id AND user_id=v_user AND brand_id=v_brand AND social_account_id=v_social AND origin='ai_generated' FOR UPDATE;
  ELSE
    SELECT status,scheduled_at,scheduled_at+interval '6 hours',ai_run_id,bound_lifecycle_version INTO v_status,v_slot,v_expires,v_row_run,v_lifecycle FROM postona_threads_resv.reservations
      WHERE id=v_id AND user_id=v_user AND brand_id=v_brand AND social_account_id=v_social FOR UPDATE;
  END IF;
  IF v_row_run IS DISTINCT FROM p_run_id THEN RETURN jsonb_build_object('code','RESERVATION_NOT_PLANNED'); END IF;
  IF postona_ai.service_verdict_v2(v_user,v_brand,'x_autopost',v_lifecycle) IS DISTINCT FROM 'active' THEN
    RETURN jsonb_build_object('code','SERVICE_NOT_ACTIVE'); END IF;
  SELECT * INTO v_existing FROM postona_ai.daily_starts_v2 WHERE reservation_id=v_id;
  IF FOUND THEN RETURN jsonb_build_object('code','ALREADY_STARTED'); END IF;
  IF v_status IS DISTINCT FROM 'planned' THEN RETURN jsonb_build_object('code','RESERVATION_NOT_PLANNED'); END IF;
  v_now:=clock_timestamp();
  IF v_now<v_slot OR v_now>=v_expires THEN RETURN jsonb_build_object('code','OUTSIDE_WINDOW'); END IF;
  IF v_provider='threads' AND postona_ai.threads_access_gate_v2(v_social)='busy' THEN
    RETURN jsonb_build_object('code','CREDENTIAL_BUSY'); END IF;
  IF v_provider='x' THEN
    v_gate:=postona_ai.x_access_gate_v2(v_social);
    IF v_gate='busy' THEN RETURN jsonb_build_object('code','CREDENTIAL_BUSY'); END IF;
    IF v_gate='refresh' THEN RETURN jsonb_build_object('code','CREDENTIAL_REFRESH_REQUIRED'); END IF;
    v_quota:=postona_ai.x_quota_claim_v2(v_user,v_id,'ai_generated');
    IF v_quota->>'code'='PLAN_X_DAILY_LIMIT' THEN
      UPDATE postona_x_resv.reservations SET status='failed',outcome_code='PLAN_X_DAILY_LIMIT',updated_at=v_now WHERE id=v_id;
      RETURN v_quota;
    ELSIF v_quota->>'code' IS DISTINCT FROM 'ok' THEN RETURN v_quota; END IF;
  END IF;
  v_xid:=pg_current_xact_id();
  INSERT INTO postona_ai.daily_starts_v2(reservation_id,provider,ai_run_id,user_id,brand_id,social_account_id,attempt_token,
    stop_epoch_all,stop_epoch_provider,consent_id,consent_generation,credential_generation,started_xid,started_at,lease_expires_at,outcome)
    VALUES(v_id,v_provider,p_run_id,v_user,v_brand,v_social,p_attempt_token,(v_context->>'epochAll')::bigint,(v_context->>'epochProvider')::bigint,
      (v_context->>'consentId')::uuid,(v_context->>'consentGeneration')::bigint,v_context->>'credentialGeneration',v_xid,v_now,v_now+interval '120 seconds','started');
  IF v_provider='x' THEN
    UPDATE postona_x_resv.reservations SET status='claimed',lease_token=p_attempt_token,lease_expires_at=v_now+interval '120 seconds',
      claimed_by='postona_ai_v2',updated_at=v_now WHERE id=v_id;
  ELSE
    UPDATE postona_threads_resv.reservations SET status='claimed',lease_token=p_attempt_token,lease_expires_at=v_now+interval '120 seconds',
      claimed_by='postona_ai_v2',bound_generation=v_context->>'credentialGeneration',updated_at=v_now WHERE id=v_id;
  END IF;
  RETURN jsonb_build_object('code','ok','reservationId',v_id,'startedXid',v_xid::text,'epochAll',v_context->'epochAll',
    'epochProvider',v_context->'epochProvider','body',v_context->'body','bodySha256',v_context->'bodySha256');
END;
$$;

RESET ROLE;

REVOKE CREATE ON SCHEMA postona_ai FROM postona_ai_g3_owner;

REVOKE postona_ai_g3_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;

CREATE OR REPLACE FUNCTION postona_threads_resv.claim_due(p_worker text, p_lease_seconds integer, p_limit integer)
returns table (reservation_id uuid, lease_token uuid, provider text, social_account_id text, body text)
language plpgsql volatile security definer set search_path = '' as $$
declare v_row postona_threads_resv.reservations%rowtype; v_token uuid; v_g5 text;
begin
  if p_worker is null or p_worker !~ '^[a-z0-9_-]{1,40}$' or p_lease_seconds is null or p_lease_seconds not between 30 and 300
     or p_limit is null or p_limit not between 1 and 50 then
    raise exception 'POSTONA_THREADS_RESV_REQUEST_INVALID' using errcode = 'P0001';
  end if;
  -- An expired lease may have reached Threads: fenced to uncertain, never claimed again.
  update postona_threads_resv.reservations r set status = 'uncertain', outcome_code = 'LEASE_EXPIRED', lease_token = null,
         lease_expires_at = null, updated_at = pg_catalog.now()
  where r.status = 'claimed' and r.lease_expires_at <= pg_catalog.clock_timestamp();
  for v_row in
    select r.* from postona_threads_resv.reservations r
    where r.ai_run_id is null and r.status = 'planned' and r.scheduled_at <= pg_catalog.now()
    order by r.scheduled_at, r.id
    limit p_limit
    for update skip locked
  loop
    -- G5 W1 with the pair bound at create: anything but 'active' stops the row here (never claimed, never sent).
    v_g5 := postona_threads_resv.g5_bound_state(v_row);
    if v_g5 is distinct from 'active' then
      update postona_threads_resv.reservations r set status = 'failed',
             outcome_code = case when v_g5 ~ '^[A-Z][A-Z0-9_]{1,63}$' then v_g5 else 'SERVICE_STATE_UNKNOWN' end, updated_at = pg_catalog.now()
      where r.id = v_row.id;
      continue;
    end if;
    continue when postona_ai.threads_access_gate_v2(v_row.social_account_id) = 'busy';
    v_token := gen_random_uuid();
    update postona_threads_resv.reservations r
    set status = 'claimed', lease_token = v_token, lease_expires_at = pg_catalog.clock_timestamp() + pg_catalog.make_interval(secs => p_lease_seconds),
        claimed_by = p_worker, bound_generation = postona_threads_resv.threads_credential_generation(v_row.social_account_id), updated_at = pg_catalog.now()
    where r.id = v_row.id;
    reservation_id := v_row.id; lease_token := v_token; provider := 'threads'; social_account_id := v_row.social_account_id; body := v_row.body;
    return next;
  end loop;
end $$;

CREATE OR REPLACE FUNCTION postona_threads_resv.preflight(p_reservation_id uuid, p_lease_token uuid)
returns table (verdict text, credential_generation text)
language plpgsql volatile security definer set search_path = '' as $$
declare v_row postona_threads_resv.reservations%rowtype; v_now text; v_g5 text;
begin
  select r.* into v_row from postona_threads_resv.reservations r where r.id = p_reservation_id for update;
  if v_row.id is null or v_row.status <> 'claimed' or v_row.lease_token is distinct from p_lease_token then
    verdict := 'LEASE_LOST'; return next; return;
  end if;
  if v_row.lease_expires_at <= pg_catalog.clock_timestamp() or postona_threads_resv.refresh_in_progress(v_row.social_account_id)
     or postona_ai.threads_access_gate_v2(v_row.social_account_id) = 'busy' then
    -- Still ours and nothing was sent: hand it back.
    update postona_threads_resv.reservations r set status = 'planned', lease_token = null, lease_expires_at = null, claimed_by = null,
           bound_generation = null, updated_at = pg_catalog.now()
    where r.id = v_row.id;
    verdict := 'RELEASED'; return next; return;
  end if;
  begin
    perform postona_threads_resv.fence(v_row.user_id, v_row.social_account_id);
  exception when others then
    if sqlerrm !~ '^POSTONA_THREADS_RESV_' then raise; end if;
    update postona_threads_resv.reservations r set status = 'failed', outcome_code = 'NOT_PUBLISHABLE_AT_SEND', lease_token = null,
           lease_expires_at = null, updated_at = pg_catalog.now()
    where r.id = v_row.id;
    verdict := 'NOT_PUBLISHABLE'; return next; return;
  end;
  v_g5 := postona_threads_resv.g5_bound_state(v_row);
  if v_g5 is distinct from 'active' then
    update postona_threads_resv.reservations r set status = 'failed',
           outcome_code = case when v_g5 ~ '^[A-Z][A-Z0-9_]{1,63}$' then v_g5 else 'SERVICE_STATE_UNKNOWN' end, lease_token = null,
           lease_expires_at = null, updated_at = pg_catalog.now()
    where r.id = v_row.id;
    verdict := 'NOT_PUBLISHABLE'; return next; return;
  end if;
  v_now := postona_threads_resv.threads_credential_generation(v_row.social_account_id);
  if v_now is null or v_row.bound_generation is distinct from v_now then
    update postona_threads_resv.reservations r set status = 'failed', outcome_code = 'CREDENTIAL_CHANGED', lease_token = null,
           lease_expires_at = null, updated_at = pg_catalog.now()
    where r.id = v_row.id;
    verdict := 'NOT_PUBLISHABLE'; return next; return;
  end if;
  verdict := 'OK'; credential_generation := v_now; return next;
end $$;

CREATE OR REPLACE FUNCTION public.threads_manual_publish_authorize(p_user uuid, p_social_account_id text, p_require_permission boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_brand_id text;
  v_brand public.brands%rowtype;
  v_role text;
  v_account public.social_accounts%rowtype;
  v_verified boolean;
  v_verdict text;
begin
  select a.brand_id into v_brand_id from public.social_accounts a where a.id = p_social_account_id;
  if v_brand_id is null then return 'ACCOUNT_NOT_FOUND'; end if;
  select b.* into v_brand from public.brands b where b.id = v_brand_id for share;
  select m.role into v_role from public.brand_memberships m where m.brand_id = v_brand_id and m.user_id = p_user for share;
  if v_role is null then return 'ACCOUNT_NOT_FOUND'; end if;
  select a.* into v_account from public.social_accounts a where a.id = p_social_account_id for share;
  if v_account.id is null or v_account.brand_id is distinct from v_brand_id then return 'ACCOUNT_NOT_FOUND'; end if;
  if v_role not in ('owner', 'admin') then return 'PUBLISH_FORBIDDEN'; end if;
  if v_brand.code_profile_key is distinct from 'social_mobile_user_v1' then return 'WORKSPACE_INACTIVE'; end if;
  if v_account.platform is distinct from 'threads' then return 'PLATFORM_NOT_SUPPORTED'; end if;
  if v_account.connection_status is distinct from 'identity_verified' or v_account.verified_at is null
     or coalesce(v_account.platform_user_id, '') !~ '^[1-9][0-9]{0,31}$' then
    return 'CONNECTION_NOT_VERIFIED';
  end if;
  if v_account.vault_access_token_secret_id is null then return 'CREDENTIALS_MISSING'; end if;
  -- G4-02 #11: a write step also needs the verdict G3's dispatch binds to (read in this statement's snapshot, rows locked above)
  if p_require_permission then
    if postona_ai.threads_access_gate_v2(p_social_account_id) = 'busy' then return 'BUSY'; end if;
    select r.verified, r.code into v_verified, v_verdict
      from postona_g4_credential.threads_publish_credential_verdict(p_user, p_social_account_id) r;
    if v_verified is distinct from true then
      return case
        when v_verdict = 'NOT_OWN_WORKSPACE' then 'PUBLISH_FORBIDDEN'
        when v_verdict = 'CREDENTIAL_MISSING' then 'CREDENTIALS_MISSING'
        when v_verdict = 'CREDENTIAL_EXPIRED' then 'CREDENTIALS_EXPIRED'
        when v_verdict in ('NOT_CONNECTED', 'NOT_BOUND', 'NOT_VERIFIED', 'CONNECTION_ERROR', 'INPUT_INVALID') then 'CONNECTION_NOT_VERIFIED'
        else 'SERVICE_NOT_ACTIVE' end;
    end if;
  end if;
  if coalesce(public.threads_account_credential_expires_at(p_social_account_id), '-infinity') <= pg_catalog.now() + interval '5 minutes' then
    return 'CREDENTIALS_EXPIRED';
  end if;
  if p_require_permission and not exists (
       select 1 from public.social_account_manual_publish_permissions p
       where p.social_account_id = p_social_account_id and p.brand_id = v_brand_id for share) then
    return 'MANUAL_PUBLISH_NOT_PERMITTED';
  end if;
  return null;
end;
$$;

CREATE OR REPLACE FUNCTION postona_ai.service_end_remains_v2(p_user uuid) RETURNS bigint
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
  SELECT postona_ai.service_end_stop_v2(p_user,false)
    +postona_ai.service_end_g3_v2(p_user,false)
    +postona_ai.service_end_g5_v2(p_user,false)
    +(SELECT count(*) FROM postona_ai.x_refresh_ops_v2 WHERE user_id=p_user)
    +(SELECT count(*) FROM postona_ai.x_refresh_requests_v2 WHERE user_id=p_user)
    +(SELECT count(*) FROM postona_ai.threads_refresh_ops_v2 WHERE user_id=p_user);
$$;

CREATE OR REPLACE FUNCTION public.postona_ai_service_end_erase(p_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_msg text;
BEGIN
  IF p_user_id IS NULL THEN RETURN jsonb_build_object('code','INVALID_ARGUMENT'); END IF;
  PERFORM private.account_lifecycle_lock(p_user_id,false);
  IF private.account_lifecycle_cleanup_authorized(p_user_id) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'DELETION_NOT_IN_PROGRESS' USING ERRCODE='P0001';
  END IF;

  -- L1 excludes new saves and starts. Removing STOP rows takes the L2 fence
  -- before reading reservations, so an in-flight credential cannot cross cleanup.
  PERFORM postona_ai.service_end_stop_v2(p_user_id,true);
  PERFORM 1 FROM postona_x_resv.reservations WHERE user_id=p_user_id ORDER BY id FOR UPDATE;
  PERFORM 1 FROM postona_threads_resv.reservations WHERE user_id=p_user_id ORDER BY id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM postona_x_resv.reservations
       WHERE user_id=p_user_id AND status='claimed' AND ai_run_id IS NOT NULL)
     OR EXISTS (SELECT 1 FROM postona_threads_resv.reservations
       WHERE user_id=p_user_id AND status='claimed') THEN
    RAISE EXCEPTION 'POSTONA_POST_IN_FLIGHT' USING ERRCODE='P0001';
  END IF;
  PERFORM postona_ai.service_end_g3_v2(p_user_id,true);
  -- Check as the reservation owner: G3's RLS only sees AI reservations.
  IF EXISTS (SELECT 1 FROM postona_x_resv.reservations WHERE user_id=p_user_id)
     OR EXISTS (SELECT 1 FROM postona_threads_resv.reservations WHERE user_id=p_user_id) THEN
    RAISE EXCEPTION 'POSTONA_RESERVATIONS_REMAIN' USING ERRCODE='P0001';
  END IF;
  PERFORM postona_ai.service_end_g5_v2(p_user_id,true);

  -- Resolve expired POSTONA refresh leases using the existing sweep before
  -- locking the user's remaining account/state/operation rows in that order.
  IF EXISTS (SELECT 1 FROM postona_ai.x_refresh_ops_v2 o
      LEFT JOIN public.x_account_refresh_state_v2 r ON r.social_account_id=o.social_account_id
        AND r.lease_operation_id=o.id AND r.lease_token=o.lease_token
      WHERE o.user_id=p_user_id AND o.outcome='started'
        AND coalesce(r.leased_at,o.started_at)<=clock_timestamp()-interval '10 minutes') THEN
    PERFORM postona_ai.x_refresh_sweep_v2();
  END IF;
  LOCK TABLE public.social_accounts IN ROW EXCLUSIVE MODE;
  PERFORM 1 FROM public.social_accounts s
    WHERE s.brand_id=public.social_mobile_account_deletion_workspace(p_user_id) AND s.platform='x'
    ORDER BY s.id FOR UPDATE;
  PERFORM 1 FROM public.x_account_refresh_state_v2 r
    JOIN public.social_accounts s ON s.id=r.social_account_id
    WHERE s.brand_id=public.social_mobile_account_deletion_workspace(p_user_id) AND s.platform='x'
    ORDER BY r.social_account_id FOR UPDATE OF r;
  PERFORM 1 FROM postona_ai.x_refresh_ops_v2 WHERE user_id=p_user_id ORDER BY id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.x_account_refresh_state_v2 r
       JOIN public.social_accounts s ON s.id=r.social_account_id
       WHERE s.brand_id=public.social_mobile_account_deletion_workspace(p_user_id) AND s.platform='x'
         AND r.status='refreshing')
     OR EXISTS (SELECT 1 FROM postona_ai.x_refresh_ops_v2 o
       WHERE o.user_id=p_user_id AND o.outcome='started'
         AND o.started_at>clock_timestamp()-interval '10 minutes') THEN
    RAISE EXCEPTION 'CREDENTIAL_REFRESH_IN_PROGRESS' USING ERRCODE='P0001';
  END IF;
  -- A stale orphan can remain after provider cleanup removed its refresh state.
  -- Do not touch a replacement connection; close the expired operation itself.
  UPDATE postona_ai.x_refresh_ops_v2 o SET outcome='uncertain',outcome_code='X_REFRESH_LEASE_STALE',
    finished_at=clock_timestamp()
    WHERE o.user_id=p_user_id AND o.outcome='started';
  DELETE FROM postona_ai.x_refresh_ops_v2 WHERE user_id=p_user_id;
  DELETE FROM postona_ai.x_refresh_requests_v2 WHERE user_id=p_user_id;
  PERFORM 1 FROM public.social_accounts s
    WHERE s.brand_id=public.social_mobile_account_deletion_workspace(p_user_id) AND s.platform='threads'
    ORDER BY s.id FOR UPDATE;
  PERFORM 1 FROM postona_ai.threads_refresh_ops_v2 WHERE user_id=p_user_id ORDER BY id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM postona_ai.threads_refresh_ops_v2 o
      WHERE o.user_id=p_user_id AND o.outcome='started' AND o.lease_expires_at>clock_timestamp()) THEN
    RAISE EXCEPTION 'CREDENTIAL_REFRESH_IN_PROGRESS' USING ERRCODE='P0001';
  END IF;
  DELETE FROM postona_ai.threads_refresh_ops_v2 WHERE user_id=p_user_id;
  IF postona_ai.service_end_remains_v2(p_user_id)<>0 THEN
    RAISE EXCEPTION 'POSTONA_AI_DATA_REMAINS' USING ERRCODE='P0001';
  END IF;
  IF private.account_lifecycle_cleanup_authorized(p_user_id) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'DELETION_NOT_IN_PROGRESS' USING ERRCODE='P0001';
  END IF;
  RETURN jsonb_build_object('code','ok','unknown',(
    SELECT jsonb_build_object('x',count(*) FILTER (WHERE provider='x'),
      'threads',count(*) FILTER (WHERE provider='threads'))
    FROM postona_ai.unconfirmed_posts_v2
    WHERE subject_sha256=public.social_mobile_account_deletion_subject(p_user_id)
      AND expires_at>clock_timestamp()
  ));
-- This exception block rolls back every deletion and sweep on any refusal.
EXCEPTION
  WHEN lock_not_available OR deadlock_detected THEN
    RETURN jsonb_build_object('code','BUSY');
  WHEN SQLSTATE 'P0001' THEN
    GET STACKED DIAGNOSTICS v_msg=MESSAGE_TEXT;
    IF v_msg NOT IN ('DELETION_NOT_IN_PROGRESS','POSTONA_POST_IN_FLIGHT','CREDENTIAL_REFRESH_IN_PROGRESS',
      'POSTONA_RESERVATIONS_REMAIN','POSTONA_AI_DATA_REMAINS') THEN
      v_msg:='POSTONA_AI_DATA_REMAINS';
    END IF;
    RETURN jsonb_build_object('code',v_msg);
  WHEN OTHERS THEN
    RETURN jsonb_build_object('code','POSTONA_AI_DATA_REMAINS');
END;
$$;

DROP FUNCTION postona_ai.m4b_connection_v2(uuid,text,text);

CREATE FUNCTION postona_ai.m4b_connection_v2(p_user uuid,p_brand text,p_provider text)
RETURNS TABLE(account_id text,account_handle text,connected boolean,credential_generation text,reconnect_soon boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_account text;
  v_handle text;
  v_verified boolean;
  v_code text;
  v_raw_generation text;
  v_generation text;
  v_reconnect_soon boolean:=false;
BEGIN
  SELECT s.id,nullif(nullif(s.handle,''),'pending') INTO v_account,v_handle
    FROM public.social_accounts s WHERE s.brand_id=p_brand AND s.platform=p_provider;
  IF v_account IS NULL OR NOT postona_ai.social_account_ready_v2(p_brand,p_provider,v_account) THEN
    RETURN QUERY SELECT v_account,v_handle,false,NULL::text,false; RETURN;
  END IF;
  IF p_provider='x' THEN
    SELECT v.verified,v.code,v.credential_generation INTO v_verified,v_code,v_raw_generation
      FROM postona_g4_credential.x_publish_credential_verdict(p_user,v_account) v;
    IF v_verified AND public.postona_x_refresh_precheck_v1(v_account)='allow' THEN
      v_generation:=postona_x_resv.x_credential_generation(v_account);
    ELSIF v_code='REFRESH_IN_PROGRESS' AND v_raw_generation IS NOT NULL THEN
      -- The reviewed G3 generation reader hashes g3x1|<G4 epoch>. During
      -- refresh it returns NULL; use the same stable epoch from G4.
      v_generation:=encode(sha256(convert_to('g3x1|'||v_raw_generation,'UTF8')),'hex');
    END IF;
  ELSIF p_provider='threads' THEN
    IF postona_threads_resv.g4_threads_account_verified(p_user,v_account) THEN
      v_generation:=postona_threads_resv.threads_credential_generation(v_account);
      v_reconnect_soon:=coalesce(public.threads_account_credential_expires_at(v_account)<=statement_timestamp()+interval '7 days',true)
        OR coalesce((SELECT o.outcome='reauth_required'
          FROM postona_ai.threads_refresh_ops_v2 o
          JOIN postona_threads_binding.bindings b ON b.social_account_id=o.social_account_id AND b.oauth_state_id=o.oauth_state_id
          WHERE o.social_account_id=v_account AND o.user_id=p_user AND o.outcome<>'started'
          ORDER BY o.started_at DESC,o.id DESC LIMIT 1),false);
    END IF;
  END IF;
  RETURN QUERY SELECT v_account,v_handle,coalesce(v_generation ~ '^[0-9a-f]{64}$',false),v_generation,v_reconnect_soon;
END;
$$;

REVOKE ALL ON FUNCTION postona_ai.m4b_connection_v2(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION postona_ai.ai_overview_v2(p_brand text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_user uuid;
  v_instance timestamptz;
  v_controls jsonb;
  v_stop_all boolean;
  v_stopped boolean;
  v_x record;
  v_threads record;
  v_x_settings jsonb;
  v_threads_settings jsonb;
  v_providers jsonb:='[]'::jsonb;
  v_provider text;
  v_connection record;
  v_settings jsonb;
  v_state text;
  v_today jsonb;
BEGIN
  v_user:=postona_ai.m4b_reader_user_v2(p_brand);
  IF v_user IS NULL THEN RETURN NULL; END IF;
  v_instance:=postona_ai.m4b_active_instance_v2(v_user,p_brand);
  v_controls:=postona_ai.m4b_read_controls_v2(v_user,p_brand);
  SELECT * INTO v_x FROM postona_ai.m4b_connection_v2(v_user,p_brand,'x');
  SELECT * INTO v_threads FROM postona_ai.m4b_connection_v2(v_user,p_brand,'threads');
  v_x_settings:=postona_ai.m4b_read_settings_v2(v_user,p_brand,'x',v_x.account_id,v_x.credential_generation,v_instance);
  v_threads_settings:=postona_ai.m4b_read_settings_v2(v_user,p_brand,'threads',v_threads.account_id,v_threads.credential_generation,v_instance);
  -- An unconfigured account has no STOP rows. Missing controls for an
  -- existing setting fail closed, as they do in the actual start path.
  v_stop_all:=coalesce((v_controls->>'all')::boolean,
    (v_x_settings->>'exists')::boolean OR (v_threads_settings->>'exists')::boolean);
  FOREACH v_provider IN ARRAY ARRAY['x','threads'] LOOP
    IF v_provider='x' THEN v_connection:=v_x; v_settings:=v_x_settings;
    ELSE v_connection:=v_threads; v_settings:=v_threads_settings; END IF;
    v_stopped:=coalesce((v_controls->>v_provider)::boolean,(v_settings->>'exists')::boolean);
    v_state:=CASE
      WHEN v_instance IS NULL THEN 'unavailable'
      WHEN v_connection.connected IS DISTINCT FROM true THEN 'needs_connection'
      WHEN (v_settings->>'configured')::boolean IS DISTINCT FROM true THEN 'not_set_up'
      WHEN (v_settings->>'enabled')::boolean IS DISTINCT FROM true THEN 'off'
      WHEN (v_settings->>'consentMatches')::boolean IS DISTINCT FROM true THEN 'needs_consent'
      WHEN v_stop_all OR v_stopped THEN 'paused'
      ELSE 'running' END;
    v_providers:=v_providers||jsonb_build_array(jsonb_build_object('provider',v_provider,
      'accountHandle',v_connection.account_handle,'reconnectSoon',v_connection.reconnect_soon,'state',v_state,'stopped',v_stopped,
      'settings',v_settings->'settings','settingsVersion',v_settings->'settingsVersion','slotTimes',v_settings->'slotTimes'));
  END LOOP;
  IF v_instance IS NOT NULL THEN
    v_today:=postona_ai.m4b_read_quota_v2(v_user,(statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date);
  END IF;
  RETURN jsonb_build_object('checkedAt',statement_timestamp(),'stopAll',v_stop_all,'providers',v_providers,'xToday',v_today);
END;
$$;

COMMIT;
