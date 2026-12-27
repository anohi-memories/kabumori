-- POSTONA M4b read-only candidate. Design 29 §2.1 / 26 §6.1.
-- Disposable PG17 only. No runtime LOGIN, table grants or writes.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
DO $$
DECLARE
  v_owner oid:=current_user::regrole::oid;
  v_dependency record;
BEGIN
  IF (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname=current_user) IS DISTINCT FROM false
     OR session_user IS DISTINCT FROM current_user
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_class
        WHERE oid IN ('public.common_accounts'::regclass,'public.social_accounts'::regclass,
          'postona_x_resv.reservations'::regclass,'postona_threads_resv.reservations'::regclass)
          AND relowner IS DISTINCT FROM v_owner) THEN
    RAISE EXCEPTION 'POSTONA_AI_V2_WORLD_OWNER_REQUIRED';
  END IF;
  FOR v_dependency IN SELECT * FROM (VALUES
    ('private.postona_personal_session()','s','world'),
    ('postona_ai.brand_owner_v2(text)','s','world'),
    ('postona_ai.service_verdict_v2(uuid,text,text,bigint)','s','world'),
    ('postona_ai.service_instance_v2(uuid)','s','world'),
    ('postona_g4_credential.x_publish_credential_verdict(uuid,text)','s','world'),
    ('postona_g4_credential.threads_publish_credential_verdict(uuid,text)','s','world'),
    ('public.postona_x_refresh_precheck_v1(text)','s','world'),
    ('postona_x_resv.x_credential_generation(text)','s','world'),
    ('postona_threads_resv.threads_credential_generation(text)','s','world'),
    ('postona_ai.slot_times_v2(jsonb,jsonb)','i','g5')
  ) AS expected(signature,volatility,owner_kind) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p
      WHERE p.oid=to_regprocedure(v_dependency.signature)
        AND p.proowner=CASE WHEN v_dependency.owner_kind='world' THEN v_owner
          ELSE 'postona_ai_g5_owner'::regrole::oid END
        AND p.prosecdef AND p.provolatile::text=v_dependency.volatility
        AND p.proconfig @> ARRAY['search_path=""']) THEN
      RAISE EXCEPTION 'POSTONA_M4B_DEPENDENCY_MISMATCH';
    END IF;
  END LOOP;
  IF (SELECT relowner FROM pg_catalog.pg_class WHERE oid=to_regclass('postona_ai.generation_claims_v2'))
       IS DISTINCT FROM 'postona_ai_g5_owner'::regrole::oid THEN
    RAISE EXCEPTION 'POSTONA_M4B_PRECONDITION_MISSING';
  END IF;
END;
$$;

-- Owner-local reads. Only WORLD_OWNER may call across these boundaries.
GRANT postona_ai_stop_owner,postona_ai_g3_owner,postona_ai_g5_owner TO CURRENT_USER
  WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
GRANT CREATE ON SCHEMA postona_ai TO postona_ai_stop_owner,postona_ai_g3_owner,postona_ai_g5_owner;
SET LOCAL ROLE postona_ai_stop_owner;
CREATE FUNCTION postona_ai.m4b_read_controls_v2(p_user uuid,p_brand text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
  SELECT coalesce(jsonb_object_agg(c.scope,c.stopped),'{}'::jsonb)
    FROM postona_ai.controls_v2 c WHERE c.user_id=p_user AND c.brand_id=p_brand;
$$;
REVOKE ALL ON FUNCTION postona_ai.m4b_read_controls_v2(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.m4b_read_controls_v2(uuid,text) TO SESSION_USER;

SET LOCAL ROLE postona_ai_g3_owner;
CREATE FUNCTION postona_ai.m4b_read_quota_v2(p_user uuid,p_day date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
BEGIN
  RETURN (SELECT jsonb_build_object('used',count(*),'limit',5)
    FROM postona_ai.x_daily_quota_v2 q WHERE q.user_id=p_user AND q.jst_date=p_day
      AND q.released_at IS NULL);
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.m4b_read_quota_v2(uuid,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.m4b_read_quota_v2(uuid,date) TO SESSION_USER;

-- The reservation is authoritative for its state. No ledger secret is read.
CREATE FUNCTION postona_ai.m4b_read_reservations_v2(p_user uuid,p_brand text,p_from timestamptz,p_to timestamptz)
RETURNS TABLE(run_id uuid,reservation_id uuid,ref text,provider text,at timestamptz,state text,reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
  WITH rows AS (
    SELECT r.ai_run_id,r.id,'x'::text AS provider,r.scheduled_at,r.status,r.outcome_code
      FROM postona_x_resv.reservations r
      WHERE r.user_id=p_user AND r.brand_id=p_brand AND r.ai_run_id IS NOT NULL AND r.origin='ai_generated'
        AND r.scheduled_at>=p_from AND r.scheduled_at<p_to
    UNION ALL
    SELECT r.ai_run_id,r.id,'threads'::text,r.scheduled_at,r.status,r.outcome_code
      FROM postona_threads_resv.reservations r
      WHERE r.user_id=p_user AND r.brand_id=p_brand AND r.ai_run_id IS NOT NULL
        AND r.scheduled_at>=p_from AND r.scheduled_at<p_to
  ), mapped AS (
    SELECT r.ai_run_id,r.id,left(encode(sha256(convert_to('postona-post:'||r.id::text,'UTF8')),'hex'),32) AS ref,
      r.provider,r.scheduled_at,
      CASE r.status WHEN 'planned' THEN 'scheduled' WHEN 'claimed' THEN 'sending'
        WHEN 'published' THEN 'posted' WHEN 'failed' THEN 'failed'
        WHEN 'uncertain' THEN 'checking' WHEN 'cancelled' THEN 'cancelled'
        WHEN 'expired' THEN 'failed' END AS state,
      CASE WHEN r.status='expired' THEN 'AI_SLOT_EXPIRED' ELSE r.outcome_code END AS reason
    FROM rows r
  )
  SELECT m.ai_run_id,m.id,m.ref,m.provider,m.scheduled_at,m.state,m.reason
    FROM mapped m WHERE m.state IS NOT NULL
    ORDER BY m.scheduled_at DESC,m.ref LIMIT 101;
$$;
REVOKE ALL ON FUNCTION postona_ai.m4b_read_reservations_v2(uuid,text,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.m4b_read_reservations_v2(uuid,text,timestamptz,timestamptz) TO SESSION_USER;

SET LOCAL ROLE postona_ai_g5_owner;
CREATE FUNCTION postona_ai.m4b_read_settings_v2(p_user uuid,p_brand text,p_provider text,
  p_account text,p_generation text,p_instance timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_setting postona_ai.settings_v2;
  v_slots time[];
  v_times jsonb:='[]'::jsonb;
  v_settings jsonb;
  v_consent boolean:=false;
BEGIN
  SELECT * INTO v_setting FROM postona_ai.settings_v2
    WHERE user_id=p_user AND brand_id=p_brand AND provider=p_provider;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('exists',false,'configured',false,'enabled',false,'consentMatches',false,
      'settings',NULL,'settingsVersion',0,'slotTimes','[]'::jsonb);
  END IF;
  v_slots:=postona_ai.slot_times_v2(v_setting.frequency,v_setting.posting_window);
  IF v_slots IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(to_char(date '2000-01-01'+t.tm,'HH24:MI') ORDER BY t.tm),'[]'::jsonb)
      INTO v_times FROM unnest(v_slots) AS t(tm);
  END IF;
  -- Old settings rows may have incomplete scheduling JSON. Preserve the
  -- version for edits, and return only the screen's typed settings fields.
  IF jsonb_typeof(v_setting.frequency->'perDay')='number'
     AND v_setting.frequency->>'perDay' ~ '^[1-5]$'
     AND jsonb_typeof(v_setting.posting_window->'start')='string'
     AND v_setting.posting_window->>'start' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
     AND jsonb_typeof(v_setting.posting_window->'end')='string'
     AND v_setting.posting_window->>'end' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
    v_settings:=jsonb_build_object('theme',v_setting.theme,'tone',v_setting.tone,
      'perDay',(v_setting.frequency->>'perDay')::int,
      'start',v_setting.posting_window->>'start','end',v_setting.posting_window->>'end');
  END IF;
  v_consent:=p_account IS NOT NULL AND p_generation IS NOT NULL AND p_instance IS NOT NULL
    AND (v_setting.social_account_id IS NULL OR v_setting.social_account_id=p_account)
    AND EXISTS (SELECT 1 FROM postona_ai.consents_v2 c WHERE c.user_id=p_user AND c.brand_id=p_brand
      AND c.provider=p_provider AND c.revoked_at IS NULL AND c.settings_version=v_setting.settings_version
      AND c.social_account_id=p_account AND c.credential_generation=p_generation AND c.service_started_at=p_instance);
  RETURN jsonb_build_object('exists',true,'configured',v_slots IS NOT NULL,'enabled',v_setting.enabled,
    'consentMatches',v_consent,'settings',v_settings,'settingsVersion',v_setting.settings_version,'slotTimes',v_times);
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.m4b_read_settings_v2(uuid,text,text,text,text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.m4b_read_settings_v2(uuid,text,text,text,text,timestamptz) TO SESSION_USER;

-- X stores the actual generated text in G5, as does Threads. Match every
-- reservation binding before WORLD_OWNER attaches the body.
CREATE FUNCTION postona_ai.m4b_read_bodies_v2(p_user uuid,p_brand text,p_runs uuid[])
RETURNS TABLE(run_id uuid,reservation_id uuid,provider text,body text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
  SELECT r.id,r.reservation_id,r.provider,r.body FROM postona_ai.runs_v2 r
    WHERE r.user_id=p_user AND r.brand_id=p_brand AND r.id=ANY(p_runs);
$$;
REVOKE ALL ON FUNCTION postona_ai.m4b_read_bodies_v2(uuid,text,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.m4b_read_bodies_v2(uuid,text,uuid[]) TO SESSION_USER;

-- Both generations of claim items are accepted: original claim-time skips
-- and post-save per-provider skips including bodySha256. The latter is never returned.
CREATE FUNCTION postona_ai.m4b_read_skips_v2(p_user uuid,p_brand text,p_from timestamptz,p_to timestamptz)
RETURNS TABLE(ref text,provider text,at timestamptz,reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
  WITH candidates AS (
    SELECT DISTINCT ON (g.id,i.value->>'provider')
      g.id,g.slot_at,i.value->>'provider' AS provider,
      coalesce(CASE WHEN jsonb_typeof(i.value->'skip')='string' THEN i.value->>'skip' END,
        g.reason_code,'GENERATION_FAILED') AS reason
    FROM postona_ai.generation_claims_v2 g
    CROSS JOIN LATERAL jsonb_array_elements(g.items) WITH ORDINALITY AS i(value,n)
    WHERE g.user_id=p_user AND g.brand_id=p_brand AND g.slot_at>=p_from AND g.slot_at<p_to
      AND g.state IN ('saved','skipped','failed') AND i.value->>'provider' IN ('x','threads')
      AND (g.state IN ('skipped','failed') OR i.value ? 'skip')
      -- A durable saved run is authoritative even if a claim item is stale.
      AND NOT EXISTS (
        SELECT 1 FROM postona_ai.generation_receipts_v2 gr
        JOIN postona_ai.runs_v2 r ON r.receipt_id=gr.id AND r.user_id=p_user AND r.brand_id=p_brand
        WHERE gr.user_id=p_user AND gr.brand_id=p_brand AND gr.slot_at=g.slot_at
          AND r.provider=i.value->>'provider')
    ORDER BY g.id,i.value->>'provider',i.n
  ), mapped AS (
    SELECT left(encode(sha256(convert_to('postona-post:'||c.id::text||':'||c.provider,'UTF8')),'hex'),32) AS ref,
      c.provider,c.slot_at,c.reason FROM candidates c
  )
  SELECT m.ref,m.provider,m.slot_at,m.reason FROM mapped m ORDER BY m.slot_at DESC,m.ref LIMIT 101;
$$;
REVOKE ALL ON FUNCTION postona_ai.m4b_read_skips_v2(uuid,text,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.m4b_read_skips_v2(uuid,text,timestamptz,timestamptz) TO SESSION_USER;
RESET ROLE;
REVOKE CREATE ON SCHEMA postona_ai FROM postona_ai_stop_owner,postona_ai_g3_owner,postona_ai_g5_owner;
REVOKE postona_ai_stop_owner,postona_ai_g3_owner,postona_ai_g5_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;

-- Reuse G5's strict person-session gate. Do not probe arbitrary brand IDs.
CREATE FUNCTION postona_ai.m4b_reader_user_v2(p_brand text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE v_user uuid;
BEGIN
  IF private.postona_personal_session() IS DISTINCT FROM 'active' THEN RETURN NULL; END IF;
  v_user:=auth.uid();
  IF v_user IS NULL OR p_brand IS DISTINCT FROM 'u_'||substr(md5(v_user::text),1,24) THEN RETURN NULL; END IF;
  IF postona_ai.brand_owner_v2(p_brand) IS DISTINCT FROM v_user THEN RETURN NULL; END IF;
  RETURN v_user;
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.m4b_reader_user_v2(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION postona_ai.m4b_active_instance_v2(p_user uuid,p_brand text) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
  SELECT postona_ai.service_instance_v2(p_user) FROM public.common_accounts a
    WHERE a.user_id=p_user AND a.status='active'
      AND postona_ai.service_verdict_v2(p_user,p_brand,'x_autopost',a.lifecycle_version)='active';
$$;
REVOKE ALL ON FUNCTION postona_ai.m4b_active_instance_v2(uuid,text) FROM PUBLIC,anon,authenticated,service_role;

-- The G4 verdicts and generation readers are STABLE and do not lock rows.
-- Refreshing X is still a connected account with the same connection epoch.
CREATE FUNCTION postona_ai.m4b_connection_v2(p_user uuid,p_brand text,p_provider text)
RETURNS TABLE(account_id text,account_handle text,connected boolean,credential_generation text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_account text;
  v_handle text;
  v_verified boolean;
  v_code text;
  v_raw_generation text;
  v_generation text;
BEGIN
  SELECT s.id,nullif(nullif(s.handle,''),'pending') INTO v_account,v_handle
    FROM public.social_accounts s WHERE s.brand_id=p_brand AND s.platform=p_provider;
  IF v_account IS NULL OR NOT postona_ai.social_account_ready_v2(p_brand,p_provider,v_account) THEN
    RETURN QUERY SELECT v_account,v_handle,false,NULL::text; RETURN;
  END IF;
  IF p_provider='x' THEN
    SELECT v.verified,v.code,v.credential_generation INTO v_verified,v_code,v_raw_generation
      FROM postona_g4_credential.x_publish_credential_verdict(p_user,v_account) v;
    IF v_verified AND public.postona_x_refresh_precheck_v1(v_account)='allow' THEN
      v_generation:=postona_x_resv.x_credential_generation(v_account);
    ELSIF v_code='REFRESH_IN_PROGRESS' AND v_raw_generation IS NOT NULL THEN
      -- The reviewed G3 generation reader hashes g3x1|<G4 epoch>. During
      -- refresh it returns NULL; use the same stable epoch from G4.
      v_generation:=encode(sha256(convert_to('g3x1|'||v_raw_generation,'UTF8')),'hex');
    END IF;
  ELSIF p_provider='threads' THEN
    IF postona_threads_resv.g4_threads_account_verified(p_user,v_account) THEN
      v_generation:=postona_threads_resv.threads_credential_generation(v_account);
    END IF;
  END IF;
  RETURN QUERY SELECT v_account,v_handle,coalesce(v_generation ~ '^[0-9a-f]{64}$',false),v_generation;
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.m4b_connection_v2(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION postona_ai.ai_overview_v2(p_brand text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_user uuid;
  v_instance timestamptz;
  v_controls jsonb;
  v_stop_all boolean;
  v_stopped boolean;
  v_x record;
  v_threads record;
  v_x_settings jsonb;
  v_threads_settings jsonb;
  v_providers jsonb:='[]'::jsonb;
  v_provider text;
  v_connection record;
  v_settings jsonb;
  v_state text;
  v_today jsonb;
BEGIN
  v_user:=postona_ai.m4b_reader_user_v2(p_brand);
  IF v_user IS NULL THEN RETURN NULL; END IF;
  v_instance:=postona_ai.m4b_active_instance_v2(v_user,p_brand);
  v_controls:=postona_ai.m4b_read_controls_v2(v_user,p_brand);
  SELECT * INTO v_x FROM postona_ai.m4b_connection_v2(v_user,p_brand,'x');
  SELECT * INTO v_threads FROM postona_ai.m4b_connection_v2(v_user,p_brand,'threads');
  v_x_settings:=postona_ai.m4b_read_settings_v2(v_user,p_brand,'x',v_x.account_id,v_x.credential_generation,v_instance);
  v_threads_settings:=postona_ai.m4b_read_settings_v2(v_user,p_brand,'threads',v_threads.account_id,v_threads.credential_generation,v_instance);
  -- An unconfigured account has no STOP rows. Missing controls for an
  -- existing setting fail closed, as they do in the actual start path.
  v_stop_all:=coalesce((v_controls->>'all')::boolean,
    (v_x_settings->>'exists')::boolean OR (v_threads_settings->>'exists')::boolean);
  FOREACH v_provider IN ARRAY ARRAY['x','threads'] LOOP
    IF v_provider='x' THEN v_connection:=v_x; v_settings:=v_x_settings;
    ELSE v_connection:=v_threads; v_settings:=v_threads_settings; END IF;
    v_stopped:=coalesce((v_controls->>v_provider)::boolean,(v_settings->>'exists')::boolean);
    v_state:=CASE
      WHEN v_instance IS NULL THEN 'unavailable'
      WHEN v_connection.connected IS DISTINCT FROM true THEN 'needs_connection'
      WHEN (v_settings->>'configured')::boolean IS DISTINCT FROM true THEN 'not_set_up'
      WHEN (v_settings->>'enabled')::boolean IS DISTINCT FROM true THEN 'off'
      WHEN (v_settings->>'consentMatches')::boolean IS DISTINCT FROM true THEN 'needs_consent'
      WHEN v_stop_all OR v_stopped THEN 'paused'
      ELSE 'running' END;
    v_providers:=v_providers||jsonb_build_array(jsonb_build_object('provider',v_provider,
      'accountHandle',v_connection.account_handle,'state',v_state,'stopped',v_stopped,
      'settings',v_settings->'settings','settingsVersion',v_settings->'settingsVersion','slotTimes',v_settings->'slotTimes'));
  END LOOP;
  IF v_instance IS NOT NULL THEN
    v_today:=postona_ai.m4b_read_quota_v2(v_user,(statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date);
  END IF;
  RETURN jsonb_build_object('checkedAt',statement_timestamp(),'stopAll',v_stop_all,'providers',v_providers,'xToday',v_today);
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.ai_overview_v2(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.ai_overview_v2(text) TO authenticated;

CREATE FUNCTION postona_ai.ai_posts_v2(p_brand text,p_from timestamptz,p_to timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_user uuid;
  v_from timestamptz;
  v_result jsonb;
BEGIN
  v_user:=postona_ai.m4b_reader_user_v2(p_brand);
  IF v_user IS NULL OR p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to)
     OR p_from>=p_to THEN RETURN NULL; END IF;
  IF postona_ai.m4b_active_instance_v2(v_user,p_brand) IS NULL THEN
    RETURN jsonb_build_object('posts','[]'::jsonb,'truncated',false);
  END IF;
  -- Keep the newest eight days of a wider request. Both bounds are absolute;
  -- the upper bound is exclusive, so adjacent pages cannot overlap.
  v_from:=CASE WHEN extract(epoch FROM p_to)-extract(epoch FROM p_from)>691200
    THEN p_to-interval '192 hours' ELSE p_from END;
  WITH reservations AS MATERIALIZED (
    SELECT * FROM postona_ai.m4b_read_reservations_v2(v_user,p_brand,v_from,p_to)
  ), bodies AS (
    SELECT * FROM postona_ai.m4b_read_bodies_v2(v_user,p_brand,ARRAY(SELECT run_id FROM reservations))
  ), combined AS (
    SELECT r.ref,r.provider,r.at,r.state,r.reason,b.body FROM reservations r
      LEFT JOIN bodies b ON b.run_id=r.run_id AND b.reservation_id=r.reservation_id AND b.provider=r.provider
    UNION ALL
    SELECT s.ref,s.provider,s.at,'skipped',s.reason,NULL::text
      FROM postona_ai.m4b_read_skips_v2(v_user,p_brand,v_from,p_to) s
  ), limited AS (
    SELECT * FROM combined ORDER BY at DESC,ref LIMIT 101
  ), ranked AS (
    SELECT *,row_number() OVER (ORDER BY at DESC,ref) AS n FROM limited
  )
  SELECT jsonb_build_object('posts',coalesce(jsonb_agg(jsonb_build_object('ref',r.ref,'provider',r.provider,
      'at',r.at,'state',r.state,'reason',CASE
        WHEN r.reason IN ('AI_SLOT_EXPIRED','LEASE_EXPIRED','LEASE_TOO_SHORT','OUTSIDE_WINDOW','STOPPED','STOPPED_AFTER_START',
          'CONSENT_CHANGED','CONSENT_MISSING','CONSENT_REVOKED','CONSENT_GENERATION_MISMATCH','SETTINGS_VERSION_MISMATCH',
          'ACCOUNT_NOT_ACTIVE','ACCOUNT_NOT_CONNECTED','SERVICE_NOT_ACTIVE','SERVICE_STATE_UNKNOWN','PUBLISH_DISABLED',
          'REAUTH_REQUIRED','CREDENTIAL_BUSY','CREDENTIAL_EXPIRED','CREDENTIAL_GENERATION_CHANGED',
          'CREDENTIAL_REFRESH_REQUIRED','CREDENTIAL_CHANGED_DURING_SAVE','CREDENTIAL_SOURCE_NOT_READY','CREDENTIAL_UNAVAILABLE',
          'PLAN_NOT_FOUND','PLAN_X_NOT_ALLOWED','PLAN_THREADS_NOT_ALLOWED','PLAN_X_DAILY_LIMIT','PLAN_GENERATION_DAILY_LIMIT',
          'GENERATION_FAILED','GENERATION_TIMEOUT','GENERATION_RESULT_LOST','GENERATION_SAVE_FAILED','NO_ELIGIBLE_PROVIDER',
          'THREADS_PREPUBLISH_FAILED','LANE_BUDGET_EXHAUSTED','SEND_REFUSED','SEND_RESULT_UNKNOWN','PROVIDER_UNKNOWN',
          'X_REJECTED_400','X_REJECTED_401','X_REJECTED_403','X_REJECTED_429',
          'RESERVATION_NOT_PLANNED','START_NOT_ACTIVE','QUOTA_BUSY','SLOT_ALREADY_SAVED') THEN r.reason
        WHEN r.state='checking' THEN 'SEND_RESULT_UNKNOWN'
        WHEN r.state='skipped' THEN 'GENERATION_FAILED'
        ELSE NULL END,'body',r.body) ORDER BY r.n) FILTER (WHERE r.n<=100),'[]'::jsonb),
    'truncated',count(*)>100 OR v_from>p_from)
    INTO v_result FROM ranked r;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.ai_posts_v2(text,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.ai_posts_v2(text,timestamptz,timestamptz) TO authenticated;
COMMIT;
