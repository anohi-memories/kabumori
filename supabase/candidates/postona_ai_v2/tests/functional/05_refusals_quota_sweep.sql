-- W-IR12 functional proof. The only accepted credential is a synthetic
-- test double installed within this rollback-contained transaction.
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
SELECT '00000000-0000-4000-8000-00000000f205' AS fixture_user,
       '00000000-0000-4000-8000-00000000f215' AS fixture_session \gset
SET LOCAL ROLE kb_postona_rb41_owner;
SELECT public.fixture_user_with_workspace(:'fixture_user','m2-refusals');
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
VALUES ('th_m2_test',:'brand','threads','synthetic','synthetic',true,'identity_verified',now(),vault.create_secret('synthetic-only'));
INSERT INTO public.threads_account_credential_custody(social_account_id,vault_secret_id,expires_at,recorded_by)
SELECT id,vault_access_token_secret_id,now()+interval '50 days',:'fixture_user'::uuid FROM public.social_accounts WHERE id='th_m2_test';
INSERT INTO t_threads.verified VALUES ('th_m2_test');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_code(postona_ai.update_settings_with_consent_v2(:'brand','x','{"theme":"initial"}',0,repeat('a',64)),'ok','X consent');
SELECT pg_temp.assert_code(postona_ai.update_settings_with_consent_v2(:'brand','threads','{"theme":"initial"}',0,repeat('a',64)),'ok','Threads consent');
SELECT pg_temp.assert_code(postona_ai.set_enabled_v2(:'brand','x',true),'ok','X enable');
SELECT pg_temp.assert_code(postona_ai.set_enabled_v2(:'brand','threads',true),'ok','Threads enable');
RESET ROLE;
INSERT INTO postona_ai.plans_v2 VALUES (:'fixture_user',true,true,20);
SELECT date_trunc('minute',clock_timestamp()) AS slot,
  gen_random_uuid() AS x_run,gen_random_uuid() AS x_id,gen_random_uuid() AS x_attempt,
  gen_random_uuid() AS t_run,gen_random_uuid() AS t_id,gen_random_uuid() AS t_attempt \gset
SELECT jsonb_build_array(
  jsonb_build_object('provider','x','runId',:'x_run','reservationId',:'x_id','body','synthetic greeting','intentSha256',repeat('a',64)),
  jsonb_build_object('provider','threads','runId',:'t_run','reservationId',:'t_id','body','synthetic greeting','intentSha256',repeat('b',64))) AS items \gset
-- Plan rejection leaves the eligible provider intact.
SAVEPOINT plan_refusal;
UPDATE postona_ai.plans_v2 SET x_allowed=false WHERE user_id=:'fixture_user';
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.assert_true((r->>'code'='ok' AND r->'skipped' @> '[{"provider":"x","status":"skipped","code":"PLAN_X_NOT_ALLOWED"}]' AND jsonb_array_length(r->'runs')=1),'X not included in 490 plan')
  FROM postona_ai.generate_save_v2(:'fixture_user',:'brand',:'slot',:'items') r;
RESET ROLE;
ROLLBACK TO SAVEPOINT plan_refusal;
SAVEPOINT reconnect_save;
UPDATE public.social_accounts SET updated_at=clock_timestamp()+interval '1 second' WHERE id=:'x_account';
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.assert_true((r->>'code'='ok' AND r->'skipped' @> '[{"provider":"x","status":"skipped","code":"CONSENT_GENERATION_MISMATCH"}]' AND jsonb_array_length(r->'runs')=1),'changed X skipped, Threads retained')
  FROM postona_ai.generate_save_v2(:'fixture_user',:'brand',:'slot',:'items') r;
RESET ROLE;
ROLLBACK TO SAVEPOINT reconnect_save;
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.assert_code(postona_ai.generate_save_v2(:'fixture_user',:'brand',:'slot',:'items'),'ok','both saved');
RESET ROLE;
SAVEPOINT off_refusal;
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_code(postona_ai.set_enabled_v2(:'brand','x',false),'ok','off');
RESET ROLE;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_code(postona_ai.start_v2(:'x_run',:'x_attempt'),'CONSENT_REVOKED','off refuses start');
RESET ROLE;
ROLLBACK TO SAVEPOINT off_refusal;
SAVEPOINT settings_refusal;
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_code(postona_ai.update_settings_v2(:'brand','x','{"theme":"new"}',1),'ok','sensitive settings');
RESET ROLE;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_code(postona_ai.start_v2(:'x_run',:'x_attempt'),'CONSENT_REVOKED','settings revoke start');
RESET ROLE;
ROLLBACK TO SAVEPOINT settings_refusal;
SAVEPOINT stop_refusal;
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_code(postona_ai.stop_v2(:'brand','x',true),'ok','stop');
RESET ROLE;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_code(postona_ai.start_v2(:'x_run',:'x_attempt'),'STOPPED','stopped start');
RESET ROLE;
ROLLBACK TO SAVEPOINT stop_refusal;
SAVEPOINT service_refusal;
UPDATE public.service_entitlements SET status='suspended' WHERE user_id=:'fixture_user' AND service_key='x_autopost';
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_code(postona_ai.start_v2(:'x_run',:'x_attempt'),'SERVICE_NOT_ACTIVE','suspended service start');
RESET ROLE;
ROLLBACK TO SAVEPOINT service_refusal;
SAVEPOINT service_deletion;
SET LOCAL ROLE service_role;
SELECT pg_temp.assert_code(jsonb_build_object('code',public.begin_service_deletion(:'fixture_user','x_autopost')->>'status'),'started','actual deletion begin');
RESET ROLE;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_code(postona_ai.start_v2(:'x_run',:'x_attempt'),'SERVICE_NOT_ACTIVE','deletion refuses start');
RESET ROLE;
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.assert_code(postona_ai.generate_save_v2(:'fixture_user',:'brand',:'slot',:'items'),'SERVICE_NOT_ACTIVE','deletion refuses save');
RESET ROLE;
ROLLBACK TO SAVEPOINT service_deletion;
SAVEPOINT owner_change;
SET LOCAL ROLE kb_postona_rb41_owner;
SELECT public.fixture_login('00000000-0000-4000-8000-00000000f255');
UPDATE public.brand_memberships SET user_id='00000000-0000-4000-8000-00000000f255' WHERE brand_id=:'brand' AND user_id=:'fixture_user' AND role='owner';
RESET ROLE;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_code(postona_ai.start_v2(:'x_run',:'x_attempt'),'SERVICE_NOT_ACTIVE','changed owner refuses start');
RESET ROLE;
ROLLBACK TO SAVEPOINT owner_change;
SAVEPOINT cancel_refusal;
SET LOCAL ROLE postona_resv_api;
SELECT pg_temp.assert_true((SELECT status='cancelled' FROM postona_x_resv.cancel(:'x_id',1)),'owner cancels');
RESET ROLE;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_code(postona_ai.start_v2(:'x_run',:'x_attempt'),'RESERVATION_NOT_PLANNED','cancel refuses start');
RESET ROLE;
ROLLBACK TO SAVEPOINT cancel_refusal;
SAVEPOINT quota_full;
SET LOCAL ROLE postona_ai_g3_owner;
SELECT pg_temp.assert_code(postona_ai.x_quota_claim_v2(:'fixture_user',gen_random_uuid(),'manual_scheduled'),'ok','prior quota') FROM generate_series(1,5);
RESET ROLE;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_code(postona_ai.start_v2(:'x_run',:'x_attempt'),'PLAN_X_DAILY_LIMIT','sixth refused');
RESET ROLE;
SELECT pg_temp.assert_true((SELECT status='failed' AND outcome_code='PLAN_X_DAILY_LIMIT' FROM postona_x_resv.reservations WHERE id=:'x_id'),'sixth terminal');
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM postona_ai.daily_starts_v2 WHERE reservation_id=:'x_id'),'no ledger for refused quota');
ROLLBACK TO SAVEPOINT quota_full;
SAVEPOINT stopped_after_start;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_code(postona_ai.start_v2(:'x_run',:'x_attempt'),'ok','start X');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_code(postona_ai.stop_v2(:'brand','x',true),'ok','stop after start');
RESET ROLE;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_true((SELECT code='STOPPED_AFTER_START' AND access_token IS NULL FROM postona_ai.x_credential_for_ai_start_v2(:'x_id',:'x_attempt')),'stop blocks issuance');
RESET ROLE;
SELECT pg_temp.assert_true((SELECT outcome='not_sent' FROM postona_ai.daily_starts_v2 WHERE reservation_id=:'x_id'),'stopped not_sent');
ROLLBACK TO SAVEPOINT stopped_after_start;
SAVEPOINT deletion_after_start;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_code(postona_ai.start_v2(:'x_run',:'x_attempt'),'ok','start before deletion');
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT pg_temp.assert_code(jsonb_build_object('code',public.begin_service_deletion(:'fixture_user','x_autopost')->>'status'),'started','deletion after start');
RESET ROLE;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_true((SELECT code='SERVICE_NOT_ACTIVE' AND access_token IS NULL FROM postona_ai.x_credential_for_ai_start_v2(:'x_id',:'x_attempt')),'deletion blocks issuance');
RESET ROLE;
SELECT pg_temp.assert_true((SELECT outcome='not_sent' AND credential_issued_at IS NULL FROM postona_ai.daily_starts_v2 WHERE reservation_id=:'x_id'),'deletion not_sent');
SELECT pg_temp.assert_true((SELECT released_at IS NOT NULL FROM postona_ai.x_daily_quota_v2 WHERE reservation_id=:'x_id'),'deletion returns quota');
ROLLBACK TO SAVEPOINT deletion_after_start;
SAVEPOINT reconnect_after_start;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_code(postona_ai.start_v2(:'x_run',:'x_attempt'),'ok','start X');
RESET ROLE;
UPDATE public.social_accounts SET updated_at=clock_timestamp()+interval '1 second' WHERE id=:'x_account';
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_true((SELECT code='CREDENTIAL_GENERATION_CHANGED' AND access_token IS NULL FROM postona_ai.x_credential_for_ai_start_v2(:'x_id',:'x_attempt')),'reconnect blocks issuance');
RESET ROLE;
ROLLBACK TO SAVEPOINT reconnect_after_start;
-- Start then let sweep close its lease; a late report is retained once.
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_code(postona_ai.start_v2(:'x_run',:'x_attempt'),'ok','start X');
SELECT pg_temp.assert_code(postona_ai.sweep_v2(clock_timestamp()+interval '7 hours'),'ok','expired lease/slot sweep');
SELECT pg_temp.assert_code(postona_ai.complete_v2(:'x_id',:'x_attempt','published','123','PUBLISHED'),'CONFLICT','late completion');
SELECT pg_temp.assert_code(postona_ai.complete_v2(:'x_id',:'x_attempt','published','456','PUBLISHED'),'CONFLICT','late repeat');
RESET ROLE;
SELECT pg_temp.assert_true((SELECT outcome='unknown' AND late_outcome='published' AND late_provider_post_id='123' FROM postona_ai.daily_starts_v2 WHERE reservation_id=:'x_id'),'unknown with first late report');
SELECT pg_temp.assert_true((SELECT released_at IS NULL FROM postona_ai.x_daily_quota_v2 WHERE reservation_id=:'x_id'),'unknown quota retained');
SELECT pg_temp.assert_true((SELECT status='failed' AND outcome_code='AI_SLOT_EXPIRED' FROM postona_threads_resv.reservations WHERE id=:'t_id'),'Threads stale planned closed');
ROLLBACK;
SELECT 'M2_REFUSALS_QUOTA_SWEEP_PASS';
