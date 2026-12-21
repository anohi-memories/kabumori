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

GRANT postona_ai_stop_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
GRANT CREATE ON SCHEMA postona_ai TO postona_ai_stop_owner;

CREATE TABLE postona_ai.controls_v2 (
  user_id uuid NOT NULL,
  brand_id text NOT NULL,
  scope text NOT NULL CHECK (scope IN ('all', 'x', 'threads')),
  stop_epoch bigint NOT NULL DEFAULT 0 CHECK (stop_epoch >= 0),
  stopped boolean NOT NULL DEFAULT false,
  stopped_at timestamptz,
  stop_reason text,
  PRIMARY KEY (user_id, brand_id, scope)
);
ALTER TABLE postona_ai.controls_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON postona_ai.controls_v2 FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE postona_ai.controls_v2 OWNER TO postona_ai_stop_owner;

-- Internal owner-side entry. I1 serializes per-person creation; rows are
-- created in a fixed all/x/threads order before any consent may be saved.
CREATE FUNCTION postona_ai.initialize_controls_v2(p_user uuid, p_brand text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
BEGIN
  INSERT INTO postona_ai.controls_v2(user_id, brand_id, scope)
  SELECT p_user, p_brand, s.scope FROM (VALUES ('all'), ('x'), ('threads')) AS s(scope)
  ON CONFLICT (user_id, brand_id, scope) DO NOTHING;
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.initialize_controls_v2(uuid,text) FROM PUBLIC, anon, authenticated, service_role;
ALTER FUNCTION postona_ai.initialize_controls_v2(uuid,text) OWNER TO postona_ai_stop_owner;

-- A separate internal entry selects the lock strength on the first access.
-- G3 start calls the exclusive path through the G5 context function; no
-- SHARE-to-UPDATE upgrade is used. Missing control rows fail closed.
CREATE FUNCTION postona_ai.lock_controls_v2(p_user uuid, p_brand text, p_provider text, p_exclusive_all boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_all postona_ai.controls_v2;
  v_provider postona_ai.controls_v2;
BEGIN
  IF p_provider IS NULL OR p_provider NOT IN ('x','threads') OR p_exclusive_all IS NULL THEN
    RETURN jsonb_build_object('stopped', true, 'epochAll', NULL, 'epochProvider', NULL);
  END IF;
  IF p_exclusive_all THEN
    SELECT * INTO v_all FROM postona_ai.controls_v2
      WHERE user_id=p_user AND brand_id=p_brand AND scope='all' FOR UPDATE;
  ELSE
    SELECT * INTO v_all FROM postona_ai.controls_v2
      WHERE user_id=p_user AND brand_id=p_brand AND scope='all' FOR SHARE;
  END IF;
  SELECT * INTO v_provider FROM postona_ai.controls_v2
    WHERE user_id=p_user AND brand_id=p_brand AND scope=p_provider FOR SHARE;
  RETURN jsonb_build_object('stopped', coalesce(v_all.stopped,true) OR coalesce(v_provider.stopped,true),
    'epochAll',v_all.stop_epoch,'epochProvider',v_provider.stop_epoch);
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.lock_controls_v2(uuid,text,text,boolean) FROM PUBLIC, anon, authenticated, service_role;
ALTER FUNCTION postona_ai.lock_controls_v2(uuid,text,text,boolean) OWNER TO postona_ai_stop_owner;

CREATE FUNCTION postona_ai.stop_lock_v2(p_user uuid, p_brand text, p_provider text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
  SELECT postona_ai.lock_controls_v2(p_user,p_brand,p_provider,false);
$$;
REVOKE ALL ON FUNCTION postona_ai.stop_lock_v2(uuid,text,text) FROM PUBLIC, anon, authenticated, service_role;
ALTER FUNCTION postona_ai.stop_lock_v2(uuid,text,text) OWNER TO postona_ai_stop_owner;

CREATE FUNCTION postona_ai.stop_v2(p_brand text, p_scope text, p_stopped boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_user uuid := auth.uid();
  v_account public.common_accounts;
  v_epoch bigint;
BEGIN
  IF p_scope IS NULL OR p_scope NOT IN ('all','x','threads') OR p_stopped IS NULL THEN
    RETURN jsonb_build_object('code','INVALID_ARGUMENT');
  END IF;
  IF v_user IS NULL THEN RETURN jsonb_build_object('code','NOT_OWNER'); END IF;
  v_account := private.account_lifecycle_lock(v_user, false);
  IF v_account.user_id IS NULL OR private.account_lifecycle_brand_owner(p_brand) IS DISTINCT FROM v_user THEN RETURN jsonb_build_object('code','NOT_OWNER'); END IF;
  -- An account that is no longer active may stop, but cannot resume.
  IF NOT p_stopped AND v_account.status IS DISTINCT FROM 'active' THEN
    RETURN jsonb_build_object('code','ACCOUNT_NOT_ACTIVE');
  END IF;
  PERFORM postona_ai.initialize_controls_v2(v_user,p_brand);
  PERFORM 1 FROM postona_ai.controls_v2 WHERE user_id=v_user AND brand_id=p_brand AND scope='all' FOR UPDATE;
  UPDATE postona_ai.controls_v2 SET stop_epoch=stop_epoch+1, stopped=p_stopped,
    stopped_at=CASE WHEN p_stopped THEN clock_timestamp() END,
    stop_reason=CASE WHEN p_stopped THEN 'user_stop' END
    WHERE user_id=v_user AND brand_id=p_brand AND scope=p_scope RETURNING stop_epoch INTO v_epoch;
  RETURN jsonb_build_object('code','ok','epoch',v_epoch);
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.stop_v2(text,text,boolean) FROM PUBLIC, anon, authenticated, service_role;
ALTER FUNCTION postona_ai.stop_v2(text,text,boolean) OWNER TO postona_ai_stop_owner;

REVOKE CREATE ON SCHEMA postona_ai FROM postona_ai_stop_owner;
REVOKE postona_ai_stop_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
COMMIT;
