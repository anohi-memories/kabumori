BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '2s';
DO $hold$ BEGIN
  RAISE EXCEPTION 'POSTONA_X_HANDOFF_FINAL_G5_ORCHESTRATE_NON_APPLY' USING ERRCODE='42501';
END $hold$;
DO $check$
BEGIN
  IF NOT pg_catalog.current_setting('server_version_num')::integer / 10000 = 17
     OR NOT EXISTS (SELECT FROM pg_catalog.pg_roles r WHERE r.rolname=CURRENT_USER
                 AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole))
     OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc p
    WHERE p.oid=pg_catalog.to_regprocedure('postona_common_stop.x_daily_claim_lock_v1(uuid)') AND p.prosecdef IS TRUE
      AND p.provolatile='v' AND p.proconfig=ARRAY['search_path=""']::text[]
      AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex')='182f1cc321651831fe2f182200aa9bd40c9a8d364003d56fd9aa3fffb0008372'
  )
     OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc p
    WHERE p.oid=pg_catalog.to_regprocedure('private.postona_x_daily_claim_write_v1(uuid)') AND p.prosecdef IS TRUE
      AND p.provolatile='v' AND p.proconfig=ARRAY['search_path=""']::text[]
      AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex')='08179b2aae5bceec6725c73ea90766d58c5e6d8b5702652e14f308e14e22808a'
  )
     OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc p
    WHERE p.oid=pg_catalog.to_regprocedure('private.postona_x_daily_claim_write_v1(uuid)') AND p.proowner<>(CURRENT_USER::pg_catalog.regrole)::oid
  )
     OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc p
    WHERE p.oid=pg_catalog.to_regprocedure('private.postona_x_claim_committed_read_v1(uuid)') AND p.prosecdef IS TRUE
      AND p.provolatile='v' AND p.proconfig=ARRAY['search_path=""']::text[]
      AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex')='e607899759622e91c6f47c23b2b598f6189020aa7c5a249cfad4ec01d3314e8b'
  )
     OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc p
    WHERE p.oid=pg_catalog.to_regprocedure('private.postona_ai_daily_consent_band_v5(jsonb,date)') AND p.prosecdef IS FALSE
      AND p.provolatile='i' AND p.proconfig=ARRAY['search_path=""']::text[]
      AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex')='8aafe72176c598b5fc04b1d9d17f821b9eae238c9ed32ab1449e5ba56763234e'
  )
  THEN RAISE EXCEPTION 'POSTONA_X_HANDOFF_OWNER_OR_SOURCE_DRIFT' USING ERRCODE='42501'; END IF;
END $check$;
DO $check$
BEGIN
  IF NOT pg_catalog.current_setting('server_version_num')::integer / 10000 = 17
     OR NOT EXISTS (SELECT FROM pg_catalog.pg_roles r WHERE r.rolname=CURRENT_USER
                 AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole))
     OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc p
    WHERE p.oid=pg_catalog.to_regprocedure('private.postona_x_generation_context_lock_v1(uuid)') AND p.prosecdef IS TRUE
      AND p.provolatile='v' AND p.proconfig=ARRAY['search_path=""']::text[]
      AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex')='688e84cc9e47da5165e7d59a8dcd7178f46a25bb836408c90920b6d11d44c906'
  )
     OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc p
    WHERE p.oid=pg_catalog.to_regprocedure('private.postona_x_generation_context_lock_v1(uuid)') AND p.proowner=(CURRENT_USER::pg_catalog.regrole)::oid
  )
  THEN RAISE EXCEPTION 'POSTONA_X_HANDOFF_OWNER_OR_SOURCE_DRIFT' USING ERRCODE='42501'; END IF;
END $check$;
DO $replace$
DECLARE
  old_proc pg_catalog.pg_proc;
  new_proc pg_catalog.pg_proc;
BEGIN
  SELECT * INTO STRICT old_proc FROM pg_catalog.pg_proc WHERE oid=pg_catalog.to_regprocedure('private.postona_x_generation_context_lock_v1(uuid)');
  EXECUTE $definition$CREATE OR REPLACE FUNCTION private.postona_x_generation_context_lock_v1(p_schedule_binding_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $prefix$
DECLARE
  v_claim_login CONSTANT name := NULL;
  v_a_database CONSTANT name := NULL;
  v_a_database_oid CONSTANT oid := NULL;
  v_a_started_at CONSTANT timestamptz := NULL;
  v_a_socket_dir CONSTANT text := NULL;
  v_a_data_dir CONSTANT text := NULL;
  v_a_fixture_sha256 CONSTANT text := NULL;
  v_g3_week_evidence_sha256 CONSTANT text := NULL;
  v_durable_writer_coverage_sha256 CONSTANT text := NULL;
  v_parent jsonb;
  v_result jsonb;
  v_band_for_g3 jsonb;
  v_observed jsonb;
  v_terms jsonb;
  v_locked_terms jsonb;
  v_xid xid8;
  s private.postona_x_generation_schedule_bindings_v1;
  r private.postona_ai_mock_capacity_receipt_v1;
  a private.postona_ai_approved_settings_v1;
  l private.postona_ai_generation_provider_links_v1;
  v_jst_day date;
  v_open timestamptz;
  v_close timestamptz;
  v_now timestamptz;
BEGIN
  IF v_claim_login IS NULL OR SESSION_USER IS DISTINCT FROM v_claim_login
     OR pg_catalog.pg_has_role(v_claim_login,CURRENT_USER,'MEMBER')
     OR v_a_database IS NULL OR v_a_database_oid IS NULL OR v_a_started_at IS NULL
     OR v_a_socket_dir IS NULL OR v_a_data_dir IS NULL
     OR (v_a_fixture_sha256 ~ '^[0-9a-f]{64}$') IS NOT TRUE
     OR (v_g3_week_evidence_sha256 ~ '^[0-9a-f]{64}$') IS NOT TRUE
     OR pg_catalog.current_setting('transaction_isolation') <> 'read committed'
     OR pg_catalog.current_setting('transaction_read_only') <> 'off'
     OR pg_catalog.current_setting('session_replication_role') <> 'origin'
     OR pg_catalog.current_setting('server_version_num')::integer / 10000 <> 17
     OR pg_catalog.pg_is_in_recovery() OR pg_catalog.inet_server_addr() IS NOT NULL
     OR pg_catalog.current_setting('listen_addresses') <> ''
     OR pg_catalog.current_setting('port') <> '-1'
     OR pg_catalog.current_setting('unix_socket_directories') IS DISTINCT FROM v_a_socket_dir
     OR pg_catalog.current_setting('data_directory') IS DISTINCT FROM v_a_data_dir
     OR pg_catalog.current_database() IS DISTINCT FROM v_a_database
     OR (SELECT d.oid FROM pg_catalog.pg_database d WHERE d.datname=pg_catalog.current_database())
         IS DISTINCT FROM v_a_database_oid
     OR (SELECT c.system_identifier FROM pg_catalog.pg_control_system() c)
         IS DISTINCT FROM REDACTED_A_SYSTEM_ID::bigint
     OR pg_catalog.pg_postmaster_start_time() IS DISTINCT FROM v_a_started_at
  THEN RAISE EXCEPTION 'POSTONA_X_SCHEDULE_A_OR_ACTOR_UNBOUND' USING ERRCODE='42501'; END IF;

  v_xid := pg_catalog.pg_current_xact_id();
  s := private.postona_x_generation_schedule_binding_v1(p_schedule_binding_id);
  IF s.g3_week_evidence_sha256 IS DISTINCT FROM v_g3_week_evidence_sha256 THEN
    RAISE EXCEPTION 'POSTONA_X_SCHEDULE_WEEK_EVIDENCE_UNBOUND' USING ERRCODE='42501';
  END IF;

  -- Fixed G5 fence: login KEY SHARE -> account UPDATE -> x_autopost entitlement UPDATE.
  IF private.account_lifecycle_service_state_refusal(s.owner_id,'x_autopost') IS NOT NULL
     OR NOT EXISTS (SELECT FROM public.common_accounts c WHERE c.user_id=s.owner_id
                    AND c.status='active' AND c.lifecycle_version=s.lifecycle_version) THEN
    RAISE EXCEPTION 'POSTONA_X_SCHEDULE_LIFECYCLE_REFUSED' USING ERRCODE='42501';
  END IF;

  -- Serialize X claims on the immutable receipt and allow the Threads FK's KEY SHARE.
  -- No capacity writer is called.
  SELECT mr.* INTO STRICT r FROM private.postona_ai_mock_capacity_receipt_v1 mr
    WHERE mr.singleton AND mr.receipt_id=s.receipt_id FOR NO KEY UPDATE OF mr;
  SELECT ap.* INTO STRICT a FROM private.postona_ai_approved_settings_v1 ap
    WHERE ap.provider='x' AND ap.consent_id=r.consent_id FOR KEY SHARE OF ap;
  IF (r.owner_id,r.workspace_id,r.x_anchor_account_id,r.x_anchor_user_id,r.credential_generation,
      r.consent_id,r.lifecycle_version,r.scheduled_at,r.fixture_sha256)
    IS DISTINCT FROM (s.owner_id,s.workspace_id,s.account_id,s.provider_user_id,s.connection_generation,
      s.consent_id,s.lifecycle_version,s.scheduled_at,v_a_fixture_sha256)
     OR (a.approval_id,a.owner_id,a.workspace_id,a.account_id,a.connection_generation,
         a.consent_revision,a.settings_revision,a.settings_sha256,a.consent_terms_sha256)
       IS DISTINCT FROM (s.approval_id,s.owner_id,s.workspace_id,s.account_id,s.connection_generation,
                         s.consent_revision,s.settings_revision,s.settings_sha256,r.terms_sha256)
     OR (a.settings_json::jsonb->'publishBand') IS DISTINCT FROM s.approved_band
     OR r.issuer_xid=v_xid OR a.approval_xid=v_xid
     OR pg_catalog.pg_xact_status(r.issuer_xid) IS DISTINCT FROM 'committed'
     OR pg_catalog.pg_xact_status(a.approval_xid) IS DISTINCT FROM 'committed'
     OR pg_catalog.pg_visible_in_snapshot(r.issuer_xid,pg_catalog.pg_current_snapshot()) IS NOT TRUE
     OR pg_catalog.pg_visible_in_snapshot(a.approval_xid,pg_catalog.pg_current_snapshot()) IS NOT TRUE
  THEN RAISE EXCEPTION 'POSTONA_X_SCHEDULE_PARENT_MISMATCH' USING ERRCODE='42501'; END IF;

  IF s.approved_band->>'timeZone' IS DISTINCT FROM 'Asia/Tokyo'
     OR (s.approved_band->>'start' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') IS NOT TRUE
     OR (s.approved_band->>'end' ~ '^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$') IS NOT TRUE
  THEN RAISE EXCEPTION 'POSTONA_X_SCHEDULE_BAND_FORMAT_REFUSED' USING ERRCODE='42501'; END IF;
  v_jst_day := (s.scheduled_at AT TIME ZONE 'Asia/Tokyo')::date;
  v_open := (v_jst_day + (s.approved_band->>'start')::time) AT TIME ZONE 'Asia/Tokyo';
  v_close := (v_jst_day + (s.approved_band->>'end')::time) AT TIME ZONE 'Asia/Tokyo';
  IF NOT (v_open<=s.scheduled_at AND s.closes_before<=v_close) THEN
    RAISE EXCEPTION 'POSTONA_X_SCHEDULE_BAND_REFUSED' USING ERRCODE='42501';
  END IF;

  -- Read again after the receipt's serialization lock. A matching committed link is read-only.
  SELECT x.* INTO l FROM private.postona_ai_generation_provider_links_v1 x
    WHERE x.capacity_receipt_id=r.receipt_id AND x.provider='x';
  IF FOUND THEN
    IF (l.provider_occurrence_id,l.approval_id,l.provider_user_id,l.closes_before)
        IS DISTINCT FROM (s.slot_id,s.approval_id,s.provider_user_id,s.closes_before)
       OR l.issued_xid=v_xid OR pg_catalog.pg_xact_status(l.issued_xid) IS DISTINCT FROM 'committed'
       OR pg_catalog.pg_visible_in_snapshot(l.issued_xid,pg_catalog.pg_current_snapshot()) IS NOT TRUE
    THEN RAISE EXCEPTION 'POSTONA_X_SCHEDULE_EXISTING_LINK_REFUSED' USING ERRCODE='42501'; END IF;
  ELSE
    v_now := pg_catalog.clock_timestamp();
    IF v_now<s.scheduled_at OR v_now>=s.closes_before THEN
      RAISE EXCEPTION 'POSTONA_X_SCHEDULE_WINDOW_REFUSED' USING ERRCODE='42501';
    END IF;
  END IF;

  -- Same-owner reads only. Separate-owner consent remains closed. The writer
  -- coverage pin must prove serialization under the G5 account lock above.
  IF v_durable_writer_coverage_sha256 IS NULL
     OR v_durable_writer_coverage_sha256 !~ '^[0-9a-f]{64}$'
     OR (SELECT count(*) FROM pg_catalog.pg_class c
         WHERE c.oid IN (pg_catalog.to_regclass('private.postona_ai_durable_state_v1'),
                         pg_catalog.to_regclass('private.postona_ai_durable_consents_v1'))
           AND c.relowner=(CURRENT_USER::pg_catalog.regrole)::oid) <> 2
  THEN RAISE EXCEPTION 'POSTONA_X_HANDOFF_DURABLE_OWNER_OR_LOCK_UNBOUND' USING ERRCODE='42501'; END IF;
  -- Pre-read for the G5 witness. The new-run path must repeat this check under row locks.
  SELECT dc.terms INTO STRICT v_terms FROM private.postona_ai_durable_state_v1 ds
    JOIN private.postona_ai_durable_consents_v1 dc
      ON (dc.owner_user_id,dc.workspace_id,dc.social_account_id,dc.consent_id,dc.state_row_generation)
       = (ds.owner_user_id,ds.workspace_id,ds.social_account_id,ds.active_durable_consent_id,ds.state_row_generation)
    WHERE (ds.owner_user_id,ds.workspace_id,ds.social_account_id,ds.active_durable_consent_id,ds.revocation_version)
        = (s.owner_id,s.workspace_id,s.account_id,s.consent_id,r.revocation_revision)
      AND ds.ai_enabled IS TRUE
      AND (dc.x_user_id,dc.credential_generation,dc.lifecycle_version,dc.stop_epoch,dc.settings_version,
           dc.revocation_version,dc.terms_sha256)
        = (s.provider_user_id,s.connection_generation,s.lifecycle_version,r.stop_epoch,r.settings_revision,
           r.revocation_revision,r.terms_sha256)
      AND dc.terms->>0='postona-ai-durable-consent-v5'
      AND dc.terms->16=pg_catalog.to_jsonb(ds.ai_settings_revision)
      AND dc.terms->17=ds.ai_settings AND dc.terms->19=s.approved_band
      AND dc.approved_at<=s.scheduled_at
      AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(dc.terms::text,'UTF8')),'hex')=dc.terms_sha256;

  v_band_for_g3 := private.postona_ai_daily_consent_band_v5(v_terms,s.g3_week_from);
  IF v_band_for_g3 IS NULL THEN
    RAISE EXCEPTION 'POSTONA_X_FINAL_CONSENT_BAND_REFUSED' USING ERRCODE='42501';
  END IF;

  -- Existing runs must stay on a read-only path. This candidate never
  -- creates a handoff row for replay and does not make an old run fresh.
  IF l.provider_run_id IS NOT NULL THEN
    v_result := private.postona_x_claim_committed_read_v1(s.schedule_binding_id);
    IF v_result IS NULL THEN
      RAISE EXCEPTION 'POSTONA_X_FINAL_EXISTING_UNPROVEN' USING ERRCODE='42501';
    END IF;
    RETURN v_result;
  END IF;

  v_parent := pg_catalog.jsonb_build_object(
    'kind','x-claim-g5-v1','schedule',s.schedule_binding_id,'owner',s.owner_id,
    'workspace',s.workspace_id,'account',s.account_id,'platformUser',s.provider_user_id,
    'generation',s.connection_generation,'intent',s.intent_id,'intentSha256',s.intent_sha256,
    'slot',s.slot_id,'receipt',s.receipt_id,'consent',s.consent_id,'stopEpoch',r.stop_epoch::text,
    'lifecycle',s.lifecycle_version::text,'consentRevision',s.consent_revision::text,
    'settingsRevision',s.settings_revision::text,'settingsSha256',s.settings_sha256,
    'termsSha256',r.terms_sha256,
    'scheduledAt',pg_catalog.to_char(s.scheduled_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'closesBefore',pg_catalog.to_char(s.closes_before AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'weekFrom',pg_catalog.to_char(s.g3_week_from,'YYYY-MM-DD'),
    'weekCeiling',s.g3_ai_ordinal_ceiling,'weekEvidence',s.g3_week_evidence_sha256,
    'approvedBand',v_band_for_g3,'consentedWeeklyLimit',(v_terms #>> '{17,frequencyTargetPerWeek}')::integer,
    'approvalId',a.approval_id,'approvalXid',a.approval_xid::text,
    'contentRevision',pg_catalog.to_char(a.content_revision AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'generationRunId',r.generation_run_id,'generationOccurrenceId',r.occurrence_id,
    'receiptXid',r.issuer_xid::text,'fixtureSha256',r.fixture_sha256,
    'consentSettingsVersion',r.settings_revision::text,'revocation',r.revocation_revision::text);
  INSERT INTO private.postona_x_claim_g5_witness_v1(schedule_id,writer_xid,writer_pid,writer_login,payload)
    VALUES (s.schedule_binding_id,v_xid,pg_catalog.pg_backend_pid(),SESSION_USER,v_parent);
  v_observed := postona_common_stop.x_daily_claim_lock_v1(s.schedule_binding_id);
  IF (v_observed->>'schedule',v_observed->>'writerXid',v_observed->>'writerPid',v_observed->>'writerLogin')
       IS DISTINCT FROM (s.schedule_binding_id::text,v_xid::text,pg_catalog.pg_backend_pid()::text,SESSION_USER::text)
     OR v_observed->>'source' IS DISTINCT FROM 'x-claim-g4-observation-v1'
     OR v_observed->>'generation' IS DISTINCT FROM s.connection_generation
     OR v_observed->>'stopEpoch' IS DISTINCT FROM r.stop_epoch::text
     OR v_observed->>'parentSha256' IS DISTINCT FROM
        pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_parent::text,'UTF8')),'hex')
  THEN RAISE EXCEPTION 'POSTONA_X_HANDOFF_G4_RECEIPT_REFUSED' USING ERRCODE='42501'; END IF;
  IF pg_catalog.clock_timestamp()>=s.closes_before THEN
    RAISE EXCEPTION 'POSTONA_X_HANDOFF_WINDOW_AFTER_OWNER_LOCKS_REFUSED' USING ERRCODE='42501';
  END IF;
  -- Match the fixed writers: controls and the G4 workspace precede state;
  -- state precedes its attached consent. Both rows belong to this owner.
  PERFORM 1 FROM private.postona_ai_durable_state_v1 ds
    WHERE (ds.owner_user_id,ds.workspace_id,ds.social_account_id,ds.active_durable_consent_id,ds.revocation_version)
        = (s.owner_id,s.workspace_id,s.account_id,s.consent_id,r.revocation_revision)
      AND ds.ai_enabled IS TRUE
    FOR SHARE OF ds;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'POSTONA_X_HANDOFF_CURRENT_DURABLE_REFUSED' USING ERRCODE='42501';
  END IF;
  SELECT dc.terms INTO STRICT v_locked_terms FROM private.postona_ai_durable_state_v1 ds
    JOIN private.postona_ai_durable_consents_v1 dc
      ON (dc.owner_user_id,dc.workspace_id,dc.social_account_id,dc.consent_id,dc.state_row_generation)
       = (ds.owner_user_id,ds.workspace_id,ds.social_account_id,ds.active_durable_consent_id,ds.state_row_generation)
    WHERE (ds.owner_user_id,ds.workspace_id,ds.social_account_id,ds.active_durable_consent_id,ds.revocation_version)
        = (s.owner_id,s.workspace_id,s.account_id,s.consent_id,r.revocation_revision)
      AND ds.ai_enabled IS TRUE
      AND (dc.x_user_id,dc.credential_generation,dc.lifecycle_version,dc.stop_epoch,dc.settings_version,
           dc.revocation_version,dc.terms_sha256)
        = (s.provider_user_id,s.connection_generation,s.lifecycle_version,r.stop_epoch,r.settings_revision,
           r.revocation_revision,r.terms_sha256)
      AND dc.terms->>0='postona-ai-durable-consent-v5'
      AND dc.terms->16=pg_catalog.to_jsonb(ds.ai_settings_revision)
      AND dc.terms->17=ds.ai_settings AND dc.terms->19=s.approved_band
      AND dc.approved_at<=s.scheduled_at
      AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(dc.terms::text,'UTF8')),'hex')=dc.terms_sha256
    FOR SHARE OF dc;
  IF v_locked_terms IS DISTINCT FROM v_terms THEN
    RAISE EXCEPTION 'POSTONA_X_HANDOFF_DURABLE_TERMS_CHANGED' USING ERRCODE='42501';
  END IF;
  IF pg_catalog.clock_timestamp()>=s.closes_before THEN
    RAISE EXCEPTION 'POSTONA_X_HANDOFF_WINDOW_AFTER_DURABLE_LOCKS_REFUSED' USING ERRCODE='42501';
  END IF;
  -- Seal the G4 receipt on the existing G5-owned row after the trusted
  -- G4 callback returns. It stays in this backend's open transaction.
  UPDATE private.postona_x_claim_g5_witness_v1 w
     SET payload=v_parent || pg_catalog.jsonb_build_object('verifiedG4',v_observed)
   WHERE w.schedule_id=s.schedule_binding_id AND w.writer_xid=v_xid
     AND w.writer_pid=pg_catalog.pg_backend_pid() AND w.writer_login=SESSION_USER
     AND w.payload=v_parent;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'POSTONA_X_FINAL_CANNOT_SEAL_WRITE_PROOF' USING ERRCODE='42501';
  END IF;

  v_result := private.postona_x_daily_claim_write_v1(s.schedule_binding_id);
  IF v_result->>'outcome' IS DISTINCT FROM 'inserted_pending_commit'
     OR v_result->>'occurrence' IS DISTINCT FROM s.slot_id::text OR v_result->>'run' IS NULL
     OR v_result->>'consent' IS DISTINCT FROM s.consent_id::text
  THEN RAISE EXCEPTION 'POSTONA_X_FINAL_G3_RESULT_REFUSED' USING ERRCODE='42501'; END IF;
  DELETE FROM private.postona_x_claim_g5_witness_v1 w
   WHERE w.schedule_id=s.schedule_binding_id AND w.writer_xid=v_xid
     AND w.writer_pid=pg_catalog.pg_backend_pid() AND w.writer_login=SESSION_USER;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'POSTONA_X_FINAL_G5_WITNESS_CLEANUP_REFUSED' USING ERRCODE='42501';
  END IF;
  IF pg_catalog.clock_timestamp()>=s.closes_before THEN
    RAISE EXCEPTION 'POSTONA_X_FINAL_WINDOW_AFTER_BIND_REFUSED' USING ERRCODE='42501';
  END IF;
  RETURN v_result;
END $prefix$;
$definition$;
  SELECT * INTO STRICT new_proc FROM pg_catalog.pg_proc WHERE oid=old_proc.oid;
  IF (new_proc.proowner,new_proc.proacl,new_proc.proargtypes,new_proc.proargnames,new_proc.prorettype,
      new_proc.provolatile,new_proc.prosecdef,new_proc.proconfig)
     IS DISTINCT FROM
     (old_proc.proowner,old_proc.proacl,old_proc.proargtypes,old_proc.proargnames,old_proc.prorettype,
      old_proc.provolatile,old_proc.prosecdef,old_proc.proconfig)
     OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(new_proc.prosrc,'UTF8')),'hex')
        IS DISTINCT FROM '73c82aace742cadb189fd6f25e38a5e2b5aa90e24948e19a381093c502326630'
  THEN RAISE EXCEPTION 'POSTONA_X_HANDOFF_PREFIX_REPLACE_DRIFT' USING ERRCODE='42501'; END IF;
END $replace$;
ROLLBACK;
