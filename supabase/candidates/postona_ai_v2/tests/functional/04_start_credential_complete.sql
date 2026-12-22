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
SELECT '00000000-0000-4000-8000-00000000f204' AS fixture_user,
       '00000000-0000-4000-8000-00000000f214' AS fixture_session \gset
SET LOCAL ROLE kb_postona_rb41_owner;
SELECT public.fixture_user_with_workspace(:'fixture_user','m2-start');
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
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.assert_code(postona_ai.generate_save_v2(:'fixture_user',:'brand',:'slot',:'items'),'ok','two-provider save');
RESET ROLE;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM postona_x_resv.claim_due('fixture',60,10)),'legacy X claim skips v2');
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM postona_threads_resv.claim_due('fixture',60,10)),'legacy Threads claim skips v2');
SELECT pg_temp.assert_code(postona_ai.start_v2(:'x_run',:'x_attempt'),'ok','X start');
SELECT pg_temp.assert_code(postona_ai.start_v2(:'x_run',:'x_attempt'),'ALREADY_STARTED','no duplicate start');
SELECT pg_temp.assert_code(postona_ai.complete_v2(:'x_id',:'x_attempt','published','123','PUBLISHED'),'CONFLICT','no completion before issuance');
SELECT pg_temp.assert_true((SELECT code='CREDENTIAL_SOURCE_NOT_READY' AND access_token IS NULL
  FROM postona_ai.x_credential_for_ai_start_v2(:'x_id',:'x_attempt')),'production-shaped source denies');
RESET ROLE;
SELECT pg_temp.assert_true((SELECT outcome='not_sent' AND credential_issued_at IS NULL FROM postona_ai.daily_starts_v2 WHERE reservation_id=:'x_id'),'not_sent ledger');
SELECT pg_temp.assert_true((SELECT released_at IS NOT NULL FROM postona_ai.x_daily_quota_v2 WHERE reservation_id=:'x_id'),'quota released only before issuance');
-- TEST DOUBLE ONLY. Transaction rollback restores the exact original function.
CREATE OR REPLACE FUNCTION postona_ai.g4_send_credential_source_v2(p_user uuid,p_provider text,p_social_account_id text)
RETURNS TABLE(code text,access_token text,refresh_generation bigint)
LANGUAGE sql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
  SELECT 'ok'::text,'synthetic-test-only'::text,1::bigint;
$$;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_code(postona_ai.start_v2(:'t_run',:'t_attempt'),'ok','Threads start');
SELECT pg_temp.assert_true((SELECT code='START_NOT_ACTIVE' AND access_token IS NULL FROM postona_ai.x_credential_for_ai_start_v2(:'t_id',:'t_attempt')),'wrong provider refusal');
SELECT pg_temp.assert_true((SELECT code='ok' AND access_token='synthetic-test-only' FROM postona_ai.threads_credential_for_ai_start_v2(:'t_id',:'t_attempt')),'one issuance');
SELECT pg_temp.assert_true((SELECT code='CREDENTIAL_ALREADY_ISSUED' AND access_token IS NULL FROM postona_ai.threads_credential_for_ai_start_v2(:'t_id',:'t_attempt')),'repeat issuance refused');
SELECT pg_temp.assert_code(postona_ai.complete_v2(:'t_id',:'t_attempt','published','123','PUBLISHED'),'ok','Threads completion');
SELECT pg_temp.assert_code(postona_ai.complete_v2(:'t_id',:'t_attempt','published','123','PUBLISHED'),'ok','identical completion replay');
RESET ROLE;
SET LOCAL ROLE postona_resv_api;
SELECT pg_temp.assert_true((SELECT state='sent' AND reservation_id=:'t_id' FROM postona_threads_resv.receipt('th_m2_test',:'t_run')),'existing Threads history');
RESET ROLE;
-- Fresh X consent and slot. Verify real owner status and X history.
SELECT gen_random_uuid() AS x_run2,gen_random_uuid() AS x_id2,gen_random_uuid() AS x_attempt2,
  (:'slot'::timestamptz-interval '1 minute') AS slot2 \gset
SELECT jsonb_build_array(jsonb_build_object('provider','x','runId',:'x_run2','reservationId',:'x_id2','body','synthetic greeting','intentSha256',repeat('c',64))) AS items2 \gset
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.assert_code(postona_ai.generate_save_v2(:'fixture_user',:'brand',:'slot2',:'items2'),'ok','X second slot');
RESET ROLE;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.assert_code(postona_ai.start_v2(:'x_run2',:'x_attempt2'),'ok','X normal start');
SELECT pg_temp.assert_true((SELECT code='ok' AND access_token='synthetic-test-only' FROM postona_ai.x_credential_for_ai_start_v2(:'x_id2',:'x_attempt2')),'X fake issuance');
SELECT pg_temp.assert_code(postona_ai.complete_v2(:'x_id2',:'x_attempt2','published','456','PUBLISHED'),'ok','X completion');
RESET ROLE;
SET LOCAL ROLE postona_resv_api;
SELECT pg_temp.assert_true((SELECT status='published' AND reservation_id=:'x_id2' FROM postona_x_resv.get_reservation(:'x_id2')),'existing X history');
RESET ROLE;
SELECT pg_temp.assert_true((SELECT released_at IS NULL FROM postona_ai.x_daily_quota_v2 WHERE reservation_id=:'x_id2'),'sent quota retained');
ROLLBACK;
SELECT 'M2_START_CREDENTIAL_COMPLETE_PASS';
