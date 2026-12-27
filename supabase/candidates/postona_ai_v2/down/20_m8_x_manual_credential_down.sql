-- M8, design 84 §1. Disposable PG17 only. Roll back 20 FIRST, before 08 or any X connection change.
-- After ANY legacy interval, cancel all waiting X reservations or verify each original X user ID
-- before reinstalling the personal profile. Inspect missing identities too: legacy writes do not advance the epoch.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';

DO $$
BEGIN
  IF current_user <> session_user OR (SELECT relowner FROM pg_class WHERE oid='postona_x_resv.reservations'::regclass)
    IS DISTINCT FROM current_user::regrole::oid THEN RAISE EXCEPTION 'M8_WORLD_MISMATCH'; END IF;
  IF (SELECT count(*) FROM pg_proc WHERE oid IN (
      'postona_ai.x_credential_for_manual_now_v2(uuid,uuid)'::regprocedure,
      'postona_ai.x_credential_for_manual_scheduled_v2(uuid,uuid)'::regprocedure)
      AND proowner='postona_ai_g4_owner'::regrole AND prosecdef) <> 2 THEN
    RAISE EXCEPTION 'M8_REVIEW_ROLLBACK';
  END IF;
END $$;
GRANT postona_ai_g4_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
SET LOCAL ROLE postona_ai_g4_owner;
DROP FUNCTION postona_ai.x_credential_for_manual_now_v2(uuid,uuid);
DROP FUNCTION postona_ai.x_credential_for_manual_scheduled_v2(uuid,uuid);
RESET ROLE;
REVOKE postona_ai_g4_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;

DROP POLICY m8_claim_read ON postona_x_resv.reservations;
DROP POLICY m8_claim_lock ON postona_x_resv.reservations;
DROP POLICY m8_binding_read ON postona_x_resv.single_post_bindings;
REVOKE SELECT (id, user_id, brand_id, social_account_id, draft_id, status, origin, ai_run_id,
  lease_token, lease_expires_at, claimed_by, claim_credential_generation), UPDATE (lease_expires_at)
  ON postona_x_resv.reservations FROM postona_ai_g4_owner;
REVOKE SELECT (reservation_id,owner_user_id,brand_id,credential_generation,transport)
  ON postona_x_resv.single_post_bindings FROM postona_ai_g4_owner;
REVOKE EXECUTE ON FUNCTION postona_x_resv.caller(), postona_x_resv.single_post_fence(uuid,text),
  postona_x_resv.row_publishable(postona_x_resv.reservations) FROM postona_ai_g4_owner;
COMMIT;
