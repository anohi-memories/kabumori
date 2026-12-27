-- M9: remove before SQL 20. Previously returned slots stay returned.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
DO $$
BEGIN
  IF current_user <> session_user OR (SELECT relowner FROM pg_class WHERE oid='postona_x_resv.reservations'::regclass)
      IS DISTINCT FROM current_user::regrole::oid
     OR NOT EXISTS (SELECT FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
       WHERE t.tgrelid='postona_x_resv.reservations'::regclass AND t.tgname='postona_ai_v2_manual_quota_release'
         AND p.oid='postona_ai.x_manual_quota_release_v2()'::regprocedure
         AND p.proowner='postona_ai_g3_owner'::regrole AND p.prosecdef AND md5(p.prosrc)='82ec247a93f1a3560ecac88596347f24') THEN
    RAISE EXCEPTION 'M9_ROLLBACK_MISMATCH';
  END IF;
END $$;
DROP TRIGGER postona_ai_v2_manual_quota_release ON postona_x_resv.reservations;
GRANT postona_ai_g3_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
SET LOCAL ROLE postona_ai_g3_owner;
DROP FUNCTION postona_ai.x_manual_quota_release_v2();
RESET ROLE;
REVOKE postona_ai_g3_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
COMMIT;
