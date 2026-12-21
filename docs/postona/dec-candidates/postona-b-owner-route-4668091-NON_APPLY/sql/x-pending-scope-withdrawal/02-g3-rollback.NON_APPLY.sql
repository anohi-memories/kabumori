-- B-only review candidate. Values held NULL require an adopted source.
BEGIN;

DO $hold$ BEGIN
  RAISE EXCEPTION 'POSTONA_B_PENDING_G3_ROLLBACK_NON_APPLY' USING ERRCODE = '42501';
END $hold$;

DO $guard$
DECLARE
  v_owner CONSTANT oid := NULL;
  v_peer_owner CONSTANT oid := NULL;
  v_operator CONSTANT oid := NULL;
  v_auditor CONSTANT oid := NULL;
  v_receipt CONSTANT jsonb := NULL;
  v_receipt_sha256 CONSTANT text := NULL;
  v_predecessor_sha256 CONSTANT text := NULL;
  v_outgoing_sha256 CONSTANT text := NULL;
  v_fn oid := pg_catalog.to_regprocedure('private.postona_x_pending_claim_g3_scope_v1(pg_catalog.uuid,pg_catalog.uuid,pg_catalog.xid8)');
  v_actual_outgoing text;
BEGIN
  IF v_owner IS NULL OR v_peer_owner IS NULL OR v_operator IS NULL OR v_auditor IS NULL
     OR v_receipt IS NULL OR v_receipt_sha256 IS NULL OR v_predecessor_sha256 IS NULL
     OR v_outgoing_sha256 IS NULL OR v_fn IS NULL
  THEN RAISE EXCEPTION 'POSTONA_B_SCOPE_WITHDRAWAL_INPUT_UNBOUND' USING ERRCODE = '42501'; END IF;

  IF v_receipt_sha256 IS DISTINCT FROM
       pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_receipt::text, 'UTF8')), 'hex')
     OR v_receipt->>'profile' IS DISTINCT FROM 'B'
     OR v_receipt->>'stage' IS DISTINCT FROM 'pending_g3'
     OR v_receipt->>'forwardSha256' IS DISTINCT FROM '0f31e26b4f2cd99292bafbb4246cf9c45fa68413021ede347dd8bb608fcadab6'
     OR v_receipt->>'predecessorKind' IS DISTINCT FROM 'pending_g5_committed_and_absent'
     OR v_receipt->>'predecessorSha256' IS DISTINCT FROM v_predecessor_sha256
     OR v_receipt->>'observerOid' IS DISTINCT FROM v_auditor::text
     OR v_receipt->>'targetOid' IS DISTINCT FROM v_fn::text
     OR v_receipt->'exclusiveBAdmission' IS DISTINCT FROM 'true'::jsonb
     OR v_receipt->'workerClosed' IS DISTINCT FROM 'true'::jsonb
     OR v_receipt->'readerClosed' IS DISTINCT FROM 'true'::jsonb
     OR v_receipt->'addedExecuteRemoved' IS DISTINCT FROM 'true'::jsonb
     OR v_receipt->'addedUsageRemoved' IS DISTINCT FROM 'true'::jsonb
     OR v_receipt->>'databaseOid' IS DISTINCT FROM (
       SELECT d.oid::text FROM pg_catalog.pg_database d WHERE d.datname = pg_catalog.current_database()
     )
     OR v_receipt->>'systemIdentifier' IS DISTINCT FROM (
       SELECT s.system_identifier::text FROM pg_catalog.pg_control_system() s
     )
     OR v_receipt->>'postmasterStartedUs' IS DISTINCT FROM
        ((EXTRACT(EPOCH FROM pg_catalog.pg_postmaster_start_time()) * 1000000)::bigint)::text
     OR pg_catalog.pg_is_in_recovery()
     OR pg_catalog.current_setting('server_version_num')::integer / 10000 <> 17
  THEN RAISE EXCEPTION 'POSTONA_B_SCOPE_WITHDRAWAL_CLOSURE_REFUSED' USING ERRCODE = '42501'; END IF;

  IF CURRENT_USER::pg_catalog.regrole::oid IS DISTINCT FROM v_owner
     OR SESSION_USER::pg_catalog.regrole::oid IS DISTINCT FROM v_operator
     OR v_owner = v_peer_owner OR v_operator = v_auditor
     OR (SELECT count(*) FROM pg_catalog.pg_roles r WHERE r.oid IN (v_owner, v_peer_owner)
         AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole)) <> 2
     OR (SELECT count(*) FROM pg_catalog.pg_roles r WHERE r.oid IN (v_operator, v_auditor)
         AND r.rolcanlogin AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole)) <> 2
     OR pg_catalog.pg_has_role(v_auditor, v_owner, 'MEMBER')
     OR pg_catalog.pg_has_role(v_auditor, v_peer_owner, 'MEMBER')
     OR pg_catalog.pg_has_role(v_owner, v_peer_owner, 'MEMBER')
     OR pg_catalog.pg_has_role(v_peer_owner, v_owner, 'MEMBER')
     OR NOT EXISTS (
       SELECT FROM pg_catalog.pg_proc p
         JOIN pg_catalog.pg_language l ON l.oid = p.prolang
       WHERE p.oid = v_fn AND p.proowner = v_owner AND l.lanname = 'plpgsql'
         AND p.prokind = 'f' AND p.prosecdef AND p.provolatile = 's'
         AND NOT (p.proretset OR p.proisstrict OR p.proleakproof) AND p.proparallel = 'u'
         AND p.prorettype = 'pg_catalog.jsonb'::pg_catalog.regtype::oid
         AND p.proconfig = ARRAY['search_path=""']::text[]
         AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc, 'UTF8')), 'hex')
             = '7f2af81c23f7ba5222d1561149738ae6f8fefa28f3542cf546de9d1615b19515'
     ) OR EXISTS (
       SELECT FROM pg_catalog.pg_proc p
         JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'private' AND p.proname = 'postona_x_pending_claim_g3_scope_v1' AND p.oid <> v_fn
     ) OR (SELECT count(*) FROM pg_catalog.pg_class c
         WHERE c.oid IN (pg_catalog.to_regclass('postona_x_resv.ai_personal_daily_x_new_evidence_v1'),
          pg_catalog.to_regclass('postona_x_resv.ai_personal_daily_runs_v1'))
           AND c.relowner = v_owner AND c.relrowsecurity AND (c.oid <> pg_catalog.to_regclass('postona_x_resv.ai_personal_daily_runs_v1')
             OR c.relforcerowsecurity)) <> 2
  THEN RAISE EXCEPTION 'POSTONA_B_SCOPE_WITHDRAWAL_IDENTITY_REFUSED' USING ERRCODE = '42501'; END IF;

  IF EXISTS (
    SELECT FROM pg_catalog.pg_proc p CROSS JOIN LATERAL
      pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
    WHERE p.oid = v_fn AND (a.grantee <> v_owner OR a.grantor <> v_owner OR a.privilege_type <> 'EXECUTE')
  ) OR EXISTS (
    SELECT FROM pg_catalog.pg_roles r WHERE r.rolcanlogin AND NOT r.rolsuper
      AND (pg_catalog.has_function_privilege(r.oid, v_fn, 'EXECUTE')
           OR (r.oid <> v_operator AND pg_catalog.pg_has_role(r.oid, v_owner, 'SET')))
  ) THEN RAISE EXCEPTION 'POSTONA_B_SCOPE_WITHDRAWAL_ACL_REFUSED' USING ERRCODE = '42501'; END IF;

  IF EXISTS (
    SELECT FROM pg_catalog.pg_depend d
    WHERE (d.refclassid = 'pg_catalog.pg_proc'::pg_catalog.regclass AND d.refobjid = v_fn)
       OR (d.classid = 'pg_catalog.pg_proc'::pg_catalog.regclass AND d.objid = v_fn
           AND d.deptype IN ('e', 'x', 'i', 'P', 'S'))
  ) THEN RAISE EXCEPTION 'POSTONA_B_SCOPE_WITHDRAWAL_DEPENDENT'; END IF;

  SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(COALESCE(
    pg_catalog.string_agg(d.objsubid::text || ':' || d.refclassid::text || ':' || d.refobjid::text
      || ':' || d.refobjsubid::text || ':' || d.deptype::text, E'\n'
      ORDER BY d.objsubid, d.refclassid, d.refobjid, d.refobjsubid, d.deptype), ''), 'UTF8')), 'hex')
    INTO v_actual_outgoing
    FROM pg_catalog.pg_depend d
    WHERE d.classid = 'pg_catalog.pg_proc'::pg_catalog.regclass AND d.objid = v_fn;
  IF v_actual_outgoing IS DISTINCT FROM v_outgoing_sha256
     OR v_receipt->>'outgoingSha256' IS DISTINCT FROM v_outgoing_sha256
  THEN RAISE EXCEPTION 'POSTONA_B_SCOPE_WITHDRAWAL_DEPENDENCIES_REFUSED'; END IF;

  -- Absence complements the independently attested G5 COMMIT.
  IF EXISTS (
    SELECT FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'private' AND p.proname = 'postona_x_pending_claim_g5_scope_v1'
  ) THEN RAISE EXCEPTION 'POSTONA_B_SCOPE_G3_REQUIRES_G5_ABSENT'; END IF;
END;
$guard$;

DROP FUNCTION private.postona_x_pending_claim_g3_scope_v1(pg_catalog.uuid,pg_catalog.uuid,pg_catalog.xid8) RESTRICT;

ROLLBACK;
