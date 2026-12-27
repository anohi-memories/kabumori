-- POSTONA M7 local candidate. No policy rows are seeded.
BEGIN;
SET LOCAL search_path='';
SET LOCAL lock_timeout='3s';

DO $$
BEGIN
  IF session_user IS DISTINCT FROM current_user
     OR (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) IS DISTINCT FROM false
     OR NOT EXISTS (
       SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure('postona_ai.generation_ai_ledger_internal_v2(text,uuid,integer,uuid,timestamptz,text,numeric,jsonb)')
         AND p.proowner=current_user::regrole::oid AND p.prosecdef
         AND p.proconfig @> ARRAY['search_path=""','lock_timeout=3s']
         AND md5(p.prosrc)='a0213c51e77e8bb54db09364095b6f62'
     ) THEN
    RAISE EXCEPTION 'POSTONA_M7_LEDGER_PRECONDITION';
  END IF;
  IF EXISTS (SELECT 1 FROM ai_ledger.reservations r
    WHERE r.request_id LIKE 'postona-auto:%' AND r.application='postona'
      AND r.feature='post_generation' AND r.logical_role='postona.post.generate') THEN
    RAISE EXCEPTION 'POSTONA_M7_LEGACY_RESERVATIONS';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION postona_ai.generation_ai_ledger_internal_v2(
  p_action text,p_claim_id uuid,p_attempt integer,p_user uuid,p_lease_expires_at timestamptz,
  p_model text,p_amount_usd numeric,p_result jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE
  v_request text;
  v_res ai_ledger.reservations;
  v_user uuid;
  v_result jsonb;
  v_reason text;
  v_required_policies uuid[];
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
        AND r.application='postona' AND r.feature='autopilot_generation' AND r.logical_role='postona.autopilot.generate'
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
        AND r.provider='openai' AND r.application='postona' AND r.feature='autopilot_generation'
        AND r.logical_role='postona.autopilot.generate' AND r.subject_kind='user'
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
  ELSE
    -- Lookup after acquiring the subject's advisory lock. If erasure changed
    -- the row's subject while we waited, no stale identity is used.
    SELECT * INTO v_res FROM ai_ledger.reservations r
      WHERE r.request_id=v_request AND r.attempt=p_attempt AND r.user_id=v_user AND r.brand_id IS NULL
        AND r.provider='openai' AND r.application='postona' AND r.feature='autopilot_generation'
        AND r.logical_role='postona.autopilot.generate' AND r.subject_kind='user' FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('code','RESERVATION_NOT_FOUND'); END IF;
  END IF;
  IF p_action IN ('reserve','mark_sent') THEN
    SELECT array_agg(p.id ORDER BY p.policy_key) INTO v_required_policies
    FROM ai_ledger.budget_policies p
    WHERE ((p.policy_key='postona.autopilot.all.day' AND NOT p.per_user)
        OR (p.policy_key='postona.autopilot.user.day' AND p.per_user))
      AND p.scope_provider='openai' AND p.scope_application='postona'
      AND p.scope_feature='autopilot_generation' AND p.scope_logical_role='postona.autopilot.generate'
      AND p.scope_subject_kind='user' AND p.scope_model IS NULL
      AND p.scope_brand_id IS NULL AND p.scope_user_id IS NULL AND NOT p.per_brand
      AND p.period='day' AND p.enabled
      AND p.max_estimated_usd>0 AND p.max_calls>0 AND p.max_usd_per_call>0;
    IF cardinality(v_required_policies) IS DISTINCT FROM 2
       OR (p_action='mark_sent' AND (SELECT count(DISTINCT b.policy_id)
         FROM ai_ledger.budget_buckets b WHERE b.id=ANY(v_res.bucket_ids)
           AND b.policy_id=ANY(v_required_policies))<>2) THEN
      IF p_action='reserve' THEN RETURN jsonb_build_object('code','NO_MATCHING_POLICY'); END IF;
      RETURN jsonb_build_object('code','SEND_NOT_CONFIRMED','maySend',false);
    END IF;
  END IF;
  IF p_action='reserve' THEN
    v_result:=public.ai_ledger_reserve(jsonb_build_object(
      'request_id',v_request,'attempt',p_attempt,'provider','openai','model',p_model,
      'application','postona','feature','autopilot_generation','logical_role','postona.autopilot.generate',
      'subject_kind','user','user_id',v_user,'amount_usd',p_amount_usd));
    IF v_result->'allowed'='true'::jsonb THEN
      RETURN jsonb_build_object('code','ok');
    END IF;
    v_reason:=v_result->>'reason';
    RETURN jsonb_build_object('code',CASE WHEN v_reason IN ('NO_MATCHING_POLICY','CALL_LIMIT','COST_LIMIT',
      'PER_CALL_LIMIT','ATTEMPT_IN_FLIGHT','ATTEMPT_FINALIZED') THEN v_reason ELSE 'LEDGER_DENIED' END);
  ELSIF p_action='mark_sent' THEN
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

CREATE FUNCTION postona_ai.generation_ledger_recover_v2(p_limit integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE
  v_ids uuid[];
  v_row ai_ledger.reservations;
  v_at timestamptz:=statement_timestamp();
  v_released integer:=0;
  v_unknown integer:=0;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RETURN jsonb_build_object('code','INVALID_ARGUMENT','released',0,'unknown',0);
  END IF;
  SELECT array_agg(c.id) INTO v_ids FROM (
    SELECT r.id
    FROM ai_ledger.reservations r
    WHERE r.provider='openai' AND r.application='postona'
      AND r.feature='autopilot_generation' AND r.logical_role='postona.autopilot.generate'
      AND r.subject_kind='user' AND r.brand_id IS NULL
      AND r.request_id ~ '^postona-auto:[0-9a-f]{64}$' AND r.attempt IN (1,2)
      AND ((r.status='reserved' AND r.expires_at<=v_at)
        OR (r.status='sent' AND r.sent_at<=v_at-interval '15 minutes'))
    ORDER BY CASE r.status WHEN 'reserved' THEN r.expires_at ELSE r.sent_at+interval '15 minutes' END,r.id
    LIMIT p_limit FOR UPDATE SKIP LOCKED
  ) c;

  -- Acquire the union of bucket locks in the same ID order used by reserve and settle.
  PERFORM 1 FROM ai_ledger.budget_buckets b
    WHERE b.id IN (SELECT unnest(r.bucket_ids) FROM ai_ledger.reservations r WHERE r.id=ANY(v_ids))
    ORDER BY b.id FOR UPDATE;
  FOR v_row IN SELECT r.* FROM ai_ledger.reservations r WHERE r.id=ANY(v_ids) ORDER BY r.id LOOP
    IF v_row.status='reserved' THEN
      PERFORM ai_ledger.release_locked(v_row);
      v_released:=v_released+1;
    ELSE
      PERFORM ai_ledger.finalize_locked(v_row,'unknown','upper_bound',v_row.reserved_usd,NULL,NULL,NULL,
        NULL,NULL,NULL,NULL,'RECOVERED_UNKNOWN',NULL,NULL,NULL,'recovered');
      v_unknown:=v_unknown+1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('code','ok','released',v_released,'unknown',v_unknown);
EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
  RETURN jsonb_build_object('code','BUSY','released',0,'unknown',0);
END;
$$;

REVOKE ALL ON FUNCTION postona_ai.generation_ledger_recover_v2(integer)
  FROM PUBLIC,anon,authenticated,service_role,postona_resv_worker;
GRANT EXECUTE ON FUNCTION postona_ai.generation_ledger_recover_v2(integer) TO postona_ai_daily_runner;
COMMIT;
