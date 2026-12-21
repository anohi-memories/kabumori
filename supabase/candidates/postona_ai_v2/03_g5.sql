-- POSTONA M2 v2.2 SOURCE CANDIDATE ONLY. Disposable PG17 only.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
DO $$
BEGIN
  IF (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname = current_user) IS DISTINCT FROM false
     OR (SELECT relowner FROM pg_catalog.pg_class WHERE oid = 'postona_x_resv.reservations'::regclass)
        IS DISTINCT FROM current_user::regrole::oid THEN
    RAISE EXCEPTION 'POSTONA_AI_V2_WORLD_OWNER_REQUIRED';
  END IF;
END;
$$;

GRANT postona_ai_g5_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE;
GRANT CREATE ON SCHEMA postona_ai TO postona_ai_g5_owner;

CREATE TABLE postona_ai.settings_v2 (
  user_id uuid NOT NULL,
  brand_id text NOT NULL,
  provider text NOT NULL CHECK (provider IN ('x','threads')),
  enabled boolean NOT NULL DEFAULT false,
  theme text NOT NULL DEFAULT '',
  tone text NOT NULL DEFAULT '',
  social_account_id text,
  frequency jsonb,
  posting_window jsonb,
  display_settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  settings_version bigint NOT NULL DEFAULT 1 CHECK (settings_version >= 1),
  PRIMARY KEY (user_id,brand_id,provider)
);
CREATE TABLE postona_ai.consents_v2 (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  brand_id text NOT NULL,
  provider text NOT NULL CHECK (provider IN ('x','threads')),
  consent_generation bigint NOT NULL CHECK (consent_generation >= 1),
  settings_version bigint NOT NULL CHECK (settings_version >= 1),
  social_account_id text NOT NULL,
  credential_generation text NOT NULL CHECK (credential_generation ~ '^[0-9a-f]{64}$'),
  terms_sha256 text NOT NULL CHECK (terms_sha256 ~ '^[0-9a-f]{64}$'),
  granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz,
  revoke_reason text CHECK (revoke_reason IN ('off','settings_changed','user_revoked','account_lifecycle')),
  CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL)),
  UNIQUE (user_id,brand_id,provider,consent_generation)
);
CREATE UNIQUE INDEX consents_v2_active ON postona_ai.consents_v2(user_id,brand_id,provider) WHERE revoked_at IS NULL;
CREATE TABLE postona_ai.plans_v2 (
  user_id uuid PRIMARY KEY,
  x_allowed boolean NOT NULL,
  threads_allowed boolean NOT NULL,
  daily_generation_quota integer NOT NULL CHECK (daily_generation_quota >= 0)
);
CREATE TABLE postona_ai.generation_receipts_v2 (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  brand_id text NOT NULL,
  slot_at timestamptz NOT NULL CHECK (isfinite(slot_at)),
  generation_run_id uuid NOT NULL UNIQUE,
  mode text NOT NULL CHECK (mode IN ('mock','real')),
  saved_xid xid8 NOT NULL,
  retry_of_xid xid8 UNIQUE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (user_id,brand_id,slot_at)
);
CREATE INDEX generation_receipts_v2_user_slot ON postona_ai.generation_receipts_v2(user_id,slot_at);
CREATE TABLE postona_ai.runs_v2 (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  brand_id text NOT NULL,
  receipt_id uuid NOT NULL REFERENCES postona_ai.generation_receipts_v2(id),
  provider text NOT NULL CHECK (provider IN ('x','threads')),
  consent_id uuid NOT NULL REFERENCES postona_ai.consents_v2(id),
  consent_generation bigint NOT NULL CHECK (consent_generation >= 1),
  settings_version bigint NOT NULL CHECK (settings_version >= 1),
  social_account_id text NOT NULL,
  credential_generation text NOT NULL CHECK (credential_generation ~ '^[0-9a-f]{64}$'),
  intent_sha256 text NOT NULL CHECK (intent_sha256 ~ '^[0-9a-f]{64}$'),
  body text NOT NULL CHECK (length(btrim(body)) > 0),
  body_sha256 text NOT NULL CHECK (body_sha256 = encode(sha256(convert_to(body,'UTF8')),'hex')),
  reservation_id uuid NOT NULL UNIQUE,
  saved_xid xid8 NOT NULL,
  CHECK (id <> reservation_id AND id <> receipt_id AND reservation_id <> receipt_id),
  UNIQUE (receipt_id,provider)
);
ALTER TABLE postona_ai.settings_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE postona_ai.consents_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE postona_ai.plans_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE postona_ai.generation_receipts_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE postona_ai.runs_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON postona_ai.settings_v2,postona_ai.consents_v2,postona_ai.plans_v2,
  postona_ai.generation_receipts_v2,postona_ai.runs_v2 FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE postona_ai.settings_v2 OWNER TO postona_ai_g5_owner;
ALTER TABLE postona_ai.consents_v2 OWNER TO postona_ai_g5_owner;
ALTER TABLE postona_ai.plans_v2 OWNER TO postona_ai_g5_owner;
ALTER TABLE postona_ai.generation_receipts_v2 OWNER TO postona_ai_g5_owner;
ALTER TABLE postona_ai.runs_v2 OWNER TO postona_ai_g5_owner;

-- G5 owns the context rows. A preliminary immutable run lookup only locates
-- the locks. Re-read and validate the binding after taking L1 through L6.
CREATE FUNCTION postona_ai.lock_context_v2(p_run_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_run postona_ai.runs_v2;
  v_receipt postona_ai.generation_receipts_v2;
  v_consent postona_ai.consents_v2;
  v_settings postona_ai.settings_v2;
  v_account public.common_accounts;
  v_stop jsonb;
BEGIN
  SELECT * INTO v_run FROM postona_ai.runs_v2 WHERE id=p_run_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('code','RUN_NOT_FOUND'); END IF;
  v_account:=private.account_lifecycle_lock(v_run.user_id,false);
  IF v_account.status IS DISTINCT FROM 'active' THEN RETURN jsonb_build_object('code','ACCOUNT_NOT_ACTIVE'); END IF;
  v_stop:=postona_ai.lock_controls_v2(v_run.user_id,v_run.brand_id,v_run.provider,true);
  IF (v_stop->>'stopped')::boolean IS DISTINCT FROM false THEN RETURN jsonb_build_object('code','STOPPED'); END IF;
  SELECT * INTO v_consent FROM postona_ai.consents_v2 WHERE id=v_run.consent_id FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('code','CONSENT_MISSING'); END IF;
  IF v_consent.revoked_at IS NOT NULL THEN RETURN jsonb_build_object('code','CONSENT_REVOKED'); END IF;
  IF (v_consent.user_id,v_consent.brand_id,v_consent.provider,v_consent.social_account_id,v_consent.credential_generation,v_consent.consent_generation)
      IS DISTINCT FROM (v_run.user_id,v_run.brand_id,v_run.provider,v_run.social_account_id,v_run.credential_generation,v_run.consent_generation)
    THEN RETURN jsonb_build_object('code','CONSENT_GENERATION_MISMATCH'); END IF;
  SELECT * INTO v_settings FROM postona_ai.settings_v2
    WHERE user_id=v_run.user_id AND brand_id=v_run.brand_id AND provider=v_run.provider FOR KEY SHARE;
  IF v_settings.enabled IS DISTINCT FROM true OR v_settings.settings_version IS DISTINCT FROM v_run.settings_version
     OR v_consent.settings_version IS DISTINCT FROM v_run.settings_version
    THEN RETURN jsonb_build_object('code','SETTINGS_VERSION_MISMATCH'); END IF;
  SELECT * INTO v_receipt FROM postona_ai.generation_receipts_v2 WHERE id=v_run.receipt_id FOR KEY SHARE;
  IF NOT FOUND OR (v_receipt.user_id,v_receipt.brand_id,v_receipt.saved_xid) IS DISTINCT FROM
      (v_run.user_id,v_run.brand_id,v_run.saved_xid) THEN RETURN jsonb_build_object('code','RUN_NOT_FOUND'); END IF;
  SELECT * INTO v_run FROM postona_ai.runs_v2 WHERE id=p_run_id FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('code','RUN_NOT_FOUND'); END IF;
  RETURN jsonb_build_object('code','ok','runId',v_run.id,'receiptId',v_receipt.id,'reservationId',v_run.reservation_id,
    'provider',v_run.provider,'userId',v_run.user_id,'brandId',v_run.brand_id,'socialAccountId',v_run.social_account_id,
    'consentId',v_consent.id,'consentGeneration',v_consent.consent_generation,'settingsVersion',v_settings.settings_version,
    'credentialGeneration',v_run.credential_generation,'epochAll',v_stop->'epochAll','epochProvider',v_stop->'epochProvider',
    'intentSha256',v_run.intent_sha256,'bodySha256',v_run.body_sha256);
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.lock_context_v2(uuid) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION postona_ai.lock_context_v2(uuid) OWNER TO postona_ai_g5_owner;

REVOKE CREATE ON SCHEMA postona_ai FROM postona_ai_g5_owner;
REVOKE SET OPTION FOR postona_ai_g5_owner FROM CURRENT_USER;
COMMIT;
