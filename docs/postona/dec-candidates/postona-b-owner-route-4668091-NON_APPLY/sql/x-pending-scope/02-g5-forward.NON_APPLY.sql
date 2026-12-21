BEGIN;

DO $hold$ BEGIN
  RAISE EXCEPTION 'POSTONA_X_PENDING_SCOPE_G5_NON_APPLY' USING ERRCODE = '42501';
END $hold$;

DO $owner$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles r WHERE r.rolname = CURRENT_USER
                 AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole))
     OR (SELECT count(*) FROM pg_catalog.pg_class c
         WHERE c.oid IN (pg_catalog.to_regclass('private.postona_ai_generation_provider_links_v1'),
                         pg_catalog.to_regclass('private.postona_ai_mock_capacity_receipt_v1'))
           AND c.relowner = (CURRENT_USER::pg_catalog.regrole)::oid AND c.relrowsecurity) <> 2
  THEN RAISE EXCEPTION 'POSTONA_X_PENDING_SCOPE_G5_OWNER_UNBOUND' USING ERRCODE = '42501'; END IF;
END $owner$;

-- This ledger has no independently verified schedule key. Stage13's
-- G3-owned schedule evidence must be matched to the persisted X link.
CREATE FUNCTION private.postona_x_pending_claim_g5_scope_v1(
  p_run uuid, p_xid xid8
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $scope$
DECLARE
  v_writer_login CONSTANT name := NULL;
  v_scope jsonb;
BEGIN
  IF v_writer_login IS NULL OR SESSION_USER IS DISTINCT FROM v_writer_login
     OR pg_catalog.pg_has_role(SESSION_USER, CURRENT_USER, 'MEMBER')
     OR p_run IS NULL OR p_xid IS NULL
     OR pg_catalog.pg_current_xact_id_if_assigned() IS DISTINCT FROM p_xid
     OR pg_catalog.pg_is_in_recovery() OR pg_catalog.inet_server_addr() IS NOT NULL
     OR pg_catalog.current_setting('transaction_isolation') <> 'read committed'
     OR pg_catalog.current_setting('transaction_read_only') <> 'off'
     OR pg_catalog.current_setting('row_security') <> 'on'
  THEN RETURN NULL; END IF;

  SELECT pg_catalog.jsonb_build_object(
    'runId', l.provider_run_id, 'occurrenceId', l.provider_occurrence_id,
    'claimXid', l.issued_xid::text, 'ownerId', c.owner_id, 'workspaceId', c.workspace_id,
    'accountId', c.x_anchor_account_id, 'providerUserId', c.x_anchor_user_id,
    'connectionGeneration', c.credential_generation, 'consentId', c.consent_id,
    'receiptId', c.receipt_id, 'receiptXid', c.issuer_xid::text, 'approvalId', l.approval_id
  ) INTO STRICT v_scope
  FROM private.postona_ai_generation_provider_links_v1 l
  JOIN private.postona_ai_mock_capacity_receipt_v1 c ON c.receipt_id = l.capacity_receipt_id
  WHERE l.provider = 'x' AND l.provider_run_id = p_run AND l.issued_xid = p_xid
    AND c.singleton AND l.provider_user_id = c.x_anchor_user_id
    AND l.issued_xid <> c.issuer_xid
    AND pg_catalog.pg_xact_status(c.issuer_xid) = 'committed'
    AND pg_catalog.pg_visible_in_snapshot(c.issuer_xid, pg_catalog.pg_current_snapshot()) IS TRUE;
  RETURN v_scope;
EXCEPTION
  WHEN NO_DATA_FOUND OR TOO_MANY_ROWS THEN RETURN NULL;
END $scope$;

REVOKE ALL ON FUNCTION private.postona_x_pending_claim_g5_scope_v1(uuid,xid8) FROM PUBLIC;
DO $acl$
DECLARE
  v_fn oid := pg_catalog.to_regprocedure('private.postona_x_pending_claim_g5_scope_v1(uuid,xid8)');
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
