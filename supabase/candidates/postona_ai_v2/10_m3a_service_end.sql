-- POSTONA M3a candidate, design 26 §2. Design 26a v1.1a supersedes the unknown-count rule. Disposable PG17 only.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
DO $$
BEGIN
  IF (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname=current_user) IS DISTINCT FROM false
     OR session_user IS DISTINCT FROM current_user
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_class
       WHERE oid IN ('public.common_accounts'::regclass,'public.service_entitlements'::regclass,
         'public.social_accounts'::regclass,'public.x_account_refresh_state_v2'::regclass,
         'postona_x_resv.reservations'::regclass,'postona_threads_resv.reservations'::regclass,
         'postona_ai.x_refresh_ops_v2'::regclass,'postona_ai.x_refresh_requests_v2'::regclass)
       AND relowner IS DISTINCT FROM current_user::regrole::oid) THEN
    RAISE EXCEPTION 'POSTONA_AI_V2_WORLD_OWNER_REQUIRED';
  END IF;
  IF to_regprocedure('private.account_lifecycle_cleanup_authorized(uuid)') IS NULL
     OR to_regprocedure('postona_ai.service_instance_v2(uuid)') IS NULL
     OR to_regprocedure('postona_ai.x_refresh_sweep_v2()') IS NULL
     OR to_regprocedure('public.social_mobile_account_deletion_subject(uuid)') IS NULL THEN
    RAISE EXCEPTION 'POSTONA_M3A_PRECONDITION_MISSING';
  END IF;
END;
$$;

-- An in-flight send keeps its reservation until complete or sweep.
CREATE FUNCTION postona_ai.claimed_delete_guard_v2() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'POSTONA_POST_IN_FLIGHT' USING ERRCODE='55P03';
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.claimed_delete_guard_v2() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER postona_ai_v2_claimed_delete BEFORE DELETE ON postona_x_resv.reservations FOR EACH ROW
  WHEN (OLD.status='claimed' AND OLD.ai_run_id IS NOT NULL) EXECUTE FUNCTION postona_ai.claimed_delete_guard_v2();
CREATE TRIGGER postona_ai_v2_claimed_delete BEFORE DELETE ON postona_threads_resv.reservations FOR EACH ROW
  WHEN (OLD.status='claimed') EXECUTE FUNCTION postona_ai.claimed_delete_guard_v2();

-- Keep only the minimal, pseudonymous evidence of an uncertain send.
CREATE TABLE postona_ai.unconfirmed_posts_v2 (
  reservation_id uuid PRIMARY KEY,
  provider text NOT NULL CHECK (provider IN ('x','threads')),
  subject_sha256 text NOT NULL CHECK (subject_sha256 ~ '^[0-9a-f]{64}$'),
  origin text NOT NULL CHECK (origin IN ('ai','manual')),
  scheduled_at timestamptz NOT NULL,
  outcome_code text CHECK (outcome_code IS NULL OR outcome_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  recorded_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX unconfirmed_posts_v2_subject ON postona_ai.unconfirmed_posts_v2(subject_sha256);
CREATE INDEX unconfirmed_posts_v2_expiry ON postona_ai.unconfirmed_posts_v2(expires_at,reservation_id);
ALTER TABLE postona_ai.unconfirmed_posts_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE postona_ai.unconfirmed_posts_v2 FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION postona_ai.unconfirmed_keep_v2() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_now timestamptz:=clock_timestamp();
  v_subject text:=public.social_mobile_account_deletion_subject(OLD.user_id);
  v_origin text:=CASE WHEN OLD.ai_run_id IS NULL THEN 'manual' ELSE 'ai' END;
BEGIN
  INSERT INTO postona_ai.unconfirmed_posts_v2(reservation_id,provider,subject_sha256,origin,scheduled_at,
    outcome_code,recorded_at,expires_at)
  VALUES(OLD.id,TG_ARGV[0],v_subject,v_origin,OLD.scheduled_at,OLD.outcome_code,
    v_now,v_now+interval '90 days')
  ON CONFLICT (reservation_id) DO NOTHING;
  -- The two reservation tables have separate UUID namespaces. A conflicting
  -- witness is only idempotent when it describes this same reservation.
  IF NOT FOUND AND NOT EXISTS (SELECT 1 FROM postona_ai.unconfirmed_posts_v2 e
      WHERE e.reservation_id=OLD.id AND e.provider=TG_ARGV[0] AND e.subject_sha256=v_subject
        AND e.origin=v_origin AND e.scheduled_at=OLD.scheduled_at
        AND e.outcome_code IS NOT DISTINCT FROM OLD.outcome_code AND e.expires_at>v_now) THEN
    RAISE EXCEPTION 'POSTONA_UNCONFIRMED_EVIDENCE_CONFLICT' USING ERRCODE='P0001';
  END IF;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.unconfirmed_keep_v2() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER postona_ai_v2_unconfirmed_keep BEFORE DELETE ON postona_x_resv.reservations FOR EACH ROW
  WHEN (OLD.status='uncertain') EXECUTE FUNCTION postona_ai.unconfirmed_keep_v2('x');
CREATE TRIGGER postona_ai_v2_unconfirmed_keep BEFORE DELETE ON postona_threads_resv.reservations FOR EACH ROW
  WHEN (OLD.status='uncertain') EXECUTE FUNCTION postona_ai.unconfirmed_keep_v2('threads');

CREATE FUNCTION postona_ai.unconfirmed_purge_v2(p_limit integer) RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
  WITH expired AS (
    SELECT reservation_id FROM postona_ai.unconfirmed_posts_v2
    WHERE expires_at<=clock_timestamp() ORDER BY expires_at,reservation_id
    LIMIT least(greatest(coalesce(p_limit,0),0),1000) FOR UPDATE SKIP LOCKED
  ), removed AS (
    DELETE FROM postona_ai.unconfirmed_posts_v2 e USING expired
    WHERE e.reservation_id=expired.reservation_id RETURNING 1
  ) SELECT count(*)::integer FROM removed;
$$;
REVOKE ALL ON FUNCTION postona_ai.unconfirmed_purge_v2(integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.unconfirmed_purge_v2(integer) TO postona_resv_worker;

-- Each data owner erases and counts its own rows; no table grants to WORLD_OWNER.
GRANT postona_ai_stop_owner,postona_ai_g3_owner,postona_ai_g5_owner TO CURRENT_USER
  WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
GRANT CREATE ON SCHEMA postona_ai TO postona_ai_stop_owner,postona_ai_g3_owner,postona_ai_g5_owner;
SET LOCAL ROLE postona_ai_stop_owner;
CREATE FUNCTION postona_ai.service_end_stop_v2(p_user uuid,p_erase boolean) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
BEGIN
  IF p_erase THEN
    DELETE FROM postona_ai.controls_v2 WHERE user_id=p_user;
  END IF;
  RETURN (SELECT count(*) FROM postona_ai.controls_v2 WHERE user_id=p_user);
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.service_end_stop_v2(uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.service_end_stop_v2(uuid,boolean) TO SESSION_USER;
SET LOCAL ROLE postona_ai_g3_owner;
CREATE FUNCTION postona_ai.service_end_g3_v2(p_user uuid,p_erase boolean) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_now timestamptz;
BEGIN
  IF p_erase THEN
    PERFORM 1 FROM postona_ai.daily_starts_v2 WHERE user_id=p_user ORDER BY reservation_id FOR UPDATE;
    v_now:=clock_timestamp();
    IF EXISTS (SELECT 1 FROM postona_ai.daily_starts_v2
      WHERE user_id=p_user AND outcome='started' AND lease_expires_at>v_now) THEN
      RAISE EXCEPTION 'POSTONA_POST_IN_FLIGHT' USING ERRCODE='P0001';
    END IF;
    DELETE FROM postona_ai.daily_starts_v2 WHERE user_id=p_user;
    DELETE FROM postona_ai.x_daily_quota_v2 WHERE user_id=p_user;
  END IF;
  RETURN (SELECT count(*) FROM postona_ai.daily_starts_v2 WHERE user_id=p_user)
    +(SELECT count(*) FROM postona_ai.x_daily_quota_v2 WHERE user_id=p_user);
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.service_end_g3_v2(uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.service_end_g3_v2(uuid,boolean) TO SESSION_USER;
SET LOCAL ROLE postona_ai_g5_owner;
CREATE FUNCTION postona_ai.service_end_g5_v2(p_user uuid,p_erase boolean) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_claims bigint:=0;
BEGIN
  -- M3b may be installed later. Only the fixed, fully qualified G5 table is optional.
  IF to_regclass('postona_ai.generation_claims_v2') IS NOT NULL THEN
    IF p_erase THEN
      EXECUTE 'DELETE FROM postona_ai.generation_claims_v2 WHERE user_id=$1' USING p_user;
    END IF;
    EXECUTE 'SELECT count(*) FROM postona_ai.generation_claims_v2 WHERE user_id=$1' INTO v_claims USING p_user;
  END IF;
  IF p_erase THEN
    DELETE FROM postona_ai.runs_v2 WHERE user_id=p_user;
    DELETE FROM postona_ai.generation_receipts_v2 WHERE user_id=p_user;
    DELETE FROM postona_ai.consents_v2 WHERE user_id=p_user;
    DELETE FROM postona_ai.settings_v2 WHERE user_id=p_user;
    DELETE FROM postona_ai.plans_v2 WHERE user_id=p_user;
  END IF;
  RETURN v_claims+(SELECT count(*) FROM postona_ai.runs_v2 WHERE user_id=p_user)
    +(SELECT count(*) FROM postona_ai.generation_receipts_v2 WHERE user_id=p_user)
    +(SELECT count(*) FROM postona_ai.consents_v2 WHERE user_id=p_user)
    +(SELECT count(*) FROM postona_ai.settings_v2 WHERE user_id=p_user)
    +(SELECT count(*) FROM postona_ai.plans_v2 WHERE user_id=p_user);
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.service_end_g5_v2(uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.service_end_g5_v2(uuid,boolean) TO SESSION_USER;
RESET ROLE;
REVOKE CREATE ON SCHEMA postona_ai FROM postona_ai_stop_owner,postona_ai_g3_owner,postona_ai_g5_owner;
REVOKE postona_ai_stop_owner,postona_ai_g3_owner,postona_ai_g5_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;

CREATE FUNCTION postona_ai.service_end_remains_v2(p_user uuid) RETURNS bigint
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
  SELECT postona_ai.service_end_stop_v2(p_user,false)
    +postona_ai.service_end_g3_v2(p_user,false)
    +postona_ai.service_end_g5_v2(p_user,false)
    +(SELECT count(*) FROM postona_ai.x_refresh_ops_v2 WHERE user_id=p_user)
    +(SELECT count(*) FROM postona_ai.x_refresh_requests_v2 WHERE user_id=p_user);
$$;
REVOKE ALL ON FUNCTION postona_ai.service_end_remains_v2(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.postona_ai_service_end_erase(p_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_msg text;
BEGIN
  IF p_user_id IS NULL THEN RETURN jsonb_build_object('code','INVALID_ARGUMENT'); END IF;
  PERFORM private.account_lifecycle_lock(p_user_id,false);
  IF private.account_lifecycle_cleanup_authorized(p_user_id) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'DELETION_NOT_IN_PROGRESS' USING ERRCODE='P0001';
  END IF;

  -- L1 excludes new saves and starts. Removing STOP rows takes the L2 fence
  -- before reading reservations, so an in-flight credential cannot cross cleanup.
  PERFORM postona_ai.service_end_stop_v2(p_user_id,true);
  PERFORM 1 FROM postona_x_resv.reservations WHERE user_id=p_user_id ORDER BY id FOR UPDATE;
  PERFORM 1 FROM postona_threads_resv.reservations WHERE user_id=p_user_id ORDER BY id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM postona_x_resv.reservations
       WHERE user_id=p_user_id AND status='claimed' AND ai_run_id IS NOT NULL)
     OR EXISTS (SELECT 1 FROM postona_threads_resv.reservations
       WHERE user_id=p_user_id AND status='claimed') THEN
    RAISE EXCEPTION 'POSTONA_POST_IN_FLIGHT' USING ERRCODE='P0001';
  END IF;
  PERFORM postona_ai.service_end_g3_v2(p_user_id,true);
  -- Check as the reservation owner: G3's RLS only sees AI reservations.
  IF EXISTS (SELECT 1 FROM postona_x_resv.reservations WHERE user_id=p_user_id)
     OR EXISTS (SELECT 1 FROM postona_threads_resv.reservations WHERE user_id=p_user_id) THEN
    RAISE EXCEPTION 'POSTONA_RESERVATIONS_REMAIN' USING ERRCODE='P0001';
  END IF;
  PERFORM postona_ai.service_end_g5_v2(p_user_id,true);

  -- Resolve expired POSTONA refresh leases using the existing sweep before
  -- locking the user's remaining account/state/operation rows in that order.
  IF EXISTS (SELECT 1 FROM postona_ai.x_refresh_ops_v2 o
      LEFT JOIN public.x_account_refresh_state_v2 r ON r.social_account_id=o.social_account_id
        AND r.lease_operation_id=o.id AND r.lease_token=o.lease_token
      WHERE o.user_id=p_user_id AND o.outcome='started'
        AND coalesce(r.leased_at,o.started_at)<=clock_timestamp()-interval '10 minutes') THEN
    PERFORM postona_ai.x_refresh_sweep_v2();
  END IF;
  LOCK TABLE public.social_accounts IN ROW EXCLUSIVE MODE;
  PERFORM 1 FROM public.social_accounts s
    WHERE s.brand_id=public.social_mobile_account_deletion_workspace(p_user_id) AND s.platform='x'
    ORDER BY s.id FOR UPDATE;
  PERFORM 1 FROM public.x_account_refresh_state_v2 r
    JOIN public.social_accounts s ON s.id=r.social_account_id
    WHERE s.brand_id=public.social_mobile_account_deletion_workspace(p_user_id) AND s.platform='x'
    ORDER BY r.social_account_id FOR UPDATE OF r;
  PERFORM 1 FROM postona_ai.x_refresh_ops_v2 WHERE user_id=p_user_id ORDER BY id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.x_account_refresh_state_v2 r
       JOIN public.social_accounts s ON s.id=r.social_account_id
       WHERE s.brand_id=public.social_mobile_account_deletion_workspace(p_user_id) AND s.platform='x'
         AND r.status='refreshing')
     OR EXISTS (SELECT 1 FROM postona_ai.x_refresh_ops_v2 o
       WHERE o.user_id=p_user_id AND o.outcome='started'
         AND o.started_at>clock_timestamp()-interval '10 minutes') THEN
    RAISE EXCEPTION 'CREDENTIAL_REFRESH_IN_PROGRESS' USING ERRCODE='P0001';
  END IF;
  -- A stale orphan can remain after provider cleanup removed its refresh state.
  -- Do not touch a replacement connection; close the expired operation itself.
  UPDATE postona_ai.x_refresh_ops_v2 o SET outcome='uncertain',outcome_code='X_REFRESH_LEASE_STALE',
    finished_at=clock_timestamp()
    WHERE o.user_id=p_user_id AND o.outcome='started';
  DELETE FROM postona_ai.x_refresh_ops_v2 WHERE user_id=p_user_id;
  DELETE FROM postona_ai.x_refresh_requests_v2 WHERE user_id=p_user_id;
  IF postona_ai.service_end_remains_v2(p_user_id)<>0 THEN
    RAISE EXCEPTION 'POSTONA_AI_DATA_REMAINS' USING ERRCODE='P0001';
  END IF;
  IF private.account_lifecycle_cleanup_authorized(p_user_id) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'DELETION_NOT_IN_PROGRESS' USING ERRCODE='P0001';
  END IF;
  RETURN jsonb_build_object('code','ok','unknown',(
    SELECT jsonb_build_object('x',count(*) FILTER (WHERE provider='x'),
      'threads',count(*) FILTER (WHERE provider='threads'))
    FROM postona_ai.unconfirmed_posts_v2
    WHERE subject_sha256=public.social_mobile_account_deletion_subject(p_user_id)
      AND expires_at>clock_timestamp()
  ));
-- This exception block rolls back every deletion and sweep on any refusal.
EXCEPTION
  WHEN lock_not_available OR deadlock_detected THEN
    RETURN jsonb_build_object('code','BUSY');
  WHEN SQLSTATE 'P0001' THEN
    GET STACKED DIAGNOSTICS v_msg=MESSAGE_TEXT;
    IF v_msg NOT IN ('DELETION_NOT_IN_PROGRESS','POSTONA_POST_IN_FLIGHT','CREDENTIAL_REFRESH_IN_PROGRESS',
      'POSTONA_RESERVATIONS_REMAIN','POSTONA_AI_DATA_REMAINS') THEN
      v_msg:='POSTONA_AI_DATA_REMAINS';
    END IF;
    RETURN jsonb_build_object('code',v_msg);
  WHEN OTHERS THEN
    RETURN jsonb_build_object('code','POSTONA_AI_DATA_REMAINS');
END;
$$;
REVOKE ALL ON FUNCTION public.postona_ai_service_end_erase(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.postona_ai_service_end_erase(uuid) TO service_role;

CREATE FUNCTION postona_ai.service_end_guard_v2() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
BEGIN
  IF postona_ai.service_end_remains_v2(OLD.user_id)<>0 THEN
    RAISE EXCEPTION 'POSTONA_AI_DATA_REMAINS' USING ERRCODE='P0001';
  END IF;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.service_end_guard_v2() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER postona_ai_v2_service_end BEFORE UPDATE OF status ON public.service_entitlements FOR EACH ROW
  WHEN (OLD.service_key='x_autopost' AND NEW.status='ended' AND OLD.status IS DISTINCT FROM 'ended')
  EXECUTE FUNCTION postona_ai.service_end_guard_v2();
CREATE TRIGGER postona_ai_v2_account_delete BEFORE DELETE ON public.common_accounts FOR EACH ROW
  EXECUTE FUNCTION postona_ai.service_end_guard_v2();
COMMIT;
