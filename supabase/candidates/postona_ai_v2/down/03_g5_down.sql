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

GRANT postona_ai_g5_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
DROP FUNCTION postona_ai.social_account_share_lock_v2(text,text,text);
SET LOCAL ROLE postona_ai_g5_owner;
DROP FUNCTION postona_ai.generate_save_retry_v2(uuid,text,timestamptz,jsonb,xid8);
DROP FUNCTION postona_ai.generate_save_v2(uuid,text,timestamptz,jsonb);
DROP FUNCTION postona_ai.save_internal_v2(uuid,text,timestamptz,jsonb,xid8);
DROP FUNCTION postona_ai.update_settings_with_consent_v2(text,text,jsonb,bigint,text);
DROP FUNCTION postona_ai.grant_consent_v2(text,text,bigint,text);
DROP FUNCTION postona_ai.set_enabled_v2(text,text,boolean);
DROP FUNCTION postona_ai.update_settings_v2(text,text,jsonb,bigint);
DROP FUNCTION postona_ai.lock_context_v2(uuid);
DROP TABLE postona_ai.runs_v2;
DROP TABLE postona_ai.generation_receipts_v2;
DROP TABLE postona_ai.plans_v2;
DROP TABLE postona_ai.consents_v2;
DROP TABLE postona_ai.settings_v2;
RESET ROLE;
REVOKE postona_ai_g5_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
COMMIT;
