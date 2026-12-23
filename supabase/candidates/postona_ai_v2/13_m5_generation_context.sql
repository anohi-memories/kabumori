-- POSTONA M5 generation history, design 31 §4.1. Disposable PG17 only.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
DO $$
BEGIN
  IF (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname=current_user) IS DISTINCT FROM false
     OR session_user IS DISTINCT FROM current_user
     OR (SELECT relowner FROM pg_catalog.pg_class WHERE oid='postona_x_resv.reservations'::regclass)
       IS DISTINCT FROM current_user::regrole::oid THEN
    RAISE EXCEPTION 'POSTONA_AI_V2_WORLD_OWNER_REQUIRED';
  END IF;
  IF (SELECT relowner FROM pg_catalog.pg_class WHERE oid=to_regclass('postona_ai.generation_claims_v2'))
       IS DISTINCT FROM 'postona_ai_g5_owner'::regrole::oid
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p
       WHERE p.oid=to_regprocedure('postona_ai.m4b_active_instance_v2(uuid,text)')
         AND p.proowner=current_user::regrole::oid AND p.prosecdef AND p.provolatile='s'
         AND p.proconfig @> ARRAY['search_path=""']) THEN
    RAISE EXCEPTION 'POSTONA_M5_PRECONDITION_MISSING';
  END IF;
END;
$$;

-- Read the active account / service binding through the existing WORLD_OWNER
-- helper; no new table privileges are needed.
GRANT EXECUTE ON FUNCTION postona_ai.m4b_active_instance_v2(uuid,text) TO postona_ai_g5_owner;
GRANT postona_ai_g5_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
GRANT CREATE ON SCHEMA postona_ai TO postona_ai_g5_owner;
SET LOCAL ROLE postona_ai_g5_owner;
CREATE FUNCTION postona_ai.generation_context_v2(p_claim_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_claim postona_ai.generation_claims_v2;
  v_instance timestamptz;
  v_now timestamptz:=clock_timestamp();
  v_providers text[];
  v_provider text;
  v_history jsonb;
  v_result jsonb:='{}'::jsonb;
BEGIN
  SELECT * INTO v_claim FROM postona_ai.generation_claims_v2 g
    WHERE g.id=p_claim_id AND g.state='claimed' AND g.lease_expires_at>v_now;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Personal histories belong to the authoritative claim, never a supplied
  -- user, brand or account selector. A service already ended is ineligible.
  v_instance:=postona_ai.m4b_active_instance_v2(v_claim.user_id,v_claim.brand_id);
  IF v_instance IS NULL THEN RETURN NULL; END IF;
  SELECT array_agg(i.value->>'provider' ORDER BY i.n) INTO v_providers
    FROM jsonb_array_elements(v_claim.items) WITH ORDINALITY AS i(value,n)
    WHERE NOT (i.value ? 'skip');
  IF coalesce(cardinality(v_providers),0) NOT BETWEEN 1 AND 2
     OR EXISTS (SELECT 1 FROM unnest(v_providers) AS p(provider)
       WHERE p.provider IS NULL OR p.provider NOT IN ('x','threads'))
     OR (SELECT count(DISTINCT p.provider) FROM unnest(v_providers) AS p(provider))<>cardinality(v_providers) THEN
    RETURN NULL;
  END IF;
  FOREACH v_provider IN ARRAY v_providers LOOP
    -- Runs contain the auto-generated body even when X's reservation row has
    -- no body. A receipt supplies the slot time. Keep historical consents
    -- from this service instance, including revoked consent in this instance.
    SELECT coalesce(jsonb_agg(h.body ORDER BY h.slot_at DESC,h.id),'[]'::jsonb) INTO v_history
    FROM (
      SELECT r.body,gr.slot_at,r.id FROM postona_ai.runs_v2 r
      JOIN postona_ai.generation_receipts_v2 gr ON gr.id=r.receipt_id
      JOIN postona_ai.consents_v2 c ON c.id=r.consent_id
      WHERE r.user_id=v_claim.user_id AND r.brand_id=v_claim.brand_id AND r.provider=v_provider
        AND gr.user_id=r.user_id AND gr.brand_id=r.brand_id
        AND c.user_id=r.user_id AND c.brand_id=r.brand_id AND c.provider=r.provider
        AND c.service_started_at=v_instance
        AND gr.slot_at>=v_now-interval '336 hours' AND gr.slot_at<=v_now
      ORDER BY gr.slot_at DESC,r.id LIMIT 10
    ) h;
    v_result:=v_result||jsonb_build_object(v_provider,v_history);
  END LOOP;
  IF v_claim.lease_expires_at<=clock_timestamp() THEN RETURN NULL; END IF;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.generation_context_v2(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.generation_context_v2(uuid) TO postona_ai_daily_runner;
RESET ROLE;
REVOKE CREATE ON SCHEMA postona_ai FROM postona_ai_g5_owner;
REVOKE postona_ai_g5_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
COMMIT;
