BEGIN;

DO $hold$ BEGIN
  RAISE EXCEPTION 'POSTONA_X_PENDING_SCOPE_G3_NON_APPLY' USING ERRCODE = '42501';
END $hold$;

DO $owner$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles r WHERE r.rolname = CURRENT_USER
                 AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole))
     OR NOT EXISTS (
       SELECT FROM pg_catalog.pg_class c
       WHERE c.oid = pg_catalog.to_regclass('postona_x_resv.ai_personal_daily_runs_v1')
         AND c.relowner = (CURRENT_USER::pg_catalog.regrole)::oid
         AND c.relrowsecurity AND c.relforcerowsecurity)
     OR NOT EXISTS (
       SELECT FROM pg_catalog.pg_class c
       WHERE c.oid = pg_catalog.to_regclass('postona_x_resv.ai_personal_daily_x_new_evidence_v1')
         AND c.relowner = (CURRENT_USER::pg_catalog.regrole)::oid AND c.relrowsecurity)
  THEN RAISE EXCEPTION 'POSTONA_X_PENDING_SCOPE_G3_OWNER_UNBOUND' USING ERRCODE = '42501'; END IF;
END $owner$;

CREATE FUNCTION private.postona_x_pending_claim_g3_scope_v1(
  p_schedule uuid, p_run uuid, p_xid xid8
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $scope$
DECLARE
  v_writer_login CONSTANT name := NULL;
  v_scope jsonb;
BEGIN
  IF v_writer_login IS NULL OR SESSION_USER IS DISTINCT FROM v_writer_login
     OR pg_catalog.pg_has_role(SESSION_USER, CURRENT_USER, 'MEMBER')
     OR p_schedule IS NULL OR p_run IS NULL OR p_xid IS NULL
     OR pg_catalog.pg_current_xact_id_if_assigned() IS DISTINCT FROM p_xid
     OR pg_catalog.pg_is_in_recovery() OR pg_catalog.inet_server_addr() IS NOT NULL
     OR pg_catalog.current_setting('transaction_isolation') <> 'read committed'
     OR pg_catalog.current_setting('transaction_read_only') <> 'off'
     OR pg_catalog.current_setting('row_security') <> 'on'
  THEN RETURN NULL; END IF;

  SELECT pg_catalog.jsonb_build_object(
    'scheduleBindingId', e.schedule_id, 'runId', r.run_id, 'occurrenceId', r.occurrence_id,
    'claimXid', e.writer_xid::text, 'ownerId', r.owner_user_id, 'workspaceId', r.workspace_id,
    'accountId', r.social_account_id, 'providerUserId', r.platform_user_id,
    'connectionGeneration', r.credential_generation, 'consentId', r.consent_id,
    'receiptId', (e.prelock_proof->>'receipt_id')::uuid,
    'receiptXid', ((e.prelock_proof->>'receipt_xid')::xid8)::text,
    'approvalId', (e.prelock_proof->>'approval_id')::uuid
  ) INTO STRICT v_scope
  FROM postona_x_resv.ai_personal_daily_x_new_evidence_v1 e
  JOIN postona_x_resv.ai_personal_daily_runs_v1 r ON r.run_id = e.run_id
  WHERE e.schedule_id = p_schedule AND e.run_id = p_run AND e.writer_xid = p_xid
    AND e.writer_pid = pg_catalog.pg_backend_pid() AND e.writer_login = SESSION_USER
    AND r.provider = 'x' AND r.save_state = 'claimed' AND r.reservation_id IS NULL
    AND r.budget_slot = e.budget_slot AND e.prelock_proof->>'provider' = 'x'
    AND (e.schedule_id, e.intent_id, e.writer_xid, e.writer_pid, e.writer_login)
        = ((e.prelock_proof->>'schedule_id')::uuid, (e.prelock_proof->>'intent_id')::uuid,
           (e.prelock_proof->>'writer_xid')::xid8, (e.prelock_proof->>'writer_pid')::integer,
           (e.prelock_proof->>'writer_login')::name)
    AND (r.run_id, r.occurrence_id, r.owner_user_id, r.workspace_id, r.social_account_id,
         r.platform_user_id, r.credential_generation, r.consent_id, r.scheduled_at)
        = ((e.prelock_proof->>'requested_run_id')::uuid, (e.prelock_proof->>'occurrence_id')::uuid,
           (e.prelock_proof->>'owner_id')::uuid, e.prelock_proof->>'workspace_id',
           e.prelock_proof->>'account_id', e.prelock_proof->>'provider_user_id',
           e.prelock_proof->>'credential_generation', (e.prelock_proof->>'consent_id')::uuid,
           (e.prelock_proof->>'scheduled_at')::timestamptz)
    AND (e.prelock_proof->>'upper_proof_sha256' ~ '^[0-9a-f]{64}$') IS TRUE
    AND (e.prelock_proof->>'receipt_id')::uuid IS NOT NULL
    AND (e.prelock_proof->>'approval_id')::uuid IS NOT NULL
    AND (e.prelock_proof->>'receipt_xid')::xid8 <> e.writer_xid;
  RETURN v_scope;
EXCEPTION
  WHEN NO_DATA_FOUND OR TOO_MANY_ROWS THEN RETURN NULL;
END $scope$;

REVOKE ALL ON FUNCTION private.postona_x_pending_claim_g3_scope_v1(uuid,uuid,xid8) FROM PUBLIC;
DO $acl$
DECLARE
  v_fn oid := pg_catalog.to_regprocedure('private.postona_x_pending_claim_g3_scope_v1(uuid,uuid,xid8)');
BEGIN
  IF EXISTS (
    SELECT FROM pg_catalog.pg_proc p CROSS JOIN LATERAL
      pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
    WHERE p.oid = v_fn AND (a.grantee <> p.proowner OR a.grantor <> p.proowner)
  ) OR EXISTS (
    SELECT FROM pg_catalog.pg_roles r WHERE r.rolcanlogin AND NOT r.rolsuper
      AND pg_catalog.has_function_privilege(r.oid, v_fn, 'EXECUTE')
  ) THEN RAISE EXCEPTION 'POSTONA_X_PENDING_SCOPE_CLOSED_ACL_REQUIRED' USING ERRCODE = '42501'; END IF;
END $acl$;
ROLLBACK;
