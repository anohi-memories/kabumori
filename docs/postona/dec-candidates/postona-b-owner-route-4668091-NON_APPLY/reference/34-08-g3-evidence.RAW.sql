BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '2s';
DO $hold$ BEGIN
  RAISE EXCEPTION 'POSTONA_X_HANDOFF_FINAL_G3_EVIDENCE_NON_APPLY' USING ERRCODE='42501';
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
CREATE TABLE postona_x_resv.ai_personal_daily_x_new_evidence_v1 (
  run_id uuid PRIMARY KEY,
  intent_id uuid NOT NULL,
  schedule_id uuid NOT NULL UNIQUE,
  budget_slot integer NOT NULL CHECK (budget_slot > 0),
  prelock_proof jsonb NOT NULL CHECK (pg_catalog.jsonb_typeof(prelock_proof)='object'),
  writer_xid xid8 NOT NULL,
  writer_pid integer NOT NULL CHECK (writer_pid > 0),
  writer_login name NOT NULL
);
ALTER TABLE postona_x_resv.ai_personal_daily_x_new_evidence_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE postona_x_resv.ai_personal_daily_x_new_evidence_v1 FROM PUBLIC;

CREATE FUNCTION postona_x_resv.ai_personal_daily_x_evidence_immutable_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $immutable$
BEGIN
  RAISE EXCEPTION 'POSTONA_X_ATOMIC_G3_EVIDENCE_IMMUTABLE' USING ERRCODE='42501';
END $immutable$;
CREATE TRIGGER x_new_evidence_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
  ON postona_x_resv.ai_personal_daily_x_new_evidence_v1
  FOR EACH STATEMENT EXECUTE FUNCTION postona_x_resv.ai_personal_daily_x_evidence_immutable_v1();
ALTER TABLE postona_x_resv.ai_personal_daily_x_new_evidence_v1
  ENABLE ALWAYS TRIGGER x_new_evidence_immutable;

CREATE FUNCTION private.postona_x_new_run_evidence_v1(p_run_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $evidence$
DECLARE
  v_expected_login CONSTANT name := NULL;
  v_previous_owner CONSTANT oid := NULL;
  v_owner oid := (CURRENT_USER::pg_catalog.regrole)::oid;
  v_self oid := pg_catalog.to_regprocedure('private.postona_x_new_run_evidence_v1(uuid)');
  v_xid xid8 := pg_catalog.pg_current_xact_id_if_assigned();
  v_proof jsonb;
BEGIN
  IF v_expected_login IS NULL OR v_previous_owner IS NULL OR v_self IS NULL OR v_xid IS NULL
     OR p_run_id IS NULL OR SESSION_USER IS DISTINCT FROM v_expected_login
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
  SELECT e.prelock_proof INTO STRICT v_proof
  FROM postona_x_resv.ai_personal_daily_x_new_evidence_v1 e
  JOIN postona_x_resv.ai_personal_daily_runs_v1 r ON r.run_id=e.run_id
  WHERE e.run_id=p_run_id AND e.writer_xid=v_xid AND e.writer_pid=pg_catalog.pg_backend_pid()
    AND e.writer_login=SESSION_USER AND r.provider='x' AND r.save_state='claimed'
    AND r.reservation_id IS NULL AND r.budget_slot=e.budget_slot
    AND (r.occurrence_id,r.owner_user_id,r.workspace_id,r.social_account_id,r.platform_user_id,
         r.credential_generation,r.consent_id,r.scheduled_at)
      IS NOT DISTINCT FROM
        ((e.prelock_proof->>'occurrence_id')::uuid,(e.prelock_proof->>'owner_id')::uuid,
         e.prelock_proof->>'workspace_id',e.prelock_proof->>'account_id',e.prelock_proof->>'provider_user_id',
         e.prelock_proof->>'credential_generation',(e.prelock_proof->>'consent_id')::uuid,
         (e.prelock_proof->>'scheduled_at')::timestamptz)
    AND (e.prelock_proof->>'schedule_id')::uuid=e.schedule_id
    AND (e.prelock_proof->>'upper_proof_sha256' ~ '^[0-9a-f]{64}$') IS TRUE
    AND e.prelock_proof->>'provider'='x'
    AND (e.prelock_proof->>'requested_run_id')::uuid=r.run_id
    AND (e.prelock_proof->>'intent_id')::uuid=e.intent_id
    AND (e.prelock_proof->>'writer_xid')::xid8=e.writer_xid
    AND (e.prelock_proof->>'writer_pid')::integer=e.writer_pid
    AND (e.prelock_proof->>'writer_login')::name=e.writer_login;
  RETURN v_proof;
END $evidence$;
CREATE FUNCTION private.postona_x_daily_claim_committed_evidence_v1(p_run uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $xclaim$
DECLARE
  v_expected_login CONSTANT name := NULL;
  v_previous_owner CONSTANT oid := NULL;
  v_owner oid := (CURRENT_USER::pg_catalog.regrole)::oid;
  v_self oid := pg_catalog.to_regprocedure('private.postona_x_daily_claim_committed_evidence_v1(uuid)');
  v_xid xid8 := pg_catalog.pg_current_xact_id_if_assigned();
  v_read_login CONSTANT name := NULL;
  v_rls_coverage CONSTANT text := NULL;
  v_proof jsonb;
BEGIN
  IF v_expected_login IS NULL OR v_previous_owner IS NULL OR v_self IS NULL
     OR p_run IS NULL OR v_read_login IS NULL OR v_expected_login=v_read_login
     OR NOT (SESSION_USER=v_expected_login AND pg_catalog.current_setting('transaction_isolation')='read committed'
                                          AND pg_catalog.current_setting('transaction_read_only')='off'
          OR SESSION_USER=v_read_login AND pg_catalog.current_setting('transaction_isolation')='repeatable read'
                                      AND pg_catalog.current_setting('transaction_read_only')='on')
     OR SESSION_USER=CURRENT_USER OR v_previous_owner=v_owner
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
  IF (v_rls_coverage ~ '^[0-9a-f]{64}$') IS NOT TRUE
     OR pg_catalog.current_setting('row_security') IS DISTINCT FROM 'on'
  THEN RAISE EXCEPTION 'POSTONA_X_FINAL_COMMITTED_RLS_UNBOUND' USING ERRCODE='42501'; END IF;
  SELECT e.prelock_proof || pg_catalog.jsonb_build_object('budget_slot',r.budget_slot)
    INTO STRICT v_proof
  FROM postona_x_resv.ai_personal_daily_x_new_evidence_v1 e
  JOIN postona_x_resv.ai_personal_daily_runs_v1 r ON r.run_id=e.run_id
  WHERE e.run_id=p_run AND r.provider='x' AND r.budget_slot=e.budget_slot
    AND e.prelock_proof->>'provider'='x'
    AND (e.prelock_proof->>'schedule_id')::uuid=e.schedule_id
    AND e.writer_xid=(e.prelock_proof->>'writer_xid')::xid8
    AND e.writer_pid=(e.prelock_proof->>'writer_pid')::integer AND e.writer_login=(e.prelock_proof->>'writer_login')::name
    AND e.intent_id=(e.prelock_proof->>'intent_id')::uuid
    AND pg_catalog.pg_xact_status(e.writer_xid)='committed'
    AND pg_catalog.pg_visible_in_snapshot(e.writer_xid,pg_catalog.pg_current_snapshot()) IS TRUE
    AND (r.run_id,r.occurrence_id,r.owner_user_id,r.workspace_id,r.social_account_id,r.platform_user_id,
         r.credential_generation,r.consent_id,r.scheduled_at)
      = ((e.prelock_proof->>'requested_run_id')::uuid,(e.prelock_proof->>'occurrence_id')::uuid,
         (e.prelock_proof->>'owner_id')::uuid,e.prelock_proof->>'workspace_id',e.prelock_proof->>'account_id',
         e.prelock_proof->>'provider_user_id',e.prelock_proof->>'credential_generation',
         (e.prelock_proof->>'consent_id')::uuid,(e.prelock_proof->>'scheduled_at')::timestamptz);
  RETURN v_proof;
END $xclaim$;
REVOKE ALL ON FUNCTION private.postona_x_new_run_evidence_v1(uuid) FROM PUBLIC;
DO $acl$
BEGIN
  IF EXISTS (
    SELECT FROM pg_catalog.pg_proc p CROSS JOIN LATERAL pg_catalog.aclexplode(
      COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
    WHERE p.oid=pg_catalog.to_regprocedure('private.postona_x_new_run_evidence_v1(uuid)') AND (a.grantor<>p.proowner OR a.grantee<>p.proowner))
     OR EXISTS (
       SELECT FROM pg_catalog.pg_roles r WHERE r.rolcanlogin AND NOT r.rolsuper
        AND pg_catalog.has_function_privilege(r.oid,pg_catalog.to_regprocedure('private.postona_x_new_run_evidence_v1(uuid)'),'EXECUTE'))
     OR EXISTS (
       SELECT FROM pg_catalog.pg_class c CROSS JOIN LATERAL pg_catalog.aclexplode(
         COALESCE(c.relacl,pg_catalog.acldefault('r',c.relowner))) a
       WHERE c.oid=pg_catalog.to_regclass('postona_x_resv.ai_personal_daily_x_new_evidence_v1')
         AND (a.grantor<>c.relowner OR a.grantee<>c.relowner))
     OR EXISTS (SELECT FROM pg_catalog.pg_attribute
                WHERE attrelid=pg_catalog.to_regclass('postona_x_resv.ai_personal_daily_x_new_evidence_v1') AND attacl IS NOT NULL)
  THEN RAISE EXCEPTION 'POSTONA_X_HANDOFF_POST_CREATE_ACL' USING ERRCODE='42501'; END IF;
END $acl$;
REVOKE ALL ON FUNCTION private.postona_x_daily_claim_committed_evidence_v1(uuid) FROM PUBLIC;
DO $acl$
BEGIN
  IF EXISTS (
    SELECT FROM pg_catalog.pg_proc p CROSS JOIN LATERAL pg_catalog.aclexplode(
      COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
    WHERE p.oid=pg_catalog.to_regprocedure('private.postona_x_daily_claim_committed_evidence_v1(uuid)') AND (a.grantor<>p.proowner OR a.grantee<>p.proowner))
     OR EXISTS (
       SELECT FROM pg_catalog.pg_roles r WHERE r.rolcanlogin AND NOT r.rolsuper
        AND pg_catalog.has_function_privilege(r.oid,pg_catalog.to_regprocedure('private.postona_x_daily_claim_committed_evidence_v1(uuid)'),'EXECUTE'))
     OR EXISTS (
       SELECT FROM pg_catalog.pg_class c CROSS JOIN LATERAL pg_catalog.aclexplode(
         COALESCE(c.relacl,pg_catalog.acldefault('r',c.relowner))) a
       WHERE c.oid=pg_catalog.to_regclass('postona_x_resv.ai_personal_daily_x_new_evidence_v1')
         AND (a.grantor<>c.relowner OR a.grantee<>c.relowner))
     OR EXISTS (SELECT FROM pg_catalog.pg_attribute
                WHERE attrelid=pg_catalog.to_regclass('postona_x_resv.ai_personal_daily_x_new_evidence_v1') AND attacl IS NOT NULL)
  THEN RAISE EXCEPTION 'POSTONA_X_HANDOFF_POST_CREATE_ACL' USING ERRCODE='42501'; END IF;
END $acl$;
REVOKE ALL ON FUNCTION postona_x_resv.ai_personal_daily_x_evidence_immutable_v1() FROM PUBLIC;
DO $acl$
BEGIN
  IF EXISTS (
    SELECT FROM pg_catalog.pg_proc p CROSS JOIN LATERAL pg_catalog.aclexplode(
      COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
    WHERE p.oid=pg_catalog.to_regprocedure('postona_x_resv.ai_personal_daily_x_evidence_immutable_v1()') AND (a.grantor<>p.proowner OR a.grantee<>p.proowner))
     OR EXISTS (
       SELECT FROM pg_catalog.pg_roles r WHERE r.rolcanlogin AND NOT r.rolsuper
        AND pg_catalog.has_function_privilege(r.oid,pg_catalog.to_regprocedure('postona_x_resv.ai_personal_daily_x_evidence_immutable_v1()'),'EXECUTE'))
     OR EXISTS (
       SELECT FROM pg_catalog.pg_class c CROSS JOIN LATERAL pg_catalog.aclexplode(
         COALESCE(c.relacl,pg_catalog.acldefault('r',c.relowner))) a
       WHERE c.oid=pg_catalog.to_regclass('postona_x_resv.ai_personal_daily_x_new_evidence_v1')
         AND (a.grantor<>c.relowner OR a.grantee<>c.relowner))
     OR EXISTS (SELECT FROM pg_catalog.pg_attribute
                WHERE attrelid=pg_catalog.to_regclass('postona_x_resv.ai_personal_daily_x_new_evidence_v1') AND attacl IS NOT NULL)
  THEN RAISE EXCEPTION 'POSTONA_X_HANDOFF_POST_CREATE_ACL' USING ERRCODE='42501'; END IF;
END $acl$;
ROLLBACK;
