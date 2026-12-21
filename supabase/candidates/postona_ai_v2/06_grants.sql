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
GRANT USAGE ON SCHEMA private TO postona_ai_g5_owner, postona_ai_g3_owner, postona_ai_stop_owner;
GRANT EXECUTE ON FUNCTION private.account_lifecycle_lock(uuid,boolean,boolean)
  TO postona_ai_g5_owner, postona_ai_g3_owner, postona_ai_stop_owner;
GRANT USAGE ON SCHEMA auth TO postona_ai_stop_owner;
GRANT EXECUTE ON FUNCTION auth.uid() TO postona_ai_stop_owner;
GRANT EXECUTE ON FUNCTION private.account_lifecycle_brand_owner(text) TO postona_ai_stop_owner;
GRANT USAGE ON SCHEMA postona_ai TO authenticated;
GRANT postona_ai_stop_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE;
SET LOCAL ROLE postona_ai_stop_owner;
GRANT EXECUTE ON FUNCTION postona_ai.initialize_controls_v2(uuid,text) TO postona_ai_g5_owner;
GRANT EXECUTE ON FUNCTION postona_ai.lock_controls_v2(uuid,text,text,boolean) TO postona_ai_g5_owner;
GRANT EXECUTE ON FUNCTION postona_ai.stop_lock_v2(uuid,text,text) TO postona_ai_g5_owner,postona_ai_g3_owner,postona_ai_g4_owner;
GRANT EXECUTE ON FUNCTION postona_ai.stop_v2(text,text,boolean) TO authenticated;
RESET ROLE;
REVOKE SET OPTION FOR postona_ai_stop_owner FROM CURRENT_USER;
GRANT USAGE ON SCHEMA auth TO postona_ai_g5_owner;
GRANT EXECUTE ON FUNCTION auth.uid(),private.account_lifecycle_brand_owner(text) TO postona_ai_g5_owner;
GRANT postona_ai_g5_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE;
SET LOCAL ROLE postona_ai_g5_owner;
GRANT EXECUTE ON FUNCTION postona_ai.lock_context_v2(uuid) TO postona_ai_g3_owner;
GRANT EXECUTE ON FUNCTION postona_ai.update_settings_v2(text,text,jsonb,bigint),postona_ai.set_enabled_v2(text,text,boolean) TO authenticated;
RESET ROLE;
REVOKE SET OPTION FOR postona_ai_g5_owner FROM CURRENT_USER;
GRANT USAGE ON SCHEMA postona_x_resv,postona_threads_resv TO postona_ai_g5_owner,postona_ai_g4_owner;
GRANT EXECUTE ON FUNCTION postona_x_resv.x_credential_generation(text),postona_threads_resv.threads_credential_generation(text)
  TO postona_ai_g5_owner,postona_ai_g4_owner;
GRANT EXECUTE ON FUNCTION postona_x_resv.g4_x_account_verified(uuid,text),postona_threads_resv.g4_threads_account_verified(uuid,text)
  TO postona_ai_g5_owner,postona_ai_g4_owner;
GRANT SELECT (id,brand_id,platform,connection_status,verified_at,platform_user_id,publish_enabled,last_connection_error_code)
  ON public.social_accounts TO postona_ai_g5_owner;
GRANT EXECUTE ON FUNCTION postona_ai.social_account_share_lock_v2(text,text,text) TO postona_ai_g5_owner,postona_ai_g4_owner;
GRANT postona_ai_g5_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE;
SET LOCAL ROLE postona_ai_g5_owner;
GRANT EXECUTE ON FUNCTION postona_ai.grant_consent_v2(text,text,bigint,text),
  postona_ai.update_settings_with_consent_v2(text,text,jsonb,bigint,text) TO authenticated;
RESET ROLE;
REVOKE SET OPTION FOR postona_ai_g5_owner FROM CURRENT_USER;
COMMIT;
