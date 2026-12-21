BEGIN;
DO $hold$ BEGIN
  RAISE EXCEPTION 'POSTONA_A09_X_LATE_G3_NON_APPLY' USING ERRCODE = '42501';
END $hold$;

-- G3 owner. Only a verified, immutable original-pair receipt may be appended.
-- A conflict is retained independently of any already accepted receipt.
CREATE TABLE postona_x_resv.a09_x_late_result_journal_v1 (
  attempt_id uuid NOT NULL,
  permit_id uuid NOT NULL,
  reservation_id uuid NOT NULL,
  start_xid xid8 NOT NULL,
  owner_id uuid NOT NULL,
  workspace_id text NOT NULL,
  account_id text NOT NULL,
  x_user_id text NOT NULL CHECK (x_user_id ~ '^[1-9][0-9]{0,29}$'),
  run_id uuid NOT NULL,
  occurrence_id uuid NOT NULL,
  consent_id uuid NOT NULL,
  credential_generation text NOT NULL,
  stop_instance_id uuid NOT NULL,
  start_epoch bigint NOT NULL,
  save_xid xid8 NOT NULL,
  save_lifecycle_version bigint NOT NULL,
  content_sha256 text NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  intent_sha256 text NOT NULL CHECK (intent_sha256 ~ '^[0-9a-f]{64}$'),
  started_at_us bigint NOT NULL CHECK (started_at_us > 0),
  closes_before_us bigint NOT NULL,
  evidence_id uuid NOT NULL,
  capture_id uuid NOT NULL,
  capture_xid xid8 NOT NULL,
  evidence_sha256 text NOT NULL CHECK (evidence_sha256 ~ '^[0-9a-f]{64}$'),
  response_received_us bigint NOT NULL,
  http_status integer NOT NULL CHECK (http_status = 201),
  provider_post_id text NOT NULL CHECK (provider_post_id ~ '^[1-9][0-9]{0,29}$'),
  disposition text NOT NULL CHECK (disposition IN ('accepted','quarantined')),
  write_xid xid8 NOT NULL DEFAULT pg_catalog.pg_current_xact_id(),
  PRIMARY KEY (attempt_id, evidence_id, evidence_sha256),
  CHECK (start_xid <> save_xid AND capture_xid NOT IN (save_xid,start_xid)),
  CHECK (response_received_us >= started_at_us AND response_received_us < closes_before_us),
  CHECK (write_xid NOT IN (save_xid,start_xid,capture_xid))
);
CREATE UNIQUE INDEX a09_x_late_result_one_accepted_v1
  ON postona_x_resv.a09_x_late_result_journal_v1 (attempt_id) WHERE disposition = 'accepted';
REVOKE ALL ON postona_x_resv.a09_x_late_result_journal_v1 FROM PUBLIC;

CREATE FUNCTION private.postona_x_daily_reconcile_append_only_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $append$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.write_xid IS DISTINCT FROM pg_catalog.pg_current_xact_id() THEN
      RAISE EXCEPTION 'POSTONA_A09_X_LATE_WRITE_XID_MISMATCH' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'POSTONA_A09_X_LATE_APPEND_ONLY' USING ERRCODE = '42501';
END $append$;
REVOKE ALL ON FUNCTION private.postona_x_daily_reconcile_append_only_v1() FROM PUBLIC;
CREATE TRIGGER a09_x_late_result_append_only_v1
  BEFORE UPDATE OR DELETE OR TRUNCATE ON postona_x_resv.a09_x_late_result_journal_v1
  FOR EACH STATEMENT EXECUTE FUNCTION private.postona_x_daily_reconcile_append_only_v1();
CREATE TRIGGER a09_x_late_result_write_xid_v1
  BEFORE INSERT ON postona_x_resv.a09_x_late_result_journal_v1
  FOR EACH ROW EXECUTE FUNCTION private.postona_x_daily_reconcile_append_only_v1();
ALTER TABLE postona_x_resv.a09_x_late_result_journal_v1
  ENABLE ALWAYS TRIGGER a09_x_late_result_write_xid_v1;

CREATE FUNCTION private.postona_x_daily_reconcile_v1(p_attempt uuid, p_evidence uuid)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $reconcile$
DECLARE
  v_writer CONSTANT name := NULL;
  -- Must be resolved by the owner from immutable, independent G4 evidence.
  -- The writer cannot run the G4 read on its own connection.
  v_verified_evidence jsonb;
BEGIN
  IF p_attempt IS NULL OR p_evidence IS NULL OR v_writer IS NULL
     OR SESSION_USER IS DISTINCT FROM v_writer OR v_verified_evidence IS NULL
  THEN RAISE EXCEPTION 'POSTONA_A09_X_LATE_G3_EVIDENCE_UNADOPTED' USING ERRCODE = '42501'; END IF;
  -- The common pair lock and approved owner evidence source must be wired
  -- before installing a live append or exposing an execution role.
  RAISE EXCEPTION 'POSTONA_A09_X_LATE_G3_COMMON_BOUNDARY_UNADOPTED' USING ERRCODE = '42501';
END $reconcile$;
REVOKE ALL ON FUNCTION private.postona_x_daily_reconcile_v1(uuid,uuid) FROM PUBLIC;
ROLLBACK;
