-- Isolated A read candidate. B review is limited to objects and withdrawal.
BEGIN;

DO $non_apply$
BEGIN
  RAISE EXCEPTION 'POSTONA_X_ISSUANCE_RECOVERY_G5_FORWARD_NON_APPLY' USING ERRCODE = '42501';
END;
$non_apply$;

DO $owner$
BEGIN
  IF pg_catalog.current_setting('server_version_num')::integer / 10000 <> 17 OR NOT EXISTS (
       SELECT FROM pg_catalog.pg_roles r
       WHERE r.rolname = CURRENT_USER
         AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole)
     )
     OR (SELECT count(*) FROM pg_catalog.pg_class c
         WHERE c.oid IN (
           pg_catalog.to_regclass('private.postona_ai_mock_capacity_receipt_v1'),
           pg_catalog.to_regclass('private.postona_ai_generation_provider_links_v1')
         ) AND c.relowner = (CURRENT_USER::pg_catalog.regrole)::oid AND c.relrowsecurity) <> 2
     OR pg_catalog.to_regprocedure('private.postona_x_issued_run_recovery_v1(uuid,xid8)') IS NOT NULL
  THEN RAISE EXCEPTION 'POSTONA_X_ISSUANCE_RECOVERY_G5_OWNER_UNBOUND' USING ERRCODE = '42501'; END IF;
END;
$owner$;

CREATE FUNCTION private.postona_x_issued_run_recovery_v1(
  p_schedule_binding_id uuid, p_expected_claim_xid xid8
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $recovery$
DECLARE
  v_reader_login CONSTANT name := NULL;
  v_a_database_oid CONSTANT oid := NULL;
  v_a_system_identifier CONSTANT bigint := NULL;
  v_a_started_at CONSTANT timestamptz := NULL;
  -- Source pin unadopted. This is a local contract slot for the G5 owner's
  -- committed schedule projection, with its own issue XID and receipt scope.
  -- Populate from the verified schedule relation in this RR snapshot only.
  v_schedule CONSTANT jsonb := NULL;
  v_result jsonb;
BEGIN
  IF v_reader_login IS NULL OR v_a_database_oid IS NULL OR
     v_a_system_identifier IS NULL OR v_a_started_at IS NULL OR v_schedule IS NULL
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
     OR (v_schedule->>'scheduleBindingId')::uuid IS DISTINCT FROM p_schedule_binding_id
     OR (v_schedule->>'scheduleXid')::xid8 IS NOT DISTINCT FROM p_expected_claim_xid
     OR pg_catalog.pg_xact_status((v_schedule->>'scheduleXid')::xid8) IS DISTINCT FROM 'committed'
     OR pg_catalog.pg_visible_in_snapshot((v_schedule->>'scheduleXid')::xid8,
           pg_catalog.pg_current_snapshot()) IS NOT TRUE
  THEN RETURN NULL; END IF;

  SELECT pg_catalog.jsonb_build_object(
    'scheduleBindingId', (v_schedule->>'scheduleBindingId')::uuid,
    'runId', l.provider_run_id, 'occurrenceId', l.provider_occurrence_id,
    'claimXid', l.issued_xid::text, 'receiptId', c.receipt_id, 'receiptXid', c.issuer_xid::text,
    'generationRunId', c.generation_run_id, 'generationOccurrenceId', c.occurrence_id,
    'ownerId', c.owner_id, 'workspaceId', c.workspace_id,
    'accountId', c.x_anchor_account_id, 'providerUserId', c.x_anchor_user_id,
    'connectionGeneration', c.credential_generation, 'consentId', c.consent_id,
    'approvalId', l.approval_id, 'lifecycleVersion', c.lifecycle_version::text
  ) INTO STRICT v_result
  FROM private.postona_ai_generation_provider_links_v1 l
  JOIN private.postona_ai_mock_capacity_receipt_v1 c ON c.receipt_id = l.capacity_receipt_id
  WHERE l.provider = 'x' AND c.singleton
    AND l.issued_xid = p_expected_claim_xid AND l.issued_xid <> c.issuer_xid
    AND pg_catalog.pg_xact_status(l.issued_xid) = 'committed'
    AND pg_catalog.pg_visible_in_snapshot(l.issued_xid, pg_catalog.pg_current_snapshot()) IS TRUE
    AND pg_catalog.pg_xact_status(c.issuer_xid) = 'committed'
    AND pg_catalog.pg_visible_in_snapshot(c.issuer_xid, pg_catalog.pg_current_snapshot()) IS TRUE
    AND (c.receipt_id, l.provider_occurrence_id, l.approval_id, l.provider_user_id, l.closes_before)
        = ((v_schedule->>'receiptId')::uuid, (v_schedule->>'occurrenceId')::uuid,
           (v_schedule->>'approvalId')::uuid, v_schedule->>'providerUserId',
           (v_schedule->>'closesBefore')::timestamptz)
    AND (c.owner_id, c.workspace_id, c.x_anchor_account_id, c.x_anchor_user_id,
         c.credential_generation, c.consent_id, c.lifecycle_version, c.scheduled_at)
        = ((v_schedule->>'ownerId')::uuid, v_schedule->>'workspaceId', v_schedule->>'accountId',
           v_schedule->>'providerUserId', v_schedule->>'connectionGeneration',
           (v_schedule->>'consentId')::uuid, (v_schedule->>'lifecycleVersion')::bigint,
           (v_schedule->>'scheduledAt')::timestamptz)
    AND l.provider_run_id NOT IN (c.receipt_id, c.generation_run_id, c.occurrence_id,
                                  (v_schedule->>'scheduleBindingId')::uuid);
  RETURN v_result;
EXCEPTION
  WHEN NO_DATA_FOUND OR TOO_MANY_ROWS THEN RETURN NULL;
END;
$recovery$;

REVOKE ALL ON FUNCTION private.postona_x_issued_run_recovery_v1(uuid,xid8) FROM PUBLIC;

DO $acl$
DECLARE
  v_function oid := pg_catalog.to_regprocedure('private.postona_x_issued_run_recovery_v1(uuid,xid8)');
BEGIN
  IF EXISTS (
       SELECT FROM pg_catalog.pg_proc p CROSS JOIN LATERAL
         pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
       WHERE p.oid = v_function AND (a.grantee <> p.proowner OR a.grantor <> p.proowner)
     ) OR EXISTS (
       SELECT FROM pg_catalog.pg_roles r WHERE r.rolcanlogin AND NOT r.rolsuper
         AND pg_catalog.has_function_privilege(r.oid, v_function, 'EXECUTE')
     )
  THEN RAISE EXCEPTION 'POSTONA_X_ISSUANCE_RECOVERY_G5_CLOSED_ACL_REQUIRED' USING ERRCODE = '42501'; END IF;
END;
$acl$;

ROLLBACK;
