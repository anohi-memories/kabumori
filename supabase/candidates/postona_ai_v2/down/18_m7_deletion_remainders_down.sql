-- Restore the three predecessor bodies. Keep existing 90-day witnesses.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';

DO $$
DECLARE
  v_expected record;
BEGIN
  IF session_user IS DISTINCT FROM current_user
     OR (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'POSTONA_M7_DEL18_WORLD_OWNER_REQUIRED';
  END IF;
  FOR v_expected IN SELECT * FROM (VALUES
    ('postona_ai.service_end_remains_v2(uuid)', '7ff2637c3c99b44cc7ed40095b83ed9066f38726ec1c3291d25d87e5bdb811e5'),
    ('public.postona_ai_service_end_erase(uuid)', 'a465d6df1d508c02cf04f5258b35b100ac88f87ba36c3080fc64c9a6f46588e4'),
    ('public.cleanup_threads_provider_footprint(uuid)', '78588d1c0f4953a15fe457274db233a03926c928319b397a0e237389442b5b48')
  ) e(signature, body_sha256) LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_proc p
      WHERE p.oid=to_regprocedure(v_expected.signature)
        AND p.proowner=current_user::regrole AND p.prosecdef
        AND p.proconfig=ARRAY['search_path=""','lock_timeout=3s']
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=v_expected.body_sha256
    ) THEN
      RAISE EXCEPTION 'POSTONA_M7_DEL18_PREDECESSOR_CHANGED: %', v_expected.signature;
    END IF;
  END LOOP;
  IF to_regprocedure('postona_ai.unconfirmed_manual_keep_v2()') IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM pg_trigger t
       WHERE t.tgrelid='public.threads_manual_publish_attempts'::regclass
         AND t.tgname='postona_ai_v2_unconfirmed_manual_keep' AND t.tgfoid=to_regprocedure('postona_ai.unconfirmed_manual_keep_v2()')
     ) THEN
    RAISE EXCEPTION 'POSTONA_M7_DEL18_TRIGGER_STATE';
  END IF;
END;
$$;

DROP TRIGGER postona_ai_v2_unconfirmed_manual_keep ON public.threads_manual_publish_attempts;
DROP FUNCTION postona_ai.unconfirmed_manual_keep_v2();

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

CREATE OR REPLACE FUNCTION public.cleanup_threads_provider_footprint(p_user_id uuid) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  v_workspace text;
  v_account public.social_accounts%rowtype;
  v_secret uuid;
  v_verifiers uuid[];
  v_result jsonb;
begin
  if p_user_id is null or not public.threads_cleanup_authorized(p_user_id) then
    return pg_catalog.jsonb_build_object('outcome', 'blocked', 'code', 'DELETION_NOT_IN_PROGRESS');
  end if;
  v_workspace := public.social_mobile_account_deletion_workspace(p_user_id);
  -- Serializes with a connection being completed (PR #124) and with workspace creation / deletion.
  perform public.social_mobile_account_deletion_workspace_lock(v_workspace);
  select a.* into v_account from public.social_accounts a
   where a.brand_id = v_workspace and a.platform = 'threads' for update;
  -- The locks may have taken up to lock_timeout: the lease is asked again before anything is deleted.
  if not public.threads_cleanup_authorized(p_user_id) then
    return pg_catalog.jsonb_build_object('outcome', 'blocked', 'code', 'LEASE_NOT_HELD');
  end if;
  if v_account.id is null then
    -- Nothing local remains (a previous run, or never stored): the remote grant is still not verified.
    return pg_catalog.jsonb_build_object('outcome', 'local_removed_remote_unverified', 'code', 'ALREADY_REMOVED');
  end if;
  -- A post that may exist is never turned into "not posted" by deleting its record.
  if exists (select 1 from public.threads_manual_publish_attempts t
             where t.social_account_id = v_account.id
               and t.status in ('creating_container', 'publishing', 'publish_returned', 'uncertain')) then
    return pg_catalog.jsonb_build_object('outcome', 'reconciliation_required', 'code', 'PUBLISH_IN_FLIGHT');
  end if;
  v_secret := v_account.vault_access_token_secret_id;
  if v_secret is not null and exists (
       select 1 from public.social_accounts o
       where o.id <> v_account.id and (o.vault_access_token_secret_id = v_secret or o.vault_refresh_token_secret_id = v_secret)) then
    return pg_catalog.jsonb_build_object('outcome', 'reconciliation_required', 'code', 'SECRET_SHARED');
  end if;
  begin
    -- F4: the connection's own OAuth states reference the row without a cascade (found on the real G5 world:
    -- a PR #124-connected account could not be removed); a verifier secret goes with its state.
    select coalesce(pg_catalog.array_agg(s.code_verifier_vault_secret_id), '{}') into v_verifiers
      from public.social_account_oauth_states s
     where s.social_account_id = v_account.id and s.code_verifier_vault_secret_id is not null;
    delete from public.social_account_oauth_states s where s.social_account_id = v_account.id;
    if v_secret is not null then
      delete from vault.secrets s where s.id = v_secret;
    end if;
    -- Cascades: manual publish permission, attempts (and their nonces), credential custody.
    delete from public.social_accounts a where a.id = v_account.id;
    delete from vault.secrets s where s.id = any (v_verifiers)
       and not exists (select 1 from public.social_account_oauth_states o where o.code_verifier_vault_secret_id = s.id)
       and not exists (select 1 from public.social_accounts o where o.vault_access_token_secret_id = s.id or o.vault_refresh_token_secret_id = s.id);
    if exists (select 1 from public.social_accounts a where a.id = v_account.id)
       or exists (select 1 from public.social_account_oauth_states s where s.social_account_id = v_account.id)
       or exists (select 1 from public.threads_manual_publish_attempts t where t.social_account_id = v_account.id)
       or exists (select 1 from public.social_account_manual_publish_permissions p where p.social_account_id = v_account.id)
       or exists (select 1 from public.threads_account_credential_custody c where c.social_account_id = v_account.id)
       or (v_secret is not null and exists (select 1 from vault.secrets s where s.id = v_secret)) then
      raise exception 'THREADS_CLEANUP_READBACK_FAILED';
    end if;
    v_result := pg_catalog.jsonb_build_object('outcome', 'local_removed_remote_unverified', 'code', 'LOCAL_REMOVED');
  exception
    when lock_not_available or deadlock_detected then
      v_result := pg_catalog.jsonb_build_object('outcome', 'blocked', 'code', 'BUSY');
    when others then
      -- Everything in this block was rolled back: nothing was removed, but something is wrong; a person checks.
      v_result := pg_catalog.jsonb_build_object('outcome', 'reconciliation_required', 'code', 'CLEANUP_FAILED');
  end;
  return v_result;
exception
  when lock_not_available or deadlock_detected then
    return pg_catalog.jsonb_build_object('outcome', 'blocked', 'code', 'BUSY');
end;
$$;

COMMIT;
