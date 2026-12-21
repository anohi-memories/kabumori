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

REVOKE EXECUTE ON FUNCTION postona_ai.social_account_share_lock_v2(text,text,text) FROM postona_ai_g5_owner,postona_ai_g4_owner;
REVOKE SELECT (id,brand_id,platform,connection_status,verified_at,platform_user_id,publish_enabled,last_connection_error_code)
  ON public.social_accounts FROM postona_ai_g5_owner;
REVOKE EXECUTE ON FUNCTION postona_x_resv.g4_x_account_verified(uuid,text),postona_threads_resv.g4_threads_account_verified(uuid,text)
  FROM postona_ai_g5_owner,postona_ai_g4_owner;
REVOKE EXECUTE ON FUNCTION postona_x_resv.x_credential_generation(text),postona_threads_resv.threads_credential_generation(text)
  FROM postona_ai_g5_owner,postona_ai_g4_owner;
REVOKE USAGE ON SCHEMA postona_x_resv,postona_threads_resv FROM postona_ai_g5_owner,postona_ai_g4_owner;
GRANT postona_ai_g5_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE;
SET LOCAL ROLE postona_ai_g5_owner;
REVOKE EXECUTE ON FUNCTION postona_ai.grant_consent_v2(text,text,bigint,text),
  postona_ai.update_settings_with_consent_v2(text,text,jsonb,bigint,text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION postona_ai.lock_context_v2(uuid) FROM postona_ai_g3_owner;
REVOKE EXECUTE ON FUNCTION postona_ai.update_settings_v2(text,text,jsonb,bigint),postona_ai.set_enabled_v2(text,text,boolean) FROM authenticated;
RESET ROLE;
REVOKE SET OPTION FOR postona_ai_g5_owner FROM CURRENT_USER;
REVOKE EXECUTE ON FUNCTION auth.uid(),private.account_lifecycle_brand_owner(text) FROM postona_ai_g5_owner;
REVOKE USAGE ON SCHEMA auth FROM postona_ai_g5_owner;

GRANT postona_ai_stop_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE;
SET LOCAL ROLE postona_ai_stop_owner;
REVOKE EXECUTE ON FUNCTION postona_ai.stop_v2(text,text,boolean) FROM authenticated;
REVOKE EXECUTE ON FUNCTION postona_ai.stop_lock_v2(uuid,text,text) FROM postona_ai_g5_owner,postona_ai_g3_owner,postona_ai_g4_owner;
REVOKE EXECUTE ON FUNCTION postona_ai.lock_controls_v2(uuid,text,text,boolean) FROM postona_ai_g5_owner;
REVOKE EXECUTE ON FUNCTION postona_ai.initialize_controls_v2(uuid,text) FROM postona_ai_g5_owner;
RESET ROLE;
REVOKE SET OPTION FOR postona_ai_stop_owner FROM CURRENT_USER;
REVOKE USAGE ON SCHEMA postona_ai FROM authenticated;
REVOKE EXECUTE ON FUNCTION private.account_lifecycle_brand_owner(text) FROM postona_ai_stop_owner;
REVOKE EXECUTE ON FUNCTION auth.uid() FROM postona_ai_stop_owner;
REVOKE USAGE ON SCHEMA auth FROM postona_ai_stop_owner;
REVOKE EXECUTE ON FUNCTION private.account_lifecycle_lock(uuid,boolean,boolean) FROM postona_ai_g5_owner,postona_ai_g3_owner,postona_ai_stop_owner;
REVOKE USAGE ON SCHEMA private FROM postona_ai_g5_owner,postona_ai_g3_owner,postona_ai_stop_owner;
COMMIT;
