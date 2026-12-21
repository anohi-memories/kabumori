BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '2s';
DO $hold$ BEGIN
  RAISE EXCEPTION 'POSTONA_X_HANDOFF_FINAL_G5_BIND_READ_NON_APPLY' USING ERRCODE='42501';
END $hold$;
DO $check$
BEGIN
  IF NOT pg_catalog.current_setting('server_version_num')::integer / 10000 = 17
     OR NOT EXISTS (SELECT FROM pg_catalog.pg_roles r WHERE r.rolname=CURRENT_USER
                 AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole))
     OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc p
    WHERE p.oid=pg_catalog.to_regprocedure('private.account_lifecycle_service_state_refusal(uuid,text)') AND p.proowner=(CURRENT_USER::pg_catalog.regrole)::oid
  )
     OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_class c
    WHERE c.oid=pg_catalog.to_regclass('private.postona_ai_generation_provider_links_v1') AND c.relowner=(CURRENT_USER::pg_catalog.regrole)::oid
  )
     OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_class c
    WHERE c.oid=pg_catalog.to_regclass('private.postona_x_claim_g5_witness_v1') AND c.relowner=(CURRENT_USER::pg_catalog.regrole)::oid
  )
  THEN RAISE EXCEPTION 'POSTONA_X_HANDOFF_OWNER_OR_SOURCE_DRIFT' USING ERRCODE='42501'; END IF;
END $check$;
CREATE FUNCTION private.postona_x_bind_generation_receipt_v1(p_run_id uuid,p_receipt_id uuid)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $bind$
DECLARE
  v_claim_login CONSTANT name := NULL;
  v_g3_owner CONSTANT name := NULL;
  v_previous_owner oid := (pg_catalog.to_regrole(v_g3_owner))::oid;
  v_owner oid := (CURRENT_USER::pg_catalog.regrole)::oid;
  v_self oid := pg_catalog.to_regprocedure('private.postona_x_bind_generation_receipt_v1(uuid,uuid)');
  v_xid xid8 := pg_catalog.pg_current_xact_id_if_assigned();
  v_witness_body CONSTANT text := '1e12ef2c567cfa6cf40a27daa7078e0e95dcac26161354686a614f4583b238df';
  v_proof jsonb;
  v_handoff jsonb;
  v_receipt private.postona_ai_mock_capacity_receipt_v1%ROWTYPE;
  v_approval private.postona_ai_approved_settings_v1%ROWTYPE;
  v_close timestamptz;
BEGIN
  IF v_claim_login IS NULL OR v_previous_owner IS NULL OR v_self IS NULL OR v_xid IS NULL
     OR p_run_id IS NULL OR SESSION_USER IS DISTINCT FROM v_claim_login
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
  IF v_claim_login IS NULL OR v_g3_owner IS NULL OR v_witness_body IS NULL
     OR v_g3_owner=CURRENT_USER OR v_claim_login IN (v_g3_owner,CURRENT_USER)
     OR SESSION_USER IS DISTINCT FROM v_claim_login OR v_xid IS NULL
     OR pg_catalog.pg_has_role(v_claim_login,v_g3_owner,'MEMBER')
     OR pg_catalog.pg_has_role(v_claim_login,CURRENT_USER,'MEMBER')
     OR pg_catalog.pg_has_role(v_g3_owner,CURRENT_USER,'MEMBER')
     OR pg_catalog.pg_has_role(CURRENT_USER,v_g3_owner,'MEMBER')
     OR p_run_id IS NULL OR p_receipt_id IS NULL
     OR pg_catalog.current_setting('transaction_isolation') IS DISTINCT FROM 'read committed'
     OR pg_catalog.current_setting('transaction_read_only') IS DISTINCT FROM 'off'
     OR pg_catalog.pg_is_in_recovery()
     OR NOT EXISTS (SELECT FROM pg_catalog.pg_proc p
       WHERE p.oid=pg_catalog.to_regprocedure('private.postona_x_new_run_evidence_v1(uuid)')
         AND p.proowner=pg_catalog.to_regrole(v_g3_owner)::oid AND p.prosecdef
         AND p.provolatile='v' AND p.proconfig=ARRAY['search_path=""']::text[]
         AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex')=v_witness_body)
  THEN RAISE EXCEPTION 'POSTONA_X_ATOMIC_G5_BIND_ACTOR_UNBOUND' USING ERRCODE='42501'; END IF;

  v_proof := private.postona_x_new_run_evidence_v1(p_run_id);
  v_close := (v_proof->>'closes_before')::timestamptz;
  IF v_proof->>'provider' IS DISTINCT FROM 'x' OR v_proof->>'existing_run_id' IS NOT NULL
     OR (v_proof->>'requested_run_id')::uuid IS DISTINCT FROM p_run_id
     OR (v_proof->>'receipt_id')::uuid IS DISTINCT FROM p_receipt_id
     OR (v_proof->>'writer_xid')::xid8 IS DISTINCT FROM v_xid
     OR (v_proof->>'writer_pid')::integer IS DISTINCT FROM pg_catalog.pg_backend_pid()
     OR (v_proof->>'writer_login')::name IS DISTINCT FROM SESSION_USER
     OR pg_catalog.isfinite(v_close) IS NOT TRUE
  THEN RAISE EXCEPTION 'POSTONA_X_ATOMIC_G5_BIND_WITNESS_MISMATCH' USING ERRCODE='42501'; END IF;
  SELECT w.payload INTO STRICT v_handoff FROM private.postona_x_claim_g5_witness_v1 w
   WHERE w.schedule_id=(v_proof->>'schedule_id')::uuid AND w.writer_xid=v_xid
     AND w.writer_pid=pg_catalog.pg_backend_pid() AND w.writer_login=SESSION_USER;
  IF (v_handoff->>'receipt')::uuid IS DISTINCT FROM p_receipt_id
     OR v_handoff->'verifiedG4'->>'stopInstance' IS DISTINCT FROM v_proof->>'stop_instance'
     OR v_handoff->'verifiedG4'->>'source' IS DISTINCT FROM 'x-claim-g4-observation-v1'
     OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to((v_handoff-'verifiedG4')::text,'UTF8')),'hex')
        IS DISTINCT FROM v_proof->>'upper_proof_sha256'
  THEN RAISE EXCEPTION 'POSTONA_X_FINAL_BIND_UPPER_PROOF_REFUSED' USING ERRCODE='42501'; END IF;
  SELECT r.* INTO STRICT v_receipt FROM private.postona_ai_mock_capacity_receipt_v1 r
    WHERE r.receipt_id=p_receipt_id AND r.singleton;
  SELECT a.* INTO STRICT v_approval FROM private.postona_ai_approved_settings_v1 a
    WHERE a.approval_id=(v_proof->>'approval_id')::uuid AND a.provider='x';
  IF v_receipt.fixture_sha256 IS DISTINCT FROM v_proof->>'fixture_sha256'
     OR (v_receipt.generation_run_id,v_receipt.occurrence_id,v_receipt.issuer_xid,v_receipt.owner_id,
      v_receipt.workspace_id,v_receipt.x_anchor_account_id,v_receipt.x_anchor_user_id,v_receipt.credential_generation,
      v_receipt.consent_id,v_receipt.settings_revision,v_receipt.revocation_revision,v_receipt.terms_sha256,
      v_receipt.lifecycle_version,v_receipt.stop_epoch,v_receipt.scheduled_at)
     IS DISTINCT FROM ((v_proof->>'generation_run_id')::uuid,(v_proof->>'generation_occurrence_id')::uuid,
      (v_proof->>'receipt_xid')::xid8,(v_proof->>'owner_id')::uuid,v_proof->>'workspace_id',v_proof->>'account_id',
      v_proof->>'provider_user_id',v_proof->>'credential_generation',(v_proof->>'consent_id')::uuid,
      (v_proof->>'consent_settings_version')::bigint,(v_proof->>'revocation_version')::bigint,
      v_proof->>'terms_sha256',(v_proof->>'lifecycle_version')::bigint,(v_proof->>'stop_epoch')::bigint,
      (v_proof->>'scheduled_at')::timestamptz)
     OR (v_approval.owner_id,v_approval.workspace_id,v_approval.account_id,v_approval.connection_generation,
         v_approval.consent_id,v_approval.consent_terms_sha256)
        IS DISTINCT FROM (v_receipt.owner_id,v_receipt.workspace_id,v_receipt.x_anchor_account_id,
                          v_receipt.credential_generation,v_receipt.consent_id,v_receipt.terms_sha256)
     OR (v_approval.approval_xid,v_approval.consent_revision,v_approval.settings_revision,
         v_approval.settings_sha256,v_approval.content_revision)
        IS DISTINCT FROM ((v_proof->>'approval_xid')::xid8,(v_proof->>'consent_revision')::bigint,
         (v_proof->>'settings_revision')::bigint,v_proof->>'settings_sha256',
         (v_proof->>'content_revision')::timestamptz)
     OR v_close<=v_receipt.scheduled_at
     OR p_run_id IN (v_receipt.receipt_id,v_receipt.generation_run_id,v_receipt.occurrence_id)
  THEN RAISE EXCEPTION 'POSTONA_X_ATOMIC_G5_BIND_PARENT_MISMATCH' USING ERRCODE='42501'; END IF;

  IF pg_catalog.clock_timestamp()>=v_close
  THEN RAISE EXCEPTION 'POSTONA_X_ATOMIC_G5_BIND_DEADLINE' USING ERRCODE='42501'; END IF;
  INSERT INTO private.postona_ai_generation_provider_links_v1
    (provider_run_id,provider,provider_occurrence_id,capacity_receipt_id,approval_id,provider_user_id,issued_xid,closes_before)
    VALUES (p_run_id,'x',(v_proof->>'occurrence_id')::uuid,p_receipt_id,v_approval.approval_id,
            v_receipt.x_anchor_user_id,v_xid,v_close);
END $bind$;
CREATE FUNCTION private.postona_x_claim_write_proof_v1(p_schedule uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $xclaim$
DECLARE
  v_expected_login CONSTANT name := NULL;
  v_previous_owner CONSTANT oid := NULL;
  v_owner oid := (CURRENT_USER::pg_catalog.regrole)::oid;
  v_self oid := pg_catalog.to_regprocedure('private.postona_x_claim_write_proof_v1(uuid)');
  v_xid xid8 := pg_catalog.pg_current_xact_id_if_assigned();
  p jsonb;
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
  SELECT w.payload INTO STRICT p FROM private.postona_x_claim_g5_witness_v1 w
  WHERE w.schedule_id=p_schedule AND w.writer_xid=v_xid
    AND w.writer_pid=pg_catalog.pg_backend_pid() AND w.writer_login=SESSION_USER;
  IF pg_catalog.jsonb_typeof(p->'verifiedG4') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'POSTONA_X_FINAL_G4_PROOF_NOT_SEALED' USING ERRCODE='42501';
  END IF;
  RETURN p;
END $xclaim$;
CREATE FUNCTION private.postona_x_claim_committed_read_v1(p_schedule uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $xclaim$
DECLARE
  v_claim_login CONSTANT name := NULL;
  v_reader_login CONSTANT name := NULL;
  v_b_a_evidence CONSTANT text := NULL;
  v_database_oid CONSTANT oid := NULL;
  v_started_at CONSTANT timestamptz := NULL;
  v_data_dir CONSTANT text := NULL;
  v_socket_dir CONSTANT text := NULL;
  v_issuer oid := (CURRENT_USER::pg_catalog.regrole)::oid;
  v_self oid := (pg_catalog.to_regprocedure('private.postona_x_claim_committed_read_v1(uuid)'))::oid;
  v_reader oid;
  v_independent boolean;
  s private.postona_x_generation_schedule_bindings_v1;
  l private.postona_ai_generation_provider_links_v1;
  e jsonb;
BEGIN
  IF v_claim_login IS NULL OR v_reader_login IS NULL OR v_claim_login=v_reader_login
     OR NOT EXISTS (SELECT FROM pg_catalog.pg_roles r WHERE r.rolname=v_reader_login
                    AND r.rolcanlogin AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole))
     OR p_schedule IS NULL OR (v_b_a_evidence ~ '^[0-9a-f]{64}$') IS NOT TRUE
     OR v_database_oid IS NULL OR v_started_at IS NULL OR v_data_dir IS NULL OR v_socket_dir IS NULL
     OR pg_catalog.current_setting('server_version_num')::integer / 10000 <> 17
     OR pg_catalog.pg_is_in_recovery() OR pg_catalog.inet_server_addr() IS NOT NULL
     OR pg_catalog.current_setting('listen_addresses') <> '' OR pg_catalog.current_setting('port') <> '-1'
     OR pg_catalog.current_setting('unix_socket_directories') IS DISTINCT FROM v_socket_dir
     OR pg_catalog.current_setting('data_directory') IS DISTINCT FROM v_data_dir
     OR pg_catalog.pg_postmaster_start_time() IS DISTINCT FROM v_started_at
     OR (SELECT c.system_identifier FROM pg_catalog.pg_control_system() c) IS DISTINCT FROM REDACTED_A_SYSTEM_ID::bigint
     OR NOT EXISTS (SELECT FROM pg_catalog.pg_database d
                    WHERE d.oid=v_database_oid AND d.datname=pg_catalog.current_database())
  THEN RAISE EXCEPTION 'POSTONA_X_FINAL_READBACK_UNADOPTED' USING ERRCODE='42501'; END IF;
  v_reader := (pg_catalog.to_regrole(v_reader_login))::oid;
  v_independent := SESSION_USER=v_reader_login;
  IF NOT (v_independent AND pg_catalog.current_setting('transaction_isolation')='repeatable read'
                        AND pg_catalog.current_setting('transaction_read_only')='on'
          OR SESSION_USER=v_claim_login AND pg_catalog.current_setting('transaction_isolation')='read committed'
                                        AND pg_catalog.current_setting('transaction_read_only')='off')
     OR pg_catalog.pg_has_role(v_reader,v_issuer,'MEMBER')
     OR pg_catalog.pg_has_role(v_claim_login,v_issuer,'MEMBER')
     OR pg_catalog.pg_has_role(v_claim_login,v_reader,'MEMBER')
     OR pg_catalog.has_function_privilege(v_claim_login,v_self,'EXECUTE')
     OR NOT pg_catalog.has_function_privilege(v_reader,v_self,'EXECUTE')
     OR EXISTS (
       SELECT FROM pg_catalog.pg_proc p CROSS JOIN LATERAL pg_catalog.aclexplode(
         COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
       WHERE p.oid=v_self AND (a.grantor<>v_issuer OR a.grantee NOT IN (v_issuer,v_reader)
         OR (a.grantee=v_reader AND a.is_grantable)))
     OR EXISTS (SELECT FROM pg_catalog.pg_roles r WHERE r.rolcanlogin AND NOT r.rolsuper AND r.oid<>v_reader
                AND pg_catalog.has_function_privilege(r.oid,v_self,'EXECUTE'))
  THEN RAISE EXCEPTION 'POSTONA_X_FINAL_READBACK_ACTOR_REFUSED' USING ERRCODE='42501'; END IF;

  -- This route is an observation, including on missing data. It never tries
  -- the claim, infers a new allocation, or takes any writer lock.
  SELECT b.* INTO s FROM private.postona_x_generation_schedule_bindings_v1 b
   WHERE b.singleton AND b.schedule_binding_id=p_schedule
     AND pg_catalog.pg_xact_status(b.issued_xid)='committed'
     AND pg_catalog.pg_visible_in_snapshot(b.issued_xid,pg_catalog.pg_current_snapshot()) IS TRUE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT pl.* INTO l FROM private.postona_ai_generation_provider_links_v1 pl
   WHERE pl.provider='x' AND pl.capacity_receipt_id=s.receipt_id
     AND pg_catalog.pg_xact_status(pl.issued_xid)='committed'
     AND pg_catalog.pg_visible_in_snapshot(pl.issued_xid,pg_catalog.pg_current_snapshot()) IS TRUE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  e := private.postona_x_daily_claim_committed_evidence_v1(l.provider_run_id);
  IF (e->>'schedule_id',e->>'requested_run_id',e->>'occurrence_id',e->>'receipt_id',e->>'approval_id',
      e->>'writer_xid',e->>'intent_id',e->>'intent_source_sha256',e->>'owner_id',e->>'workspace_id',
      e->>'provider_user_id',e->>'account_id',e->>'credential_generation',e->>'consent_id',
      e->>'consent_revision',e->>'settings_revision',e->>'settings_sha256')
     IS DISTINCT FROM
     (s.schedule_binding_id::text,l.provider_run_id::text,s.slot_id::text,s.receipt_id::text,s.approval_id::text,
      l.issued_xid::text,s.intent_id::text,s.intent_sha256,s.owner_id::text,s.workspace_id,s.provider_user_id,
      s.account_id,s.connection_generation,s.consent_id::text,s.consent_revision::text,s.settings_revision::text,
      s.settings_sha256)
     OR l.provider_occurrence_id IS DISTINCT FROM s.slot_id OR l.approval_id IS DISTINCT FROM s.approval_id
     OR l.provider_user_id IS DISTINCT FROM s.provider_user_id OR l.closes_before IS DISTINCT FROM s.closes_before
     OR (e->>'closes_before')::timestamptz IS DISTINCT FROM s.closes_before
     OR (e->>'scheduled_at')::timestamptz IS DISTINCT FROM s.scheduled_at
     OR (v_independent AND (e->>'writer_pid')::integer=pg_catalog.pg_backend_pid())
  THEN RAISE EXCEPTION 'POSTONA_X_FINAL_COMMITTED_SCOPE_REFUSED' USING ERRCODE='42501'; END IF;
  RETURN pg_catalog.jsonb_build_object('outcome','existing','run',l.provider_run_id,'occurrence',s.slot_id,
    'scheduledAt',e->'scheduled_at','consent',s.consent_id,'settingsVersion',e->'consent_settings_version',
    'revocationVersion',e->'revocation_version','budgetSlot',e->'budget_slot');
END $xclaim$;
REVOKE ALL ON FUNCTION private.postona_x_bind_generation_receipt_v1(uuid,uuid) FROM PUBLIC;
DO $acl$
BEGIN
  IF EXISTS (
    SELECT FROM pg_catalog.pg_proc p CROSS JOIN LATERAL pg_catalog.aclexplode(
      COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
    WHERE p.oid=pg_catalog.to_regprocedure('private.postona_x_bind_generation_receipt_v1(uuid,uuid)') AND (a.grantor<>p.proowner OR a.grantee<>p.proowner))
     OR EXISTS (
       SELECT FROM pg_catalog.pg_roles r WHERE r.rolcanlogin AND NOT r.rolsuper
        AND pg_catalog.has_function_privilege(r.oid,pg_catalog.to_regprocedure('private.postona_x_bind_generation_receipt_v1(uuid,uuid)'),'EXECUTE'))
  THEN RAISE EXCEPTION 'POSTONA_X_HANDOFF_POST_CREATE_ACL' USING ERRCODE='42501'; END IF;
END $acl$;
REVOKE ALL ON FUNCTION private.postona_x_claim_write_proof_v1(uuid) FROM PUBLIC;
DO $acl$
BEGIN
  IF EXISTS (
    SELECT FROM pg_catalog.pg_proc p CROSS JOIN LATERAL pg_catalog.aclexplode(
      COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
    WHERE p.oid=pg_catalog.to_regprocedure('private.postona_x_claim_write_proof_v1(uuid)') AND (a.grantor<>p.proowner OR a.grantee<>p.proowner))
     OR EXISTS (
       SELECT FROM pg_catalog.pg_roles r WHERE r.rolcanlogin AND NOT r.rolsuper
        AND pg_catalog.has_function_privilege(r.oid,pg_catalog.to_regprocedure('private.postona_x_claim_write_proof_v1(uuid)'),'EXECUTE'))
  THEN RAISE EXCEPTION 'POSTONA_X_HANDOFF_POST_CREATE_ACL' USING ERRCODE='42501'; END IF;
END $acl$;
REVOKE ALL ON FUNCTION private.postona_x_claim_committed_read_v1(uuid) FROM PUBLIC;
DO $acl$
BEGIN
  IF EXISTS (
    SELECT FROM pg_catalog.pg_proc p CROSS JOIN LATERAL pg_catalog.aclexplode(
      COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
    WHERE p.oid=pg_catalog.to_regprocedure('private.postona_x_claim_committed_read_v1(uuid)') AND (a.grantor<>p.proowner OR a.grantee<>p.proowner))
     OR EXISTS (
       SELECT FROM pg_catalog.pg_roles r WHERE r.rolcanlogin AND NOT r.rolsuper
        AND pg_catalog.has_function_privilege(r.oid,pg_catalog.to_regprocedure('private.postona_x_claim_committed_read_v1(uuid)'),'EXECUTE'))
  THEN RAISE EXCEPTION 'POSTONA_X_HANDOFF_POST_CREATE_ACL' USING ERRCODE='42501'; END IF;
END $acl$;
ROLLBACK;
