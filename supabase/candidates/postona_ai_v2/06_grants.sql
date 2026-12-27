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

-- M2a grants. Later layers append their contract-specific grants here.
GRANT EXECUTE ON FUNCTION postona_ai.lifecycle_lock_v2(uuid)
  TO postona_ai_g5_owner, postona_ai_g3_owner, postona_ai_stop_owner;
GRANT USAGE ON SCHEMA auth TO postona_ai_stop_owner;
GRANT EXECUTE ON FUNCTION auth.uid() TO postona_ai_stop_owner;
GRANT EXECUTE ON FUNCTION postona_ai.brand_owner_v2(text) TO postona_ai_stop_owner;
GRANT USAGE ON SCHEMA postona_ai TO authenticated;
GRANT postona_ai_stop_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
SET LOCAL ROLE postona_ai_stop_owner;
GRANT EXECUTE ON FUNCTION postona_ai.initialize_controls_v2(uuid,text) TO postona_ai_g5_owner;
GRANT EXECUTE ON FUNCTION postona_ai.lock_controls_v2(uuid,text,text,boolean) TO postona_ai_g5_owner;
GRANT EXECUTE ON FUNCTION postona_ai.stop_lock_v2(uuid,text,text) TO postona_ai_g5_owner,postona_ai_g3_owner,postona_ai_g4_owner;
GRANT EXECUTE ON FUNCTION postona_ai.stop_v2(text,text,boolean) TO authenticated;
RESET ROLE;
REVOKE postona_ai_stop_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
GRANT USAGE ON SCHEMA auth TO postona_ai_g5_owner;
GRANT EXECUTE ON FUNCTION auth.uid(),postona_ai.brand_owner_v2(text) TO postona_ai_g5_owner;
GRANT postona_ai_g5_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
SET LOCAL ROLE postona_ai_g5_owner;
GRANT EXECUTE ON FUNCTION postona_ai.lock_context_v2(uuid) TO postona_ai_g3_owner;
GRANT EXECUTE ON FUNCTION postona_ai.update_settings_v2(text,text,jsonb,bigint),postona_ai.set_enabled_v2(text,text,boolean) TO authenticated;
RESET ROLE;
REVOKE postona_ai_g5_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
GRANT USAGE ON SCHEMA postona_x_resv,postona_threads_resv TO postona_ai_g5_owner,postona_ai_g4_owner;
GRANT EXECUTE ON FUNCTION postona_x_resv.x_credential_generation(text),postona_threads_resv.threads_credential_generation(text)
  TO postona_ai_g5_owner,postona_ai_g4_owner;
GRANT EXECUTE ON FUNCTION postona_x_resv.g4_x_account_verified(uuid,text),postona_threads_resv.g4_threads_account_verified(uuid,text)
  TO postona_ai_g5_owner,postona_ai_g4_owner;
GRANT EXECUTE ON FUNCTION postona_ai.social_account_find_v2(text,text,text),postona_ai.social_account_ready_v2(text,text,text) TO postona_ai_g5_owner;
GRANT EXECUTE ON FUNCTION postona_ai.social_account_share_lock_v2(text,text,text) TO postona_ai_g5_owner,postona_ai_g4_owner;
GRANT postona_ai_g5_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
SET LOCAL ROLE postona_ai_g5_owner;
GRANT EXECUTE ON FUNCTION postona_ai.grant_consent_v2(text,text,bigint,text),
  postona_ai.update_settings_with_consent_v2(text,text,jsonb,bigint,text) TO authenticated;
RESET ROLE;
REVOKE postona_ai_g5_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
GRANT USAGE ON SCHEMA postona_x_resv,postona_threads_resv TO postona_ai_g3_owner;
GRANT INSERT (user_id,brand_id,social_account_id,client_batch_id,revision,mode,origin,time_zone,payload_sha256), SELECT (id)
  ON postona_x_resv.batches TO postona_ai_g3_owner;
GRANT INSERT (id,batch_id,user_id,brand_id,social_account_id,draft_id,position,origin,mode,scheduled_at,fixed,consent_state,expires_at,bound_lifecycle_version,ai_run_id),
  SELECT (id,user_id,brand_id,social_account_id,origin,scheduled_at,status,expires_at,bound_lifecycle_version,lease_token,lease_expires_at,ai_run_id,provider_post_id,outcome_code),
  UPDATE (status,lease_token,lease_expires_at,claimed_by,provider_post_id,outcome_code,updated_at)
  ON postona_x_resv.reservations TO postona_ai_g3_owner;
GRANT INSERT (id,user_id,brand_id,social_account_id,client_request_id,body,content_sha256,scheduled_at,bound_lifecycle_version,ai_run_id),
  SELECT (id,user_id,brand_id,social_account_id,body,content_sha256,scheduled_at,status,bound_lifecycle_version,lease_token,lease_expires_at,ai_run_id,provider_post_id,outcome_code),
  UPDATE (status,lease_token,lease_expires_at,claimed_by,provider_post_id,outcome_code,updated_at,bound_generation,transport)
  ON postona_threads_resv.reservations TO postona_ai_g3_owner;
-- Existing reservation RLS is default-deny. The owner role's policy permits
-- only v2 rows and does not widen access for API or worker roles.
CREATE POLICY postona_ai_v2_x_owner ON postona_x_resv.reservations TO postona_ai_g3_owner USING (ai_run_id IS NOT NULL) WITH CHECK (ai_run_id IS NOT NULL);
CREATE POLICY postona_ai_v2_threads_owner ON postona_threads_resv.reservations TO postona_ai_g3_owner USING (ai_run_id IS NOT NULL) WITH CHECK (ai_run_id IS NOT NULL);
CREATE POLICY postona_ai_v2_batch_owner ON postona_x_resv.batches TO postona_ai_g3_owner USING (origin='ai_generated') WITH CHECK (origin='ai_generated');
GRANT postona_ai_g3_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
SET LOCAL ROLE postona_ai_g3_owner;
GRANT EXECUTE ON FUNCTION postona_ai.insert_reservation_v2(uuid,text,text,text,uuid,uuid,timestamptz,text,bigint) TO postona_ai_g5_owner;
RESET ROLE;
REVOKE postona_ai_g3_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
-- Save's advisory count uses only non-sensitive columns. RLS is restricted to
-- its existing own-brand identity lookup and no direct worker table access.
GRANT SELECT (user_id,scheduled_at,status) ON postona_x_resv.reservations TO postona_ai_g5_owner;
CREATE POLICY postona_ai_v2_x_count ON postona_x_resv.reservations FOR SELECT TO postona_ai_g5_owner USING (true);
GRANT USAGE ON SCHEMA postona_ai TO postona_ai_daily_runner;
GRANT postona_ai_g5_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
SET LOCAL ROLE postona_ai_g5_owner;
GRANT EXECUTE ON FUNCTION postona_ai.generate_save_v2(uuid,text,timestamptz,jsonb),postona_ai.generate_save_retry_v2(uuid,text,timestamptz,jsonb,xid8) TO postona_ai_daily_runner;
RESET ROLE;
REVOKE postona_ai_g5_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
GRANT EXECUTE ON FUNCTION postona_ai.service_instance_v2(uuid) TO postona_ai_g5_owner;
GRANT EXECUTE ON FUNCTION postona_ai.service_verdict_v2(uuid,text,text,bigint)
  TO postona_ai_g5_owner,postona_ai_g3_owner;
GRANT USAGE ON SCHEMA postona_ai TO postona_resv_worker;
GRANT postona_ai_g3_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
SET LOCAL ROLE postona_ai_g3_owner;
GRANT EXECUTE ON FUNCTION postona_ai.credential_begin_v2(uuid,uuid),postona_ai.credential_finish_v2(uuid,uuid,text) TO postona_ai_g4_owner;
GRANT EXECUTE ON FUNCTION postona_ai.start_v2(uuid,uuid),postona_ai.complete_v2(uuid,uuid,text,text,text),
  postona_ai.sweep_v2(timestamptz) TO postona_resv_worker;
RESET ROLE;
REVOKE postona_ai_g3_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
GRANT postona_ai_g4_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
SET LOCAL ROLE postona_ai_g4_owner;
GRANT EXECUTE ON FUNCTION postona_ai.x_credential_for_ai_start_v2(uuid,uuid),postona_ai.threads_credential_for_ai_start_v2(uuid,uuid)
  TO postona_resv_worker;
RESET ROLE;
REVOKE postona_ai_g4_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
GRANT EXECUTE ON FUNCTION postona_ai.x_access_gate_v2(text) TO postona_ai_g3_owner,postona_ai_g5_owner;
COMMIT;
