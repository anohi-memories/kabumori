-- Candidate only. Adopt the actor, scheduler intent resolver, source-lock
-- projection, and the consent posting-band projector independently.
BEGIN;
DO $guard$ BEGIN
  RAISE EXCEPTION 'POSTONA_AI_DAILY_CLAIM_FORWARD_NON_APPLY';
END $guard$;

-- The future issuer must resolve the opaque request from an owner-authorized
-- scheduler record and bind it to this writer PID/XID. This port may not
-- issue a claim, lock G3, use a caller assertion, or impersonate a user JWT.
CREATE FUNCTION private.postona_ai_personal_daily_claim_source_v1(p_intent_id uuid)
RETURNS TABLE (
  owner_id uuid, workspace_id text, account_id text, platform_user_id text,
  credential_generation text, lifecycle_version bigint, consent_id uuid,
  settings_version bigint, revocation_version bigint,
  occurrence_id uuid, scheduled_at timestamptz, requested_run_id uuid,
  writer_pid integer, writer_xid xid8
)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = '' AS $source$
BEGIN
  RAISE EXCEPTION 'POSTONA_AI_DAILY_CLAIM_SOURCE_UNBOUND' USING ERRCODE = '42501';
END;
$source$;

-- A candidate-only plan port. Resolve the opaque intent against the current
-- G5-locked plan and bind the allowable AI-generation ordinal ceiling to
-- this writer, subject and week. The source must keep the authority stable
-- until commit, including any consumption shared by the adopted plan.
-- It must not take G3 locks, infer capacity from x_autopost, or use X daily
-- posting limits. Zero rows means unbound. No existing source is adopted.
CREATE FUNCTION private.postona_ai_personal_daily_claim_ai_capacity_v1(
  p_intent_id uuid, p_week_from date
)
RETURNS TABLE (
  owner_id uuid, workspace_id text, account_id text, platform_user_id text,
  lifecycle_version bigint, consent_id uuid, week_from date,
  ai_ordinal_ceiling integer, writer_pid integer, writer_xid xid8
)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = '' AS $capacity$
BEGIN
  RETURN;
END;
$capacity$;

CREATE FUNCTION private.postona_ai_personal_daily_claim_v1(p_intent_id uuid)
RETURNS TABLE (
  outcome text, run_id uuid, occurrence_id uuid, scheduled_at text,
  consent_id uuid, settings_version text, revocation_version text,
  budget_slot integer
)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = '' AS $claim$
DECLARE
  v_adopted_actor CONSTANT name := NULL;
  v_request record;
  v_account public.common_accounts%ROWTYPE;
  v_entitlement text;
  v_capacity record;
  v_capacity_observed boolean := false;
  v_stop_epoch bigint;
  v_observed record;
  v_state private.postona_ai_durable_state_v1%ROWTYPE;
  v_approval private.postona_ai_durable_consents_v1%ROWTYPE;
  v_scope postona_x_resv.ai_personal_daily_scope_v1%ROWTYPE;
  v_budget postona_x_resv.ai_personal_daily_budget_v1%ROWTYPE;
  v_run postona_x_resv.ai_personal_daily_runs_v1%ROWTYPE;
  v_due_day date;
  v_week date;
  v_band jsonb;
  v_now timestamptz;
  v_count bigint;
  v_last_slot integer;
BEGIN
  IF v_adopted_actor IS NULL OR current_user IS DISTINCT FROM v_adopted_actor THEN
    RAISE EXCEPTION 'POSTONA_AI_DAILY_CLAIM_ACTOR_UNBOUND' USING ERRCODE = '42501';
  END IF;
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed'
     OR pg_catalog.current_setting('transaction_read_only') <> 'off' OR p_intent_id IS NULL THEN
    RAISE EXCEPTION 'POSTONA_AI_DAILY_CLAIM_TRANSACTION_REFUSED';
  END IF;
  SELECT s.* INTO STRICT v_request
    FROM private.postona_ai_personal_daily_claim_source_v1(p_intent_id) s;
  IF v_request.owner_id IS NULL OR v_request.workspace_id IS NULL
     OR v_request.account_id IS NULL OR v_request.platform_user_id IS NULL
     OR v_request.consent_id IS NULL OR v_request.occurrence_id IS NULL
     OR v_request.requested_run_id IS NULL OR v_request.requested_run_id = v_request.occurrence_id
     OR v_request.scheduled_at IS NULL OR NOT pg_catalog.isfinite(v_request.scheduled_at)
     OR pg_catalog.date_trunc('milliseconds', v_request.scheduled_at) <> v_request.scheduled_at
     OR v_request.writer_pid IS DISTINCT FROM pg_catalog.pg_backend_pid()
     OR v_request.writer_xid IS NULL
     OR v_request.writer_xid IS DISTINCT FROM pg_catalog.pg_current_xact_id_if_assigned() THEN
    RAISE EXCEPTION 'POSTONA_AI_DAILY_CLAIM_INTENT_REFUSED';
  END IF;
  v_due_day := (v_request.scheduled_at AT TIME ZONE 'Asia/Tokyo')::date;
  v_week := v_due_day - (EXTRACT(ISODOW FROM v_due_day)::integer - 1);

  -- Same authority prefix as the existing owner-save candidate and AI OFF:
  -- I1 login/account -> entitlement -> Common Stop -> fixed source observation
  -- -> durable AI state/consent. No human session is manufactured here.
  v_account := private.account_lifecycle_lock(v_request.owner_id, false, false);
  IF v_account.user_id IS DISTINCT FROM v_request.owner_id
     OR v_account.status IS DISTINCT FROM 'active'
     OR v_account.lifecycle_version IS DISTINCT FROM v_request.lifecycle_version THEN
    RAISE EXCEPTION 'POSTONA_AI_DAILY_CLAIM_LIFECYCLE_REFUSED';
  END IF;
  SELECT e.status INTO STRICT v_entitlement FROM public.service_entitlements e
    WHERE e.user_id = v_request.owner_id AND e.service_key = 'x_autopost'
    FOR UPDATE OF e;
  IF v_entitlement IS DISTINCT FROM 'active'
     OR private.postona_personal_worker_verdict(v_request.owner_id, v_request.workspace_id,
        'x_autopost', v_account.lifecycle_version) IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'POSTONA_AI_DAILY_CLAIM_ENTITLEMENT_REFUSED';
  END IF;
  SELECT c.epoch INTO STRICT v_stop_epoch FROM postona_common_stop.controls c
    JOIN postona_common_stop.instance i ON i.id = c.instance AND i.singleton IS TRUE
    WHERE c.user_id = v_request.owner_id AND c.state = 'open'
    FOR UPDATE OF c;
  SELECT o.* INTO STRICT v_observed
    FROM private.postona_ai_daily_consent_observe_v5(v_request.owner_id) o;
  IF v_observed.workspace_id IS DISTINCT FROM v_request.workspace_id
     OR v_observed.social_account_id IS DISTINCT FROM v_request.account_id
     OR v_observed.x_user_id IS DISTINCT FROM v_request.platform_user_id
     OR v_observed.credential_generation IS DISTINCT FROM v_request.credential_generation
     OR v_observed.lifecycle_version IS DISTINCT FROM v_account.lifecycle_version
     OR v_observed.stop_epoch IS DISTINCT FROM v_stop_epoch
     OR v_observed.settings_version IS DISTINCT FROM v_request.settings_version
     OR v_observed.revocation_version IS DISTINCT FROM v_request.revocation_version THEN
    RAISE EXCEPTION 'POSTONA_AI_DAILY_CLAIM_OBSERVER_REFUSED';
  END IF;

  SELECT s.* INTO STRICT v_state FROM private.postona_ai_durable_state_v1 s
    WHERE s.owner_user_id = v_request.owner_id AND s.workspace_id = v_observed.workspace_id
      AND s.social_account_id = v_observed.social_account_id AND s.ai_enabled IS TRUE
      AND s.state_row_generation = v_observed.state_row_generation
      AND s.revocation_version = v_observed.revocation_version
      AND s.active_durable_consent_id = v_request.consent_id
    FOR UPDATE OF s;
  SELECT d.* INTO STRICT v_approval FROM private.postona_ai_durable_consents_v1 d
    WHERE d.consent_id = v_state.active_durable_consent_id AND d.owner_user_id = v_state.owner_user_id
      AND d.workspace_id = v_state.workspace_id AND d.social_account_id = v_state.social_account_id
      AND d.x_user_id = v_observed.x_user_id AND d.credential_generation = v_observed.credential_generation
      AND d.settings_version = v_observed.settings_version
      AND d.source_revocation_version = v_observed.source_revocation_version
      AND d.revocation_version = v_state.revocation_version
      AND d.lifecycle_version = v_account.lifecycle_version AND d.stop_epoch = v_stop_epoch
      AND d.effective_stop_generation = v_observed.effective_stop_generation
      AND d.settings_generation = v_observed.settings_generation
      AND d.state_row_generation = v_state.state_row_generation
      AND d.content_revision = v_observed.content_revision AND d.terms_sha256 = v_observed.terms_sha256
    FOR SHARE OF d;
  IF v_approval.terms IS DISTINCT FROM v_observed.terms
     OR postona_x_resv.sha256_hex(v_approval.terms::text) IS DISTINCT FROM v_approval.terms_sha256
     OR (v_approval.terms->>0) IS DISTINCT FROM 'postona-ai-durable-consent-v5'
     OR (v_approval.terms->16) IS DISTINCT FROM pg_catalog.to_jsonb(v_state.ai_settings_revision)
     OR (v_approval.terms->17) IS DISTINCT FROM v_state.ai_settings THEN
    RAISE EXCEPTION 'POSTONA_AI_DAILY_CLAIM_TERMS_REFUSED';
  END IF;

  -- Read the plan under the G5 authority prefix, before any G3 lock.
  -- A same-key replay can still report an existing run if no plan was read.
  BEGIN
    SELECT c.* INTO STRICT v_capacity
      FROM private.postona_ai_personal_daily_claim_ai_capacity_v1(p_intent_id, v_week) c;
    v_capacity_observed := true;
  EXCEPTION WHEN no_data_found THEN
    v_capacity_observed := false;
  END;

  -- Existing G3 account key. Take the stable daily scope then the week
  -- and only then read the run. No early G3 row lock or new G3 policy.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('postona_x_resv:' || v_observed.social_account_id, 0));
  SELECT s.* INTO STRICT v_scope FROM postona_x_resv.ai_personal_daily_scope_v1 s
    WHERE s.workspace_id = v_observed.workspace_id AND s.provider = 'x'
      AND s.platform_user_id = v_observed.x_user_id AND s.owner_user_id = v_request.owner_id
      AND s.lane = 'daily' AND s.legacy_barrier_sha256 IS NOT NULL
    FOR UPDATE OF s;
  SELECT w.* INTO STRICT v_budget FROM postona_x_resv.ai_personal_daily_budget_v1 w
    WHERE w.workspace_id = v_scope.workspace_id AND w.provider = v_scope.provider
      AND w.platform_user_id = v_scope.platform_user_id AND w.owner_user_id = v_scope.owner_user_id
      AND w.cutover_week = v_scope.cutover_week AND w.week_from = v_week
      AND w.admitted_epoch = v_scope.fence_epoch AND w.legacy_state = 'absent'
      AND w.legacy_debit = 0 AND w.legacy_inventory_sha256 IS NOT NULL
    FOR UPDATE OF w;
  IF v_budget.approved_weekly_limit IS NULL
     OR (v_approval.terms #> '{17,frequencyTargetPerWeek}')
          IS DISTINCT FROM pg_catalog.to_jsonb(v_budget.approved_weekly_limit)
     OR v_budget.consented_weekly_limit IS DISTINCT FROM v_budget.approved_weekly_limit THEN
    RAISE EXCEPTION 'POSTONA_AI_DAILY_CLAIM_WEEK_REFUSED';
  END IF;

  SELECT a.* INTO v_run FROM postona_x_resv.ai_personal_daily_runs_v1 a
    WHERE a.workspace_id = v_scope.workspace_id AND a.provider = v_scope.provider
      AND a.platform_user_id = v_scope.platform_user_id AND a.week_from = v_week
      AND a.scheduled_at = v_request.scheduled_at;
  IF FOUND THEN
    IF v_run.owner_user_id IS DISTINCT FROM v_request.owner_id
       OR v_run.social_account_id IS DISTINCT FROM v_observed.social_account_id
       OR v_run.credential_generation IS DISTINCT FROM v_observed.credential_generation
       OR v_run.consent_id IS DISTINCT FROM v_approval.consent_id THEN
      RAISE EXCEPTION 'POSTONA_AI_DAILY_CLAIM_EXISTING_SCOPE_REFUSED';
    END IF;
    RETURN QUERY SELECT 'existing'::text, v_run.run_id, v_run.occurrence_id,
      pg_catalog.to_char(v_run.scheduled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      v_run.consent_id, v_approval.settings_version::text, v_approval.revocation_version::text,
      v_run.budget_slot;
    RETURN;
  END IF;

  IF NOT v_capacity_observed THEN
    RAISE EXCEPTION 'POSTONA_AI_DAILY_CLAIM_AI_CAPACITY_UNBOUND' USING ERRCODE = '42501';
  END IF;
  IF v_capacity.owner_id IS DISTINCT FROM v_request.owner_id
     OR v_capacity.workspace_id IS DISTINCT FROM v_observed.workspace_id
     OR v_capacity.account_id IS DISTINCT FROM v_observed.social_account_id
     OR v_capacity.platform_user_id IS DISTINCT FROM v_observed.x_user_id
     OR v_capacity.lifecycle_version IS DISTINCT FROM v_account.lifecycle_version
     OR v_capacity.consent_id IS DISTINCT FROM v_approval.consent_id
     OR v_capacity.week_from IS DISTINCT FROM v_week
     OR v_capacity.writer_pid IS DISTINCT FROM pg_catalog.pg_backend_pid()
     OR v_capacity.writer_xid IS NULL
     OR v_capacity.writer_xid IS DISTINCT FROM pg_catalog.pg_current_xact_id_if_assigned()
     OR v_capacity.ai_ordinal_ceiling IS NULL OR v_capacity.ai_ordinal_ceiling < 0 THEN
    RAISE EXCEPTION 'POSTONA_AI_DAILY_CLAIM_AI_CAPACITY_REFUSED';
  END IF;

  v_band := private.postona_ai_daily_consent_band_v5(v_approval.terms, v_week);
  v_now := pg_catalog.clock_timestamp();
  IF v_request.scheduled_at < v_approval.approved_at OR v_now < v_request.scheduled_at
     OR (v_now AT TIME ZONE 'Asia/Tokyo')::date <> v_due_day
     OR postona_x_resv.in_band(v_request.scheduled_at, v_band) IS NOT TRUE
     OR postona_x_resv.in_band(v_now, v_band) IS NOT TRUE THEN
    RAISE EXCEPTION 'POSTONA_AI_DAILY_CLAIM_SLOT_REFUSED';
  END IF;
  PERFORM postona_x_resv.assert_slots_free(v_observed.social_account_id,
    ARRAY[v_request.scheduled_at], ARRAY[]::uuid[]);
  -- Unsettled daily claims have no G3 reservation yet. Apply the same
  -- 60-minute exclusion as the pinned G3 helper under the same account key.
  IF EXISTS (
    SELECT 1 FROM postona_x_resv.ai_personal_daily_runs_v1 a
    WHERE a.provider = 'x' AND a.social_account_id = v_observed.social_account_id
      AND a.save_state IN ('claimed', 'save_unknown')
      AND a.scheduled_at > v_request.scheduled_at - interval '60 minutes'
      AND a.scheduled_at < v_request.scheduled_at + interval '60 minutes'
  ) THEN
    RAISE EXCEPTION 'POSTONA_AI_DAILY_CLAIM_PENDING_SLOT';
  END IF;

  SELECT count(*), COALESCE(max(a.budget_slot), 0) INTO v_count, v_last_slot
  FROM postona_x_resv.ai_personal_daily_runs_v1 a
  WHERE a.workspace_id = v_scope.workspace_id AND a.provider = v_scope.provider
    AND a.platform_user_id = v_scope.platform_user_id AND a.week_from = v_week;
  IF v_count <> v_last_slot
     OR v_last_slot >= v_budget.approved_weekly_limit
     OR v_last_slot >= v_capacity.ai_ordinal_ceiling THEN
    RAISE EXCEPTION 'POSTONA_AI_DAILY_CLAIM_WEEK_EXHAUSTED_OR_UNVERIFIED';
  END IF;

  -- One insert is both the issuance of the sealed run ID and its weekly debit.
  -- If an out-of-contract writer bypasses the locks, a uniqueness error aborts.
  INSERT INTO postona_x_resv.ai_personal_daily_runs_v1 AS a (
    run_id, occurrence_id, workspace_id, provider, platform_user_id, owner_user_id,
    week_from, jst_day, scheduled_at, social_account_id, credential_generation,
    consent_id, approved_weekly_limit, admitted_epoch, budget_slot, save_state
  ) VALUES (
    v_request.requested_run_id, v_request.occurrence_id, v_scope.workspace_id, v_scope.provider,
    v_scope.platform_user_id, v_scope.owner_user_id, v_week, v_due_day, v_request.scheduled_at,
    v_observed.social_account_id, v_observed.credential_generation, v_approval.consent_id,
    v_budget.approved_weekly_limit, v_budget.admitted_epoch, v_last_slot + 1, 'claimed'
  ) RETURNING a.* INTO STRICT v_run;
  RETURN QUERY SELECT 'inserted_pending_commit'::text, v_run.run_id, v_run.occurrence_id,
    pg_catalog.to_char(v_run.scheduled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    v_run.consent_id, v_approval.settings_version::text, v_approval.revocation_version::text,
    v_run.budget_slot;
END;
$claim$;

REVOKE ALL ON FUNCTION private.postona_ai_personal_daily_claim_v1(uuid),
  private.postona_ai_personal_daily_claim_source_v1(uuid),
  private.postona_ai_personal_daily_claim_ai_capacity_v1(uuid,date)
FROM PUBLIC, anon, authenticated, service_role, authenticator,
  postona_resv_api, postona_resv_worker, postona_common_stop_broker;

-- Owner-only postcondition. Installed fingerprints must come from independent
-- catalog evidence. These NULLs intentionally keep adoption closed.
SET LOCAL search_path = pg_catalog;
DO $routine_acl$
DECLARE
  v_owner CONSTANT name := NULL;
  v_owner_oid oid;
  v_target record;
BEGIN
  SELECT ro.oid INTO v_owner_oid FROM pg_catalog.pg_roles ro
    WHERE ro.rolname = v_owner AND NOT ro.rolsuper AND NOT ro.rolbypassrls
      AND ro.rolname NOT IN ('anon', 'authenticated', 'service_role', 'authenticator',
                        'postona_resv_api', 'postona_resv_worker', 'postona_common_stop_broker');
  IF v_owner_oid IS NULL OR current_user IS DISTINCT FROM v_owner THEN
    RAISE EXCEPTION 'POSTONA_AI_DAILY_CLAIM_ACL_OWNER_UNBOUND';
  END IF;

  FOR v_target IN
    SELECT p.oid, s.expected, p.proowner, p.prosecdef, p.proconfig, p.proacl,
      CASE WHEN p.prokind = 'f' THEN pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
        pg_catalog.jsonb_build_array(pg_catalog.pg_get_functiondef(p.oid),
          p.proowner::pg_catalog.regrole::text, p.proacl::text)::text, 'UTF8')), 'hex') END AS observed
    FROM (VALUES
      ('private.postona_ai_personal_daily_claim_v1(uuid)', NULL::text),
      ('private.postona_ai_personal_daily_claim_source_v1(uuid)', NULL::text),
      ('private.postona_ai_personal_daily_claim_ai_capacity_v1(uuid,date)', NULL::text)
    ) AS s(signature, expected)
    LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(s.signature)
  LOOP
    IF v_target.expected IS NULL OR v_target.oid IS NULL
       OR v_target.proowner IS DISTINCT FROM v_owner_oid
       OR v_target.prosecdef IS DISTINCT FROM false
       OR v_target.proconfig IS DISTINCT FROM ARRAY['search_path=""']::text[]
       OR v_target.observed IS DISTINCT FROM v_target.expected
       OR EXISTS (
         SELECT 1 FROM pg_catalog.aclexplode(COALESCE(v_target.proacl,
           pg_catalog.acldefault('f', v_owner_oid))) AS acl
         WHERE acl.grantee <> v_owner_oid OR acl.grantor <> v_owner_oid
       )
       OR EXISTS (
         SELECT 1 FROM pg_catalog.pg_roles ro
         JOIN pg_catalog.pg_roles reachable ON reachable.oid = ro.oid
           OR pg_catalog.pg_has_role(ro.oid, reachable.oid, 'SET')
         WHERE ((ro.rolcanlogin AND NOT ro.rolsuper) OR ro.rolname IN ('anon', 'authenticated', 'service_role', 'authenticator',
                        'postona_resv_api', 'postona_resv_worker', 'postona_common_stop_broker'))
           AND ro.oid <> v_owner_oid
           AND (reachable.oid = v_owner_oid
                OR pg_catalog.has_function_privilege(reachable.oid, v_target.oid, 'EXECUTE')
                OR pg_catalog.pg_has_role(reachable.oid, v_owner_oid, 'USAGE')
                OR pg_catalog.pg_has_role(reachable.oid, v_owner_oid, 'SET'))
       ) THEN
      RAISE EXCEPTION 'POSTONA_AI_DAILY_CLAIM_ACL_DRIFT';
    END IF;
  END LOOP;
END;
$routine_acl$;
ROLLBACK;
