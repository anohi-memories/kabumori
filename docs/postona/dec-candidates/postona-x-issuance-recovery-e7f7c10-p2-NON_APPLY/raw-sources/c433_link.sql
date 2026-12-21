BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout='2s';
DO $hold$ BEGIN
  RAISE EXCEPTION 'POSTONA_G5_PROVIDER_LINK_NON_APPLY' USING ERRCODE='42501';
END $hold$;
DO $owners$ BEGIN
  IF pg_catalog.current_setting('server_version_num')::integer / 10000 <> 17
     OR 3 <> (SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_roles r ON r.oid=c.relowner
       WHERE c.oid IN ('private.postona_ai_mock_capacity_receipt_v1'::pg_catalog.regclass,
                       'private.postona_ai_approved_settings_v1'::pg_catalog.regclass,
                       'private.postona_threads_issued_runs_v1'::pg_catalog.regclass)
         AND r.rolname=CURRENT_USER AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole)
         AND c.relrowsecurity AND NOT c.relforcerowsecurity)
  THEN RAISE EXCEPTION 'POSTONA_G5_PROVIDER_LINK_OWNER_UNPROVEN' USING ERRCODE='42501'; END IF;
END $owners$;
-- Institutional G5 owner only. Neither the scheduler nor the settings reader
-- receives table privileges. The parent and approval already belong to G5.
CREATE TABLE private.postona_ai_generation_provider_links_v1 (
  provider_run_id uuid PRIMARY KEY,
  provider text NOT NULL CHECK (provider IN ('x','threads')),
  provider_occurrence_id uuid NOT NULL CHECK (provider_occurrence_id <> provider_run_id),
  capacity_receipt_id uuid NOT NULL REFERENCES private.postona_ai_mock_capacity_receipt_v1(receipt_id) ON DELETE RESTRICT,
  approval_id uuid NOT NULL,
  provider_user_id text NOT NULL CHECK (provider_user_id <> ''),
  issued_xid xid8 NOT NULL,
  closes_before timestamptz NOT NULL CHECK (pg_catalog.isfinite(closes_before)),
  UNIQUE (capacity_receipt_id,provider),
  UNIQUE (provider,provider_occurrence_id),
  FOREIGN KEY (approval_id,provider)
    REFERENCES private.postona_ai_approved_settings_v1(approval_id,provider) ON DELETE RESTRICT
);
ALTER TABLE private.postona_ai_generation_provider_links_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.postona_ai_generation_provider_links_v1 FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION private.postona_ai_generation_provider_link_immutable_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $immutable$
BEGIN
  RAISE EXCEPTION 'POSTONA_G5_PROVIDER_LINK_IMMUTABLE' USING ERRCODE='42501';
END $immutable$;
CREATE TRIGGER postona_ai_generation_provider_link_immutable
  BEFORE UPDATE OR DELETE OR TRUNCATE ON private.postona_ai_generation_provider_links_v1
  FOR EACH STATEMENT EXECUTE FUNCTION private.postona_ai_generation_provider_link_immutable_v1();
ALTER TABLE private.postona_ai_generation_provider_links_v1
  ENABLE ALWAYS TRIGGER postona_ai_generation_provider_link_immutable;

-- The future G5 observer must read the exact authorized schedule-to-receipt
-- association and the actual staged provider run. ID, same owner and time
-- alone cannot prove that association. The writer sends only a run locator.
CREATE FUNCTION private.postona_ai_provider_link_issue_witness_v1(uuid)
RETURNS TABLE (
  provider_run_id uuid, provider text, occurrence_id uuid, capacity_receipt_id uuid, generation_run_id uuid,
  owner_id uuid, workspace_id text, account_id text, provider_user_id text, approval_id uuid,
  consent_id uuid, connection_generation text, lifecycle_version bigint,
  scheduled_at timestamptz, closes_before timestamptz, writer_xid xid8, writer_pid integer, writer_login name
)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $witness$
BEGIN
  RAISE EXCEPTION 'POSTONA_G5_PROVIDER_CANONICAL_ISSUE_WITNESS_UNADOPTED' USING ERRCODE='42501';
END $witness$;

-- For the adopted provider's issuer, after its G5/Stop/provider checks and its
-- canonical INSERT in the same transaction. This only appends the reference.
CREATE FUNCTION private.postona_ai_bind_generation_provider_run_v1(p_run_id uuid)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $bind$
DECLARE
  v_owner CONSTANT name := NULL;
  v_issuer CONSTANT name := NULL;
  v_witness_sha CONSTANT text := NULL;
  v_isolated_a_actor_adopted CONSTANT boolean := false;
  v_xid xid8 := pg_catalog.pg_current_xact_id_if_assigned();
  w record;
  c private.postona_ai_mock_capacity_receipt_v1%ROWTYPE;
  a private.postona_ai_approved_settings_v1%ROWTYPE;
  t private.postona_threads_issued_runs_v1%ROWTYPE;
BEGIN
  IF v_isolated_a_actor_adopted IS NOT TRUE OR v_owner IS NULL OR v_issuer IS NULL OR v_witness_sha IS NULL
     OR CURRENT_USER IS DISTINCT FROM v_owner OR SESSION_USER IS DISTINCT FROM v_issuer
     OR SESSION_USER=CURRENT_USER OR pg_catalog.pg_has_role(v_issuer,v_owner,'MEMBER')
     OR pg_catalog.pg_is_in_recovery() OR pg_catalog.current_setting('transaction_isolation') <> 'read committed'
     OR pg_catalog.current_setting('transaction_read_only') <> 'off'
     OR p_run_id IS NULL OR v_xid IS NULL
     OR NOT EXISTS (SELECT FROM pg_catalog.pg_proc p
       WHERE p.oid='private.postona_ai_provider_link_issue_witness_v1(uuid)'::pg_catalog.regprocedure
         AND p.proowner=(CURRENT_USER::pg_catalog.regrole)::oid AND NOT p.prosecdef
         AND p.provolatile='v' AND p.proconfig=ARRAY['search_path=""']::text[]
         AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex')=v_witness_sha)
  THEN RAISE EXCEPTION 'POSTONA_G5_PROVIDER_LINK_ISSUER_UNADOPTED' USING ERRCODE='42501'; END IF;

  SELECT q.* INTO STRICT w FROM private.postona_ai_provider_link_issue_witness_v1(p_run_id) q;
  IF w.provider_run_id IS DISTINCT FROM p_run_id
     OR w.provider IS NULL OR w.provider NOT IN ('x','threads')
     OR w.writer_xid IS DISTINCT FROM v_xid OR w.writer_pid IS DISTINCT FROM pg_catalog.pg_backend_pid()
     OR w.writer_login IS DISTINCT FROM SESSION_USER
     OR w.occurrence_id IS NULL OR w.occurrence_id=p_run_id OR NULLIF(w.provider_user_id,'') IS NULL
     OR pg_catalog.isfinite(w.scheduled_at) IS NOT TRUE OR pg_catalog.isfinite(w.closes_before) IS NOT TRUE
     OR w.closes_before <= w.scheduled_at
  THEN RAISE EXCEPTION 'POSTONA_G5_PROVIDER_LINK_ISSUE_WITNESS_MISMATCH' USING ERRCODE='42501'; END IF;

  SELECT q.* INTO STRICT c FROM private.postona_ai_mock_capacity_receipt_v1 q
    WHERE q.receipt_id=w.capacity_receipt_id AND q.generation_run_id=w.generation_run_id;
  SELECT q.* INTO STRICT a FROM private.postona_ai_approved_settings_v1 q
    WHERE q.approval_id=w.approval_id AND q.provider=w.provider;

  IF (c.owner_id,c.workspace_id,c.lifecycle_version,c.scheduled_at)
     IS DISTINCT FROM (w.owner_id,w.workspace_id,w.lifecycle_version,w.scheduled_at)
     OR (a.owner_id,a.workspace_id,a.account_id,a.connection_generation,a.consent_id)
        IS DISTINCT FROM (w.owner_id,w.workspace_id,w.account_id,w.connection_generation,w.consent_id)
     OR p_run_id IN (c.receipt_id,c.generation_run_id,c.occurrence_id)
     OR c.issuer_xid=v_xid OR pg_catalog.pg_xact_status(c.issuer_xid) IS DISTINCT FROM 'committed'
     OR pg_catalog.pg_visible_in_snapshot(c.issuer_xid,pg_catalog.pg_current_snapshot()) IS NOT TRUE
     OR pg_catalog.pg_xact_status(a.approval_xid) IS DISTINCT FROM 'committed'
     OR pg_catalog.pg_visible_in_snapshot(a.approval_xid,pg_catalog.pg_current_snapshot()) IS NOT TRUE
  THEN RAISE EXCEPTION 'POSTONA_G5_PROVIDER_LINK_PARENT_OR_APPROVAL_MISMATCH' USING ERRCODE='42501'; END IF;

  IF w.provider='threads' THEN
    SELECT q.* INTO STRICT t FROM private.postona_threads_issued_run_v1(p_run_id) q;
    IF (t.occurrence_id,t.scheduled_at,t.owner_id,t.workspace_id,t.account_id,
        t.threads_user_id,t.lifecycle_version,t.issued_xid,t.issued_pid,t.issued_login)
       IS DISTINCT FROM (w.occurrence_id,c.scheduled_at,c.owner_id,c.workspace_id,a.account_id,
                         w.provider_user_id,c.lifecycle_version,v_xid,pg_catalog.pg_backend_pid(),SESSION_USER)
       OR (t.approval_id,t.approval_xid,t.connection_generation,t.consent_id,t.consent_revision,
           t.settings_revision,t.content_revision,t.settings_sha256,t.consent_terms_sha256)
          IS DISTINCT FROM (a.approval_id,a.approval_xid,a.connection_generation,a.consent_id,a.consent_revision,
                           a.settings_revision,a.content_revision,a.settings_sha256,a.consent_terms_sha256)
    THEN RAISE EXCEPTION 'POSTONA_G5_PROVIDER_LINK_THREADS_SOURCE_MISMATCH' USING ERRCODE='42501'; END IF;
  ELSIF (c.x_anchor_account_id,c.x_anchor_user_id,c.credential_generation,c.consent_id,
         c.settings_revision,c.terms_sha256)
        IS DISTINCT FROM (a.account_id,w.provider_user_id,a.connection_generation,a.consent_id,
                          a.settings_revision,a.consent_terms_sha256)
  THEN RAISE EXCEPTION 'POSTONA_G5_PROVIDER_LINK_X_SCOPE_MISMATCH' USING ERRCODE='42501'; END IF;

  -- No overwrite or retry promotion. A uniqueness conflict aborts issuance.
  INSERT INTO private.postona_ai_generation_provider_links_v1
    (provider_run_id,provider,provider_occurrence_id,capacity_receipt_id,approval_id,provider_user_id,issued_xid,closes_before)
  VALUES (p_run_id,w.provider,w.occurrence_id,c.receipt_id,a.approval_id,w.provider_user_id,v_xid,w.closes_before);
END $bind$;

REVOKE ALL ON FUNCTION private.postona_ai_generation_provider_link_immutable_v1(),
  private.postona_ai_provider_link_issue_witness_v1(uuid),
  private.postona_ai_bind_generation_provider_run_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;
DO $replace$
DECLARE prior pg_catalog.pg_proc; observed pg_catalog.pg_proc;
BEGIN
  SELECT * INTO STRICT prior FROM pg_catalog.pg_proc WHERE oid='private.postona_ai_quality_issued_source_v1(uuid)'::pg_catalog.regprocedure;
  IF prior.proowner IS DISTINCT FROM (CURRENT_USER::pg_catalog.regrole)::oid
     OR prior.prosecdef OR prior.provolatile<>'v' OR prior.proconfig IS DISTINCT FROM ARRAY['search_path=""']::text[]
     OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(prior.prosrc,'UTF8')),'hex')
        IS DISTINCT FROM 'dc1eeec88be65a269a4aa5d4e5121ad2eaab080950d7ad426d8c35537c812992'
  THEN RAISE EXCEPTION 'POSTONA_G5_PROVIDER_LINK_PREDECESSOR_DRIFT' USING ERRCODE='42501'; END IF;
  EXECUTE $definition$CREATE OR REPLACE FUNCTION private.postona_ai_quality_issued_source_v1(uuid)
RETURNS TABLE (provider_run_id uuid, provider_occurrence_id uuid, generation_run_id uuid,
  capacity_receipt_id uuid, generation_occurrence_id uuid, provider text, owner_id uuid,
  workspace_id text, account_id text, provider_user_id text, lifecycle_version bigint,
  approval private.postona_ai_approved_settings_v1, issued_xid xid8,
  scheduled_at timestamptz, closes_before timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = '' AS $issued$
BEGIN
  -- p_run is a selector into the G5-owned canonical link, never proof.
  -- The enclosing 0650578 context still checks the locked current scope.
  RETURN QUERY
  SELECT l.provider_run_id,l.provider_occurrence_id,c.generation_run_id,
    c.receipt_id,c.occurrence_id,l.provider,c.owner_id,c.workspace_id,a.account_id,
    l.provider_user_id,c.lifecycle_version,a,l.issued_xid,c.scheduled_at,l.closes_before
  FROM private.postona_ai_generation_provider_links_v1 l
  JOIN private.postona_ai_mock_capacity_receipt_v1 c ON c.receipt_id=l.capacity_receipt_id
  JOIN private.postona_ai_approved_settings_v1 a ON (a.approval_id,a.provider)=(l.approval_id,l.provider)
  WHERE l.provider_run_id=$1 AND (a.owner_id,a.workspace_id)=(c.owner_id,c.workspace_id)
    AND l.issued_xid<>c.issuer_xid
    AND pg_catalog.pg_xact_status(c.issuer_xid)='committed'
    AND pg_catalog.pg_visible_in_snapshot(c.issuer_xid,pg_catalog.pg_current_snapshot()) IS TRUE
    AND pg_catalog.pg_xact_status(l.issued_xid)='committed'
    AND pg_catalog.pg_visible_in_snapshot(l.issued_xid,pg_catalog.pg_current_snapshot()) IS TRUE
    AND pg_catalog.pg_xact_status(a.approval_xid)='committed'
    AND pg_catalog.pg_visible_in_snapshot(a.approval_xid,pg_catalog.pg_current_snapshot()) IS TRUE;
END
$issued$;$definition$;
  SELECT * INTO STRICT observed FROM pg_catalog.pg_proc WHERE oid=prior.oid;
  IF (observed.proowner,observed.proacl,observed.proargtypes,observed.proargmodes,observed.proargnames,
      observed.proallargtypes,observed.prorettype,observed.proretset,observed.proconfig,observed.prosecdef,
      observed.provolatile,observed.prolang)
     IS DISTINCT FROM
     (prior.proowner,prior.proacl,prior.proargtypes,prior.proargmodes,prior.proargnames,
      prior.proallargtypes,prior.prorettype,prior.proretset,prior.proconfig,prior.prosecdef,
      prior.provolatile,prior.prolang)
     OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(observed.prosrc,'UTF8')),'hex')
        IS DISTINCT FROM '2410c65a83079489fcca267a74a504cc4dcf7d146dd7f2ea87749afb5ea86e8f'
  THEN RAISE EXCEPTION 'POSTONA_G5_PROVIDER_LINK_REPLACEMENT_DRIFT' USING ERRCODE='42501'; END IF;
END $replace$;
DO $acl$ BEGIN
  IF EXISTS (
    SELECT FROM pg_catalog.pg_proc p CROSS JOIN LATERAL
      pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
    WHERE p.oid IN ('private.postona_ai_quality_issued_source_v1(uuid)'::pg_catalog.regprocedure,
      'private.postona_ai_bind_generation_provider_run_v1(uuid)'::pg_catalog.regprocedure,
      'private.postona_ai_provider_link_issue_witness_v1(uuid)'::pg_catalog.regprocedure,
      'private.postona_ai_generation_provider_link_immutable_v1()'::pg_catalog.regprocedure)
      AND (p.proowner<>(CURRENT_USER::pg_catalog.regrole)::oid OR a.grantee<>p.proowner OR a.grantor<>p.proowner)
  ) OR EXISTS (
    SELECT FROM pg_catalog.pg_class c CROSS JOIN LATERAL
      pg_catalog.aclexplode(COALESCE(c.relacl,pg_catalog.acldefault('r',c.relowner))) a
    WHERE c.oid='private.postona_ai_generation_provider_links_v1'::pg_catalog.regclass
      AND (c.relowner<>(CURRENT_USER::pg_catalog.regrole)::oid OR a.grantee<>c.relowner OR a.grantor<>c.relowner)
  ) THEN RAISE EXCEPTION 'POSTONA_G5_PROVIDER_LINK_ACL_DRIFT' USING ERRCODE='42501'; END IF;
END $acl$;
ROLLBACK;
