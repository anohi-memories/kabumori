-- Isolated A read candidate. B review is limited to objects and withdrawal.
BEGIN;

DO $non_apply$
BEGIN
  RAISE EXCEPTION 'POSTONA_X_ISSUANCE_RECOVERY_G3_FORWARD_NON_APPLY' USING ERRCODE = '42501';
END;
$non_apply$;

DO $owner$
BEGIN
  IF pg_catalog.current_setting('server_version_num')::integer / 10000 <> 17 OR NOT EXISTS (
       SELECT FROM pg_catalog.pg_roles r
       WHERE r.rolname = CURRENT_USER
         AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole)
     )
     OR NOT EXISTS (
       SELECT FROM pg_catalog.pg_class c
       WHERE c.oid = pg_catalog.to_regclass('postona_x_resv.ai_personal_daily_runs_v1')
         AND c.relowner = (CURRENT_USER::pg_catalog.regrole)::oid
         AND c.relrowsecurity AND c.relforcerowsecurity
     )
     OR NOT EXISTS (
       SELECT FROM pg_catalog.pg_class c
       WHERE c.oid = pg_catalog.to_regclass('postona_x_resv.ai_personal_daily_x_new_evidence_v1')
         AND c.relowner = (CURRENT_USER::pg_catalog.regrole)::oid AND c.relrowsecurity
     )
     OR pg_catalog.to_regprocedure('private.postona_x_issued_run_evidence_read_v1(uuid,xid8)') IS NOT NULL
  THEN RAISE EXCEPTION 'POSTONA_X_ISSUANCE_RECOVERY_G3_OWNER_UNBOUND' USING ERRCODE = '42501'; END IF;
END;
$owner$;

CREATE FUNCTION private.postona_x_issued_run_evidence_read_v1(
  p_schedule_binding_id uuid, p_expected_claim_xid xid8
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $recovery$
DECLARE
  v_reader_login CONSTANT name := NULL;
  v_a_database_oid CONSTANT oid := NULL;
  v_a_system_identifier CONSTANT bigint := NULL;
  v_a_started_at CONSTANT timestamptz := NULL;
  v_result jsonb;
BEGIN
  IF v_reader_login IS NULL OR v_a_database_oid IS NULL OR
     v_a_system_identifier IS NULL OR v_a_started_at IS NULL
  THEN RETURN NULL; END IF;

  IF p_schedule_binding_id IS NULL OR p_expected_claim_xid IS NULL
     OR v_reader_login IS DISTINCT FROM 'postona_x_issuance_recovery_reader'::name
     OR SESSION_USER IS DISTINCT FROM v_reader_login OR SESSION_USER = CURRENT_USER
     OR NOT EXISTS (
       SELECT FROM pg_catalog.pg_roles r WHERE r.rolname = SESSION_USER AND r.rolcanlogin
         AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole)
     )
     OR pg_catalog.pg_has_role(SESSION_USER, CURRENT_USER, 'MEMBER')
     OR pg_catalog.current_setting('transaction_isolation') IS DISTINCT FROM 'repeatable read'
     OR pg_catalog.current_setting('transaction_read_only') IS DISTINCT FROM 'on'
     OR pg_catalog.current_setting('row_security') IS DISTINCT FROM 'on'
     OR pg_catalog.pg_current_xact_id_if_assigned() IS NOT NULL
     OR pg_catalog.pg_is_in_recovery() OR pg_catalog.inet_server_addr() IS NOT NULL
     OR pg_catalog.pg_postmaster_start_time() IS DISTINCT FROM v_a_started_at
     OR (SELECT d.oid FROM pg_catalog.pg_database d WHERE d.datname = pg_catalog.current_database())
          IS DISTINCT FROM v_a_database_oid
     OR (SELECT s.system_identifier FROM pg_catalog.pg_control_system() s)
          IS DISTINCT FROM v_a_system_identifier
  THEN RETURN NULL; END IF;

  SELECT pg_catalog.jsonb_build_object(
    'scheduleBindingId', e.schedule_id, 'runId', r.run_id, 'occurrenceId', r.occurrence_id,
    'claimXid', e.writer_xid::text, 'receiptId', (e.prelock_proof->>'receipt_id')::uuid,
    'receiptXid', ((e.prelock_proof->>'receipt_xid')::xid8)::text,
    'generationRunId', (e.prelock_proof->>'generation_run_id')::uuid,
    'generationOccurrenceId', (e.prelock_proof->>'generation_occurrence_id')::uuid,
    'ownerId', r.owner_user_id, 'workspaceId', r.workspace_id,
    'accountId', r.social_account_id, 'providerUserId', r.platform_user_id,
    'connectionGeneration', r.credential_generation, 'consentId', r.consent_id,
    'approvalId', (e.prelock_proof->>'approval_id')::uuid,
    'lifecycleVersion', ((e.prelock_proof->>'lifecycle_version')::bigint)::text,
    'writerPid', e.writer_pid, 'writerLogin', e.writer_login::text
  ) INTO STRICT v_result
  FROM postona_x_resv.ai_personal_daily_x_new_evidence_v1 e
  JOIN postona_x_resv.ai_personal_daily_runs_v1 r ON r.run_id = e.run_id
  WHERE e.schedule_id = p_schedule_binding_id AND e.writer_xid = p_expected_claim_xid
    AND r.provider = 'x' AND r.budget_slot = e.budget_slot
    AND e.prelock_proof->>'provider' = 'x'
    AND e.schedule_id = (e.prelock_proof->>'schedule_id')::uuid
    AND e.writer_xid = (e.prelock_proof->>'writer_xid')::xid8
    AND e.writer_pid = (e.prelock_proof->>'writer_pid')::integer
    AND e.writer_login = (e.prelock_proof->>'writer_login')::name
    AND e.writer_pid <> pg_catalog.pg_backend_pid() AND e.writer_login <> SESSION_USER
    AND e.intent_id = (e.prelock_proof->>'intent_id')::uuid
    AND pg_catalog.pg_xact_status(e.writer_xid) = 'committed'
    AND pg_catalog.pg_visible_in_snapshot(e.writer_xid, pg_catalog.pg_current_snapshot()) IS TRUE
    AND e.writer_xid <> (e.prelock_proof->>'receipt_xid')::xid8
    AND (e.prelock_proof->>'receipt_id')::uuid IS NOT NULL
    AND (e.prelock_proof->>'generation_run_id')::uuid IS NOT NULL
    AND (e.prelock_proof->>'generation_occurrence_id')::uuid IS NOT NULL
    AND (e.prelock_proof->>'approval_id')::uuid IS NOT NULL
    AND (e.prelock_proof->>'lifecycle_version')::bigint > 0
    AND (r.run_id, r.occurrence_id, r.owner_user_id, r.workspace_id, r.social_account_id,
         r.platform_user_id, r.credential_generation, r.consent_id, r.scheduled_at)
        = ((e.prelock_proof->>'requested_run_id')::uuid, (e.prelock_proof->>'occurrence_id')::uuid,
           (e.prelock_proof->>'owner_id')::uuid, e.prelock_proof->>'workspace_id', e.prelock_proof->>'account_id',
           e.prelock_proof->>'provider_user_id', e.prelock_proof->>'credential_generation',
           (e.prelock_proof->>'consent_id')::uuid, (e.prelock_proof->>'scheduled_at')::timestamptz);
  RETURN v_result;
EXCEPTION
  WHEN NO_DATA_FOUND OR TOO_MANY_ROWS THEN RETURN NULL;
END;
$recovery$;

REVOKE ALL ON FUNCTION private.postona_x_issued_run_evidence_read_v1(uuid,xid8) FROM PUBLIC;

DO $acl$
DECLARE
  v_function oid := pg_catalog.to_regprocedure('private.postona_x_issued_run_evidence_read_v1(uuid,xid8)');
BEGIN
  IF EXISTS (
       SELECT FROM pg_catalog.pg_proc p CROSS JOIN LATERAL
         pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
       WHERE p.oid = v_function AND (a.grantee <> p.proowner OR a.grantor <> p.proowner)
     ) OR EXISTS (
       SELECT FROM pg_catalog.pg_roles r WHERE r.rolcanlogin AND NOT r.rolsuper
         AND pg_catalog.has_function_privilege(r.oid, v_function, 'EXECUTE')
     )
  THEN RAISE EXCEPTION 'POSTONA_X_ISSUANCE_RECOVERY_G3_CLOSED_ACL_REQUIRED' USING ERRCODE = '42501'; END IF;
END;
$acl$;

ROLLBACK;
