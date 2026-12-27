-- H1 SQL 21. Apply after 20; remove before 20. Synthetic PG17 candidate only.
-- A release changes accounting only. Never change delivery status, identity or retry policy here.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';

DO $$
DECLARE dep record;
BEGIN
  IF current_user <> session_user
     OR (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) IS DISTINCT FROM false
     OR (SELECT relowner FROM pg_class WHERE oid='postona_x_resv.reservations'::regclass)
        IS DISTINCT FROM current_user::regrole::oid
     OR (SELECT relowner FROM pg_class WHERE oid='postona_ai.x_daily_quota_v2'::regclass)
        IS DISTINCT FROM 'postona_ai_g3_owner'::regrole::oid
     OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='postona_ai_g3_owner'
          AND NOT (rolsuper OR rolcanlogin OR rolbypassrls OR rolinherit))
     OR EXISTS (SELECT FROM pg_auth_members WHERE roleid='postona_ai_g3_owner'::regrole AND (set_option OR inherit_option))
     OR to_regprocedure('postona_ai.x_credential_for_manual_now_v2(uuid,uuid)') IS NULL
     OR to_regprocedure('postona_ai.x_credential_for_manual_scheduled_v2(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'M9_WORLD_MISMATCH';
  END IF;

  -- Body pins, not signatures alone: release is safe only for these exact transitions.
  FOR dep IN SELECT * FROM (VALUES
    ('postona_ai.x_quota_claim_v2(uuid,uuid,text)', 'postona_ai_g3_owner', 'cfe52b495b7d07ec0fb23c383b5b0501'),
    ('postona_x_resv.pre_publish_check(uuid,uuid)', current_user::text, '533b12012e9d95088c894fb429c57bd0'),
    ('postona_x_resv.finish(uuid,uuid,text,text,text)', current_user::text, '46dd3d8590fec52c2900528c938dcd69'),
    ('postona_x_resv.release_claim(uuid,uuid,text)', current_user::text, '15720aac9bb4bba6a3efba0cf87695c9')
  ) expected(signature,owner_name,body_md5) LOOP
    IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=to_regprocedure(dep.signature)
       AND proowner=dep.owner_name::regrole::oid AND prosecdef AND md5(prosrc)=dep.body_md5)
    THEN RAISE EXCEPTION 'M9_PREDECESSOR_MISMATCH'; END IF;
  END LOOP;
END $$;

GRANT postona_ai_g3_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
GRANT CREATE ON SCHEMA postona_ai TO postona_ai_g3_owner;

CREATE FUNCTION postona_ai.x_manual_quota_release_v2()
RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
BEGIN
  -- The reservation update already holds the first lock. The reservation is unique
  -- in the quota ledger; use the original row even over JST midnight.
  IF NEW.status = 'planned' THEN
    -- A tombstone would make the next claim return QUOTA_RELEASED. The release
    -- itself is audited by release_claim in this same transaction.
    DELETE FROM postona_ai.x_daily_quota_v2
     WHERE reservation_id=NEW.id AND user_id=NEW.user_id
       AND origin IN ('manual_now','manual_scheduled') AND released_at IS NULL;
  ELSIF NEW.status = 'failed'
    AND NEW.outcome_code IN ('X_CREDENTIALS_UNAVAILABLE','CREDENTIAL_GENERATION_CHANGED') THEN
    UPDATE postona_ai.x_daily_quota_v2
       SET released_at=clock_timestamp(), release_reason=NEW.outcome_code
     WHERE reservation_id=NEW.id AND user_id=NEW.user_id
       AND origin IN ('manual_now','manual_scheduled') AND released_at IS NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION postona_ai.x_manual_quota_release_v2()
  FROM PUBLIC,anon,authenticated,service_role,postona_resv_api,postona_resv_worker;

CREATE TRIGGER postona_ai_v2_manual_quota_release
AFTER UPDATE OF status ON postona_x_resv.reservations
FOR EACH ROW WHEN (
  OLD.status='claimed' AND NEW.status IN ('failed','planned')
  AND OLD.ai_run_id IS NULL AND NEW.ai_run_id IS NULL
  AND OLD.origin='user_authored' AND NEW.origin='user_authored'
  AND OLD.id=NEW.id AND OLD.user_id=NEW.user_id
)
EXECUTE FUNCTION postona_ai.x_manual_quota_release_v2();

ALTER FUNCTION postona_ai.x_manual_quota_release_v2() OWNER TO postona_ai_g3_owner;
REVOKE CREATE ON SCHEMA postona_ai FROM postona_ai_g3_owner;
REVOKE postona_ai_g3_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
COMMIT;
