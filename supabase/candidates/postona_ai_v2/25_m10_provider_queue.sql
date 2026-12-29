-- PG17 candidate only. Install with senders drained, before the new worker.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
DO $$
BEGIN
  IF session_user <> current_user OR (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) IS DISTINCT FROM false
    OR (SELECT proowner FROM pg_proc WHERE oid='postona_ai.due_runs_v2(int)'::regprocedure)
       IS DISTINCT FROM 'postona_ai_g3_owner'::regrole::oid
  THEN RAISE EXCEPTION 'QUEUE_OWNER_REQUIRED'; END IF;
END $$;
GRANT postona_ai_g5_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
GRANT postona_ai_g3_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
GRANT CREATE ON SCHEMA postona_ai TO postona_ai_g5_owner,postona_ai_g3_owner;

SET LOCAL ROLE postona_ai_g5_owner;
CREATE FUNCTION postona_ai.reservation_matches_v2(p_run uuid,p_provider text,p_reservation uuid,p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
  SELECT EXISTS (SELECT FROM postona_ai.runs_v2 r
    WHERE (r.id,r.provider,r.reservation_id,r.user_id)=(p_run,p_provider,p_reservation,p_user));
$$;
REVOKE ALL ON FUNCTION postona_ai.reservation_matches_v2(uuid,text,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.reservation_matches_v2(uuid,text,uuid,uuid) TO postona_ai_g3_owner;
RESET ROLE;

-- Freeze both sources during the one-time check, including non-planned AI rows.
LOCK TABLE postona_x_resv.reservations,postona_threads_resv.reservations IN SHARE MODE;
SET LOCAL ROLE postona_ai_g3_owner;
DO $$
BEGIN
  IF EXISTS (SELECT FROM postona_x_resv.reservations r WHERE r.ai_run_id IS NOT NULL
      AND NOT postona_ai.reservation_matches_v2(r.ai_run_id,'x',r.id,r.user_id))
    OR EXISTS (SELECT FROM postona_threads_resv.reservations r WHERE r.ai_run_id IS NOT NULL
      AND NOT postona_ai.reservation_matches_v2(r.ai_run_id,'threads',r.id,r.user_id))
  THEN RAISE EXCEPTION 'QUEUE_BINDING_MISMATCH'; END IF;
END $$;

CREATE FUNCTION postona_ai.due_provider_runs_v2(p_providers text[],p_limit int)
RETURNS TABLE(run_id uuid,provider text) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
BEGIN
  IF array_ndims(p_providers) IS DISTINCT FROM 1 OR cardinality(p_providers)=0
    OR array_position(p_providers,NULL) IS NOT NULL
    OR NOT (p_providers <@ ARRAY['x','threads']::text[])
  THEN RAISE EXCEPTION 'QUEUE_INVALID_PROVIDERS' USING ERRCODE='22023'; END IF;

  RETURN QUERY
  WITH due AS (
    SELECT r.ai_run_id AS id,'x'::text AS sns,r.user_id,r.scheduled_at FROM postona_x_resv.reservations r
      WHERE r.ai_run_id IS NOT NULL AND r.status='planned' AND r.scheduled_at<=statement_timestamp()
        AND r.expires_at>statement_timestamp()
        AND postona_ai.reservation_matches_v2(r.ai_run_id,'x',r.id,r.user_id)
        AND 'x'=ANY(p_providers)
    UNION ALL
    SELECT r.ai_run_id,'threads',r.user_id,r.scheduled_at FROM postona_threads_resv.reservations r
      WHERE r.ai_run_id IS NOT NULL AND r.status='planned' AND r.scheduled_at<=statement_timestamp()
        AND r.scheduled_at+interval '6 hours'>statement_timestamp()
        AND postona_ai.reservation_matches_v2(r.ai_run_id,'threads',r.id,r.user_id)
        AND 'threads'=ANY(p_providers)
  ), ranked AS (
    SELECT *,row_number() OVER(PARTITION BY user_id ORDER BY scheduled_at,id) AS n FROM due
  )
  SELECT id,sns FROM ranked WHERE p_limit BETWEEN 1 AND 50 ORDER BY n,scheduled_at,user_id,id
    LIMIT CASE WHEN p_limit BETWEEN 1 AND 50 THEN p_limit ELSE 0 END;
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.due_provider_runs_v2(text[],int) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.due_provider_runs_v2(text[],int) TO postona_resv_worker;
RESET ROLE;
REVOKE CREATE ON SCHEMA postona_ai FROM postona_ai_g5_owner,postona_ai_g3_owner;
REVOKE postona_ai_g5_owner,postona_ai_g3_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
COMMIT;
