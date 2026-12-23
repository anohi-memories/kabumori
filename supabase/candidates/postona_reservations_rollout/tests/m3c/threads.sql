-- M3c local-only probe. Prepend the M2g implementation-v2.7/functional.sql setup prefix
-- ending immediately before "-- In this proof, all fixture rows roll back at the end."
-- Run against the synthetic full-world fixture with 018, 007 and v2 installed, as postgres.
-- This file closes the fixture transaction with ROLLBACK; no external provider calls.
-- Existing M2g setup prefix supplies the G5 account and a synthetic Vault row.
SET LOCAL ROLE kb_postona_rb41_owner;
INSERT INTO public.social_accounts(id,brand_id,platform,platform_user_id,connection_status,publish_enabled,verified_at,vault_access_token_secret_id)
VALUES(:'t',:'b','threads','81002','identity_verified',false,now(),:'ta');
INSERT INTO postona_threads_binding.bindings(social_account_id,brand_id,threads_user_id,bound_by,oauth_state_id,connect_proof,lifecycle_version)
VALUES(:'t',:'b','81002',:'u',gen_random_uuid(),gen_random_uuid(),:'lc');
INSERT INTO public.threads_account_credential_custody(social_account_id,vault_secret_id,expires_at,recorded_by)
VALUES(:'t',:'ta',now()+interval '1 day',:'u');
SELECT pg_temp.eq((SELECT verified::text FROM postona_g4_credential.threads_publish_credential_verdict(:'u',:'t')),'true','real G4 Threads verdict');
CREATE FUNCTION pg_temp.u8(p_account text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.social_accounts SET publish_enabled=true WHERE id=p_account;
  RETURN 'unexpected_success';
EXCEPTION WHEN check_violation THEN
  IF SQLERRM NOT LIKE '%social_accounts_meta_publish_disabled%' THEN RAISE; END IF;
  RETURN 'U8_REFUSED';
END $$;
SELECT pg_temp.eq(pg_temp.u8(:'t'),'U8_REFUSED','U8 forbids true for Threads');

RESET ROLE;
-- U8 still forbids enabling actual publishing; manual reservation is allowed.
SET LOCAL ROLE postona_resv_api;
CREATE FUNCTION pg_temp.thread_manual(p_account text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM postona_threads_resv.create_reservation(p_account,gen_random_uuid(),'synthetic Threads cancellation',encode(sha256(convert_to('synthetic Threads cancellation','UTF8')),'hex'),now()+interval '3 hours');
  RETURN 'created';
EXCEPTION WHEN SQLSTATE 'P0001' THEN RETURN SQLERRM;
END $$;
SELECT pg_temp.eq(pg_temp.thread_manual(:'t'),'created','manual Threads under U8');
RESET ROLE;
SELECT id AS manual_thread FROM postona_threads_resv.reservations WHERE social_account_id=:'t' AND status='planned' \gset
SET LOCAL ROLE postona_resv_api;
SELECT pg_temp.eq(postona_threads_resv.cancel_reservation(:'manual_thread'),'cancelled','manual Threads cancel under U8');
RESET ROLE;
UPDATE public.threads_account_credential_custody SET expires_at=now()-interval '1 minute' WHERE social_account_id=:'t';
SET LOCAL ROLE postona_resv_api;
SELECT pg_temp.eq(pg_temp.thread_manual(:'t'),'POSTONA_THREADS_RESV_ACCOUNT_NOT_VERIFIED','expired G4 credential refused');
RESET ROLE;
UPDATE public.threads_account_credential_custody SET expires_at=now()+interval '1 day' WHERE social_account_id=:'t';
SET LOCAL ROLE postona_resv_api;
SELECT pg_temp.eq(pg_temp.thread_manual('sa_missing'),'POSTONA_THREADS_RESV_ACCOUNT_NOT_FOUND','missing account refused');
RESET ROLE;
SET LOCAL ROLE kb_postona_rb41_owner;
UPDATE public.social_accounts SET last_connection_error_code='THREADS_TOKEN_INVALID' WHERE id=:'t';
SET LOCAL ROLE postona_resv_api;
SELECT pg_temp.eq(pg_temp.thread_manual(:'t'),'POSTONA_THREADS_RESV_ACCOUNT_NOT_VERIFIED','connection error refused');
RESET ROLE;
SET LOCAL ROLE kb_postona_rb41_owner;
UPDATE public.social_accounts SET last_connection_error_code=NULL,connection_status='failed' WHERE id=:'t';
RESET ROLE;
SET LOCAL ROLE postona_resv_api;
SELECT pg_temp.eq(pg_temp.thread_manual(:'t'),'POSTONA_THREADS_RESV_ACCOUNT_NOT_VERIFIED','disconnected account refused');
RESET ROLE;
SET LOCAL ROLE kb_postona_rb41_owner;
UPDATE public.social_accounts SET connection_status='identity_verified' WHERE id=:'t';
RESET ROLE;
SET LOCAL ROLE postona_resv_api;
SELECT pg_temp.eq(pg_temp.thread_manual(:'t'),'created','manual Threads for credential preflight');
RESET ROLE;
SELECT id AS checked_thread FROM postona_threads_resv.reservations WHERE social_account_id=:'t' AND status='planned' \gset
UPDATE postona_threads_resv.reservations SET scheduled_at=now()-interval '1 minute' WHERE id=:'checked_thread';
SET LOCAL ROLE postona_resv_worker;
SELECT lease_token AS checked_lease FROM postona_threads_resv.claim_due('m3c',120,10) WHERE reservation_id=:'checked_thread' \gset
SELECT pg_temp.eq((SELECT verdict FROM postona_threads_resv.preflight(:'checked_thread',:'checked_lease')),'OK','manual credential preflight under U8');
SELECT pg_temp.eq(postona_threads_resv.record(:'checked_thread',:'checked_lease','failed_before_send',NULL,'TEST_ONLY','simulated'),'failed_before_send','no provider send');
RESET ROLE;
SELECT pg_temp.eq((SELECT status FROM postona_threads_resv.reservations WHERE id=:'checked_thread'),'failed','manual failure recorded');
SAVEPOINT other_user;
SET LOCAL ROLE kb_postona_rb41_owner;
SELECT public.fixture_login('00000000-0000-4000-8000-000000000091');
INSERT INTO auth.sessions(id,user_id) VALUES('00000000-0000-4000-8000-000000000092','00000000-0000-4000-8000-000000000091');
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','00000000-0000-4000-8000-000000000091','role','authenticated','session_id','00000000-0000-4000-8000-000000000092','is_anonymous',false)::text,true),
 set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000091',true),set_config('request.jwt.claim.session_id','00000000-0000-4000-8000-000000000092',true);
SELECT public.start_x_autopost_service();
RESET ROLE;
SET LOCAL ROLE postona_resv_api;
SELECT pg_temp.eq(pg_temp.thread_manual(:'t'),'POSTONA_THREADS_RESV_ACCOUNT_NOT_FOUND','other user refused');
RESET ROLE;
ROLLBACK TO other_user;
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(postona_ai.update_settings_with_consent_v2(:'b','threads','{"theme":"i"}',0,repeat('a',64))->>'code','ok','Threads consent');
SELECT pg_temp.eq(postona_ai.set_enabled_v2(:'b','threads',true)->>'code','ok','Threads enable');
RESET ROLE;
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generate_save_v2(:'u',:'b',date_trunc('minute',clock_timestamp())-interval '1 minute',
 jsonb_build_array(jsonb_build_object('provider','threads','runId','00000000-0000-4000-8000-000000000085','reservationId','00000000-0000-4000-8000-000000000086','body','Synthetic Threads greeting','intentSha256',repeat('a',64))))->>'code','ok','Threads planned');
RESET ROLE;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.eq(postona_ai.start_v2('00000000-0000-4000-8000-000000000085','00000000-0000-4000-8000-0000000000c1')->>'code','ok','Threads AI start');
SELECT pg_temp.eq((SELECT code||':'||(access_token='synthetic-threads-0001') FROM postona_ai.threads_credential_for_ai_start_v2('00000000-0000-4000-8000-000000000086','00000000-0000-4000-8000-0000000000c1')),'ok:true','Threads AI credential');
SELECT pg_temp.eq(postona_ai.complete_v2('00000000-0000-4000-8000-000000000086','00000000-0000-4000-8000-0000000000c1','published','8100103',NULL)->>'code','ok','Threads simulated completion');
RESET ROLE;
SAVEPOINT service_end;
SET LOCAL ROLE kb_postona_rb41_owner;
UPDATE public.service_entitlements SET status='ended',ended_at=now() WHERE user_id=:'u' AND service_key='x_autopost';
RESET ROLE;
SET LOCAL ROLE postona_resv_api;
SELECT pg_temp.eq(pg_temp.thread_manual(:'t'),'POSTONA_THREADS_RESV_ACCOUNT_NOT_VERIFIED','ended service refused by real G4 fence');
RESET ROLE;
SET LOCAL ROLE kb_postona_rb41_owner;
SELECT pg_temp.eq(public.common_account_authorization_verdict('postona','threads_publish',:'b')->>'decision','deny','G5 also refuses ended service');
RESET ROLE;
ROLLBACK TO service_end;
SELECT pg_temp.eq((SELECT count(*)::text FROM postona_ai.x_daily_quota_v2 WHERE user_id=:'u' AND released_at IS NULL),'0','Threads does not consume X quota');
ROLLBACK;
