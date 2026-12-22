-- W-IR12 M2e functional proof, synthetic actor and rollback-contained rows.
\connect - postgres
BEGIN;
CREATE FUNCTION pg_temp.assert_code(p_result jsonb,p_code text,p_label text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF p_result->>'code' IS DISTINCT FROM p_code THEN
    RAISE EXCEPTION 'FAIL %: expected %, got %',p_label,p_code,p_result->>'code';
  END IF;
END;
$$;
CREATE FUNCTION pg_temp.assert_true(p_ok boolean,p_label text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF p_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL %',p_label; END IF;
END;
$$;
SELECT '00000000-0000-4000-8000-00000000f206' AS fixture_user,
       '00000000-0000-4000-8000-00000000f216' AS fixture_session \gset
SET LOCAL ROLE kb_postona_rb41_owner;
SELECT public.fixture_user_with_workspace(:'fixture_user','m2-manual-quota');
SELECT public.fixture_login(:'fixture_user');
INSERT INTO auth.sessions(id,user_id) VALUES (:'fixture_session',:'fixture_user');
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',:'fixture_user','role','authenticated','session_id',:'fixture_session','is_anonymous',false)::text,true);
SELECT 'u_'||substr(md5(:'fixture_user'),1,24) AS brand \gset
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_code(jsonb_build_object('code',public.start_x_autopost_service()->>'status'),'active','enrolment');
RESET ROLE;
SET LOCAL ROLE kb_postona_rb41_owner;
UPDATE public.social_accounts SET connection_status='identity_verified',verified_at=now(),last_connection_error_code=NULL,publish_enabled=true WHERE brand_id=:'brand';
SELECT id AS x_account FROM public.social_accounts WHERE brand_id=:'brand' AND platform='x' \gset
INSERT INTO public.social_accounts(id,brand_id,platform,handle,platform_user_id,publish_enabled,connection_status,verified_at,vault_access_token_secret_id)
VALUES ('th_m2e_test',:'brand','threads','synthetic','synthetic',true,'identity_verified',now(),vault.create_secret('synthetic-only'));
INSERT INTO public.threads_account_credential_custody(social_account_id,vault_secret_id,expires_at,recorded_by)
SELECT id,vault_access_token_secret_id,now()+interval '50 days',:'fixture_user'::uuid FROM public.social_accounts WHERE id='th_m2e_test';
INSERT INTO t_threads.verified VALUES ('th_m2e_test');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_code(postona_ai.update_settings_with_consent_v2(:'brand','x','{"theme":"initial"}',0,repeat('a',64)),'ok','X consent');
SELECT pg_temp.assert_code(postona_ai.update_settings_with_consent_v2(:'brand','threads','{"theme":"initial"}',0,repeat('a',64)),'ok','Threads consent');
SELECT pg_temp.assert_code(postona_ai.set_enabled_v2(:'brand','x',true),'ok','X enable');
SELECT pg_temp.assert_code(postona_ai.set_enabled_v2(:'brand','threads',true),'ok','Threads enable');
RESET ROLE;
INSERT INTO postona_ai.plans_v2 VALUES (:'fixture_user',true,true,20);
-- Verify new explicit grants and keep stop/internal access fenced.
SELECT pg_temp.assert_true((SELECT count(*)=2 FROM pg_catalog.pg_proc p
  CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  WHERE p.oid IN ('postona_ai.x_quota_claim_v2(uuid,uuid,text)'::regprocedure,'postona_ai.x_quota_full_v2(uuid)'::regprocedure)
    AND a.grantee='kb_postona_rb41_owner'::regrole AND a.privilege_type='EXECUTE' AND NOT a.is_grantable),'only two expected WORLD_OWNER quota grants');
SELECT pg_temp.assert_true(NOT has_function_privilege('kb_postona_rb41_owner','postona_ai.stop_lock_v2(uuid,text,text)','EXECUTE'),'no WORLD_OWNER stop lock grant');

-- Helpers execute real API/worker functions under the caller's role.
CREATE FUNCTION pg_temp.new_single(p_account text,p_request uuid) RETURNS uuid
LANGUAGE sql SECURITY INVOKER AS $$
  SELECT reservation_id FROM postona_x_resv.post_now_begin(p_account,p_request,'synthetic manual',
    encode(sha256(convert_to('synthetic manual','UTF8')),'hex'));
$$;
CREATE FUNCTION pg_temp.expect_full(p_account text,p_request uuid) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER AS $$
BEGIN
  PERFORM pg_temp.new_single(p_account,p_request);
  RAISE EXCEPTION 'FAIL fresh single allowed at full quota';
EXCEPTION WHEN SQLSTATE 'P0001' THEN
  IF SQLERRM <> 'POSTONA_RESV_X_DAILY_LIMIT' THEN RAISE; END IF;
END;
$$;
CREATE FUNCTION pg_temp.new_scheduled(p_account text,p_request uuid,p_at timestamptz) RETURNS uuid
LANGUAGE sql SECURITY INVOKER AS $$
  SELECT reservation_id FROM postona_x_resv.create_batch(p_account,p_request,1,'manual_exact',NULL,
    jsonb_build_array(jsonb_build_object('draft_id','manual:'||p_request,'scheduled_at',p_at,'body','synthetic scheduled',
      'consent',jsonb_build_object('confirmed',true,'content_sha256',encode(sha256(convert_to('synthetic scheduled','UTF8')),'hex')))));
$$;
SELECT gen_random_uuid() AS sched_req,gen_random_uuid() AS single_req,gen_random_uuid() AS blocked_req,gen_random_uuid() AS race_req \gset
SET LOCAL ROLE postona_resv_api;
SELECT pg_temp.new_scheduled(:'x_account',:'sched_req',clock_timestamp()+interval '3 hours') AS scheduled_id \gset
SELECT pg_temp.new_single(:'x_account',:'single_req') AS single_id \gset
SELECT pg_temp.new_single(:'x_account',:'race_req') AS race_id \gset
RESET ROLE;
-- Move only the synthetic scheduled reservation's time, as existing MVP tests do.
UPDATE postona_x_resv.reservations SET scheduled_at=now()-interval '1 minute',
  consent_scheduled_at=now()-interval '1 minute',expires_at=now()+interval '6 hours' WHERE id=:'scheduled_id';
SET LOCAL ROLE postona_resv_worker;
SELECT lease_token AS scheduled_lease FROM postona_x_resv.claim_due('m2e',120,10) WHERE reservation_id=:'scheduled_id' \gset
RESET ROLE;
SELECT lease_token AS single_lease FROM postona_x_resv.reservations WHERE id=:'single_id' \gset
SELECT lease_token AS race_lease FROM postona_x_resv.reservations WHERE id=:'race_id' \gset
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM postona_ai.x_daily_quota_v2 WHERE user_id=:'fixture_user'),'begin and claim consume no quota');

SAVEPOINT before_send_failure;
UPDATE postona_x_resv.reservations SET consent_state='needs_reconfirm' WHERE id=:'scheduled_id';
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_true(postona_x_resv.pre_publish_check(:'scheduled_id',:'scheduled_lease')='NOT_PUBLISHABLE','preflight rejects invalid consent');
RESET ROLE;
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM postona_ai.x_daily_quota_v2 WHERE user_id=:'fixture_user'),'failed before OK consumes none');
ROLLBACK TO SAVEPOINT before_send_failure;

SAVEPOINT short_lease;
UPDATE postona_x_resv.reservations SET lease_expires_at=clock_timestamp()+interval '5 seconds' WHERE id=:'scheduled_id';
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_true(postona_x_resv.pre_publish_check(:'scheduled_id',:'scheduled_lease')='RELEASED','short lease released');
RESET ROLE;
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM postona_ai.x_daily_quota_v2 WHERE user_id=:'fixture_user'),'release before OK consumes none');
ROLLBACK TO SAVEPOINT short_lease;

-- A stop of AI only must not block manual posting.
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_code(postona_ai.stop_v2(:'brand','all',true),'ok','AI stop');
RESET ROLE;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_true(postona_x_resv.pre_publish_check(:'scheduled_id',:'scheduled_lease')='OK','manual ignores AI stop');
SELECT pg_temp.assert_true(postona_x_resv.pre_publish_check(:'scheduled_id',:'scheduled_lease')='OK','same lease repeated OK');
RESET ROLE;
SELECT pg_temp.assert_true((SELECT count(*)=1 FROM postona_ai.x_daily_quota_v2 WHERE reservation_id=:'scheduled_id' AND origin='manual_scheduled' AND released_at IS NULL),'repeat does not consume extra slot');

SAVEPOINT cross_date;
-- Model a prior day's recorded claim without changing system time.
UPDATE postona_ai.x_daily_quota_v2 SET jst_date=jst_date-1,claimed_at=claimed_at-interval '1 day' WHERE reservation_id=:'scheduled_id';
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_true(postona_x_resv.release_unsent(:'scheduled_id',:'scheduled_lease')='released','prior OK released by existing worker');
SELECT lease_token AS new_lease FROM postona_x_resv.claim_due('m2e-reclaim',120,10) WHERE reservation_id=:'scheduled_id' \gset
SELECT pg_temp.assert_true(postona_x_resv.pre_publish_check(:'scheduled_id',:'new_lease')='OK','reclaimed manual moved');
RESET ROLE;
SELECT pg_temp.assert_true((SELECT count(*)=1 AND bool_and(jst_date=(clock_timestamp() AT TIME ZONE 'Asia/Tokyo')::date) FROM postona_ai.x_daily_quota_v2 WHERE reservation_id=:'scheduled_id'),'only today has quota');
ROLLBACK TO SAVEPOINT cross_date;

SAVEPOINT full_cross_date;
UPDATE postona_ai.x_daily_quota_v2 SET jst_date=jst_date-1,claimed_at=claimed_at-interval '1 day' WHERE reservation_id=:'scheduled_id';
SET LOCAL ROLE postona_ai_g3_owner;
SELECT pg_temp.assert_code(postona_ai.x_quota_claim_v2(:'fixture_user',gen_random_uuid(),'manual_now'),'ok','today filled') FROM generate_series(1,5);
RESET ROLE;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_true(postona_x_resv.pre_publish_check(:'scheduled_id',:'scheduled_lease')='NOT_PUBLISHABLE','full day refuses moving quota');
RESET ROLE;
SELECT pg_temp.assert_true((SELECT status='failed' AND outcome_code='PLAN_X_DAILY_LIMIT' FROM postona_x_resv.reservations WHERE id=:'scheduled_id'),'reserved failure recorded');
SELECT pg_temp.assert_true((SELECT jst_date=(clock_timestamp() AT TIME ZONE 'Asia/Tokyo')::date-1 FROM postona_ai.x_daily_quota_v2 WHERE reservation_id=:'scheduled_id'),'old claim retained after refusal');
ROLLBACK TO SAVEPOINT full_cross_date;

SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_true(postona_x_resv.finish(:'scheduled_id',:'scheduled_lease','failed_before_send',NULL,'SYNTHETIC')='failed_before_send','failure after OK');
RESET ROLE;
SELECT pg_temp.assert_true((SELECT released_at IS NULL FROM postona_ai.x_daily_quota_v2 WHERE reservation_id=:'scheduled_id'),'after OK failure keeps slot');
SET LOCAL ROLE postona_resv_api;
SELECT pg_temp.assert_true((SELECT verdict='OK' FROM postona_x_resv.post_now_preflight(:'single_id',:'single_lease')),'single preflight consumes');
SELECT pg_temp.assert_true(postona_x_resv.post_now_record(:'single_id',:'single_lease','uncertain',NULL,'SYNTHETIC','simulated')='uncertain','single unknown');
RESET ROLE;
SELECT pg_temp.assert_true((SELECT origin='manual_now' AND released_at IS NULL FROM postona_ai.x_daily_quota_v2 WHERE reservation_id=:'single_id'),'single unknown keeps slot');
SET LOCAL ROLE postona_ai_g3_owner;
SELECT pg_temp.assert_code(postona_ai.x_quota_claim_v2(:'fixture_user',gen_random_uuid(),'ai_generated'),'ok','other slots') FROM generate_series(1,3);
RESET ROLE;
SELECT (SELECT count(*) FROM postona_x_resv.reservations WHERE user_id=:'fixture_user') AS before_rows,
       (SELECT count(*) FROM postona_x_resv.audit WHERE user_id=:'fixture_user') AS before_audit,
       (SELECT count(*) FROM postona_x_resv.batches WHERE user_id=:'fixture_user') AS before_batches \gset
SET LOCAL ROLE postona_resv_api;
SELECT pg_temp.expect_full(:'x_account',:'blocked_req');
SELECT pg_temp.assert_true((SELECT reservation_id=:'single_id' AND state='uncertain' FROM postona_x_resv.post_now_begin(:'x_account',:'single_req','synthetic manual',encode(sha256(convert_to('synthetic manual','UTF8')),'hex'))),'same request replay survives full quota');
RESET ROLE;
SELECT pg_temp.assert_true((SELECT count(*)=:'before_rows'::bigint FROM postona_x_resv.reservations WHERE user_id=:'fixture_user'),'full single creates no reservation');
SELECT pg_temp.assert_true((SELECT count(*)=:'before_audit'::bigint FROM postona_x_resv.audit WHERE user_id=:'fixture_user'),'full single creates no audit');
SELECT pg_temp.assert_true((SELECT count(*)=:'before_batches'::bigint FROM postona_x_resv.batches WHERE user_id=:'fixture_user'),'full single creates no batch');
SELECT pg_temp.assert_true((SELECT count(*)=5 FROM postona_ai.x_daily_quota_v2 WHERE user_id=:'fixture_user' AND released_at IS NULL),'shared cap exactly five');

-- A single post accepted at begin can lose the final quota race.
SET LOCAL ROLE postona_resv_api;
SELECT pg_temp.assert_true((SELECT verdict='NOT_PUBLISHABLE' FROM postona_x_resv.post_now_preflight(:'race_id',:'race_lease')),'single begins before quota fills but final check refuses');
RESET ROLE;
SELECT pg_temp.assert_true((SELECT status='failed' AND outcome_code='PLAN_X_DAILY_LIMIT' FROM postona_x_resv.reservations WHERE id=:'race_id'),'single final refusal persisted');

-- Unstop AI, save both providers. Today already has five actual start claims.
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_code(postona_ai.stop_v2(:'brand','all',false),'ok','AI resume');
RESET ROLE;
SELECT date_trunc('minute',clock_timestamp()) AS slot,gen_random_uuid() AS x_run,gen_random_uuid() AS x_id,gen_random_uuid() AS x_attempt,
  gen_random_uuid() AS t_run,gen_random_uuid() AS t_id,gen_random_uuid() AS t_attempt \gset
SELECT jsonb_build_array(
  jsonb_build_object('provider','x','runId',:'x_run','reservationId',:'x_id','body','synthetic greeting','intentSha256',repeat('a',64)),
  jsonb_build_object('provider','threads','runId',:'t_run','reservationId',:'t_id','body','synthetic greeting','intentSha256',repeat('b',64))) AS items \gset
-- Seed five closed failed manual reservations with real consented rows.
-- Their failure history must not count toward advisory AI reservation cap.
SAVEPOINT failed_history;
SET LOCAL ROLE postona_resv_api;
SELECT pg_temp.new_scheduled(:'x_account',gen_random_uuid(),clock_timestamp()+make_interval(hours=>3+n))
  FROM generate_series(1,5) n;
RESET ROLE;
UPDATE postona_x_resv.reservations SET status='failed',outcome_code='SYNTHETIC_TEST',scheduled_at=clock_timestamp(),consent_scheduled_at=clock_timestamp()
  WHERE user_id=:'fixture_user' AND status='planned' AND origin='user_authored';
SELECT pg_temp.assert_true((SELECT count(*)>=5 FROM postona_x_resv.reservations WHERE user_id=:'fixture_user' AND status='failed'
  AND (scheduled_at AT TIME ZONE 'Asia/Tokyo')::date=(:'slot'::timestamptz AT TIME ZONE 'Asia/Tokyo')::date),'five failed same-day fixtures');
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.assert_code(postona_ai.generate_save_v2(:'fixture_user',:'brand',:'slot',:'items'),'ok','failed rows excluded from advisory cap');
RESET ROLE;
ROLLBACK TO SAVEPOINT failed_history;
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.assert_code(postona_ai.generate_save_v2(:'fixture_user',:'brand',:'slot',:'items'),'ok','AI saves independent of quota start');
RESET ROLE;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_code(postona_ai.start_v2(:'x_run',:'x_attempt'),'PLAN_X_DAILY_LIMIT','AI shares cap with manual');
SELECT pg_temp.assert_code(postona_ai.start_v2(:'t_run',:'t_attempt'),'ok','Threads unaffected by X cap');
RESET ROLE;
SELECT pg_temp.assert_true((SELECT count(*)=5 FROM postona_ai.x_daily_quota_v2 WHERE user_id=:'fixture_user' AND released_at IS NULL),'Threads no X allocation');
-- Separate transaction savepoint simulates the full quota being absent for
-- a second AI row; legacy preflight must not affect the claimed v2 row.
SAVEPOINT ai_guard;
UPDATE postona_ai.x_daily_quota_v2 SET released_at=clock_timestamp(),release_reason='SYNTHETIC_FIXTURE'
  WHERE reservation_id=:'scheduled_id';
SELECT (:'slot'::timestamptz+interval '1 minute') AS second_slot,gen_random_uuid() AS x_run2,gen_random_uuid() AS x_id2,gen_random_uuid() AS x_attempt2 \gset
SELECT jsonb_build_array(jsonb_build_object('provider','x','runId',:'x_run2','reservationId',:'x_id2','body','synthetic greeting','intentSha256',repeat('c',64))) AS items2 \gset
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.assert_code(postona_ai.generate_save_v2(:'fixture_user',:'brand',:'second_slot',:'items2'),'ok','second AI slot');
RESET ROLE;
-- This is a disposable fixture adjustment of the clock only.
SET LOCAL session_replication_role=replica;
UPDATE postona_x_resv.reservations SET scheduled_at=clock_timestamp()-interval '1 second' WHERE id=:'x_id2';
RESET session_replication_role;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_code(postona_ai.start_v2(:'x_run2',:'x_attempt2'),'ok','AI start with available quota');
SELECT pg_temp.assert_true(postona_x_resv.pre_publish_check(:'x_id2',:'x_attempt2')='LEASE_LOST','legacy preflight denies v2');
RESET ROLE;
SELECT pg_temp.assert_true((SELECT status='claimed' AND lease_token=:'x_attempt2' FROM postona_x_resv.reservations WHERE id=:'x_id2'),'v2 claim unchanged');
ROLLBACK TO SAVEPOINT ai_guard;
ROLLBACK;
SELECT 'M2E_MANUAL_QUOTA_PASS';
