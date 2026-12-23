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

GRANT postona_ai_g5_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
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
  service_started_at timestamptz NOT NULL,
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
  v_account:=postona_ai.lifecycle_lock_v2(v_run.user_id);
  IF v_account.status IS DISTINCT FROM 'active' THEN RETURN jsonb_build_object('code','ACCOUNT_NOT_ACTIVE'); END IF;
  v_stop:=postona_ai.lock_controls_v2(v_run.user_id,v_run.brand_id,v_run.provider,true);
  IF (v_stop->>'stopped')::boolean IS DISTINCT FROM false THEN RETURN jsonb_build_object('code','STOPPED'); END IF;
  SELECT * INTO v_consent FROM postona_ai.consents_v2 WHERE id=v_run.consent_id FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('code','CONSENT_MISSING'); END IF;
  IF v_consent.revoked_at IS NOT NULL OR v_consent.service_started_at IS DISTINCT FROM postona_ai.service_instance_v2(v_run.user_id)
    THEN RETURN jsonb_build_object('code','CONSENT_REVOKED'); END IF;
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
    'intentSha256',v_run.intent_sha256,'bodySha256',v_run.body_sha256,'body',v_run.body);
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
  IF p_settings IS NULL OR jsonb_typeof(p_settings) <> 'object' THEN RETURN jsonb_build_object('code','INVALID_SETTINGS'); END IF;
  IF p_expected_settings_version IS NULL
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
  v_account:=postona_ai.lifecycle_lock_v2(v_user);
  IF postona_ai.brand_owner_v2(p_brand) IS DISTINCT FROM v_user THEN RETURN jsonb_build_object('code','NOT_OWNER'); END IF;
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
  v_account:=postona_ai.lifecycle_lock_v2(v_user);
  IF v_account.user_id IS NULL OR postona_ai.brand_owner_v2(p_brand) IS DISTINCT FROM v_user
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
  v_instance timestamptz;
BEGIN
  IF p_provider IS NULL OR p_provider NOT IN ('x','threads') OR p_terms_sha256 IS NULL OR p_terms_sha256 !~ '^[0-9a-f]{64}$'
    THEN RETURN jsonb_build_object('code','INVALID_ARGUMENT'); END IF;
  IF v_user IS NULL THEN RETURN jsonb_build_object('code','NOT_OWNER'); END IF;
  v_account:=postona_ai.lifecycle_lock_v2(v_user);
  IF postona_ai.brand_owner_v2(p_brand) IS DISTINCT FROM v_user THEN RETURN jsonb_build_object('code','NOT_OWNER'); END IF;
  IF v_account.status IS DISTINCT FROM 'active' THEN RETURN jsonb_build_object('code','ACCOUNT_NOT_ACTIVE'); END IF;
  v_instance:=postona_ai.service_instance_v2(v_user);
  IF v_instance IS NULL THEN RETURN jsonb_build_object('code','SERVICE_NOT_ACTIVE'); END IF;
  PERFORM postona_ai.initialize_controls_v2(v_user,p_brand);
  v_stop:=postona_ai.stop_lock_v2(v_user,p_brand,p_provider);
  IF (v_stop->>'stopped')::boolean IS DISTINCT FROM false THEN RETURN jsonb_build_object('code','STOPPED'); END IF;
  PERFORM 1 FROM postona_ai.consents_v2 WHERE user_id=v_user AND brand_id=p_brand AND provider=p_provider AND revoked_at IS NULL FOR UPDATE;
  SELECT * INTO v_settings FROM postona_ai.settings_v2 WHERE user_id=v_user AND brand_id=p_brand AND provider=p_provider FOR SHARE;
  IF NOT FOUND OR v_settings.settings_version IS DISTINCT FROM p_expected_settings_version THEN
    RETURN jsonb_build_object('code','SETTINGS_VERSION_MISMATCH');
  END IF;
  v_social:=postona_ai.social_account_find_v2(p_brand,p_provider,v_settings.social_account_id);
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
    OR NOT postona_ai.social_account_ready_v2(p_brand,p_provider,v_social)
    THEN RETURN jsonb_build_object('code','ACCOUNT_NOT_CONNECTED'); END IF;
  SELECT coalesce(max(consent_generation),0)+1 INTO v_next FROM postona_ai.consents_v2
    WHERE user_id=v_user AND brand_id=p_brand AND provider=p_provider;
  UPDATE postona_ai.consents_v2 SET revoked_at=clock_timestamp(),revoke_reason='user_revoked'
    WHERE user_id=v_user AND brand_id=p_brand AND provider=p_provider AND revoked_at IS NULL;
  INSERT INTO postona_ai.consents_v2(user_id,brand_id,provider,consent_generation,settings_version,social_account_id,credential_generation,service_started_at,terms_sha256)
  VALUES(v_user,p_brand,p_provider,v_next,v_settings.settings_version,v_social,v_generation,v_instance,p_terms_sha256) RETURNING id INTO v_id;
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

-- Two public-to-runner entrypoints share one private transactional save.
-- Retry is accepted only for a positively aborted xid. Original payload and
-- the single retry policy remain obligations of the durable caller (§13.5.5).
CREATE FUNCTION postona_ai.save_internal_v2(p_user uuid,p_brand text,p_slot_at timestamptz,p_items jsonb,p_retry_of_xid xid8)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_account public.common_accounts;
  v_plan postona_ai.plans_v2;
  v_item jsonb;
  v_provider text;
  v_social text;
  v_stop jsonb;
  v_consent postona_ai.consents_v2;
  v_settings postona_ai.settings_v2;
  v_consents jsonb:='{}';
  v_stop_by_provider jsonb:='{}';
  v_eligible jsonb:='[]';
  v_skipped jsonb:='[]';
  v_runs jsonb:='[]';
  v_receipt uuid;
  v_run uuid;
  v_reservation uuid;
  v_xid xid8;
  v_sha text;
  v_generation text;
  v_reason text;
  v_today date:=(clock_timestamp() AT TIME ZONE 'Asia/Tokyo')::date;
  v_slot_date date;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RETURN jsonb_build_object('code','ISOLATION_NOT_SUPPORTED'); END IF;
  IF p_user IS NULL OR p_brand IS NULL OR p_items IS NULL OR jsonb_typeof(p_items)<>'array' THEN
    RETURN jsonb_build_object('code','INVALID_ARGUMENT'); END IF;
  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 2 THEN RETURN jsonb_build_object('code','INVALID_ARGUMENT'); END IF;
  IF p_slot_at IS NULL OR NOT isfinite(p_slot_at) OR date_trunc('minute',p_slot_at) IS DISTINCT FROM p_slot_at THEN
    RETURN jsonb_build_object('code','INVALID_SLOT'); END IF;
  v_slot_date:=(p_slot_at AT TIME ZONE 'Asia/Tokyo')::date;
  IF v_slot_date NOT BETWEEN v_today AND v_today+1 THEN RETURN jsonb_build_object('code','INVALID_SLOT'); END IF;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    IF jsonb_typeof(v_item)<>'object' OR v_item->>'provider' IS NULL OR v_item->>'provider' NOT IN ('x','threads')
       OR coalesce(v_item->>'body','')='' OR length(btrim(v_item->>'body'))=0
       OR coalesce(v_item->>'intentSha256','') !~ '^[0-9a-f]{64}$'
       OR coalesce(v_item->>'runId','') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
       OR coalesce(v_item->>'reservationId','') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
       OR (v_item->>'runId')::uuid=(v_item->>'reservationId')::uuid THEN
      RETURN jsonb_build_object('code','INVALID_ARGUMENT'); END IF;
  END LOOP;
  IF (SELECT count(DISTINCT value->>'provider') FROM jsonb_array_elements(p_items))<>jsonb_array_length(p_items) THEN
    RETURN jsonb_build_object('code','INVALID_ARGUMENT'); END IF;
  v_account:=postona_ai.lifecycle_lock_v2(p_user);
  IF v_account.status IS DISTINCT FROM 'active' THEN RETURN jsonb_build_object('code','ACCOUNT_NOT_ACTIVE'); END IF;
  IF postona_ai.service_verdict_v2(p_user,p_brand,'x_autopost',v_account.lifecycle_version) IS DISTINCT FROM 'active' THEN
    RETURN jsonb_build_object('code','SERVICE_NOT_ACTIVE'); END IF;
  -- L2: take all requested scopes in the global provider order first.
  FOR v_provider IN SELECT value->>'provider' FROM jsonb_array_elements(p_items) ORDER BY CASE value->>'provider' WHEN 'x' THEN 0 ELSE 1 END LOOP
    -- X advisory count takes the all row exclusively at first access (§8.2).
    v_stop:=postona_ai.lock_controls_v2(p_user,p_brand,v_provider,v_provider='x');
    v_stop_by_provider:=v_stop_by_provider||jsonb_build_object(v_provider,v_stop);
  END LOOP;
  -- L3: lock all selected consents before any settings row.
  FOR v_provider IN SELECT value->>'provider' FROM jsonb_array_elements(p_items) ORDER BY CASE value->>'provider' WHEN 'x' THEN 0 ELSE 1 END LOOP
    SELECT * INTO v_consent FROM postona_ai.consents_v2 WHERE user_id=p_user AND brand_id=p_brand AND provider=v_provider AND revoked_at IS NULL FOR SHARE;
    v_consents:=v_consents||jsonb_build_object(v_provider,to_jsonb(v_consent));
  END LOOP;
  SELECT * INTO v_plan FROM postona_ai.plans_v2 WHERE user_id=p_user;
  IF NOT FOUND THEN RETURN jsonb_build_object('code','PLAN_NOT_FOUND'); END IF;
  -- All L4 locks precede the early, non-waiting account gate. No save has been written.
  FOR v_provider IN SELECT value->>'provider' FROM jsonb_array_elements(p_items) ORDER BY CASE value->>'provider' WHEN 'x' THEN 0 ELSE 1 END LOOP
    PERFORM 1 FROM postona_ai.settings_v2 WHERE user_id=p_user AND brand_id=p_brand AND provider=v_provider FOR KEY SHARE;
  END LOOP;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) WHERE value->>'provider'='x') THEN
    v_consent:=jsonb_populate_record(NULL::postona_ai.consents_v2,v_consents->'x');
    v_social:=coalesce(v_consent.social_account_id,postona_ai.social_account_find_v2(p_brand,'x',NULL));
    IF v_social IS NOT NULL AND postona_ai.x_access_gate_v2(v_social)='busy' THEN
      RETURN jsonb_build_object('code','CREDENTIAL_BUSY');
    END IF;
  END IF;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) ORDER BY CASE value->>'provider' WHEN 'x' THEN 0 ELSE 1 END LOOP
    v_provider:=v_item->>'provider';
    v_reason:=NULL;
    v_consent:=jsonb_populate_record(NULL::postona_ai.consents_v2,v_consents->v_provider);
    SELECT * INTO v_settings FROM postona_ai.settings_v2 WHERE user_id=p_user AND brand_id=p_brand AND provider=v_provider FOR KEY SHARE;
    IF (v_stop_by_provider->v_provider->>'stopped')::boolean IS DISTINCT FROM false THEN v_reason:='STOPPED';
    ELSIF v_consent.id IS NULL THEN v_reason:='CONSENT_MISSING';
    ELSIF v_consent.service_started_at IS DISTINCT FROM postona_ai.service_instance_v2(p_user) THEN v_reason:='CONSENT_REVOKED';
    ELSIF v_settings.enabled IS DISTINCT FROM true OR v_settings.settings_version IS DISTINCT FROM v_consent.settings_version THEN v_reason:='SETTINGS_VERSION_MISMATCH';
    ELSIF v_provider='x' AND NOT v_plan.x_allowed THEN v_reason:='PLAN_X_NOT_ALLOWED';
    ELSIF v_provider='threads' AND NOT v_plan.threads_allowed THEN v_reason:='PLAN_THREADS_NOT_ALLOWED';
    ELSIF v_provider='x' AND (SELECT count(*) FROM postona_x_resv.reservations WHERE user_id=p_user
      AND (scheduled_at AT TIME ZONE 'Asia/Tokyo')::date=v_slot_date AND status NOT IN ('cancelled','expired','failed'))>=5 THEN v_reason:='PLAN_X_DAILY_LIMIT';
    END IF;
    -- Initial eligibility is read without L9 locks. Final validation is
    -- repeated after all L7 inserts, in provider order.
    IF v_reason IS NULL THEN
      IF v_provider='x' THEN
        v_generation:=postona_x_resv.x_credential_generation(v_consent.social_account_id);
        IF postona_x_resv.g4_x_account_verified(p_user,v_consent.social_account_id) IS DISTINCT FROM true THEN v_reason:='ACCOUNT_NOT_CONNECTED'; END IF;
      ELSE
        v_generation:=postona_threads_resv.threads_credential_generation(v_consent.social_account_id);
        IF postona_threads_resv.g4_threads_account_verified(p_user,v_consent.social_account_id) IS DISTINCT FROM true THEN v_reason:='ACCOUNT_NOT_CONNECTED'; END IF;
      END IF;
      IF NOT postona_ai.social_account_ready_v2(p_brand,v_provider,v_consent.social_account_id) THEN
        v_reason:='ACCOUNT_NOT_CONNECTED';
      ELSIF v_generation IS DISTINCT FROM v_consent.credential_generation THEN v_reason:='CONSENT_GENERATION_MISMATCH'; END IF;
    END IF;
    IF v_reason IS NULL THEN
      v_eligible:=v_eligible||jsonb_build_array(v_item||jsonb_build_object('consentId',v_consent.id));
    ELSE v_skipped:=v_skipped||jsonb_build_array(jsonb_build_object('provider',v_provider,'status','skipped','code',v_reason)); END IF;
  END LOOP;
  SELECT id INTO v_receipt FROM postona_ai.generation_receipts_v2 WHERE user_id=p_user AND brand_id=p_brand AND slot_at=p_slot_at FOR KEY SHARE;
  IF FOUND THEN RETURN jsonb_build_object('code','SLOT_ALREADY_SAVED','receiptId',v_receipt); END IF;
  IF jsonb_array_length(v_eligible)=0 THEN RETURN jsonb_build_object('code',coalesce(v_skipped->0->>'code','NO_ELIGIBLE_PROVIDER'),'skipped',v_skipped); END IF;
  IF (SELECT count(*) FROM postona_ai.generation_receipts_v2 WHERE user_id=p_user
      AND (slot_at AT TIME ZONE 'Asia/Tokyo')::date=v_slot_date)>=v_plan.daily_generation_quota THEN
    RETURN jsonb_build_object('code','PLAN_GENERATION_DAILY_LIMIT'); END IF;
  IF p_retry_of_xid IS NOT NULL AND EXISTS(SELECT 1 FROM postona_ai.generation_receipts_v2 WHERE retry_of_xid=p_retry_of_xid) THEN
    RETURN jsonb_build_object('code','RETRY_ALREADY_USED'); END IF;
  -- L5, L6: persist one receipt and all runs before inserting reservations.
  v_xid:=pg_current_xact_id();
  INSERT INTO postona_ai.generation_receipts_v2(user_id,brand_id,slot_at,generation_run_id,mode,saved_xid,retry_of_xid)
    VALUES(p_user,p_brand,p_slot_at,gen_random_uuid(),'mock',v_xid,p_retry_of_xid) RETURNING id INTO v_receipt;
  FOR v_item IN SELECT value FROM jsonb_array_elements(v_eligible) LOOP
    v_provider:=v_item->>'provider'; v_run:=(v_item->>'runId')::uuid; v_reservation:=(v_item->>'reservationId')::uuid;
    v_consent:=jsonb_populate_record(NULL::postona_ai.consents_v2,v_consents->v_provider);
    v_sha:=encode(sha256(convert_to(v_item->>'body','UTF8')),'hex');
    INSERT INTO postona_ai.runs_v2(id,user_id,brand_id,receipt_id,provider,consent_id,consent_generation,settings_version,social_account_id,
      credential_generation,intent_sha256,body,body_sha256,reservation_id,saved_xid)
    VALUES(v_run,p_user,p_brand,v_receipt,v_provider,v_consent.id,v_consent.consent_generation,v_consent.settings_version,v_consent.social_account_id,
      v_consent.credential_generation,v_item->>'intentSha256',v_item->>'body',v_sha,v_reservation,v_xid);
    v_runs:=v_runs||jsonb_build_array(jsonb_build_object('provider',v_provider,'runId',v_run,'reservationId',v_reservation,'bodySha256',v_sha));
  END LOOP;
  -- L7: owner-side insert validates and binds each row. A refusal throws to
  -- rollback the whole receipt/run/reservation group (never partial writes).
  FOR v_item IN SELECT value FROM jsonb_array_elements(v_eligible) LOOP
    v_provider:=v_item->>'provider';
    v_consent:=jsonb_populate_record(NULL::postona_ai.consents_v2,v_consents->v_provider);
    PERFORM postona_ai.insert_reservation_v2(p_user,p_brand,v_provider,v_consent.social_account_id,(v_item->>'runId')::uuid,
      (v_item->>'reservationId')::uuid,p_slot_at,v_item->>'body',v_account.lifecycle_version);
  END LOOP;
  -- L9: only after all reservations are inserted. Revalidate the exact
  -- generation under its own row lock; rollback all writes on any change.
  FOR v_item IN SELECT value FROM jsonb_array_elements(v_eligible) LOOP
    v_provider:=v_item->>'provider';
    v_consent:=jsonb_populate_record(NULL::postona_ai.consents_v2,v_consents->v_provider);
    IF NOT postona_ai.social_account_share_lock_v2(p_brand,v_provider,v_consent.social_account_id) THEN
      RAISE SQLSTATE 'P2203'; END IF;
    IF v_provider='x' THEN v_generation:=postona_x_resv.x_credential_generation(v_consent.social_account_id);
      IF postona_x_resv.g4_x_account_verified(p_user,v_consent.social_account_id) IS DISTINCT FROM true THEN RAISE SQLSTATE 'P2203'; END IF;
    ELSE v_generation:=postona_threads_resv.threads_credential_generation(v_consent.social_account_id);
      IF postona_threads_resv.g4_threads_account_verified(p_user,v_consent.social_account_id) IS DISTINCT FROM true THEN RAISE SQLSTATE 'P2203'; END IF;
    END IF;
    IF v_generation IS DISTINCT FROM v_consent.credential_generation OR NOT postona_ai.social_account_ready_v2(p_brand,v_provider,v_consent.social_account_id)
      THEN RAISE SQLSTATE 'P2203'; END IF;
  END LOOP;
  RETURN jsonb_build_object('code','ok','receiptId',v_receipt,'savedXid',v_xid::text,'runs',v_runs,'skipped',v_skipped);
EXCEPTION WHEN SQLSTATE 'P2203' THEN RETURN jsonb_build_object('code','CREDENTIAL_CHANGED_DURING_SAVE','provider',v_provider);
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.save_internal_v2(uuid,text,timestamptz,jsonb,xid8) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION postona_ai.save_internal_v2(uuid,text,timestamptz,jsonb,xid8) OWNER TO postona_ai_g5_owner;

CREATE FUNCTION postona_ai.generate_save_v2(p_user uuid,p_brand text,p_slot_at timestamptz,p_items jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
  SELECT postona_ai.save_internal_v2(p_user,p_brand,p_slot_at,p_items,NULL);
$$;
REVOKE ALL ON FUNCTION postona_ai.generate_save_v2(uuid,text,timestamptz,jsonb) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION postona_ai.generate_save_v2(uuid,text,timestamptz,jsonb) OWNER TO postona_ai_g5_owner;

CREATE FUNCTION postona_ai.generate_save_retry_v2(p_user uuid,p_brand text,p_slot_at timestamptz,p_items jsonb,p_retry_of_xid xid8)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
BEGIN
  IF p_retry_of_xid IS NULL OR pg_xact_status(p_retry_of_xid) IS DISTINCT FROM 'aborted' THEN
    RETURN jsonb_build_object('code','RETRY_NOT_ABORTED'); END IF;
  RETURN postona_ai.save_internal_v2(p_user,p_brand,p_slot_at,p_items,p_retry_of_xid);
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.generate_save_retry_v2(uuid,text,timestamptz,jsonb,xid8) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION postona_ai.generate_save_retry_v2(uuid,text,timestamptz,jsonb,xid8) OWNER TO postona_ai_g5_owner;

REVOKE CREATE ON SCHEMA postona_ai FROM postona_ai_g5_owner;
REVOKE postona_ai_g5_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
COMMIT;
