-- POSTONA M2g v2.8 candidate rollback. Disposable PG17 only.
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
END;
$$;
LOCK TABLE public.x_account_refresh_state_v2 IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.x_account_refresh_state_v2 WHERE lease_kind='postona') THEN
    RAISE EXCEPTION 'POSTONA_M2G_REFRESH_LEASE_ACTIVE';
  END IF;
END;
$$;
DROP FUNCTION postona_ai.x_refresh_sweep_v2(),postona_ai.x_refresh_request_v2(text),
  postona_ai.x_refresh_op_v2(uuid),postona_ai.x_refresh_commit_v2(uuid,uuid,text,text,int),
  postona_ai.x_refresh_release_v2(uuid,uuid,text,text),postona_ai.x_refresh_begin_v2(text,uuid),
  postona_ai.x_refresh_candidates_v2(int),postona_ai.x_refresh_reason_v2(text),postona_ai.x_refresh_due_reservation_v2(text);
DROP FUNCTION postona_ai.x_refresh_connection_replaced_v2(uuid);
CREATE OR REPLACE FUNCTION postona_ai.x_access_gate_v2(p_social_account_id text) RETURNS text
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
  SELECT 'ready'::text;
$$;
GRANT postona_ai_stop_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
SET LOCAL ROLE postona_ai_stop_owner;
DROP FUNCTION postona_ai.ai_not_stopped_v2(uuid,text,text);
RESET ROLE;
REVOKE postona_ai_stop_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
DROP TABLE postona_ai.x_refresh_requests_v2,postona_ai.x_refresh_ops_v2;
REVOKE USAGE ON SCHEMA postona_ai FROM postona_x_refresh_runner,postona_resv_api;
DROP ROLE postona_x_refresh_runner;
ALTER TABLE public.x_account_refresh_state_v2 DROP CONSTRAINT x_account_refresh_state_v2_lease_kind_check,
  DROP CONSTRAINT x_account_refresh_state_v2_lease_shape, DROP COLUMN lease_operation_id;
ALTER TABLE public.x_account_refresh_state_v2
  ADD CONSTRAINT x_account_refresh_state_v2_lease_kind_check CHECK (lease_kind IN ('legacy_post','v2_attempt')),
  ADD CONSTRAINT x_account_refresh_state_v2_lease_shape CHECK (
    (lease_token IS NULL AND lease_kind IS NULL AND lease_post_id IS NULL AND lease_post_attempt IS NULL
       AND lease_attempt_id IS NULL AND leased_at IS NULL)
    OR (lease_token IS NOT NULL AND leased_at IS NOT NULL AND lease_kind='legacy_post'
       AND lease_post_id IS NOT NULL AND lease_post_attempt IS NOT NULL AND lease_attempt_id IS NULL)
    OR (lease_token IS NOT NULL AND leased_at IS NOT NULL AND lease_kind='v2_attempt'
       AND lease_attempt_id IS NOT NULL AND lease_post_id IS NULL AND lease_post_attempt IS NULL));
COMMIT;
