-- G5 owner. One isolated-A experiment, with the fixed owner-controlled X fixture.
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '2s';
DO $hold$ BEGIN RAISE EXCEPTION 'POSTONA_G5_MOCK_CAPACITY_NON_APPLY' USING ERRCODE = '42501'; END $hold$;

DO $install$
BEGIN
  IF pg_catalog.current_setting('server_version_num')::integer / 10000 <> 17
     OR NOT EXISTS (
       SELECT FROM pg_catalog.pg_roles r
       JOIN pg_catalog.pg_proc p ON p.proowner = r.oid
       JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
       WHERE r.rolname = CURRENT_USER AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole)
         AND pg_catalog.has_schema_privilege(r.oid,n.oid,'CREATE')
         AND p.oid = pg_catalog.to_regprocedure('private.account_lifecycle_service_state_refusal(uuid,text)')
         AND p.prosecdef AND p.provolatile = 'v'
     )
  THEN RAISE EXCEPTION 'POSTONA_G5_MOCK_CAPACITY_OWNER_UNADOPTED' USING ERRCODE = '42501'; END IF;
END;
$install$;

-- The singleton is this scenario's generation receipt, with no daily or
-- weekly reset. One row both consumes the synthetic unit and issues its ID.
CREATE TABLE private.postona_ai_mock_capacity_receipt_v1 (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  fixture_sha256 text NOT NULL CHECK (fixture_sha256 ~ '^[0-9a-f]{64}$'),
  owner_id uuid NOT NULL,
  workspace_id text NOT NULL,
  x_anchor_account_id text NOT NULL CHECK (x_anchor_account_id <> ''),
  x_anchor_user_id text NOT NULL CHECK (x_anchor_user_id <> ''),
  credential_generation text NOT NULL CHECK (credential_generation ~ '^[0-9a-f]{64}$'),
  occurrence_id uuid NOT NULL UNIQUE,
  scheduled_at timestamptz NOT NULL CHECK (pg_catalog.isfinite(scheduled_at)),
  first_intent_id uuid NOT NULL,
  lifecycle_version bigint NOT NULL CHECK (lifecycle_version > 0),
  consent_id uuid NOT NULL,
  settings_revision bigint NOT NULL CHECK (settings_revision = 1),
  revocation_revision bigint NOT NULL CHECK (revocation_revision >= 0),
  stop_epoch bigint NOT NULL CHECK (stop_epoch >= 0),
  terms_sha256 text NOT NULL CHECK (terms_sha256 ~ '^[0-9a-f]{64}$'),
  receipt_id uuid NOT NULL UNIQUE,
  generation_run_id uuid NOT NULL UNIQUE,
  issuer_xid xid8 NOT NULL,
  CHECK (generation_run_id <> receipt_id AND generation_run_id <> occurrence_id
         AND generation_run_id <> first_intent_id)
);
ALTER TABLE private.postona_ai_mock_capacity_receipt_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.postona_ai_mock_capacity_receipt_v1 FROM PUBLIC;
CREATE FUNCTION private.postona_ai_mock_capacity_immutable_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $immutable$
BEGIN
  RAISE EXCEPTION 'POSTONA_G5_MOCK_CAPACITY_RECEIPT_IMMUTABLE' USING ERRCODE = '42501';
END;
$immutable$;
CREATE TRIGGER mock_generation_receipt_immutable
  BEFORE UPDATE OR DELETE OR TRUNCATE ON private.postona_ai_mock_capacity_receipt_v1
  FOR EACH STATEMENT EXECUTE FUNCTION private.postona_ai_mock_capacity_immutable_v1();
ALTER TABLE private.postona_ai_mock_capacity_receipt_v1 ENABLE ALWAYS TRIGGER mock_generation_receipt_immutable;
REVOKE ALL ON FUNCTION private.postona_ai_mock_capacity_immutable_v1() FROM PUBLIC;

-- An owner-controlled scheduling witness, issued before the uncertainty
-- window. It seals first delivery for the fixture, across all request IDs
-- and occurrences, even if no receipt is visible after ACK loss. This read
-- must not acquire locks that invert the G5 prefix. The source is unadopted.
CREATE FUNCTION private.postona_ai_mock_capacity_first_delivery_v1(p_intent_id uuid)
RETURNS TABLE (fixture_sha256 text, occurrence_id uuid, writer_pid integer, writer_xid xid8, first_delivery boolean)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = '' AS $delivery$
BEGIN
  RAISE EXCEPTION 'POSTONA_G5_MOCK_CAPACITY_FIRST_DELIVERY_UNADOPTED' USING ERRCODE = '42501';
END;
$delivery$;
REVOKE ALL ON FUNCTION private.postona_ai_mock_capacity_first_delivery_v1(uuid) FROM PUBLIC;

CREATE FUNCTION private.postona_ai_mock_capacity_claim_v1(p_intent_id uuid)
RETURNS TABLE (outcome text, receipt_id uuid, generation_run_id uuid, occurrence_id uuid, issuer_xid xid8)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $claim$
DECLARE
  v_owner CONSTANT name := NULL; -- Required lifecycle owner/validated dependency ownership.
  v_login CONSTANT name := NULL; -- Distinct, adopted isolated-A service actor.
  v_a_database_oid CONSTANT oid := NULL;
  v_a_started_at CONSTANT timestamptz := NULL;
  v_fixture_hash text;
  v_xid xid8;
  v_request record;
  v_delivery record;
  v_live record;
  v_fixture private.postona_ai_pg17_a09_fixture%ROWTYPE;
  v_account public.common_accounts%ROWTYPE;
  v_state private.postona_ai_durable_state_v1%ROWTYPE;
  v_consent private.postona_ai_durable_consents_v1%ROWTYPE;
  v_receipt private.postona_ai_mock_capacity_receipt_v1%ROWTYPE;
  v_day date;
  v_week date;
  v_band jsonb;
  v_now timestamptz;
BEGIN
  IF p_intent_id IS NULL OR v_owner IS NULL OR v_login IS NULL OR v_owner = v_login
     OR CURRENT_USER IS DISTINCT FROM v_owner OR SESSION_USER IS DISTINCT FROM v_login
     OR v_a_database_oid IS NULL OR v_a_started_at IS NULL
     OR (SELECT d.oid FROM pg_catalog.pg_database d WHERE d.datname = pg_catalog.current_database())
          IS DISTINCT FROM v_a_database_oid
     OR pg_catalog.pg_postmaster_start_time() IS DISTINCT FROM v_a_started_at
     OR (SELECT c.system_identifier FROM pg_catalog.pg_control_system() c)
          IS DISTINCT FROM 7715567018853104910::bigint
     OR pg_catalog.current_setting('port') <> '56471'
     OR pg_catalog.current_setting('unix_socket_directories') <> '/private/tmp/postona-pg17-native.GWd7BltG/A/socket'
     OR pg_catalog.current_setting('data_directory') <> '/private/tmp/postona-pg17-native.GWd7BltG/A/data'
     OR pg_catalog.inet_server_addr() IS NOT NULL OR pg_catalog.pg_is_in_recovery()
     OR pg_catalog.current_setting('transaction_isolation') <> 'read committed'
     OR pg_catalog.current_setting('transaction_read_only') <> 'off'
     OR pg_catalog.pg_has_role(v_login,v_owner,'MEMBER')
  THEN RAISE EXCEPTION 'POSTONA_G5_MOCK_CAPACITY_RUNTIME_UNADOPTED' USING ERRCODE = '42501'; END IF;

  -- Inspect the adopted A observer bodies, rather than assuming the v5
  -- name denotes the fixed A lock sequence. The adoption pin for the other
  -- scheduler, actor and authority dependencies remains separate.
  IF EXISTS (
    SELECT FROM (VALUES
       ('private.postona_ai_daily_consent_observe_v5(uuid)', 'e88a55c70fa3aa49c24ccf55aa534f90298b0f53e979bc4ba279cb0325f80c0a'),
       ('private.postona_ai_pg17_a09_observe_live(uuid)', '003f7ec69c066c513cc2d18f29144648838bc27fe987cf9fd98b4396e0c9fc88'),
       ('private.postona_ai_pg17_a09_locked(uuid,text,text)', 'a2cda75ff4b32494f226e0dc379d635a0708beac5ebea0375a694edbb9c321ca')
    ) AS pin(signature, body_sha256)
    LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(pin.signature)
    WHERE p.proowner IS DISTINCT FROM pg_catalog.to_regrole(v_owner)::oid
       OR p.prosecdef IS DISTINCT FROM false OR p.provolatile IS DISTINCT FROM 'v'
       OR p.proconfig IS DISTINCT FROM ARRAY['search_path=""']::text[]
       OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex')
            IS DISTINCT FROM pin.body_sha256
  ) THEN RAISE EXCEPTION 'POSTONA_G5_MOCK_CAPACITY_A_OBSERVER_DRIFT' USING ERRCODE = '42501'; END IF;

  v_fixture_hash := private.postona_ai_pg17_a09_runtime();
  SELECT s.* INTO STRICT v_request FROM private.postona_ai_personal_daily_claim_source_v1(p_intent_id) s;
  v_xid := pg_catalog.pg_current_xact_id_if_assigned();
  IF v_fixture_hash IS NULL OR v_fixture_hash !~ '^[0-9a-f]{64}$'
     OR v_request.owner_id IS NULL OR v_request.occurrence_id IS NULL OR v_request.consent_id IS NULL
     OR v_request.requested_run_id IS NULL OR v_request.requested_run_id = v_request.occurrence_id
     OR v_request.scheduled_at IS NULL OR NOT pg_catalog.isfinite(v_request.scheduled_at)
     OR pg_catalog.date_trunc('milliseconds',v_request.scheduled_at) <> v_request.scheduled_at
     OR v_xid IS NULL OR v_request.writer_xid IS DISTINCT FROM v_xid
     OR v_request.writer_pid IS DISTINCT FROM pg_catalog.pg_backend_pid()
  THEN RAISE EXCEPTION 'POSTONA_G5_MOCK_CAPACITY_REQUEST_REFUSED' USING ERRCODE = '42501'; END IF;

  -- Fixed G5 service fence locks login, account and entitlement in order,
  -- rejects open deletion, and leaves those locks held on success.
  IF private.account_lifecycle_service_state_refusal(v_request.owner_id,'x_autopost') IS NOT NULL
  THEN RAISE EXCEPTION 'POSTONA_G5_MOCK_CAPACITY_ENTITLEMENT_REFUSED' USING ERRCODE = '42501'; END IF;
  SELECT a.* INTO STRICT v_account FROM public.common_accounts a WHERE a.user_id = v_request.owner_id;
  IF v_account.status IS DISTINCT FROM 'active'
     OR v_account.lifecycle_version IS DISTINCT FROM v_request.lifecycle_version
  THEN RAISE EXCEPTION 'POSTONA_G5_MOCK_CAPACITY_LIFECYCLE_REFUSED' USING ERRCODE = '42501'; END IF;

  -- Requires the fixed *A variant* of the observer. It locks the same Common
  -- Stop controls, the G4 connection and the owner fixture before this read.
  SELECT o.* INTO STRICT v_live FROM private.postona_ai_daily_consent_observe_v5(v_request.owner_id) o;
  IF ROW(v_live.workspace_id,v_live.social_account_id,v_live.x_user_id,v_live.credential_generation,
         v_live.lifecycle_version,v_live.settings_version,v_live.revocation_version)
     IS DISTINCT FROM
     ROW(v_request.workspace_id,v_request.account_id,v_request.platform_user_id,v_request.credential_generation,
         v_account.lifecycle_version,v_request.settings_version,v_request.revocation_version)
  THEN RAISE EXCEPTION 'POSTONA_G5_MOCK_CAPACITY_SCOPE_REFUSED' USING ERRCODE = '42501'; END IF;
  v_fixture := private.postona_ai_pg17_a09_locked(v_request.owner_id,v_live.workspace_id,v_live.social_account_id);
  IF v_fixture.fixture_kind IS DISTINCT FROM 'synthetic_980_x_plain' OR v_fixture.enabled IS DISTINCT FROM true
     OR v_fixture.settings_revision IS DISTINCT FROM 1::bigint OR v_live.settings_version IS DISTINCT FROM v_fixture.settings_revision
     OR v_fixture.x_user_id IS DISTINCT FROM v_live.x_user_id
     OR private.postona_ai_pg17_a09_fingerprint(v_fixture) IS DISTINCT FROM v_fixture_hash
  THEN RAISE EXCEPTION 'POSTONA_G5_MOCK_CAPACITY_FIXTURE_REFUSED' USING ERRCODE = '42501'; END IF;

  SELECT s.* INTO STRICT v_state FROM private.postona_ai_durable_state_v1 s
  WHERE s.owner_user_id = v_request.owner_id AND s.workspace_id = v_live.workspace_id
    AND s.social_account_id = v_live.social_account_id AND s.ai_enabled IS TRUE
    AND s.active_durable_consent_id = v_request.consent_id
    AND s.state_row_generation = v_live.state_row_generation AND s.revocation_version = v_live.revocation_version
    AND s.ai_settings_revision = v_fixture.settings_revision AND s.ai_settings = v_fixture.settings
  FOR UPDATE OF s;
  SELECT d.* INTO STRICT v_consent FROM private.postona_ai_durable_consents_v1 d
  WHERE d.consent_id = v_state.active_durable_consent_id AND d.owner_user_id = v_state.owner_user_id
    AND d.workspace_id = v_state.workspace_id AND d.social_account_id = v_state.social_account_id
    AND d.x_user_id = v_live.x_user_id AND d.credential_generation = v_live.credential_generation
    AND d.settings_version = v_live.settings_version AND d.source_revocation_version = v_live.source_revocation_version
    AND d.revocation_version = v_state.revocation_version AND d.lifecycle_version = v_account.lifecycle_version
    AND d.stop_epoch = v_live.stop_epoch AND d.effective_stop_generation = v_live.effective_stop_generation
    AND d.settings_generation = v_live.settings_generation AND d.state_row_generation = v_state.state_row_generation
    AND d.content_revision = v_live.content_revision AND d.terms_sha256 = v_live.terms_sha256
    AND d.terms = v_live.terms AND d.terms->>0 = 'postona-ai-durable-consent-v5'
    AND d.terms->16 = pg_catalog.to_jsonb(v_state.ai_settings_revision)
    AND d.terms->17 = v_state.ai_settings AND d.terms->19 = v_fixture.publish_band
  FOR SHARE OF d;

  -- Fresh statement after the G5/account lock. Same logical occurrence
  -- returns the same durable IDs, even with a different opaque delivery ID.
  SELECT r.* INTO v_receipt FROM private.postona_ai_mock_capacity_receipt_v1 r WHERE r.singleton FOR UPDATE OF r;
  IF FOUND THEN
    IF ROW(v_receipt.fixture_sha256,v_receipt.owner_id,v_receipt.workspace_id,v_receipt.x_anchor_account_id,
           v_receipt.x_anchor_user_id,v_receipt.credential_generation,v_receipt.occurrence_id,v_receipt.scheduled_at,
           v_receipt.lifecycle_version,v_receipt.consent_id,v_receipt.settings_revision,v_receipt.revocation_revision,
           v_receipt.stop_epoch,v_receipt.terms_sha256)
       IS DISTINCT FROM
       ROW(v_fixture_hash,v_request.owner_id,v_live.workspace_id,v_live.social_account_id,v_live.x_user_id,
           v_live.credential_generation,v_request.occurrence_id,v_request.scheduled_at,v_account.lifecycle_version,
           v_consent.consent_id,v_consent.settings_version,v_consent.revocation_version,v_consent.stop_epoch,v_consent.terms_sha256)
    THEN RAISE EXCEPTION 'POSTONA_G5_MOCK_CAPACITY_OCCUPIED_OR_CHANGED' USING ERRCODE = '42501'; END IF;
    RETURN QUERY SELECT 'existing'::text,v_receipt.receipt_id,v_receipt.generation_run_id,v_receipt.occurrence_id,v_receipt.issuer_xid;
    RETURN;
  END IF;

  SELECT d.* INTO STRICT v_delivery FROM private.postona_ai_mock_capacity_first_delivery_v1(p_intent_id) d;
  IF v_delivery.first_delivery IS DISTINCT FROM true
     OR v_delivery.fixture_sha256 IS DISTINCT FROM v_fixture_hash
     OR v_delivery.occurrence_id IS DISTINCT FROM v_request.occurrence_id
     OR v_delivery.writer_pid IS DISTINCT FROM pg_catalog.pg_backend_pid()
     OR v_delivery.writer_xid IS DISTINCT FROM v_xid
  THEN RAISE EXCEPTION 'POSTONA_G5_MOCK_CAPACITY_FIRST_DELIVERY_REFUSED' USING ERRCODE = '42501'; END IF;

  v_day := (v_request.scheduled_at AT TIME ZONE 'Asia/Tokyo')::date;
  v_week := v_day - (EXTRACT(ISODOW FROM v_day)::integer - 1);
  v_band := private.postona_ai_daily_consent_band_v5(v_consent.terms,v_week);
  v_now := pg_catalog.clock_timestamp();
  IF v_request.scheduled_at < v_consent.approved_at OR v_now < v_request.scheduled_at
     OR (v_now AT TIME ZONE 'Asia/Tokyo')::date IS DISTINCT FROM v_day
     OR postona_x_resv.in_band(v_request.scheduled_at,v_band) IS NOT TRUE
     OR postona_x_resv.in_band(v_now,v_band) IS NOT TRUE
  THEN RAISE EXCEPTION 'POSTONA_G5_MOCK_CAPACITY_TIME_REFUSED' USING ERRCODE = '42501'; END IF;

  INSERT INTO private.postona_ai_mock_capacity_receipt_v1 AS r (
    fixture_sha256,owner_id,workspace_id,x_anchor_account_id,x_anchor_user_id,credential_generation,
    occurrence_id,scheduled_at,first_intent_id,lifecycle_version,consent_id,settings_revision,revocation_revision,
    stop_epoch,terms_sha256,receipt_id,generation_run_id,issuer_xid
  ) VALUES (
    v_fixture_hash,v_request.owner_id,v_live.workspace_id,v_live.social_account_id,v_live.x_user_id,v_live.credential_generation,
    v_request.occurrence_id,v_request.scheduled_at,p_intent_id,v_account.lifecycle_version,v_consent.consent_id,
    v_consent.settings_version,v_consent.revocation_version,v_consent.stop_epoch,v_consent.terms_sha256,
    pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),v_xid
  ) RETURNING r.* INTO STRICT v_receipt;
  IF v_receipt.generation_run_id = v_request.requested_run_id
  THEN RAISE EXCEPTION 'POSTONA_G5_MOCK_CAPACITY_ID_COLLISION' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT 'inserted_pending_commit'::text,v_receipt.receipt_id,v_receipt.generation_run_id,
    v_receipt.occurrence_id,v_receipt.issuer_xid;
END;
$claim$;
REVOKE ALL ON FUNCTION private.postona_ai_mock_capacity_claim_v1(uuid) FROM PUBLIC;

DO $acl$
BEGIN
  IF EXISTS (
    SELECT FROM pg_catalog.pg_proc p
    CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
    WHERE p.oid IN (
      'private.postona_ai_mock_capacity_claim_v1(uuid)'::pg_catalog.regprocedure,
      'private.postona_ai_mock_capacity_first_delivery_v1(uuid)'::pg_catalog.regprocedure,
      'private.postona_ai_mock_capacity_immutable_v1()'::pg_catalog.regprocedure)
      AND (a.grantee IS DISTINCT FROM p.proowner OR a.grantor IS DISTINCT FROM p.proowner)
  ) OR EXISTS (
    SELECT FROM pg_catalog.pg_class c
    CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(c.relacl,pg_catalog.acldefault('r',c.relowner))) a
    WHERE c.oid = 'private.postona_ai_mock_capacity_receipt_v1'::pg_catalog.regclass
      AND (a.grantee IS DISTINCT FROM c.relowner OR a.grantor IS DISTINCT FROM c.relowner)
  )
  THEN RAISE EXCEPTION 'POSTONA_G5_MOCK_CAPACITY_ACL_DRIFT' USING ERRCODE = '42501'; END IF;
END;
$acl$;
ROLLBACK;
