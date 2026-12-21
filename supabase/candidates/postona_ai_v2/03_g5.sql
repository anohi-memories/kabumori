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

-- An absent settings row has version zero at the caller boundary. All
-- settings writers lock I1 before L2, then consent before settings.
CREATE FUNCTION postona_ai.update_settings_v2(p_brand text, p_provider text, p_settings jsonb, p_expected_settings_version bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_user uuid := auth.uid();
  v_account public.common_accounts;
  v_current postona_ai.settings_v2;
  v_next postona_ai.settings_v2;
  v_changed boolean;
BEGIN
  IF p_provider IS NULL OR p_provider NOT IN ('x','threads') THEN RETURN jsonb_build_object('code','INVALID_ARGUMENT'); END IF;
  IF p_settings IS NULL OR jsonb_typeof(p_settings) <> 'object' OR p_expected_settings_version IS NULL
     OR p_expected_settings_version < 0 OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_settings) AS k(key)
       WHERE k.key NOT IN ('theme','tone','social_account_id','frequency','posting_window','display_settings'))
     OR (p_settings ? 'theme' AND jsonb_typeof(p_settings->'theme') IS DISTINCT FROM 'string')
     OR (p_settings ? 'tone' AND jsonb_typeof(p_settings->'tone') IS DISTINCT FROM 'string')
     OR (p_settings ? 'social_account_id' AND jsonb_typeof(p_settings->'social_account_id') IS DISTINCT FROM 'string')
     OR (p_settings ? 'frequency' AND jsonb_typeof(p_settings->'frequency') NOT IN ('number','object'))
     OR (p_settings ? 'posting_window' AND jsonb_typeof(p_settings->'posting_window') IS DISTINCT FROM 'object')
     OR (p_settings ? 'display_settings' AND jsonb_typeof(p_settings->'display_settings') IS DISTINCT FROM 'object') THEN
    RETURN jsonb_build_object('code','INVALID_SETTINGS');
  END IF;
  IF v_user IS NULL THEN RETURN jsonb_build_object('code','NOT_OWNER'); END IF;
  v_account:=private.account_lifecycle_lock(v_user,false);
  IF private.account_lifecycle_brand_owner(p_brand) IS DISTINCT FROM v_user THEN RETURN jsonb_build_object('code','NOT_OWNER'); END IF;
  IF v_account.status IS DISTINCT FROM 'active' THEN RETURN jsonb_build_object('code','ACCOUNT_NOT_ACTIVE'); END IF;
  PERFORM postona_ai.initialize_controls_v2(v_user,p_brand);
  PERFORM postona_ai.stop_lock_v2(v_user,p_brand,p_provider);
  PERFORM 1 FROM postona_ai.consents_v2 WHERE user_id=v_user AND brand_id=p_brand AND provider=p_provider AND revoked_at IS NULL FOR UPDATE;
  SELECT * INTO v_current FROM postona_ai.settings_v2 WHERE user_id=v_user AND brand_id=p_brand AND provider=p_provider FOR UPDATE;
  IF coalesce(v_current.settings_version,0) <> p_expected_settings_version THEN
    RETURN jsonb_build_object('code','SETTINGS_VERSION_MISMATCH');
  END IF;
  v_next:=v_current;
  v_next.theme:=coalesce(p_settings->>'theme',v_current.theme,'');
  v_next.tone:=coalesce(p_settings->>'tone',v_current.tone,'');
  v_next.social_account_id:=coalesce(p_settings->>'social_account_id',v_current.social_account_id);
  v_next.frequency:=coalesce(p_settings->'frequency',v_current.frequency);
  v_next.posting_window:=coalesce(p_settings->'posting_window',v_current.posting_window);
  v_next.display_settings:=coalesce(p_settings->'display_settings',v_current.display_settings,'{}'::jsonb);
  v_changed:=(v_current.settings_version IS NULL) OR
    (v_next.theme,v_next.tone,v_next.social_account_id,v_next.frequency,v_next.posting_window) IS DISTINCT FROM
    (v_current.theme,v_current.tone,v_current.social_account_id,v_current.frequency,v_current.posting_window);
  IF v_changed THEN
    UPDATE postona_ai.consents_v2 SET revoked_at=clock_timestamp(),revoke_reason='settings_changed'
      WHERE user_id=v_user AND brand_id=p_brand AND provider=p_provider AND revoked_at IS NULL;
  END IF;
  INSERT INTO postona_ai.settings_v2(user_id,brand_id,provider,enabled,theme,tone,social_account_id,frequency,posting_window,display_settings,settings_version)
  VALUES (v_user,p_brand,p_provider,coalesce(v_current.enabled,false),v_next.theme,v_next.tone,v_next.social_account_id,
    v_next.frequency,v_next.posting_window,v_next.display_settings,coalesce(v_current.settings_version,0)+CASE WHEN v_changed THEN 1 ELSE 0 END)
  ON CONFLICT (user_id,brand_id,provider) DO UPDATE SET theme=excluded.theme,tone=excluded.tone,social_account_id=excluded.social_account_id,
    frequency=excluded.frequency,posting_window=excluded.posting_window,display_settings=excluded.display_settings,settings_version=excluded.settings_version
  RETURNING settings_version INTO v_next.settings_version;
  RETURN jsonb_build_object('code','ok','settingsVersion',v_next.settings_version);
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.update_settings_v2(text,text,jsonb,bigint) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION postona_ai.update_settings_v2(text,text,jsonb,bigint) OWNER TO postona_ai_g5_owner;

CREATE FUNCTION postona_ai.set_enabled_v2(p_brand text,p_provider text,p_enabled boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_user uuid := auth.uid();
  v_account public.common_accounts;
  v_settings postona_ai.settings_v2;
BEGIN
  IF p_provider IS NULL OR p_provider NOT IN ('x','threads') OR p_enabled IS NULL THEN RETURN jsonb_build_object('code','INVALID_ARGUMENT'); END IF;
  IF v_user IS NULL THEN RETURN jsonb_build_object('code','NOT_OWNER'); END IF;
  v_account:=private.account_lifecycle_lock(v_user,false);
  IF v_account.user_id IS NULL OR private.account_lifecycle_brand_owner(p_brand) IS DISTINCT FROM v_user
    THEN RETURN jsonb_build_object('code','NOT_OWNER'); END IF;
  IF p_enabled AND v_account.status IS DISTINCT FROM 'active' THEN RETURN jsonb_build_object('code','ACCOUNT_NOT_ACTIVE'); END IF;
  PERFORM postona_ai.initialize_controls_v2(v_user,p_brand);
  PERFORM postona_ai.stop_lock_v2(v_user,p_brand,p_provider);
  PERFORM 1 FROM postona_ai.consents_v2 WHERE user_id=v_user AND brand_id=p_brand AND provider=p_provider AND revoked_at IS NULL FOR UPDATE;
  SELECT * INTO v_settings FROM postona_ai.settings_v2 WHERE user_id=v_user AND brand_id=p_brand AND provider=p_provider FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('code','SETTINGS_VERSION_MISMATCH'); END IF;
  IF NOT p_enabled THEN
    UPDATE postona_ai.consents_v2 SET revoked_at=clock_timestamp(),revoke_reason='off'
      WHERE user_id=v_user AND brand_id=p_brand AND provider=p_provider AND revoked_at IS NULL;
  END IF;
  UPDATE postona_ai.settings_v2 SET enabled=p_enabled WHERE user_id=v_user AND brand_id=p_brand AND provider=p_provider;
  RETURN jsonb_build_object('code','ok');
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.set_enabled_v2(text,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION postona_ai.set_enabled_v2(text,text,boolean) OWNER TO postona_ai_g5_owner;

-- §13.5.9: the one explicitly approved WORLD_OWNER function. Only the
-- matching row is locked, no account document or credentials are returned.
CREATE FUNCTION postona_ai.social_account_share_lock_v2(p_brand text,p_provider text,p_social_account_id text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
BEGIN
  PERFORM 1 FROM public.social_accounts WHERE id=p_social_account_id AND brand_id=p_brand AND platform=p_provider FOR SHARE;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.social_account_share_lock_v2(text,text,text) FROM PUBLIC,anon,authenticated,service_role,postona_resv_api,postona_resv_worker;

CREATE FUNCTION postona_ai.grant_consent_v2(p_brand text,p_provider text,p_expected_settings_version bigint,p_terms_sha256 text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_user uuid:=auth.uid();
  v_account public.common_accounts;
  v_settings postona_ai.settings_v2;
  v_stop jsonb;
  v_social text;
  v_generation text;
  v_next bigint;
  v_id uuid;
BEGIN
  IF p_provider IS NULL OR p_provider NOT IN ('x','threads') OR p_terms_sha256 IS NULL OR p_terms_sha256 !~ '^[0-9a-f]{64}$'
    THEN RETURN jsonb_build_object('code','INVALID_ARGUMENT'); END IF;
  IF v_user IS NULL THEN RETURN jsonb_build_object('code','NOT_OWNER'); END IF;
  v_account:=private.account_lifecycle_lock(v_user,false);
  IF private.account_lifecycle_brand_owner(p_brand) IS DISTINCT FROM v_user THEN RETURN jsonb_build_object('code','NOT_OWNER'); END IF;
  IF v_account.status IS DISTINCT FROM 'active' THEN RETURN jsonb_build_object('code','ACCOUNT_NOT_ACTIVE'); END IF;
  PERFORM postona_ai.initialize_controls_v2(v_user,p_brand);
  v_stop:=postona_ai.stop_lock_v2(v_user,p_brand,p_provider);
  IF (v_stop->>'stopped')::boolean IS DISTINCT FROM false THEN RETURN jsonb_build_object('code','STOPPED'); END IF;
  PERFORM 1 FROM postona_ai.consents_v2 WHERE user_id=v_user AND brand_id=p_brand AND provider=p_provider AND revoked_at IS NULL FOR UPDATE;
  SELECT * INTO v_settings FROM postona_ai.settings_v2 WHERE user_id=v_user AND brand_id=p_brand AND provider=p_provider FOR SHARE;
  IF NOT FOUND OR v_settings.settings_version IS DISTINCT FROM p_expected_settings_version THEN
    RETURN jsonb_build_object('code','SETTINGS_VERSION_MISMATCH');
  END IF;
  SELECT id INTO v_social FROM public.social_accounts WHERE brand_id=p_brand AND platform=p_provider
    AND (v_settings.social_account_id IS NULL OR id=v_settings.social_account_id);
  IF v_social IS NULL OR NOT postona_ai.social_account_share_lock_v2(p_brand,p_provider,v_social) THEN
    RETURN jsonb_build_object('code','ACCOUNT_NOT_CONNECTED');
  END IF;
  -- The generation reader is deliberately a subsequent statement.
  IF p_provider='x' THEN
    v_generation:=postona_x_resv.x_credential_generation(v_social);
    IF NOT postona_x_resv.g4_x_account_verified(v_user,v_social) THEN RETURN jsonb_build_object('code','ACCOUNT_NOT_CONNECTED'); END IF;
  ELSE
    v_generation:=postona_threads_resv.threads_credential_generation(v_social);
    IF NOT postona_threads_resv.g4_threads_account_verified(v_user,v_social) THEN RETURN jsonb_build_object('code','ACCOUNT_NOT_CONNECTED'); END IF;
  END IF;
  IF v_generation IS NULL OR v_generation !~ '^[0-9a-f]{64}$'
    OR NOT EXISTS(SELECT 1 FROM public.social_accounts WHERE id=v_social AND connection_status='identity_verified'
       AND verified_at IS NOT NULL AND platform_user_id IS NOT NULL AND publish_enabled AND last_connection_error_code IS NULL)
    THEN RETURN jsonb_build_object('code','ACCOUNT_NOT_CONNECTED'); END IF;
  SELECT coalesce(max(consent_generation),0)+1 INTO v_next FROM postona_ai.consents_v2
    WHERE user_id=v_user AND brand_id=p_brand AND provider=p_provider;
  UPDATE postona_ai.consents_v2 SET revoked_at=clock_timestamp(),revoke_reason='user_revoked'
    WHERE user_id=v_user AND brand_id=p_brand AND provider=p_provider AND revoked_at IS NULL;
  INSERT INTO postona_ai.consents_v2(user_id,brand_id,provider,consent_generation,settings_version,social_account_id,credential_generation,terms_sha256)
  VALUES(v_user,p_brand,p_provider,v_next,v_settings.settings_version,v_social,v_generation,p_terms_sha256) RETURNING id INTO v_id;
  RETURN jsonb_build_object('code','ok','consentId',v_id,'consentGeneration',v_next,'settingsVersion',v_settings.settings_version);
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.grant_consent_v2(text,text,bigint,text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION postona_ai.grant_consent_v2(text,text,bigint,text) OWNER TO postona_ai_g5_owner;

CREATE FUNCTION postona_ai.update_settings_with_consent_v2(p_brand text,p_provider text,p_settings jsonb,p_expected_settings_version bigint,p_terms_sha256 text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE v_result jsonb;
BEGIN
  -- A refusal of the consent must undo the settings change as well. I1
  -- serializes both calls, whose earlier row locks are already held.
  v_result:=postona_ai.update_settings_v2(p_brand,p_provider,p_settings,p_expected_settings_version);
  IF v_result->>'code' IS DISTINCT FROM 'ok' THEN RAISE SQLSTATE 'P2202'; END IF;
  v_result:=postona_ai.grant_consent_v2(p_brand,p_provider,(v_result->>'settingsVersion')::bigint,p_terms_sha256);
  IF v_result->>'code' IS DISTINCT FROM 'ok' THEN RAISE SQLSTATE 'P2202'; END IF;
  RETURN v_result;
EXCEPTION WHEN SQLSTATE 'P2202' THEN RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.update_settings_with_consent_v2(text,text,jsonb,bigint,text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION postona_ai.update_settings_with_consent_v2(text,text,jsonb,bigint,text) OWNER TO postona_ai_g5_owner;

REVOKE CREATE ON SCHEMA postona_ai FROM postona_ai_g5_owner;
REVOKE SET OPTION FOR postona_ai_g5_owner FROM CURRENT_USER;
COMMIT;
