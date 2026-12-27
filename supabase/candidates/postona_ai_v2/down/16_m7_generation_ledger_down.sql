-- Restore the exact candidate 14 function body.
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
         AND md5(p.prosrc)='7083d53b868dcb463aae9db5f536a309'
     ) THEN
    RAISE EXCEPTION 'POSTONA_M7_LEDGER_PRECONDITION';
  END IF;
  IF EXISTS (SELECT 1 FROM ai_ledger.reservations r
    WHERE r.request_id LIKE 'postona-auto:%' AND r.application='postona'
      AND r.feature='autopilot_generation' AND r.logical_role='postona.autopilot.generate' AND r.status IN ('reserved','sent')) THEN
    RAISE EXCEPTION 'POSTONA_M7_OPEN_RESERVATIONS';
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

DROP FUNCTION postona_ai.generation_ledger_recover_v2(integer);
COMMIT;
