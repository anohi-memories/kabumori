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

GRANT postona_ai_g5_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE;
SET LOCAL ROLE postona_ai_g5_owner;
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
