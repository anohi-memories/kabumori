-- POSTONA M3b candidate. Disposable PG17 only. No schedule or runtime LOGIN.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
DO $$
BEGIN
  IF (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname=current_user) IS DISTINCT FROM false
     OR current_user IS DISTINCT FROM session_user
     OR (SELECT relowner FROM pg_catalog.pg_class WHERE oid='postona_x_resv.reservations'::regclass)
       IS DISTINCT FROM current_user::regrole::oid THEN
    RAISE EXCEPTION 'POSTONA_AI_V2_WORLD_OWNER_REQUIRED';
  END IF;
  IF to_regprocedure('postona_ai.unconfirmed_purge_v2(integer)') IS NULL THEN
    RAISE EXCEPTION 'POSTONA_M3A_REQUIRED';
  END IF;
END;
$$;

-- Least-privilege identity lookup: no token or account record is returned.
CREATE FUNCTION postona_ai.m3b_threads_identity_internal(p_user uuid,p_brand text,p_account text,p_generation text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE v_identity text;
BEGIN
  SELECT platform_user_id INTO v_identity FROM public.social_accounts
    WHERE id=p_account AND brand_id=p_brand AND platform='threads' AND connection_status='identity_verified'
      AND verified_at IS NOT NULL AND last_connection_error_code IS NULL FOR SHARE;
  IF v_identity IS NULL OR v_identity !~ '^[1-9][0-9]{0,31}$'
     OR postona_ai.brand_owner_v2(p_brand) IS DISTINCT FROM p_user
     OR postona_threads_resv.g4_threads_account_verified(p_user,p_account) IS DISTINCT FROM true
     OR postona_threads_resv.threads_credential_generation(p_account) IS DISTINCT FROM p_generation THEN
    RETURN NULL;
  END IF;
  RETURN v_identity;
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.m3b_threads_identity_internal(uuid,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.m3b_threads_identity_internal(uuid,text,text,text) TO postona_ai_g3_owner;

GRANT postona_ai_g5_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
GRANT postona_ai_g3_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
GRANT postona_ai_stop_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
GRANT CREATE ON SCHEMA postona_ai TO postona_ai_g5_owner,postona_ai_g3_owner;
SET LOCAL ROLE postona_ai_stop_owner;
GRANT EXECUTE ON FUNCTION postona_ai.ai_not_stopped_v2(uuid,text,text) TO postona_ai_g5_owner;
RESET ROLE;
SET LOCAL ROLE postona_ai_g3_owner;
GRANT EXECUTE ON FUNCTION postona_ai.x_quota_full_v2(uuid) TO postona_ai_g5_owner;
RESET ROLE;

SET LOCAL ROLE postona_ai_g5_owner;
CREATE FUNCTION postona_ai.slot_times_v2(p_frequency jsonb,p_window jsonb)
RETURNS time[] LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE n int; first_min int; last_min int; slots time[];
BEGIN
  IF jsonb_typeof(p_frequency) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_window) IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
  IF (p_frequency-'perDay') <> '{}'::jsonb OR (p_window-ARRAY['start','end']) <> '{}'::jsonb
    OR jsonb_typeof(p_frequency->'perDay') IS DISTINCT FROM 'number'
    OR coalesce(p_frequency->>'perDay','') !~ '^[1-5]$'
    OR jsonb_typeof(p_window->'start') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_window->'end') IS DISTINCT FROM 'string'
    OR coalesce(p_window->>'start','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    OR coalesce(p_window->>'end','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN RETURN NULL; END IF;
  n:=(p_frequency->>'perDay')::int;
  first_min:=extract(epoch FROM (p_window->>'start')::time)::int/60;
  last_min:=extract(epoch FROM (p_window->>'end')::time)::int/60;
  IF first_min>last_min OR (n>1 AND last_min-first_min<30*(n-1)) THEN RETURN NULL; END IF;
  IF n=1 THEN RETURN ARRAY[(p_window->>'start')::time]; END IF;
  SELECT array_agg((time '00:00'+make_interval(mins=>first_min+i*(last_min-first_min)/(n-1))) ORDER BY i)
    INTO slots FROM generate_series(0,n-1) i;
  RETURN slots;
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.slot_times_v2(jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.slot_times_v2(jsonb,jsonb) TO authenticated,postona_ai_daily_runner;

CREATE TABLE postona_ai.generation_claims_v2 (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL, brand_id text NOT NULL, slot_at timestamptz NOT NULL,
  state text NOT NULL CHECK (state IN ('claimed','saved','skipped','failed')),
  items jsonb NOT NULL CHECK (jsonb_typeof(items)='array' AND jsonb_array_length(items) BETWEEN 1 AND 2),
  reason_code text CHECK (reason_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  claimed_at timestamptz NOT NULL, lease_expires_at timestamptz NOT NULL,
  finished_at timestamptz, receipt_id uuid REFERENCES postona_ai.generation_receipts_v2(id),
  UNIQUE(user_id,brand_id,slot_at),
  CHECK ((state='claimed')=(finished_at IS NULL)),
  CHECK ((state='saved')=(receipt_id IS NOT NULL)),
  CHECK (lease_expires_at=claimed_at+interval '10 minutes')
);
CREATE INDEX generation_claims_v2_user_slot ON postona_ai.generation_claims_v2(user_id,slot_at);
CREATE INDEX generation_claims_v2_expiry ON postona_ai.generation_claims_v2(lease_expires_at) WHERE state='claimed';
ALTER TABLE postona_ai.generation_claims_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON postona_ai.generation_claims_v2 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION postona_ai.generation_claim_v2(p_limit int)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE
  v_now timestamptz:=clock_timestamp(); v_today date:=(v_now AT TIME ZONE 'Asia/Tokyo')::date;
  candidate record; v_account public.common_accounts; v_plan postona_ai.plans_v2;
  v_setting postona_ai.settings_v2; v_consent postona_ai.consents_v2;
  v_provider text; v_items jsonb; v_themes jsonb; v_reason text; v_generation text;
  v_id uuid; v_result jsonb:='[]'; v_count int:=0; v_quota_full boolean;
  v_stops jsonb;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN RETURN jsonb_build_object('code','INVALID_ARGUMENT'); END IF;
  -- Preliminary reads only. Recheck every selected party after L1/L2/L3/L4.
  <<candidate_loop>>
  FOR candidate IN
    SELECT DISTINCT s.user_id,s.brand_id, slot.at
    FROM postona_ai.settings_v2 s
    JOIN postona_ai.consents_v2 c ON (c.user_id,c.brand_id,c.provider,c.settings_version)=(s.user_id,s.brand_id,s.provider,s.settings_version)
      AND c.revoked_at IS NULL
    CROSS JOIN LATERAL unnest(postona_ai.slot_times_v2(s.frequency,s.posting_window)) AS t(tm)
    CROSS JOIN generate_series(0,1) AS day(offset_days)
    CROSS JOIN LATERAL (SELECT ((v_today+day.offset_days+t.tm) AT TIME ZONE 'Asia/Tokyo') AS at) slot
    WHERE s.enabled AND c.granted_at<=slot.at AND slot.at BETWEEN v_now-interval '30 minutes' AND v_now+interval '30 minutes'
      AND postona_ai.ai_not_stopped_v2(s.user_id,s.brand_id,s.provider)
      AND NOT EXISTS(SELECT 1 FROM postona_ai.generation_claims_v2 g WHERE (g.user_id,g.brand_id,g.slot_at)=(s.user_id,s.brand_id,slot.at))
      AND NOT EXISTS(SELECT 1 FROM postona_ai.generation_receipts_v2 r WHERE (r.user_id,r.brand_id,r.slot_at)=(s.user_id,s.brand_id,slot.at))
    ORDER BY s.user_id,s.brand_id,slot.at
  LOOP
    EXIT WHEN v_count>=p_limit;
    BEGIN
      v_account:=postona_ai.lifecycle_lock_v2(candidate.user_id);
      CONTINUE WHEN v_account.status IS DISTINCT FROM 'active'
        OR postona_ai.brand_owner_v2(candidate.brand_id) IS DISTINCT FROM candidate.user_id
        OR postona_ai.service_verdict_v2(candidate.user_id,candidate.brand_id,'x_autopost',v_account.lifecycle_version) IS DISTINCT FROM 'active';
      -- lifecycle_lock_v2 serializes all brands of the same person (L1).
      v_stops:=jsonb_build_object('x',postona_ai.lock_controls_v2(candidate.user_id,candidate.brand_id,'x',true),
        'threads',postona_ai.lock_controls_v2(candidate.user_id,candidate.brand_id,'threads',true));
      PERFORM 1 FROM postona_ai.consents_v2 WHERE user_id=candidate.user_id AND brand_id=candidate.brand_id
        AND revoked_at IS NULL ORDER BY provider FOR SHARE;
      PERFORM 1 FROM postona_ai.settings_v2 WHERE user_id=candidate.user_id AND brand_id=candidate.brand_id ORDER BY provider FOR KEY SHARE;
      CONTINUE WHEN EXISTS(SELECT 1 FROM postona_ai.generation_claims_v2 g WHERE (g.user_id,g.brand_id,g.slot_at)=(candidate.user_id,candidate.brand_id,candidate.at))
        OR EXISTS(SELECT 1 FROM postona_ai.generation_receipts_v2 r WHERE (r.user_id,r.brand_id,r.slot_at)=(candidate.user_id,candidate.brand_id,candidate.at));
      SELECT * INTO v_plan FROM postona_ai.plans_v2 WHERE user_id=candidate.user_id;
      v_quota_full:=(SELECT count(*) FROM postona_ai.generation_claims_v2 g WHERE g.user_id=candidate.user_id
        AND (g.slot_at AT TIME ZONE 'Asia/Tokyo')::date=(candidate.at AT TIME ZONE 'Asia/Tokyo')::date AND g.state<>'skipped')
        >=coalesce(v_plan.daily_generation_quota,0);
      v_items:='[]'; v_themes:='[]';
      FOREACH v_provider IN ARRAY ARRAY['x','threads'] LOOP
        SELECT * INTO v_setting FROM postona_ai.settings_v2 WHERE user_id=candidate.user_id AND brand_id=candidate.brand_id AND provider=v_provider;
        CONTINUE WHEN NOT FOUND OR NOT v_setting.enabled OR (v_stops->v_provider->>'stopped')::boolean IS DISTINCT FROM false;
        CONTINUE WHEN ((candidate.at AT TIME ZONE 'Asia/Tokyo')::time=ANY(postona_ai.slot_times_v2(v_setting.frequency,v_setting.posting_window))) IS DISTINCT FROM true;
        SELECT * INTO v_consent FROM postona_ai.consents_v2 WHERE user_id=candidate.user_id AND brand_id=candidate.brand_id AND provider=v_provider AND revoked_at IS NULL;
        CONTINUE WHEN NOT FOUND OR v_consent.granted_at>candidate.at OR v_consent.settings_version<>v_setting.settings_version
          OR v_consent.service_started_at IS DISTINCT FROM postona_ai.service_instance_v2(candidate.user_id);
        v_reason:=NULL;
        IF v_plan.user_id IS NULL THEN v_reason:='PLAN_NOT_FOUND';
        ELSIF v_quota_full THEN v_reason:='PLAN_GENERATION_DAILY_LIMIT';
        ELSIF v_provider='x' AND NOT v_plan.x_allowed THEN v_reason:='PLAN_X_NOT_ALLOWED';
        ELSIF v_provider='threads' AND NOT v_plan.threads_allowed THEN v_reason:='PLAN_THREADS_NOT_ALLOWED';
        ELSIF v_provider='x' AND ((candidate.at AT TIME ZONE 'Asia/Tokyo')::date=v_today AND postona_ai.x_quota_full_v2(candidate.user_id)
          OR (SELECT count(*) FROM postona_x_resv.reservations r WHERE r.user_id=candidate.user_id
            AND (r.scheduled_at AT TIME ZONE 'Asia/Tokyo')::date=(candidate.at AT TIME ZONE 'Asia/Tokyo')::date
            AND r.status NOT IN ('cancelled','expired','failed'))>=5) THEN v_reason:='PLAN_X_DAILY_LIMIT';
        ELSIF NOT postona_ai.social_account_ready_v2(candidate.brand_id,v_provider,v_consent.social_account_id) THEN v_reason:='ACCOUNT_NOT_CONNECTED';
        ELSIF v_provider='x' THEN
          v_generation:=postona_ai.x_access_gate_v2(v_consent.social_account_id);
          IF v_generation='busy' THEN
            CONTINUE candidate_loop WHEN candidate.at>clock_timestamp()+interval '5 minutes';
            v_reason:='CREDENTIAL_BUSY';
          ELSIF v_generation='blocked' OR postona_x_resv.g4_x_account_verified(candidate.user_id,v_consent.social_account_id) IS DISTINCT FROM true THEN
            v_reason:='ACCOUNT_NOT_CONNECTED';
          ELSIF postona_x_resv.x_credential_generation(v_consent.social_account_id) IS DISTINCT FROM v_consent.credential_generation THEN
            v_reason:='CONSENT_GENERATION_MISMATCH';
          END IF;
        ELSE
          IF postona_threads_resv.g4_threads_account_verified(candidate.user_id,v_consent.social_account_id) IS DISTINCT FROM true THEN
            v_reason:='ACCOUNT_NOT_CONNECTED';
          ELSIF postona_threads_resv.threads_credential_generation(v_consent.social_account_id) IS DISTINCT FROM v_consent.credential_generation THEN
            v_reason:='CONSENT_GENERATION_MISMATCH'; END IF;
        END IF;
        IF v_reason IS NULL THEN
          v_items:=v_items||jsonb_build_array(jsonb_build_object('provider',v_provider,'runId',gen_random_uuid(),
            'reservationId',gen_random_uuid(),'consentId',v_consent.id,'settingsVersion',v_setting.settings_version));
          v_themes:=v_themes||jsonb_build_array(jsonb_build_object('provider',v_provider,'theme',v_setting.theme,'tone',v_setting.tone));
        ELSE
          v_items:=v_items||jsonb_build_array(jsonb_build_object('provider',v_provider,'skip',v_reason));
        END IF;
      END LOOP;
      CONTINUE WHEN jsonb_array_length(v_items)=0;
      v_id:=NULL;
      -- No work is returned prior to commit by the caller.
      INSERT INTO postona_ai.generation_claims_v2(user_id,brand_id,slot_at,state,items,reason_code,claimed_at,lease_expires_at,finished_at)
        VALUES(candidate.user_id,candidate.brand_id,candidate.at,CASE WHEN v_themes='[]' THEN 'skipped' ELSE 'claimed' END,v_items,
          CASE WHEN v_themes='[]' THEN 'NO_ELIGIBLE_PROVIDER' END,v_now,v_now+interval '10 minutes',CASE WHEN v_themes='[]' THEN v_now END)
        ON CONFLICT(user_id,brand_id,slot_at) DO NOTHING RETURNING id INTO v_id;
      IF v_id IS NOT NULL THEN
        v_count:=v_count+1;
        IF v_themes<>'[]' THEN
          v_result:=v_result||jsonb_build_array(jsonb_build_object('claimId',v_id,'slotAt',candidate.at,'items',v_themes));
        END IF;
      END IF;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN NULL;
    END;
  END LOOP;
  RETURN jsonb_build_object('code','ok','claims',v_result);
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.generation_claim_v2(int) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION postona_ai.generation_save_v2(p_claim_id uuid,p_bodies jsonb,p_final boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE
  v_claim postona_ai.generation_claims_v2; v_body jsonb; v_item jsonb; v_items jsonb:='[]';
  v_save jsonb; v_receipt postona_ai.generation_receipts_v2; v_runs jsonb; v_skipped jsonb;
  v_provider text; v_reason text; v_failure text; v_final_items jsonb:='[]'; v_reasons jsonb:='{}';
  v_consent postona_ai.consents_v2; v_settings postona_ai.settings_v2; v_instance timestamptz;
  v_sha text;
BEGIN
  IF p_claim_id IS NULL OR p_final IS NULL OR jsonb_typeof(p_bodies) IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('code','INVALID_ARGUMENT'); END IF;
  IF jsonb_array_length(p_bodies) NOT BETWEEN 1 AND 2 THEN RETURN jsonb_build_object('code','INVALID_ARGUMENT'); END IF;
  SELECT * INTO v_claim FROM postona_ai.generation_claims_v2 WHERE id=p_claim_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('code','CLAIM_NOT_FOUND'); END IF;
  PERFORM postona_ai.lifecycle_lock_v2(v_claim.user_id);
  SELECT * INTO v_claim FROM postona_ai.generation_claims_v2 WHERE id=p_claim_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('code','CLAIM_NOT_FOUND'); END IF;
  FOR v_body IN SELECT value FROM jsonb_array_elements(p_bodies) LOOP
    IF jsonb_typeof(v_body) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('code','INVALID_ARGUMENT'); END IF;
    IF (v_body-ARRAY['provider','body'])<>'{}'::jsonb OR jsonb_typeof(v_body->'body') IS DISTINCT FROM 'string'
      OR length(btrim(v_body->>'body'))=0 OR octet_length(v_body->>'body')>16384
      OR coalesce(v_body->>'provider','') NOT IN ('x','threads') THEN RETURN jsonb_build_object('code','INVALID_ARGUMENT'); END IF;
  END LOOP;
  -- Original claim items include pre-generation skips, which never had a body.
  -- Post-generation skips retain only the digest, allowing exact replay of
  -- the original provider set even when only one reservation was saved.
  IF (SELECT count(DISTINCT value->>'provider') FROM jsonb_array_elements(p_bodies))<>jsonb_array_length(p_bodies)
    OR (SELECT count(*) FROM jsonb_array_elements(v_claim.items) WHERE NOT (value ? 'skip') OR value ? 'bodySha256')<>jsonb_array_length(p_bodies) THEN
    RETURN jsonb_build_object('code','CONFLICT');
  END IF;
  FOR v_item IN SELECT value FROM jsonb_array_elements(v_claim.items) WHERE NOT (value ? 'skip') OR value ? 'bodySha256' LOOP
    SELECT value INTO v_body FROM jsonb_array_elements(p_bodies) WHERE value->>'provider'=v_item->>'provider';
    IF NOT FOUND THEN RETURN jsonb_build_object('code','CONFLICT'); END IF;
    v_sha:=encode(sha256(convert_to(v_body->>'body','UTF8')),'hex');
    IF v_item ? 'skip' THEN
      IF v_item->>'bodySha256' IS DISTINCT FROM v_sha THEN RETURN jsonb_build_object('code','CONFLICT'); END IF;
    ELSIF v_claim.state='saved' THEN
      IF NOT EXISTS(SELECT 1 FROM postona_ai.runs_v2 r WHERE r.receipt_id=v_claim.receipt_id
        AND r.id=(v_item->>'runId')::uuid AND r.provider=v_item->>'provider' AND r.body=v_body->>'body') THEN
        RETURN jsonb_build_object('code','CONFLICT'); END IF;
    END IF;
  END LOOP;
  IF v_claim.state='saved' THEN
    NULL; -- reconstruct the exact stored response below
  ELSIF v_claim.state<>'claimed' THEN RETURN jsonb_build_object('code',coalesce(v_claim.reason_code,'CLAIM_NOT_ACTIVE'));
  ELSIF v_claim.lease_expires_at<=clock_timestamp() THEN
    UPDATE postona_ai.generation_claims_v2 SET state='failed',reason_code='GENERATION_RESULT_LOST',finished_at=clock_timestamp() WHERE id=p_claim_id;
    RETURN jsonb_build_object('code','GENERATION_RESULT_LOST');
  ELSE
    -- L1 serializes the person's settings, consent, and service lifecycle
    -- writers. Keep the existing save_internal lock order for reservation
    -- and social-account checks. Provider-local snapshot refusals do not
    -- invalidate the other provider's generated body.
    v_instance:=postona_ai.service_instance_v2(v_claim.user_id);
    FOR v_item IN SELECT value FROM jsonb_array_elements(v_claim.items) WHERE NOT (value ? 'skip') LOOP
      v_provider:=v_item->>'provider';
      SELECT * INTO v_consent FROM postona_ai.consents_v2 WHERE user_id=v_claim.user_id AND brand_id=v_claim.brand_id
        AND provider=v_provider AND revoked_at IS NULL;
      SELECT * INTO v_settings FROM postona_ai.settings_v2 WHERE user_id=v_claim.user_id AND brand_id=v_claim.brand_id AND provider=v_provider;
      v_reason:=NULL;
      IF v_consent.id IS DISTINCT FROM (v_item->>'consentId')::uuid
        OR v_consent.settings_version IS DISTINCT FROM (v_item->>'settingsVersion')::bigint
        OR v_settings.settings_version IS DISTINCT FROM (v_item->>'settingsVersion')::bigint
        OR v_instance IS NULL OR v_consent.service_started_at IS DISTINCT FROM v_instance
        OR v_settings.enabled IS DISTINCT FROM true THEN
        v_reason:='CONSENT_CHANGED';
      ELSIF NOT postona_ai.ai_not_stopped_v2(v_claim.user_id,v_claim.brand_id,v_provider) THEN
        v_reason:='STOPPED';
      ELSIF v_provider='x' AND (v_claim.slot_at AT TIME ZONE 'Asia/Tokyo')::date=(clock_timestamp() AT TIME ZONE 'Asia/Tokyo')::date
        AND postona_ai.x_quota_full_v2(v_claim.user_id) THEN
        v_reason:='PLAN_X_DAILY_LIMIT';
      ELSIF NOT postona_ai.social_account_ready_v2(v_claim.brand_id,v_provider,v_consent.social_account_id) THEN
        v_reason:='ACCOUNT_NOT_CONNECTED';
      END IF;
      IF v_reason IS NOT NULL THEN
        v_reasons:=v_reasons||jsonb_build_object(v_provider,v_reason);
      ELSE
        SELECT value INTO v_body FROM jsonb_array_elements(p_bodies) WHERE value->>'provider'=v_provider;
        v_items:=v_items||jsonb_build_array(v_item||jsonb_build_object('body',v_body->>'body',
          'intentSha256',encode(sha256(convert_to(p_claim_id::text||'|'||v_item::text,'UTF8')),'hex')));
      END IF;
    END LOOP;
    BEGIN
      IF jsonb_array_length(v_items)>0 THEN
        v_save:=postona_ai.save_internal_v2(v_claim.user_id,v_claim.brand_id,v_claim.slot_at,v_items,NULL);
        IF p_final THEN
          -- Only one provider may be removed, and only on the final save.
          -- A second busy/change is handled below without committing a skip.
          v_provider:=CASE v_save->>'code'
            WHEN 'CREDENTIAL_BUSY' THEN 'x'
            WHEN 'CREDENTIAL_CHANGED_DURING_SAVE' THEN v_save->>'provider'
          END;
          IF v_provider IN ('x','threads') AND EXISTS(
            SELECT 1 FROM jsonb_array_elements(v_items) i WHERE i->>'provider'=v_provider) THEN
            v_reasons:=v_reasons||jsonb_build_object(v_provider,v_save->>'code');
            SELECT coalesce(jsonb_agg(i),'[]') INTO v_items FROM jsonb_array_elements(v_items) i WHERE i->>'provider'<>v_provider;
            v_save:=NULL;
            IF jsonb_array_length(v_items)>0 THEN
              v_save:=postona_ai.save_internal_v2(v_claim.user_id,v_claim.brand_id,v_claim.slot_at,v_items,NULL);
            END IF;
          END IF;
        END IF;
        IF v_save->>'code' IN ('CREDENTIAL_BUSY','CREDENTIAL_CHANGED_DURING_SAVE') THEN
          RAISE SQLSTATE 'P2212';
        END IF;
        FOR v_item IN SELECT value FROM jsonb_array_elements(coalesce(v_save->'skipped','[]')) LOOP
          v_reasons:=v_reasons||jsonb_build_object(v_item->>'provider',v_item->>'code');
        END LOOP;
        IF v_save->>'code'='ok' THEN
          -- Any unexpected snapshot mismatch is an invariant violation.
          -- Roll back all reservations in this save, never accept the new consent.
          IF EXISTS(SELECT 1 FROM jsonb_array_elements(v_items) i WHERE NOT (v_reasons ? (i->>'provider')) AND NOT EXISTS(
            SELECT 1 FROM postona_ai.runs_v2 r WHERE r.id=(i->>'runId')::uuid
              AND r.receipt_id=(v_save->>'receiptId')::uuid AND r.consent_id=(i->>'consentId')::uuid
              AND r.settings_version=(i->>'settingsVersion')::bigint)) THEN
            RAISE SQLSTATE 'P2211';
          END IF;
        ELSIF v_save IS NOT NULL THEN
          FOR v_item IN SELECT value FROM jsonb_array_elements(v_items) LOOP
            v_provider:=v_item->>'provider';
            IF NOT (v_reasons ? v_provider) THEN
              v_reasons:=v_reasons||jsonb_build_object(v_provider,coalesce(v_save->>'code','GENERATION_SAVE_FAILED'));
            END IF;
          END LOOP;
        END IF;
      END IF;
      -- Materialize the exact provider outcomes in claim order. Only hashes
      -- of generated-but-unsaved bodies survive.
      FOR v_item IN SELECT value FROM jsonb_array_elements(v_claim.items) LOOP
        v_provider:=v_item->>'provider';
        IF NOT (v_item ? 'skip') AND v_reasons ? v_provider THEN
          SELECT value INTO v_body FROM jsonb_array_elements(p_bodies) WHERE value->>'provider'=v_provider;
          v_reason:=v_reasons->>v_provider;
          v_item:=jsonb_build_object('provider',v_provider,'skip',v_reason,'bodySha256',
            encode(sha256(convert_to(v_body->>'body','UTF8')),'hex'));
          v_failure:=coalesce(v_failure,v_reason);
        END IF;
        v_final_items:=v_final_items||jsonb_build_array(v_item);
      END LOOP;
      IF v_save->>'code'='ok' THEN
        UPDATE postona_ai.generation_claims_v2 SET state='saved',receipt_id=(v_save->>'receiptId')::uuid,
          items=v_final_items,finished_at=clock_timestamp() WHERE id=p_claim_id RETURNING * INTO v_claim;
      ELSE
        v_failure:=coalesce(v_failure,'GENERATION_SAVE_FAILED');
        UPDATE postona_ai.generation_claims_v2 SET state='failed',reason_code=v_failure,items=v_final_items,
          finished_at=clock_timestamp() WHERE id=p_claim_id;
        RETURN jsonb_build_object('code',v_failure);
      END IF;
    EXCEPTION WHEN SQLSTATE 'P2211' THEN
      UPDATE postona_ai.generation_claims_v2 SET state='failed',reason_code='CONSENT_CHANGED',finished_at=clock_timestamp() WHERE id=p_claim_id;
      RETURN jsonb_build_object('code','CONSENT_CHANGED');
    WHEN SQLSTATE 'P2212' OR lock_not_available OR deadlock_detected THEN
      RETURN jsonb_build_object('code','BUSY');
    END;
  END IF;
  SELECT * INTO v_receipt FROM postona_ai.generation_receipts_v2 WHERE id=v_claim.receipt_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('provider',r.provider,'runId',r.id,'reservationId',r.reservation_id,'bodySha256',r.body_sha256)
    ORDER BY r.provider),'[]') INTO v_runs FROM postona_ai.runs_v2 r WHERE r.receipt_id=v_claim.receipt_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('provider',i->>'provider','status','skipped','code',i->>'skip') ORDER BY i->>'provider'),'[]')
    INTO v_skipped FROM jsonb_array_elements(v_claim.items) i WHERE i ? 'skip';
  RETURN jsonb_build_object('code','ok','receiptId',v_receipt.id,'savedXid',v_receipt.saved_xid::text,'runs',v_runs,'skipped',v_skipped);
EXCEPTION WHEN lock_not_available OR deadlock_detected THEN RETURN jsonb_build_object('code','BUSY');
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.generation_save_v2(uuid,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION postona_ai.generation_fail_v2(p_claim_id uuid,p_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
BEGIN
  IF p_claim_id IS NULL OR p_code IS NULL OR p_code NOT IN ('GENERATION_FAILED','GENERATION_TIMEOUT','GENERATION_RESULT_LOST','GENERATION_SAVE_FAILED') THEN
    RETURN jsonb_build_object('code','INVALID_ARGUMENT'); END IF;
  UPDATE postona_ai.generation_claims_v2 SET state='failed',
    reason_code=CASE WHEN lease_expires_at<=clock_timestamp() THEN 'GENERATION_RESULT_LOST' ELSE p_code END,
    finished_at=clock_timestamp() WHERE id=p_claim_id AND state='claimed';
  RETURN jsonb_build_object('code',CASE WHEN FOUND THEN 'ok' ELSE 'CLAIM_NOT_ACTIVE' END);
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.generation_fail_v2(uuid,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION postona_ai.generation_sweep_v2()
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE n int;
BEGIN
  UPDATE postona_ai.generation_claims_v2 SET state='failed',reason_code='GENERATION_RESULT_LOST',finished_at=clock_timestamp()
    WHERE state='claimed' AND lease_expires_at<=clock_timestamp();
  GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.generation_sweep_v2() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.generation_claim_v2(int),postona_ai.generation_save_v2(uuid,jsonb,boolean),
  postona_ai.generation_fail_v2(uuid,text),postona_ai.generation_sweep_v2() TO postona_ai_daily_runner;
RESET ROLE;

SET LOCAL ROLE postona_ai_g3_owner;
CREATE FUNCTION postona_ai.due_runs_v2(p_limit int)
RETURNS TABLE(run_id uuid,provider text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
  WITH due AS (
    SELECT r.ai_run_id AS id,'x'::text AS sns,r.user_id,r.scheduled_at FROM postona_x_resv.reservations r
      WHERE r.ai_run_id IS NOT NULL AND r.status='planned' AND r.scheduled_at<=statement_timestamp() AND r.expires_at>statement_timestamp()
    UNION ALL
    SELECT r.ai_run_id,'threads',r.user_id,r.scheduled_at FROM postona_threads_resv.reservations r
      WHERE r.ai_run_id IS NOT NULL AND r.status='planned' AND r.scheduled_at<=statement_timestamp()
        AND r.scheduled_at+interval '6 hours'>statement_timestamp()
  ), ranked AS (
    SELECT *,row_number() OVER(PARTITION BY user_id ORDER BY scheduled_at,id) AS n FROM due
  )
  SELECT id,sns FROM ranked WHERE p_limit BETWEEN 1 AND 50 ORDER BY n,scheduled_at,user_id,id
    LIMIT CASE WHEN p_limit BETWEEN 1 AND 50 THEN p_limit ELSE 0 END;
$$;
REVOKE ALL ON FUNCTION postona_ai.due_runs_v2(int) FROM PUBLIC,anon,authenticated,service_role;

-- Lock order L2 -> L7 -> L8 -> L9, as credential_begin_v2. This check
-- returns no credential and cannot issue a second credential.
CREATE FUNCTION postona_ai.m3b_threads_context(p_reservation_id uuid,p_attempt_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE v_start postona_ai.daily_starts_v2; v_stop jsonb; v_status text; v_lease uuid; v_expiry timestamptz; v_lifecycle bigint; v_identity text;
BEGIN
  SELECT * INTO v_start FROM postona_ai.daily_starts_v2 WHERE reservation_id=p_reservation_id AND provider='threads' AND attempt_token=p_attempt_token;
  IF NOT FOUND THEN RETURN jsonb_build_object('code','START_NOT_ACTIVE'); END IF;
  v_stop:=postona_ai.stop_lock_v2(v_start.user_id,v_start.brand_id,'threads');
  SELECT status,lease_token,lease_expires_at,bound_lifecycle_version INTO v_status,v_lease,v_expiry,v_lifecycle
    FROM postona_threads_resv.reservations WHERE id=p_reservation_id AND ai_run_id=v_start.ai_run_id
      AND user_id=v_start.user_id AND brand_id=v_start.brand_id AND social_account_id=v_start.social_account_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('code','START_NOT_ACTIVE'); END IF;
  SELECT * INTO v_start FROM postona_ai.daily_starts_v2 WHERE reservation_id=p_reservation_id FOR UPDATE;
  IF NOT FOUND OR v_start.provider<>'threads' OR v_start.attempt_token IS DISTINCT FROM p_attempt_token
    OR v_start.outcome<>'started' OR v_start.credential_issued_at IS NULL OR v_status IS DISTINCT FROM 'claimed'
    OR v_lease IS DISTINCT FROM p_attempt_token THEN RETURN jsonb_build_object('code','START_NOT_ACTIVE'); END IF;
  IF (v_stop->>'stopped')::boolean IS DISTINCT FROM false OR (v_stop->>'epochAll')::bigint IS DISTINCT FROM v_start.stop_epoch_all
    OR (v_stop->>'epochProvider')::bigint IS DISTINCT FROM v_start.stop_epoch_provider THEN RETURN jsonb_build_object('code','STOPPED_AFTER_START'); END IF;
  IF postona_ai.service_verdict_v2(v_start.user_id,v_start.brand_id,'x_autopost',v_lifecycle) IS DISTINCT FROM 'active' THEN
    RETURN jsonb_build_object('code','SERVICE_NOT_ACTIVE'); END IF;
  IF v_expiry IS NULL OR least(v_expiry,v_start.lease_expires_at)<clock_timestamp()+interval '25 seconds' THEN
    RETURN jsonb_build_object('code','LEASE_TOO_SHORT'); END IF;
  v_identity:=postona_ai.m3b_threads_identity_internal(v_start.user_id,v_start.brand_id,v_start.social_account_id,v_start.credential_generation);
  IF v_identity IS NULL THEN RETURN jsonb_build_object('code','CREDENTIAL_GENERATION_CHANGED'); END IF;
  RETURN jsonb_build_object('code','ok','threadsUserId',v_identity);
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.m3b_threads_context(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION postona_ai.threads_send_identity_v2(p_reservation_id uuid,p_attempt_token uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
  SELECT postona_ai.m3b_threads_context(p_reservation_id,p_attempt_token);
$$;
CREATE FUNCTION postona_ai.publish_check_v2(p_reservation_id uuid,p_attempt_token uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
  SELECT jsonb_build_object('code',postona_ai.m3b_threads_context(p_reservation_id,p_attempt_token)->>'code');
$$;
REVOKE ALL ON FUNCTION postona_ai.threads_send_identity_v2(uuid,uuid),postona_ai.publish_check_v2(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.due_runs_v2(int),postona_ai.threads_send_identity_v2(uuid,uuid),postona_ai.publish_check_v2(uuid,uuid) TO postona_resv_worker;
RESET ROLE;
REVOKE CREATE ON SCHEMA postona_ai FROM postona_ai_g5_owner,postona_ai_g3_owner;
REVOKE postona_ai_g5_owner,postona_ai_g3_owner,postona_ai_stop_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
COMMIT;
