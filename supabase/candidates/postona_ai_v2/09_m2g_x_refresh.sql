-- POSTONA M2g v2.8 candidate. Disposable PG17 only.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
DO $$
BEGIN
  IF (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname=current_user) IS DISTINCT FROM false
     OR session_user IS DISTINCT FROM current_user
     OR (SELECT relowner FROM pg_catalog.pg_class WHERE oid='postona_x_resv.reservations'::regclass)
        IS DISTINCT FROM current_user::regrole::oid
     OR (SELECT relowner FROM pg_catalog.pg_class WHERE oid='public.x_account_refresh_state_v2'::regclass)
        IS DISTINCT FROM current_user::regrole::oid THEN
    RAISE EXCEPTION 'POSTONA_AI_V2_WORLD_OWNER_REQUIRED';
  END IF;
  IF to_regprocedure('postona_ai.x_access_expiry_v2(text)') IS NULL
     OR to_regprocedure('public.x_account_refresh_authority(text)') IS NULL
     OR to_regprocedure('public.postona_x_refresh_precheck_v1(text)') IS NULL THEN
    RAISE EXCEPTION 'POSTONA_M2G_PRECONDITION_MISSING';
  END IF;
END;
$$;

-- STOP is an advisory eligibility read here. The authoritative start retains the L2 fence.
GRANT postona_ai_stop_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
GRANT CREATE ON SCHEMA postona_ai TO postona_ai_stop_owner;
SET LOCAL ROLE postona_ai_stop_owner;
CREATE FUNCTION postona_ai.ai_not_stopped_v2(p_user uuid,p_brand text,p_provider text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(p_provider IN ('x','threads') AND count(*)=2
    AND bool_and(NOT c.stopped),false)
  FROM postona_ai.controls_v2 c
  WHERE c.user_id=p_user AND c.brand_id=p_brand AND c.scope IN ('all',p_provider);
$$;
REVOKE ALL ON FUNCTION postona_ai.ai_not_stopped_v2(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.ai_not_stopped_v2(uuid,text,text) TO SESSION_USER;
RESET ROLE;
REVOKE CREATE ON SCHEMA postona_ai FROM postona_ai_stop_owner;
REVOKE postona_ai_stop_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;

ALTER TABLE public.x_account_refresh_state_v2 ADD COLUMN lease_operation_id uuid;
ALTER TABLE public.x_account_refresh_state_v2 DROP CONSTRAINT x_account_refresh_state_v2_lease_kind_check,
  DROP CONSTRAINT x_account_refresh_state_v2_lease_shape;
ALTER TABLE public.x_account_refresh_state_v2
  ADD CONSTRAINT x_account_refresh_state_v2_lease_kind_check CHECK (lease_kind IN ('legacy_post','v2_attempt','postona')),
  ADD CONSTRAINT x_account_refresh_state_v2_lease_shape CHECK (
    (lease_token IS NULL AND lease_kind IS NULL AND lease_post_id IS NULL AND lease_post_attempt IS NULL
      AND lease_attempt_id IS NULL AND leased_at IS NULL)
    OR (lease_token IS NOT NULL AND leased_at IS NOT NULL AND lease_kind='legacy_post'
      AND lease_post_id IS NOT NULL AND lease_post_attempt IS NOT NULL AND lease_attempt_id IS NULL)
    OR (lease_token IS NOT NULL AND leased_at IS NOT NULL AND lease_kind='v2_attempt'
      AND lease_attempt_id IS NOT NULL AND lease_post_id IS NULL AND lease_post_attempt IS NULL)
    OR (lease_token IS NOT NULL AND leased_at IS NOT NULL AND lease_kind='postona'
      AND lease_operation_id IS NOT NULL AND lease_attempt_id IS NULL AND lease_post_id IS NULL AND lease_post_attempt IS NULL));

CREATE TABLE postona_ai.x_refresh_ops_v2 (
  id uuid PRIMARY KEY,
  social_account_id text NOT NULL,
  user_id uuid NOT NULL,
  reason text NOT NULL CHECK (reason IN ('due_reservation','person_request')),
  reservation_id uuid,
  lease_token uuid NOT NULL,
  connection_epoch bigint NOT NULL,
  verified_at timestamptz NOT NULL,
  refresh_generation_before bigint NOT NULL,
  started_at timestamptz NOT NULL,
  finished_at timestamptz,
  outcome text NOT NULL CHECK (outcome IN ('started','refreshed','not_rotated','reauth_required','uncertain')),
  outcome_code text CHECK (outcome_code IS NULL OR outcome_code ~ '^[A-Z][A-Z0-9_]{1,99}$'),
  CHECK ((outcome='started')=(finished_at IS NULL)),
  CHECK ((reason='due_reservation')=(reservation_id IS NOT NULL))
);
CREATE INDEX x_refresh_ops_v2_account_started ON postona_ai.x_refresh_ops_v2(social_account_id,started_at);
CREATE TABLE postona_ai.x_refresh_requests_v2 (
  social_account_id text PRIMARY KEY,
  user_id uuid NOT NULL,
  requested_at timestamptz NOT NULL
);
ALTER TABLE postona_ai.x_refresh_ops_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE postona_ai.x_refresh_requests_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON postona_ai.x_refresh_ops_v2,postona_ai.x_refresh_requests_v2 FROM PUBLIC,anon,authenticated,service_role;
CREATE ROLE postona_x_refresh_runner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA postona_ai TO postona_x_refresh_runner,postona_resv_api;

CREATE OR REPLACE FUNCTION postona_ai.x_access_gate_v2(p_social_account_id text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE v_account public.social_accounts;
        v_status text;
        v_expiry timestamptz;
BEGIN
  SELECT * INTO v_account FROM public.social_accounts s
  WHERE s.id=p_social_account_id AND s.platform='x' FOR SHARE SKIP LOCKED;
  IF NOT FOUND THEN RETURN 'busy'; END IF;
  SELECT r.status INTO v_status FROM public.x_account_refresh_state_v2 r WHERE r.social_account_id=v_account.id;
  IF v_status='refreshing' THEN RETURN 'busy'; END IF;
  IF v_status IN ('uncertain','reauth_required') OR v_account.connection_status IS DISTINCT FROM 'identity_verified' THEN
    RETURN 'blocked';
  END IF;
  v_expiry:=postona_ai.x_access_expiry_v2(v_account.id);
  IF v_expiry IS NULL OR v_expiry<=clock_timestamp()+interval '180 seconds' THEN RETURN 'refresh'; END IF;
  RETURN 'ready';
EXCEPTION WHEN lock_not_available THEN RETURN 'busy';
END;
$$;

-- Reuse this selection after the account row is locked; a due row belongs to its current owner.
CREATE FUNCTION postona_ai.x_refresh_due_reservation_v2(p_social_account_id text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT r.id FROM postona_x_resv.reservations r
  JOIN public.social_accounts s ON s.id=r.social_account_id AND s.brand_id=r.brand_id
  WHERE r.social_account_id=p_social_account_id AND s.platform='x'
    AND r.user_id=private.account_lifecycle_brand_owner(s.brand_id)
    AND r.status='planned' AND r.expires_at>statement_timestamp()
    AND r.scheduled_at<=statement_timestamp()+interval '10 minutes'
    AND (r.ai_run_id IS NULL OR postona_ai.ai_not_stopped_v2(r.user_id,r.brand_id,'x'))
  ORDER BY r.scheduled_at,r.id LIMIT 1;
$$;
CREATE FUNCTION postona_ai.x_refresh_reason_v2(p_social_account_id text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE
    WHEN postona_ai.x_access_expiry_v2(s.id)>statement_timestamp()+interval '15 minutes' THEN NULL
    WHEN postona_ai.x_refresh_due_reservation_v2(s.id) IS NOT NULL THEN 'due_reservation'
    WHEN EXISTS (SELECT 1 FROM postona_ai.x_refresh_requests_v2 q WHERE q.social_account_id=s.id
      AND q.user_id=private.account_lifecycle_brand_owner(s.brand_id)
      AND q.requested_at>statement_timestamp()-interval '2 minutes') THEN 'person_request'
    END
  FROM public.social_accounts s WHERE s.id=p_social_account_id AND s.platform='x';
$$;
CREATE FUNCTION postona_ai.x_refresh_candidates_v2(p_limit int) RETURNS TABLE(social_account_id text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT s.id FROM public.social_accounts s
  WHERE s.platform='x' AND s.connection_status='identity_verified'
    AND postona_ai.x_refresh_reason_v2(s.id) IS NOT NULL
  ORDER BY postona_ai.x_access_expiry_v2(s.id) NULLS FIRST,s.id
  LIMIT least(greatest(coalesce(p_limit,0),0),50);
$$;

CREATE FUNCTION postona_ai.x_refresh_begin_v2(p_social_account_id text,p_op_id uuid)
RETURNS TABLE(code text,lease_token uuid,oauth_client_ref text,refresh_token text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE v_account public.social_accounts;
        v_state public.x_account_refresh_state_v2;
        v_reason text;
        v_reservation uuid;
        v_code text;
        v_epoch bigint;
        v_token text;
        v_lease uuid:=gen_random_uuid();
        v_user uuid;
BEGIN
  IF p_social_account_id IS NULL OR p_op_id IS NULL THEN
    RETURN QUERY SELECT 'INVALID_ARGUMENT'::text,NULL::uuid,NULL::text,NULL::text; RETURN;
  END IF;
  LOCK TABLE public.social_accounts IN ROW EXCLUSIVE MODE;
  SELECT * INTO v_account FROM public.social_accounts s WHERE s.id=p_social_account_id AND s.platform='x' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'X_REFRESH_NOT_NEEDED'::text,NULL::uuid,NULL::text,NULL::text; RETURN;
  END IF;
  INSERT INTO public.x_account_refresh_state_v2(social_account_id) VALUES(v_account.id) ON CONFLICT DO NOTHING;
  SELECT * INTO v_state FROM public.x_account_refresh_state_v2 r WHERE r.social_account_id=v_account.id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM postona_ai.x_refresh_ops_v2 o WHERE o.id=p_op_id) THEN v_code:='X_REFRESH_OP_USED';
  ELSE
    v_reason:=postona_ai.x_refresh_reason_v2(v_account.id);
    IF v_reason IS NULL THEN v_code:='X_REFRESH_NOT_NEEDED';
    ELSIF EXISTS(SELECT 1 FROM postona_x_resv.reservations r WHERE r.social_account_id=v_account.id
      AND r.status='claimed' AND r.lease_expires_at>clock_timestamp()) THEN v_code:='X_SEND_IN_FLIGHT';
    ELSIF public.postona_x_refresh_precheck_v1(v_account.id) IS DISTINCT FROM 'allow' THEN v_code:='X_REFRESH_PRECHECK_REFUSED';
    ELSE v_code:=public.x_account_refresh_authority(v_account.id); END IF;
  END IF;
  IF v_code IS NULL AND (
      (SELECT count(*) FROM postona_ai.x_refresh_ops_v2 o WHERE o.social_account_id=v_account.id
        AND o.started_at>clock_timestamp()-interval '1 hour')>=3
      OR EXISTS(SELECT 1 FROM postona_ai.x_refresh_ops_v2 o WHERE o.social_account_id=v_account.id
        AND o.outcome='not_rotated' AND o.finished_at>clock_timestamp()-interval '5 minutes')) THEN
    v_code:='X_REFRESH_BACKOFF';
  END IF;
  IF v_code IS NOT NULL THEN RAISE SQLSTATE 'P2206'; END IF;
  SELECT c.connection_epoch INTO v_epoch FROM postona_g4_x_oauth.connections c WHERE c.social_account_id=v_account.id;
  v_user:=private.account_lifecycle_brand_owner(v_account.brand_id);
  IF v_reason='due_reservation' THEN
    v_reservation:=postona_ai.x_refresh_due_reservation_v2(v_account.id);
    IF v_reservation IS NULL THEN v_code:='X_REFRESH_NOT_NEEDED'; RAISE SQLSTATE 'P2206'; END IF;
  END IF;
  SELECT d.decrypted_secret INTO v_token FROM vault.decrypted_secrets d
    JOIN vault.secrets s ON s.id=d.id AND s.name=v_account.id||'_refresh_token'
    WHERE d.id=v_account.vault_refresh_token_secret_id;
  IF v_epoch IS NULL OR v_user IS NULL OR v_account.verified_at IS NULL
     OR v_token IS NULL OR v_token !~ '^[!-~]+$' OR length(v_token) NOT BETWEEN 16 AND 4096
     OR NOT EXISTS(SELECT 1 FROM vault.secrets s WHERE s.id=v_account.vault_access_token_secret_id
       AND s.name=v_account.id||'_access_token') THEN
    v_code:='X_REFRESH_CREDENTIAL_UNAVAILABLE'; RAISE SQLSTATE 'P2206';
  END IF;
  -- Insert first; global op-id collisions on another account roll back the entire begin.
  INSERT INTO postona_ai.x_refresh_ops_v2(id,social_account_id,user_id,reason,reservation_id,lease_token,
    connection_epoch,verified_at,refresh_generation_before,started_at,outcome)
  VALUES(p_op_id,v_account.id,v_user,v_reason,v_reservation,v_lease,v_epoch,v_account.verified_at,
    v_state.generation,clock_timestamp(),'started');
  UPDATE public.x_account_refresh_state_v2 r SET status='refreshing',lease_token=v_lease,lease_kind='postona',
    lease_operation_id=p_op_id,lease_post_id=NULL,lease_post_attempt=NULL,lease_attempt_id=NULL,leased_at=clock_timestamp(),
    account_updated_at=v_account.updated_at,leased_brand_id=v_account.brand_id,leased_platform_user_id=v_account.platform_user_id,
    leased_oauth_client_ref=v_account.oauth_client_ref,leased_access_secret_id=v_account.vault_access_token_secret_id,
    leased_refresh_secret_id=v_account.vault_refresh_token_secret_id,last_error_code=NULL WHERE r.social_account_id=v_account.id;
  RETURN QUERY SELECT 'ok'::text,v_lease,v_account.oauth_client_ref,v_token;
EXCEPTION
  WHEN SQLSTATE 'P2206' THEN RETURN QUERY SELECT v_code,NULL::uuid,NULL::text,NULL::text;
  WHEN unique_violation THEN RETURN QUERY SELECT 'X_REFRESH_OP_USED'::text,NULL::uuid,NULL::text,NULL::text;
  WHEN lock_not_available THEN RETURN QUERY SELECT 'X_REFRESH_BUSY'::text,NULL::uuid,NULL::text,NULL::text;
  WHEN OTHERS THEN RETURN QUERY SELECT 'X_REFRESH_UNAVAILABLE'::text,NULL::uuid,NULL::text,NULL::text;
END;
$$;

-- A replaced connection has no relationship to the result of this operation.
-- Call only after locking the account, refresh state and operation rows.
CREATE FUNCTION postona_ai.x_refresh_connection_replaced_v2(p_op_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT s.verified_at IS DISTINCT FROM o.verified_at
    OR c.connection_epoch IS DISTINCT FROM o.connection_epoch
  FROM postona_ai.x_refresh_ops_v2 o
  LEFT JOIN public.social_accounts s ON s.id=o.social_account_id
  LEFT JOIN postona_g4_x_oauth.connections c ON c.social_account_id=o.social_account_id
  WHERE o.id=p_op_id;
$$;
REVOKE ALL ON FUNCTION postona_ai.x_refresh_connection_replaced_v2(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION postona_ai.x_refresh_commit_v2(p_op_id uuid,p_lease_token uuid,p_access_token text,p_refresh_token text,p_expires_in int)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE v_op postona_ai.x_refresh_ops_v2;
        v_account public.social_accounts;
        v_state public.x_account_refresh_state_v2;
        v_valid boolean;
        v_replaced boolean;
BEGIN
  IF p_op_id IS NULL OR p_lease_token IS NULL OR p_access_token IS NULL OR p_access_token !~ '^[!-~]+$'
     OR length(p_access_token) NOT BETWEEN 16 AND 4096
     OR (p_refresh_token IS NOT NULL AND (p_refresh_token !~ '^[!-~]+$' OR length(p_refresh_token) NOT BETWEEN 16 AND 4096))
     OR (p_expires_in IS NOT NULL AND p_expires_in NOT BETWEEN 1 AND 2592000) THEN RETURN 'INVALID_ARGUMENT'; END IF;
  LOCK TABLE public.social_accounts IN SHARE ROW EXCLUSIVE MODE;
  SELECT * INTO v_op FROM postona_ai.x_refresh_ops_v2 o WHERE o.id=p_op_id AND o.lease_token=p_lease_token;
  IF NOT FOUND THEN RETURN 'lease_lost'; END IF;
  SELECT * INTO v_account FROM public.social_accounts s WHERE s.id=v_op.social_account_id FOR UPDATE;
  SELECT * INTO v_state FROM public.x_account_refresh_state_v2 r WHERE r.social_account_id=v_op.social_account_id FOR UPDATE;
  SELECT * INTO v_op FROM postona_ai.x_refresh_ops_v2 o WHERE o.id=p_op_id AND o.lease_token=p_lease_token FOR UPDATE;
  IF v_op.outcome='refreshed' THEN RETURN 'committed'; END IF;
  IF v_op.outcome IS DISTINCT FROM 'started' OR v_state.status IS DISTINCT FROM 'refreshing'
     OR v_state.lease_kind IS DISTINCT FROM 'postona' OR v_state.lease_operation_id IS DISTINCT FROM p_op_id
     OR v_state.lease_token IS DISTINCT FROM p_lease_token THEN RETURN 'lease_lost'; END IF;
  v_valid:=v_account.id IS NOT NULL AND v_account.platform='x' AND v_account.brand_id=v_state.leased_brand_id
    AND v_account.connection_status='identity_verified' AND v_account.platform_user_id=v_state.leased_platform_user_id
    AND private.account_lifecycle_brand_owner(v_account.brand_id)=v_op.user_id
    AND v_account.oauth_client_ref=v_state.leased_oauth_client_ref
    AND v_account.vault_access_token_secret_id=v_state.leased_access_secret_id
    AND v_account.vault_refresh_token_secret_id=v_state.leased_refresh_secret_id
    AND v_account.verified_at=v_op.verified_at AND v_state.generation=v_op.refresh_generation_before
    AND (SELECT c.connection_epoch FROM postona_g4_x_oauth.connections c WHERE c.social_account_id=v_account.id)=v_op.connection_epoch
    AND NOT EXISTS (SELECT 1 FROM public.social_accounts z WHERE z.id<>v_account.id AND
      (z.vault_access_token_secret_id IN (v_state.leased_access_secret_id,v_state.leased_refresh_secret_id)
       OR z.vault_refresh_token_secret_id IN (v_state.leased_access_secret_id,v_state.leased_refresh_secret_id)));
  IF v_valid IS NOT TRUE THEN
    v_replaced:=postona_ai.x_refresh_connection_replaced_v2(p_op_id);
    UPDATE public.x_account_refresh_state_v2 r
    SET status=CASE WHEN v_replaced THEN 'idle' ELSE 'uncertain' END,
      lease_token=NULL,lease_kind=NULL,lease_operation_id=NULL,leased_at=NULL,
      last_error_code=CASE WHEN v_replaced THEN NULL ELSE 'X_REFRESH_ACCOUNT_CHANGED' END
    WHERE r.social_account_id=v_op.social_account_id;
    UPDATE postona_ai.x_refresh_ops_v2 o SET outcome='uncertain',outcome_code='X_REFRESH_ACCOUNT_CHANGED',
      finished_at=clock_timestamp() WHERE o.id=p_op_id;
    RETURN 'account_changed';
  END IF;
  PERFORM vault.update_secret(v_account.vault_access_token_secret_id,p_access_token);
  IF p_refresh_token IS NOT NULL THEN PERFORM vault.update_secret(v_account.vault_refresh_token_secret_id,p_refresh_token); END IF;
  UPDATE public.x_account_refresh_state_v2 r SET status='idle',generation=r.generation+1,
    lease_token=NULL,lease_kind=NULL,lease_operation_id=NULL,leased_at=NULL,
    access_expires_at=CASE WHEN p_expires_in IS NOT NULL THEN now()+make_interval(secs=>p_expires_in) END,
    last_refreshed_at=now(),last_error_code=NULL WHERE r.social_account_id=v_account.id;
  UPDATE postona_ai.x_refresh_ops_v2 o SET outcome='refreshed',finished_at=clock_timestamp() WHERE o.id=p_op_id;
  RETURN 'committed';
EXCEPTION
  WHEN lock_not_available THEN RETURN 'X_REFRESH_BUSY';
  WHEN OTHERS THEN RAISE EXCEPTION 'X_REFRESH_PERSIST_FAILED' USING errcode='P0001';
END;
$$;

CREATE FUNCTION postona_ai.x_refresh_release_v2(p_op_id uuid,p_lease_token uuid,p_outcome text,p_code text)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE v_op postona_ai.x_refresh_ops_v2;
        v_state public.x_account_refresh_state_v2;
        v_replaced boolean;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('not_rotated','reauth_required','uncertain')
     OR p_code IS NULL OR p_code !~ '^[A-Z][A-Z0-9_]{1,99}$' THEN RETURN 'INVALID_ARGUMENT'; END IF;
  LOCK TABLE public.social_accounts IN ROW EXCLUSIVE MODE;
  SELECT * INTO v_op FROM postona_ai.x_refresh_ops_v2 o WHERE o.id=p_op_id AND o.lease_token=p_lease_token;
  IF NOT FOUND THEN RETURN 'lease_lost'; END IF;
  PERFORM 1 FROM public.social_accounts s WHERE s.id=v_op.social_account_id FOR UPDATE;
  SELECT * INTO v_state FROM public.x_account_refresh_state_v2 r WHERE r.social_account_id=v_op.social_account_id FOR UPDATE;
  SELECT * INTO v_op FROM postona_ai.x_refresh_ops_v2 o WHERE o.id=p_op_id AND o.lease_token=p_lease_token FOR UPDATE;
  IF v_op.outcome IS DISTINCT FROM 'started' OR v_state.status IS DISTINCT FROM 'refreshing'
     OR v_state.lease_kind IS DISTINCT FROM 'postona' OR v_state.lease_operation_id IS DISTINCT FROM p_op_id
     OR v_state.lease_token IS DISTINCT FROM p_lease_token THEN RETURN 'lease_lost'; END IF;
  v_replaced:=postona_ai.x_refresh_connection_replaced_v2(p_op_id);
  UPDATE public.x_account_refresh_state_v2 r
  SET status=CASE WHEN v_replaced OR p_outcome='not_rotated' THEN 'idle' ELSE p_outcome END,
    lease_token=NULL,lease_kind=NULL,lease_operation_id=NULL,leased_at=NULL,
    last_error_code=CASE WHEN v_replaced THEN NULL ELSE p_code END
  WHERE r.social_account_id=v_op.social_account_id;
  IF NOT v_replaced AND p_outcome='not_rotated'
     AND (p_code='X_REFRESH_RATE_LIMITED' OR left(p_code,17)='X_REFRESH_CLIENT_') THEN
    UPDATE public.social_accounts s SET last_connection_error_code=NULL
      WHERE s.id=v_op.social_account_id AND s.last_connection_error_code=p_code;
  END IF;
  UPDATE postona_ai.x_refresh_ops_v2 o SET outcome=p_outcome,outcome_code=p_code,finished_at=clock_timestamp() WHERE o.id=p_op_id;
  RETURN p_outcome;
EXCEPTION
  WHEN lock_not_available THEN RETURN 'X_REFRESH_BUSY';
  WHEN OTHERS THEN RAISE EXCEPTION 'X_REFRESH_UNAVAILABLE' USING errcode='P0001';
END;
$$;

CREATE FUNCTION postona_ai.x_refresh_op_v2(p_op_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT o.outcome FROM postona_ai.x_refresh_ops_v2 o WHERE o.id=p_op_id;
$$;
CREATE FUNCTION postona_ai.x_refresh_sweep_v2() RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE v_candidate record;
        v_count int:=0;
BEGIN
  LOCK TABLE public.social_accounts IN ROW EXCLUSIVE MODE;
  FOR v_candidate IN SELECT r.social_account_id,r.lease_operation_id,r.lease_token
     FROM public.x_account_refresh_state_v2 r WHERE r.status='refreshing' AND r.lease_kind='postona'
       AND r.leased_at<=clock_timestamp()-interval '10 minutes' ORDER BY r.social_account_id LOOP
    -- Lock account before state and revalidate the stale lease under both locks.
    PERFORM 1 FROM public.social_accounts s WHERE s.id=v_candidate.social_account_id FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN CONTINUE; END IF;
    PERFORM 1 FROM public.x_account_refresh_state_v2 r WHERE r.social_account_id=v_candidate.social_account_id
      AND r.status='refreshing' AND r.lease_kind='postona' AND r.lease_operation_id=v_candidate.lease_operation_id
      AND r.lease_token=v_candidate.lease_token AND r.leased_at<=clock_timestamp()-interval '10 minutes' FOR UPDATE;
    IF FOUND AND postona_ai.x_refresh_release_v2(v_candidate.lease_operation_id,v_candidate.lease_token,
      'uncertain','X_REFRESH_LEASE_STALE')='uncertain' THEN v_count:=v_count+1; END IF;
  END LOOP;
  RETURN v_count;
END;
$$;

CREATE FUNCTION postona_ai.x_refresh_request_v2(p_social_account_id text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE v_user uuid;
        v_gate text;
BEGIN
  v_user:=postona_x_resv.caller();
  BEGIN
    PERFORM postona_x_resv.single_post_fence(v_user,p_social_account_id);
  EXCEPTION WHEN sqlstate 'P0001' THEN
    IF sqlerrm='POSTONA_RESV_SERVICE_BUSY' THEN RETURN 'busy'; END IF;
    IF sqlerrm='POSTONA_RESV_X_ACCOUNT_NOT_VERIFIED' AND EXISTS(
      SELECT 1 FROM public.x_account_refresh_state_v2 r WHERE r.social_account_id=p_social_account_id
      AND r.status='refreshing') THEN RETURN 'busy'; END IF;
    RETURN 'blocked';
  END;
  v_gate:=postona_ai.x_access_gate_v2(p_social_account_id);
  IF v_gate<>'refresh' THEN RETURN v_gate; END IF;
  INSERT INTO postona_ai.x_refresh_requests_v2(social_account_id,user_id,requested_at)
  VALUES(p_social_account_id,v_user,clock_timestamp()) ON CONFLICT(social_account_id) DO UPDATE
  SET user_id=excluded.user_id,requested_at=excluded.requested_at;
  RETURN 'requested';
EXCEPTION WHEN lock_not_available THEN RETURN 'busy';
  WHEN sqlstate 'P0001' THEN RETURN 'blocked';
END;
$$;

REVOKE ALL ON FUNCTION postona_ai.x_refresh_due_reservation_v2(text),postona_ai.x_refresh_reason_v2(text),
  postona_ai.x_refresh_candidates_v2(int),postona_ai.x_refresh_begin_v2(text,uuid),
  postona_ai.x_refresh_commit_v2(uuid,uuid,text,text,int),postona_ai.x_refresh_release_v2(uuid,uuid,text,text),
  postona_ai.x_refresh_op_v2(uuid),postona_ai.x_refresh_sweep_v2(),postona_ai.x_refresh_request_v2(text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.x_refresh_candidates_v2(int),postona_ai.x_refresh_begin_v2(text,uuid),
  postona_ai.x_refresh_commit_v2(uuid,uuid,text,text,int),postona_ai.x_refresh_release_v2(uuid,uuid,text,text),
  postona_ai.x_refresh_op_v2(uuid),postona_ai.x_refresh_sweep_v2() TO postona_x_refresh_runner;
GRANT EXECUTE ON FUNCTION postona_ai.x_refresh_request_v2(text) TO postona_resv_api;
COMMIT;
