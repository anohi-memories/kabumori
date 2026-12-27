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
    ('postona_ai.start_v2(uuid,uuid)','865d411e9a704b7a25ad3d8152926dd5','g3'),
    ('postona_threads_resv.claim_due(text,integer,integer)','9076723c7fc3a147cab65a452f8cdcd2','world'),
    ('postona_threads_resv.preflight(uuid,uuid)','0048946478322b5a0d3232135dfa1128','world'),
    ('public.threads_manual_publish_authorize(uuid,text,boolean)','dc1b4c547b67c10db6dc008e20d02c0d','world'),
    ('postona_ai.service_end_remains_v2(uuid)','3d71752a4dd4d7e2c92126ab0e1b2bea','world'),
    ('public.postona_ai_service_end_erase(uuid)','edff1c615b9385758a3ea26f4ed0e0a7','world'),
    ('postona_ai.m4b_connection_v2(uuid,text,text)','159c0050335ea421660563ffa7d12c9c','world'),
    ('postona_ai.ai_overview_v2(text)','62b81a25b6329b2c27933f8b3cd30e59','world'),
    ('postona_g4_credential.threads_publish_credential_verdict(uuid,text)','fb93a0ad84c44c6781521eec4618fff4','world')
  ) AS t(signature,body_md5,owner_kind) LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure(v.signature) AND md5(p.prosrc)=v.body_md5
      AND p.prosecdef AND p.proconfig @> ARRAY['search_path=""']
      AND p.proowner=CASE WHEN v.owner_kind='g3' THEN 'postona_ai_g3_owner'::regrole::oid ELSE v_owner END) THEN
      RAISE EXCEPTION 'POSTONA_M6_PRECONDITION_MISMATCH: %',v.signature; END IF;
  END LOOP;
END;
$$;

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
  if v_row.lease_expires_at <= pg_catalog.clock_timestamp() or postona_threads_resv.refresh_in_progress(v_row.social_account_id) then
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
    +(SELECT count(*) FROM postona_ai.x_refresh_requests_v2 WHERE user_id=p_user);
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
RETURNS TABLE(account_id text,account_handle text,connected boolean,credential_generation text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_account text;
  v_handle text;
  v_verified boolean;
  v_code text;
  v_raw_generation text;
  v_generation text;
BEGIN
  SELECT s.id,nullif(nullif(s.handle,''),'pending') INTO v_account,v_handle
    FROM public.social_accounts s WHERE s.brand_id=p_brand AND s.platform=p_provider;
  IF v_account IS NULL OR NOT postona_ai.social_account_ready_v2(p_brand,p_provider,v_account) THEN
    RETURN QUERY SELECT v_account,v_handle,false,NULL::text; RETURN;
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
    END IF;
  END IF;
  RETURN QUERY SELECT v_account,v_handle,coalesce(v_generation ~ '^[0-9a-f]{64}$',false),v_generation;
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
      'accountHandle',v_connection.account_handle,'state',v_state,'stopped',v_stopped,
      'settings',v_settings->'settings','settingsVersion',v_settings->'settingsVersion','slotTimes',v_settings->'slotTimes'));
  END LOOP;
  IF v_instance IS NOT NULL THEN
    v_today:=postona_ai.m4b_read_quota_v2(v_user,(statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date);
  END IF;
  RETURN jsonb_build_object('checkedAt',statement_timestamp(),'stopAll',v_stop_all,'providers',v_providers,'xToday',v_today);
END;
$$;

REVOKE EXECUTE ON FUNCTION postona_ai.threads_access_gate_v2(text) FROM postona_ai_g3_owner;
DROP FUNCTION postona_ai.threads_refresh_candidates_v2(int),postona_ai.threads_refresh_begin_v2(text,uuid),
  postona_ai.threads_refresh_commit_v2(uuid,uuid,text,timestamptz),postona_ai.threads_refresh_release_v2(uuid,uuid,text),
  postona_ai.threads_refresh_op_v2(uuid),postona_ai.threads_refresh_sweep_v2(),postona_ai.threads_refresh_eligible_v2(text,timestamptz),
  postona_ai.threads_refresh_lineage_v2(text),postona_ai.threads_access_gate_v2(text);
REVOKE EXECUTE ON FUNCTION postona_ai.threads_send_inflight_v2(text) FROM CURRENT_USER;
GRANT postona_ai_g3_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
SET LOCAL ROLE postona_ai_g3_owner;
DROP FUNCTION postona_ai.threads_send_inflight_v2(text);
RESET ROLE;
REVOKE postona_ai_g3_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
DROP TABLE postona_ai.threads_refresh_ops_v2;
REVOKE USAGE ON SCHEMA postona_ai FROM postona_threads_refresh_runner;
DROP ROLE postona_threads_refresh_runner;

COMMIT;
