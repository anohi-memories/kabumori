BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '2s';
DO $hold$ BEGIN
  RAISE EXCEPTION 'POSTONA_X_HANDOFF_FINAL_G3_WRITE_NON_APPLY' USING ERRCODE='42501';
END $hold$;
DO $check$
BEGIN
  IF NOT pg_catalog.current_setting('server_version_num')::integer / 10000 = 17
     OR NOT EXISTS (SELECT FROM pg_catalog.pg_roles r WHERE r.rolname=CURRENT_USER
                 AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole))
     OR NOT EXISTS (SELECT FROM pg_catalog.pg_class c
          WHERE c.oid=pg_catalog.to_regclass('postona_x_resv.ai_personal_daily_scope_v1') AND c.relowner=(CURRENT_USER::pg_catalog.regrole)::oid
            AND c.relrowsecurity AND c.relforcerowsecurity)
     OR NOT EXISTS (SELECT FROM pg_catalog.pg_class c
          WHERE c.oid=pg_catalog.to_regclass('postona_x_resv.ai_personal_daily_budget_v1') AND c.relowner=(CURRENT_USER::pg_catalog.regrole)::oid
            AND c.relrowsecurity AND c.relforcerowsecurity)
     OR NOT EXISTS (SELECT FROM pg_catalog.pg_class c
          WHERE c.oid=pg_catalog.to_regclass('postona_x_resv.ai_personal_daily_runs_v1') AND c.relowner=(CURRENT_USER::pg_catalog.regrole)::oid
            AND c.relrowsecurity AND c.relforcerowsecurity)
  THEN RAISE EXCEPTION 'POSTONA_X_HANDOFF_OWNER_OR_SOURCE_DRIFT' USING ERRCODE='42501'; END IF;
END $check$;
DO $check$
BEGIN
  IF NOT pg_catalog.current_setting('server_version_num')::integer / 10000 = 17
     OR NOT EXISTS (SELECT FROM pg_catalog.pg_roles r WHERE r.rolname=CURRENT_USER
                 AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole))
     OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc p
    WHERE p.oid=pg_catalog.to_regprocedure('private.postona_x_claim_write_proof_v1(uuid)') AND p.prosecdef IS TRUE
      AND p.provolatile='v' AND p.proconfig=ARRAY['search_path=""']::text[]
      AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex')='f7b42d3f0e8a1ff0bfd768a3ee0a6adf39c7314f0dca85582463d7ab6a812884'
  )
     OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc p
    WHERE p.oid=pg_catalog.to_regprocedure('private.postona_x_bind_generation_receipt_v1(uuid,uuid)') AND p.prosecdef IS TRUE
      AND p.provolatile='v' AND p.proconfig=ARRAY['search_path=""']::text[]
      AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex')='cfeaaadc575716401fbc9e26113db74c44a6ab7d5f482b6b00d6f24425766d91'
  )
     OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc p
    WHERE p.oid=pg_catalog.to_regprocedure('private.postona_x_bind_generation_receipt_v1(uuid,uuid)') AND p.proowner<>(CURRENT_USER::pg_catalog.regrole)::oid
  )
     OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_class c
    WHERE c.oid=pg_catalog.to_regclass('postona_x_resv.ai_personal_daily_x_new_evidence_v1') AND c.relowner=(CURRENT_USER::pg_catalog.regrole)::oid
  )
     OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc p
    WHERE p.oid=pg_catalog.to_regprocedure('postona_x_resv.in_band(timestamptz,jsonb)') AND p.prosecdef IS FALSE
      AND p.provolatile='i' AND p.proconfig=ARRAY['search_path=""']::text[]
      AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex')='ee0eeeba39f71cf58cd5170ee711fc8a6df5c0b25639be7de5edaef769735e02'
  )
     OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc p
    WHERE p.oid=pg_catalog.to_regprocedure('postona_x_resv.assert_slots_free(text,timestamptz[],uuid[])') AND p.prosecdef IS TRUE
      AND p.provolatile='s' AND p.proconfig=ARRAY['search_path=""']::text[]
      AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex')='b8cc2254971811967ebcde9d48242bd5894465d9a517eb4616a08d9bcc39e40c'
  )
     OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc p
    WHERE p.oid=pg_catalog.to_regprocedure('postona_x_resv.assert_slots_free(text,timestamptz[],uuid[])') AND p.proowner=(CURRENT_USER::pg_catalog.regrole)::oid
  )
  THEN RAISE EXCEPTION 'POSTONA_X_HANDOFF_OWNER_OR_SOURCE_DRIFT' USING ERRCODE='42501'; END IF;
END $check$;
CREATE FUNCTION private.postona_x_daily_claim_write_v1(p_schedule uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $xclaim$
DECLARE
  v_expected_login CONSTANT name := NULL;
  v_previous_owner CONSTANT oid := NULL;
  v_owner oid := (CURRENT_USER::pg_catalog.regrole)::oid;
  v_self oid := pg_catalog.to_regprocedure('private.postona_x_daily_claim_write_v1(uuid)');
  v_xid xid8 := pg_catalog.pg_current_xact_id_if_assigned();
  v_rls_and_writer_coverage CONSTANT text := NULL;
  p jsonb;
  g4 jsonb;
  v_scope postona_x_resv.ai_personal_daily_scope_v1;
  v_budget postona_x_resv.ai_personal_daily_budget_v1;
  v_run postona_x_resv.ai_personal_daily_runs_v1;
  v_schedule_at timestamptz;
  v_close timestamptz;
  v_now timestamptz;
  v_day date;
  v_week date;
  v_band jsonb;
  v_count bigint;
  v_last_slot integer;
  v_run_id uuid;
  v_parent_sha text;
  v_proof jsonb;
BEGIN
  IF v_expected_login IS NULL OR v_previous_owner IS NULL OR v_self IS NULL OR v_xid IS NULL
     OR p_schedule IS NULL OR SESSION_USER IS DISTINCT FROM v_expected_login
     OR SESSION_USER=CURRENT_USER OR v_previous_owner=v_owner
     OR pg_catalog.current_setting('transaction_isolation') <> 'read committed'
     OR pg_catalog.current_setting('transaction_read_only') <> 'off'
     OR pg_catalog.pg_is_in_recovery()
     OR NOT EXISTS (
       SELECT FROM pg_catalog.pg_roles r WHERE r.oid=v_previous_owner
       AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole))
     OR pg_catalog.pg_has_role(v_previous_owner,v_owner,'MEMBER')
     OR pg_catalog.pg_has_role(v_owner,v_previous_owner,'MEMBER')
     OR pg_catalog.pg_has_role(SESSION_USER,v_previous_owner,'MEMBER')
     OR pg_catalog.pg_has_role(SESSION_USER,v_owner,'MEMBER')
     OR NOT pg_catalog.has_function_privilege(v_previous_owner,v_self,'EXECUTE')
     OR pg_catalog.has_function_privilege(SESSION_USER,v_self,'EXECUTE')
     OR EXISTS (
       SELECT FROM pg_catalog.pg_proc p CROSS JOIN LATERAL pg_catalog.aclexplode(
         COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
       WHERE p.oid=v_self AND (a.grantor<>v_owner OR a.grantee NOT IN (v_owner,v_previous_owner)
         OR (a.grantee=v_previous_owner AND a.is_grantable)))
     OR EXISTS (
       SELECT FROM pg_catalog.pg_roles r WHERE r.rolcanlogin AND NOT r.rolsuper
         AND (pg_catalog.has_function_privilege(r.oid,v_self,'EXECUTE')
           OR pg_catalog.pg_has_role(r.oid,v_previous_owner,'SET') OR pg_catalog.pg_has_role(r.oid,v_owner,'SET')))
  THEN RAISE EXCEPTION 'POSTONA_X_HANDOFF_ACTOR_OR_ACL_UNBOUND' USING ERRCODE='42501'; END IF;
  IF (v_rls_and_writer_coverage ~ '^[0-9a-f]{64}$') IS NOT TRUE
     OR pg_catalog.current_setting('row_security') IS DISTINCT FROM 'on'
  THEN RAISE EXCEPTION 'POSTONA_X_FINAL_G3_RLS_UNBOUND' USING ERRCODE='42501'; END IF;

  p := private.postona_x_claim_write_proof_v1(p_schedule);
  g4 := p->'verifiedG4';
  v_parent_sha := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to((p-'verifiedG4')::text,'UTF8')),'hex');
  IF p->>'kind' IS DISTINCT FROM 'x-claim-g5-v1' OR p->>'schedule' IS DISTINCT FROM p_schedule::text
     OR p->>'owner' IS NULL OR p->>'account' IS NULL OR p->>'platformUser' IS NULL
     OR p->>'workspace' IS DISTINCT FROM ('u_' || pg_catalog.substr(pg_catalog.md5(p->>'owner'),1,24))
     OR p->>'slot' IS NULL OR p->>'intent' IS NULL OR p->>'consent' IS NULL OR p->>'receipt' IS NULL
     OR (p->>'intentSha256' ~ '^[0-9a-f]{64}$') IS NOT TRUE
     OR (p->>'weekEvidence' ~ '^[0-9a-f]{64}$') IS NOT TRUE OR (p->>'weekCeiling')::integer IS NULL
     OR (g4->>'source',g4->>'schedule',g4->>'writerXid',g4->>'writerPid',g4->>'writerLogin',g4->>'parentSha256')
        IS DISTINCT FROM ('x-claim-g4-observation-v1',p_schedule::text,v_xid::text,
                          pg_catalog.pg_backend_pid()::text,SESSION_USER::text,v_parent_sha)
     OR g4->>'stopInstance' IS NULL OR g4->>'stopEpoch' IS NULL
     OR g4->>'stopEpoch' IS DISTINCT FROM p->>'stopEpoch'
     OR (g4->>'generation' ~ '^[0-9a-f]{64}$') IS NOT TRUE OR g4->>'generation' IS DISTINCT FROM p->>'generation'
  THEN RAISE EXCEPTION 'POSTONA_X_FINAL_UPPER_PROOF_REFUSED' USING ERRCODE='42501'; END IF;

  v_schedule_at := (p->>'scheduledAt')::timestamptz;
  v_close := (p->>'closesBefore')::timestamptz;
  v_week := (p->>'weekFrom')::date;
  v_day := (v_schedule_at AT TIME ZONE 'Asia/Tokyo')::date;
  IF pg_catalog.isfinite(v_schedule_at) IS NOT TRUE OR pg_catalog.isfinite(v_close) IS NOT TRUE
     OR pg_catalog.date_trunc('milliseconds',v_schedule_at) IS DISTINCT FROM v_schedule_at
     OR v_schedule_at>=v_close OR v_week IS DISTINCT FROM v_day - (EXTRACT(ISODOW FROM v_day)::integer - 1)
  THEN RAISE EXCEPTION 'POSTONA_X_FINAL_SCHEDULE_REFUSED' USING ERRCODE='42501'; END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('postona_x_resv:' || (p->>'account'),0));
  SELECT s.* INTO STRICT v_scope FROM postona_x_resv.ai_personal_daily_scope_v1 s
    WHERE s.workspace_id=p->>'workspace' AND s.provider='x' AND s.platform_user_id=p->>'platformUser'
      AND s.owner_user_id=(p->>'owner')::uuid AND s.lane='daily' AND s.legacy_barrier_sha256 IS NOT NULL
    FOR UPDATE OF s;
  SELECT w.* INTO STRICT v_budget FROM postona_x_resv.ai_personal_daily_budget_v1 w
    WHERE (w.workspace_id,w.provider,w.platform_user_id,w.owner_user_id,w.cutover_week,w.week_from)
        = (v_scope.workspace_id,v_scope.provider,v_scope.platform_user_id,v_scope.owner_user_id,v_scope.cutover_week,v_week)
      AND w.admitted_epoch=v_scope.fence_epoch AND w.legacy_state='absent'
      AND w.legacy_debit=0 AND w.legacy_inventory_sha256 IS NOT NULL
    FOR UPDATE OF w;
  IF v_budget.approved_weekly_limit IS NULL
     OR v_budget.consented_weekly_limit IS DISTINCT FROM v_budget.approved_weekly_limit
     OR v_budget.approved_weekly_limit IS DISTINCT FROM (p->>'consentedWeeklyLimit')::integer
  THEN RAISE EXCEPTION 'POSTONA_X_FINAL_WEEK_REFUSED' USING ERRCODE='42501'; END IF;

  IF EXISTS (SELECT FROM postona_x_resv.ai_personal_daily_runs_v1 a
    WHERE (a.workspace_id,a.provider,a.platform_user_id,a.week_from,a.scheduled_at)
        = (v_scope.workspace_id,'x',v_scope.platform_user_id,v_week,v_schedule_at))
  THEN RAISE EXCEPTION 'POSTONA_X_FINAL_EXISTING_WITHOUT_LINK_REFUSED' USING ERRCODE='42501'; END IF;

  PERFORM postona_x_resv.assert_slots_free(p->>'account',ARRAY[v_schedule_at],ARRAY[]::uuid[]);
  IF EXISTS (SELECT FROM postona_x_resv.ai_personal_daily_runs_v1 a
    WHERE a.provider='x' AND a.social_account_id=p->>'account' AND a.save_state IN ('claimed','save_unknown')
      AND a.scheduled_at>v_schedule_at-interval '60 minutes' AND a.scheduled_at<v_schedule_at+interval '60 minutes')
  THEN RAISE EXCEPTION 'POSTONA_X_FINAL_PENDING_SLOT' USING ERRCODE='42501'; END IF;

  SELECT count(*),COALESCE(max(a.budget_slot),0) INTO v_count,v_last_slot
    FROM postona_x_resv.ai_personal_daily_runs_v1 a
    WHERE (a.workspace_id,a.provider,a.platform_user_id,a.week_from)
        = (v_scope.workspace_id,'x',v_scope.platform_user_id,v_week);
  IF v_count<>v_last_slot OR v_last_slot>=v_budget.approved_weekly_limit
     OR v_last_slot>=(p->>'weekCeiling')::integer
  THEN RAISE EXCEPTION 'POSTONA_X_FINAL_WEEK_EXHAUSTED' USING ERRCODE='42501'; END IF;

  v_now := pg_catalog.clock_timestamp();
  v_band := p->'approvedBand';
  IF v_now<v_schedule_at OR v_now>=v_close OR (v_now AT TIME ZONE 'Asia/Tokyo')::date<>v_day
     OR postona_x_resv.in_band(v_schedule_at,v_band) IS NOT TRUE
     OR postona_x_resv.in_band(v_now,v_band) IS NOT TRUE
  THEN RAISE EXCEPTION 'POSTONA_X_FINAL_WINDOW_REFUSED' USING ERRCODE='42501'; END IF;

  v_run_id := pg_catalog.gen_random_uuid();
  IF v_run_id IN (p_schedule,(p->>'slot')::uuid,(p->>'intent')::uuid,(p->>'receipt')::uuid,
                  (p->>'generationRunId')::uuid,(p->>'generationOccurrenceId')::uuid)
  THEN RAISE EXCEPTION 'POSTONA_X_FINAL_RUN_IDENTIFIER_REFUSED' USING ERRCODE='42501'; END IF;

  -- This one function statement owns the rollback boundary. Do not catch bind/
  -- proof failures with an earlier run INSERT outside the exception scope.
  INSERT INTO postona_x_resv.ai_personal_daily_runs_v1 AS a
    (run_id,occurrence_id,workspace_id,provider,platform_user_id,owner_user_id,week_from,jst_day,
     scheduled_at,social_account_id,credential_generation,consent_id,approved_weekly_limit,admitted_epoch,budget_slot,save_state)
  VALUES
    (v_run_id,(p->>'slot')::uuid,v_scope.workspace_id,'x',v_scope.platform_user_id,v_scope.owner_user_id,v_week,v_day,
     v_schedule_at,p->>'account',p->>'generation',(p->>'consent')::uuid,v_budget.approved_weekly_limit,
     v_budget.admitted_epoch,v_last_slot+1,'claimed')
  RETURNING a.* INTO STRICT v_run;

  -- Keep the keys required by the fixed G5 binder. This is G3-owned evidence,
  -- derived from the exact INSERT row and the same-transaction parent.
  v_proof := pg_catalog.jsonb_build_object(
    'provider','x','schedule_id',p_schedule,'intent_id',p->'intent','intent_source_sha256',p->'intentSha256',
    'occurrence_id',v_run.occurrence_id,'requested_run_id',v_run.run_id,
    'receipt_id',p->'receipt','generation_run_id',p->'generationRunId',
    'generation_occurrence_id',p->'generationOccurrenceId','receipt_xid',p->'receiptXid',
    'fixture_sha256',p->'fixtureSha256','owner_id',v_run.owner_user_id,'workspace_id',v_run.workspace_id,
    'account_id',v_run.social_account_id,'provider_user_id',v_run.platform_user_id,
    'credential_generation',v_run.credential_generation,'consent_id',v_run.consent_id,
    'consent_settings_version',p->'consentSettingsVersion','revocation_version',p->'revocation',
    'terms_sha256',p->'termsSha256','lifecycle_version',p->'lifecycle','stop_epoch',p->'stopEpoch',
    'approval_id',p->'approvalId','approval_xid',p->'approvalXid','consent_revision',p->'consentRevision',
    'settings_revision',p->'settingsRevision','settings_sha256',p->'settingsSha256',
    'content_revision',p->'contentRevision','scheduled_at',p->'scheduledAt','closes_before',p->'closesBefore',
    'writer_xid',v_xid::text,'writer_pid',pg_catalog.pg_backend_pid(),'writer_login',SESSION_USER,
    'upper_proof_sha256',v_parent_sha,'stop_instance',g4->'stopInstance');
  INSERT INTO postona_x_resv.ai_personal_daily_x_new_evidence_v1
    (run_id,intent_id,budget_slot,prelock_proof,writer_xid,writer_pid,writer_login,schedule_id)
  VALUES (v_run.run_id,(p->>'intent')::uuid,v_run.budget_slot,v_proof,v_xid,pg_catalog.pg_backend_pid(),SESSION_USER,p_schedule);
  PERFORM private.postona_x_bind_generation_receipt_v1(v_run.run_id,(p->>'receipt')::uuid);
  RETURN pg_catalog.jsonb_build_object('outcome','inserted_pending_commit','run',v_run.run_id,
    'occurrence',v_run.occurrence_id,'scheduledAt',p->'scheduledAt','consent',v_run.consent_id,
    'settingsVersion',p->'consentSettingsVersion','revocationVersion',p->'revocation',
    'budgetSlot',v_run.budget_slot);
END $xclaim$;
REVOKE ALL ON FUNCTION private.postona_x_daily_claim_write_v1(uuid) FROM PUBLIC;
DO $acl$
BEGIN
  IF EXISTS (
    SELECT FROM pg_catalog.pg_proc p CROSS JOIN LATERAL pg_catalog.aclexplode(
      COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
    WHERE p.oid=pg_catalog.to_regprocedure('private.postona_x_daily_claim_write_v1(uuid)') AND (a.grantor<>p.proowner OR a.grantee<>p.proowner))
     OR EXISTS (
       SELECT FROM pg_catalog.pg_roles r WHERE r.rolcanlogin AND NOT r.rolsuper
        AND pg_catalog.has_function_privilege(r.oid,pg_catalog.to_regprocedure('private.postona_x_daily_claim_write_v1(uuid)'),'EXECUTE'))
  THEN RAISE EXCEPTION 'POSTONA_X_HANDOFF_POST_CREATE_ACL' USING ERRCODE='42501'; END IF;
END $acl$;
ROLLBACK;
