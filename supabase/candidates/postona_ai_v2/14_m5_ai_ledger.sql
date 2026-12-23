-- POSTONA M5 claim-bound common AI ledger authority, design 35 §3.
-- Candidate for an isolated PG17 world only.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
DO $$
DECLARE v_owner oid := current_user::regrole::oid;
BEGIN
  IF (SELECT rolsuper FROM pg_catalog.pg_roles WHERE oid=v_owner) IS DISTINCT FROM false
     OR session_user IS DISTINCT FROM current_user
     OR (SELECT relowner FROM pg_catalog.pg_class WHERE oid='postona_x_resv.reservations'::regclass) IS DISTINCT FROM v_owner
     OR (SELECT relowner FROM pg_catalog.pg_class WHERE oid=to_regclass('postona_ai.generation_claims_v2'))
       IS DISTINCT FROM 'postona_ai_g5_owner'::regrole::oid THEN
    RAISE EXCEPTION 'POSTONA_AI_V2_WORLD_OWNER_REQUIRED';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(ARRAY['ai_ledger','ai_calls']) n(name)
      WHERE (SELECT nspowner FROM pg_catalog.pg_namespace WHERE nspname=n.name) IS DISTINCT FROM v_owner)
     OR EXISTS (SELECT 1 FROM unnest(ARRAY['ai_ledger.reservations','ai_ledger.usage_events']) t(name)
      WHERE (SELECT relowner FROM pg_catalog.pg_class WHERE oid=to_regclass(t.name)) IS DISTINCT FROM v_owner)
     OR EXISTS (SELECT 1 FROM unnest(ARRAY['public.ai_ledger_reserve(jsonb)','public.ai_ledger_mark_sent(jsonb)',
        'public.ai_ledger_settle(jsonb)','public.ai_ledger_release(jsonb)']) f(name)
      WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure(f.name)
        AND p.proowner=v_owner AND p.prosecdef AND p.proconfig @> ARRAY['search_path=""'])) THEN
    RAISE EXCEPTION 'POSTONA_M5_LEDGER_OWNER_REQUIRED';
  END IF;
END;
$$;

-- Ledger boundary. Only G5's internal authorization path can call this
-- WORLD-owned function. No ledger grants or new data tables are introduced.
CREATE FUNCTION postona_ai.generation_ai_ledger_internal_v2(
  p_action text,p_claim_id uuid,p_attempt integer,p_user uuid,p_lease_expires_at timestamptz,
  p_model text,p_amount_usd numeric,p_result jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE
  v_request text;
  v_res ai_ledger.reservations;
  v_user uuid;
  v_result jsonb;
  v_reason text;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RETURN jsonb_build_object('code','ISOLATION_REQUIRED');
  END IF;
  IF p_claim_id IS NULL OR p_attempt IS NULL OR p_attempt NOT IN (1,2)
     OR p_action IS NULL OR p_action NOT IN ('reserve','mark_sent','settle','release') THEN
    RETURN jsonb_build_object('code','INVALID_ARGUMENT');
  END IF;
  v_request:='postona-auto:'||encode(sha256(convert_to('postona-autopilot-generation:'||p_claim_id::text,'UTF8')),'hex');
  IF p_action IN ('reserve','mark_sent') THEN
    IF p_user IS NULL OR p_lease_expires_at IS NULL THEN RETURN jsonb_build_object('code','CLAIM_NOT_ELIGIBLE'); END IF;
    v_user:=p_user;
  ELSE
    -- The claim may already have been deleted. Only the matching ledger
    -- identity supplies the original subject; the caller cannot select it.
    SELECT r.user_id INTO v_user FROM ai_ledger.reservations r
      WHERE r.request_id=v_request AND r.attempt=p_attempt AND r.provider='openai'
        AND r.application='postona' AND r.feature='post_generation' AND r.logical_role='postona.post.generate'
        AND r.subject_kind='user' AND r.brand_id IS NULL;
    IF v_user IS NULL THEN RETURN jsonb_build_object('code','RESERVATION_NOT_FOUND'); END IF;
  END IF;
  -- Same advisory key as ai_ledger_erase_user, before acquiring any
  -- ledger row or budget lock. Erasure cannot race an authorized reserve.
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('ai_calls:user:'||v_user::text,0));
  IF p_action IN ('reserve','mark_sent') AND p_lease_expires_at<clock_timestamp()+interval '60 seconds' THEN
    RETURN jsonb_build_object('code','CLAIM_NOT_ELIGIBLE');
  END IF;
  IF p_action IN ('reserve','mark_sent') AND p_attempt=2 AND NOT EXISTS (
    SELECT 1 FROM ai_ledger.reservations r JOIN ai_ledger.usage_events e ON e.reservation_id=r.id
      WHERE r.request_id=v_request AND r.attempt=1 AND r.user_id=v_user AND r.brand_id IS NULL
        AND r.provider='openai' AND r.application='postona' AND r.feature='post_generation'
        AND r.logical_role='postona.post.generate' AND r.subject_kind='user'
        AND r.status='settled' AND r.sent_at IS NOT NULL
        AND e.http_status=429 AND e.outcome='failed' AND e.cost_basis='measured' AND e.estimated_cost_usd=0
  ) THEN
    RETURN jsonb_build_object('code','RETRY_NOT_ALLOWED');
  END IF;
  IF p_action='reserve' THEN
    IF p_model IS NULL OR p_model !~ '^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$'
       OR p_amount_usd IS NULL OR NOT (p_amount_usd>0 AND p_amount_usd<=1000) THEN
      RETURN jsonb_build_object('code','INVALID_ARGUMENT');
    END IF;
    -- The common reserve RPC normally acquires this lock itself. Obtain it
    -- before one last wall-clock lease check (and never take a row first).
    PERFORM pg_advisory_xact_lock(hashtextextended('ai_ledger:reserve',0));
    IF p_lease_expires_at<clock_timestamp()+interval '60 seconds' THEN
      RETURN jsonb_build_object('code','CLAIM_NOT_ELIGIBLE');
    END IF;
    v_result:=public.ai_ledger_reserve(jsonb_build_object(
      'request_id',v_request,'attempt',p_attempt,'provider','openai','model',p_model,
      'application','postona','feature','post_generation','logical_role','postona.post.generate',
      'subject_kind','user','user_id',v_user,'amount_usd',p_amount_usd));
    IF v_result->'allowed'='true'::jsonb THEN
      RETURN jsonb_build_object('code','ok');
    END IF;
    v_reason:=v_result->>'reason';
    RETURN jsonb_build_object('code',CASE WHEN v_reason IN ('NO_MATCHING_POLICY','CALL_LIMIT','COST_LIMIT',
      'PER_CALL_LIMIT','ATTEMPT_IN_FLIGHT','ATTEMPT_FINALIZED') THEN v_reason ELSE 'LEDGER_DENIED' END);
  END IF;
  -- Lookup after acquiring the subject's advisory lock. If erasure changed
  -- the row's subject while we waited, no stale identity is used.
  SELECT * INTO v_res FROM ai_ledger.reservations r
    WHERE r.request_id=v_request AND r.attempt=p_attempt AND r.user_id=v_user AND r.brand_id IS NULL
      AND r.provider='openai' AND r.application='postona' AND r.feature='post_generation'
      AND r.logical_role='postona.post.generate' AND r.subject_kind='user' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('code','RESERVATION_NOT_FOUND'); END IF;
  IF p_action='mark_sent' THEN
    IF p_lease_expires_at<clock_timestamp()+interval '60 seconds' THEN
      RETURN jsonb_build_object('code','CLAIM_NOT_ELIGIBLE');
    END IF;
    v_result:=public.ai_ledger_mark_sent(jsonb_build_object('reservation_id',v_res.id));
    IF v_result->'may_send'='true'::jsonb THEN RETURN jsonb_build_object('code','ok','maySend',true); END IF;
    RETURN jsonb_build_object('code','SEND_NOT_CONFIRMED','maySend',false);
  ELSIF p_action='settle' THEN
    -- This M5 path never settles a provably-unsent hold, even though the
    -- shared ledger supports older consumers that settle without mark_sent.
    IF v_res.sent_at IS NULL OR v_res.status NOT IN ('sent','settled','unknown') THEN
      RETURN jsonb_build_object('code','SEND_NOT_CONFIRMED');
    END IF;
    IF jsonb_typeof(p_result) IS DISTINCT FROM 'object' OR
      (p_result-ARRAY['outcome','cost_basis','estimated_cost_usd','price_catalog_version','latency_ms',
        'input_tokens','cache_read_input_tokens','cache_write_5m_input_tokens','cache_write_1h_input_tokens',
        'output_tokens','reasoning_output_tokens','actual_model','error_code','provider_request_id','http_status'])<>'{}'::jsonb THEN
      RETURN jsonb_build_object('code','INVALID_ARGUMENT');
    END IF;
    v_result:=public.ai_ledger_settle(p_result||jsonb_build_object('reservation_id',v_res.id));
    IF v_result->>'status' IN ('settled','unknown') THEN RETURN jsonb_build_object('code','ok'); END IF;
    RETURN jsonb_build_object('code','LEDGER_DENIED');
  ELSE
    v_result:=public.ai_ledger_release(jsonb_build_object('reservation_id',v_res.id));
    RETURN jsonb_build_object('code','ok','released',v_result->>'status'='released');
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.generation_ai_ledger_internal_v2(text,uuid,integer,uuid,timestamptz,text,numeric,jsonb)
  FROM PUBLIC,anon,authenticated,service_role,postona_ai_daily_runner;
GRANT EXECUTE ON FUNCTION postona_ai.generation_ai_ledger_internal_v2(text,uuid,integer,uuid,timestamptz,text,numeric,jsonb)
  TO postona_ai_g5_owner;

GRANT postona_ai_g5_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
GRANT CREATE ON SCHEMA postona_ai TO postona_ai_g5_owner;
SET LOCAL ROLE postona_ai_g5_owner;

-- L1 first, then the claim, then its consent and settings snapshots.
-- Every normal stop, settings and service-lifecycle writer takes L1.
CREATE FUNCTION postona_ai.generation_ai_authorize_v2(p_claim_id uuid)
RETURNS postona_ai.generation_claims_v2 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE
  v_user uuid;
  v_account public.common_accounts;
  v_claim postona_ai.generation_claims_v2;
  v_instance timestamptz;
  v_item jsonb;
  v_provider text;
BEGIN
  SELECT user_id INTO v_user FROM postona_ai.generation_claims_v2 WHERE id=p_claim_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_account:=postona_ai.lifecycle_lock_v2(v_user);
  SELECT * INTO v_claim FROM postona_ai.generation_claims_v2 WHERE id=p_claim_id FOR UPDATE;
  IF NOT FOUND OR v_claim.user_id IS DISTINCT FROM v_user OR v_claim.state<>'claimed'
     OR v_claim.lease_expires_at<clock_timestamp()+interval '60 seconds'
     OR v_account.user_id IS DISTINCT FROM v_user OR v_account.status IS DISTINCT FROM 'active'
     OR postona_ai.brand_owner_v2(v_claim.brand_id) IS DISTINCT FROM v_user
     OR postona_ai.service_verdict_v2(v_user,v_claim.brand_id,'x_autopost',v_account.lifecycle_version) IS DISTINCT FROM 'active' THEN
    RETURN NULL;
  END IF;
  v_instance:=postona_ai.service_instance_v2(v_user);
  IF v_instance IS NULL THEN RETURN NULL; END IF;
  FOR v_item IN SELECT value FROM jsonb_array_elements(v_claim.items) WHERE NOT (value ? 'skip') LOOP
    v_provider:=v_item->>'provider';
    IF v_provider NOT IN ('x','threads') OR v_provider IS NULL
       OR coalesce(v_item->>'consentId','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
       OR coalesce(v_item->>'settingsVersion','') !~ '^[1-9][0-9]{0,18}$' THEN CONTINUE; END IF;
    IF postona_ai.ai_not_stopped_v2(v_user,v_claim.brand_id,v_provider) IS DISTINCT FROM true THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM postona_ai.consents_v2 c JOIN postona_ai.settings_v2 s
      ON (s.user_id,s.brand_id,s.provider,s.settings_version)=(c.user_id,c.brand_id,c.provider,c.settings_version)
      WHERE c.user_id=v_user AND c.brand_id=v_claim.brand_id AND c.provider=v_provider
        AND c.id=(v_item->>'consentId')::uuid AND c.settings_version::text=v_item->>'settingsVersion'
        AND c.revoked_at IS NULL AND c.service_started_at=v_instance AND s.enabled) THEN
      RETURN v_claim;
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.generation_ai_authorize_v2(uuid) FROM PUBLIC,anon,authenticated,service_role,postona_ai_daily_runner;

CREATE FUNCTION postona_ai.generation_ai_reserve_v2(p_claim_id uuid,p_attempt integer,p_model text,p_amount_usd numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE v_claim postona_ai.generation_claims_v2;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN RETURN jsonb_build_object('code','ISOLATION_REQUIRED'); END IF;
  IF p_claim_id IS NULL OR p_attempt IS NULL OR p_attempt NOT IN (1,2) THEN RETURN jsonb_build_object('code','INVALID_ARGUMENT'); END IF;
  v_claim:=postona_ai.generation_ai_authorize_v2(p_claim_id);
  IF v_claim.id IS NULL THEN RETURN jsonb_build_object('code','CLAIM_NOT_ELIGIBLE'); END IF;
  RETURN postona_ai.generation_ai_ledger_internal_v2('reserve',p_claim_id,p_attempt,v_claim.user_id,v_claim.lease_expires_at,p_model,p_amount_usd,NULL);
EXCEPTION WHEN lock_not_available OR deadlock_detected THEN RETURN jsonb_build_object('code','BUSY');
  WHEN invalid_parameter_value OR numeric_value_out_of_range OR invalid_text_representation THEN RETURN jsonb_build_object('code','INVALID_ARGUMENT');
  WHEN OTHERS THEN RETURN jsonb_build_object('code','LEDGER_UNAVAILABLE');
END;
$$;
CREATE FUNCTION postona_ai.generation_ai_mark_sent_v2(p_claim_id uuid,p_attempt integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE v_claim postona_ai.generation_claims_v2;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN RETURN jsonb_build_object('code','ISOLATION_REQUIRED'); END IF;
  IF p_claim_id IS NULL OR p_attempt IS NULL OR p_attempt NOT IN (1,2) THEN RETURN jsonb_build_object('code','INVALID_ARGUMENT'); END IF;
  v_claim:=postona_ai.generation_ai_authorize_v2(p_claim_id);
  IF v_claim.id IS NULL THEN RETURN jsonb_build_object('code','CLAIM_NOT_ELIGIBLE'); END IF;
  RETURN postona_ai.generation_ai_ledger_internal_v2('mark_sent',p_claim_id,p_attempt,v_claim.user_id,v_claim.lease_expires_at,NULL,NULL,NULL);
EXCEPTION WHEN lock_not_available OR deadlock_detected THEN RETURN jsonb_build_object('code','BUSY');
  WHEN OTHERS THEN RETURN jsonb_build_object('code','LEDGER_UNAVAILABLE');
END;
$$;
CREATE FUNCTION postona_ai.generation_ai_settle_v2(p_claim_id uuid,p_attempt integer,p_result jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
BEGIN
  RETURN postona_ai.generation_ai_ledger_internal_v2('settle',p_claim_id,p_attempt,NULL,NULL,NULL,NULL,p_result);
EXCEPTION WHEN lock_not_available OR deadlock_detected THEN RETURN jsonb_build_object('code','BUSY');
  WHEN invalid_parameter_value OR numeric_value_out_of_range OR invalid_text_representation THEN RETURN jsonb_build_object('code','INVALID_ARGUMENT');
  WHEN OTHERS THEN RETURN jsonb_build_object('code','LEDGER_UNAVAILABLE');
END;
$$;
CREATE FUNCTION postona_ai.generation_ai_release_v2(p_claim_id uuid,p_attempt integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
BEGIN
  RETURN postona_ai.generation_ai_ledger_internal_v2('release',p_claim_id,p_attempt,NULL,NULL,NULL,NULL,NULL);
EXCEPTION WHEN lock_not_available OR deadlock_detected THEN RETURN jsonb_build_object('code','BUSY');
  WHEN OTHERS THEN RETURN jsonb_build_object('code','LEDGER_UNAVAILABLE');
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.generation_ai_reserve_v2(uuid,integer,text,numeric),
 postona_ai.generation_ai_mark_sent_v2(uuid,integer),postona_ai.generation_ai_settle_v2(uuid,integer,jsonb),
 postona_ai.generation_ai_release_v2(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.generation_ai_reserve_v2(uuid,integer,text,numeric),
 postona_ai.generation_ai_mark_sent_v2(uuid,integer),postona_ai.generation_ai_settle_v2(uuid,integer,jsonb),
 postona_ai.generation_ai_release_v2(uuid,integer) TO postona_ai_daily_runner;
RESET ROLE;
REVOKE CREATE ON SCHEMA postona_ai FROM postona_ai_g5_owner;
REVOKE postona_ai_g5_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
COMMIT;
