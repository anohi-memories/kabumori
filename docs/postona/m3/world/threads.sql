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
-- The unchanged U8 constraint forbids the legacy manual flag. Assert
-- refusal through the real path, then continue to the independent AI path.
SET LOCAL ROLE postona_resv_api;
CREATE FUNCTION pg_temp.thread_manual(p_account text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM postona_threads_resv.create_reservation(p_account,gen_random_uuid(),'synthetic Threads cancellation',encode(sha256(convert_to('synthetic Threads cancellation','UTF8')),'hex'),now()+interval '3 hours');
  RETURN 'unexpected_success';
EXCEPTION WHEN SQLSTATE 'P0001' THEN RETURN SQLERRM;
END $$;
SELECT pg_temp.eq(pg_temp.thread_manual(:'t'),'POSTONA_THREADS_RESV_PUBLISH_DISABLED','legacy Threads manual refuses under U8');
RESET ROLE;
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
SELECT pg_temp.eq((SELECT count(*)::text FROM postona_ai.x_daily_quota_v2 WHERE user_id=:'u' AND released_at IS NULL),'0','Threads does not consume X quota');
ROLLBACK;
