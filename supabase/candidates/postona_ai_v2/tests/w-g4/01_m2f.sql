BEGIN;
\o /dev/null
CREATE FUNCTION pg_temp.eq(a text,b text,l text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF a IS DISTINCT FROM b THEN RAISE EXCEPTION 'FAIL %',l; END IF; RAISE NOTICE 'PASS %',l; END $$;
GRANT EXECUTE ON FUNCTION pg_temp.eq(text,text,text) TO PUBLIC;
SET LOCAL ROLE kb_postona_rb41_owner;
\set u 00000000-0000-4000-8000-000000000081
\set s 00000000-0000-4000-8000-000000000082
SELECT public.fixture_login(:'u');
INSERT INTO auth.sessions(id,user_id) VALUES(:'s',:'u');
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',:'u','role','authenticated','session_id',:'s','is_anonymous',false)::text,true),
 set_config('request.jwt.claim.sub',:'u',true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.session_id',:'s',true),set_config('request.jwt.claim.is_anonymous','false',true);
SELECT public.start_x_autopost_service(); SELECT private.social_mobile_ensure_personal_workspace(:'u');
SELECT 'u_'||substr(md5(:'u'),1,24) AS b, lifecycle_version AS lc FROM public.common_accounts WHERE user_id=:'u' \gset
SELECT coalesce((SELECT id FROM public.social_accounts WHERE brand_id=:'b' AND platform='x'),'sa_survey_x') AS x, 'sa_survey_threads' AS t, gen_random_uuid() AS xa, gen_random_uuid() AS xr, gen_random_uuid() AS ta \gset
INSERT INTO vault.secrets(id,name,secret) VALUES(:'xa',:'x'||'_access_token','synthetic-x-access-0001'),(:'xr',:'x'||'_refresh_token','synthetic-x-refresh-0001'),(:'ta',:'t'||'_access_token','synthetic-threads-0001');
INSERT INTO public.social_accounts(id,brand_id,platform,platform_user_id,connection_status,publish_enabled,verified_at,vault_access_token_secret_id,vault_refresh_token_secret_id)
 VALUES(:'x',:'b','x','81001','identity_verified',true,now(),:'xa',:'xr') ON CONFLICT(id) DO UPDATE SET platform_user_id='81001',connection_status='identity_verified',publish_enabled=true,verified_at=now(),vault_access_token_secret_id=:'xa',vault_refresh_token_secret_id=:'xr';
INSERT INTO public.social_account_oauth_states(social_account_id,brand_id,state_hash,initiated_by_user_id,consumed_at) VALUES(:'x',:'b',md5('a')||md5('b'),:'u',now()) RETURNING id AS st \gset
INSERT INTO postona_g4_x_oauth.connections(social_account_id,connection_epoch) VALUES(:'x',2);
INSERT INTO postona_g4_x_oauth.state_bindings(oauth_state_id,initiated_by,brand_id,social_account_id,owner_epoch,connection_epoch) VALUES(:'st',:'u',:'b',:'x',:lc,1);
INSERT INTO public.social_accounts(id,brand_id,platform,platform_user_id,connection_status,publish_enabled,verified_at,vault_access_token_secret_id) VALUES(:'t',:'b','threads','81002','identity_verified',false,now(),:'ta');
INSERT INTO postona_threads_binding.bindings(social_account_id,brand_id,threads_user_id,bound_by,oauth_state_id,connect_proof,lifecycle_version) VALUES(:'t',:'b','81002',:'u',gen_random_uuid(),gen_random_uuid(),:lc);
INSERT INTO public.threads_account_credential_custody(social_account_id,vault_secret_id,expires_at,recorded_by) VALUES(:'t',:'ta',now()+interval '1 day',:'u');
INSERT INTO public.x_account_refresh_state_v2(social_account_id,generation,access_expires_at) VALUES(:'x',7,now()+interval '1 hour') ON CONFLICT(social_account_id) DO UPDATE SET generation=7,access_expires_at=excluded.access_expires_at;
-- P0-1: with M2 installed, G4's profile fence and the manual X read still work
SELECT pg_temp.eq(public.postona_x_connect_profile_v1(),'personal','connect profile after M2');
SELECT pg_temp.eq(public.postona_x_refresh_precheck_v1(:'x'),'allow','precheck after M2');
SELECT reservation_id AS mr,lease_token AS ml FROM postona_x_resv.post_now_begin(:'x',gen_random_uuid(),'manual',postona_x_resv.sha256_hex('manual')) \gset
RESET ROLE; SET LOCAL ROLE service_role;
SELECT pg_temp.eq((SELECT code FROM public.postona_x_send_credential_for_claim_v1(:'mr',:'ml',:'x',:'s')),'VERIFIED','manual 003 after M2');
RESET ROLE; SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(postona_ai.update_settings_with_consent_v2(:'b','x','{"theme":"i"}',0,repeat('a',64))->>'code','ok','X consent');
SELECT pg_temp.eq(postona_ai.update_settings_with_consent_v2(:'b','threads','{"theme":"i"}',0,repeat('a',64))->>'code','ok','Threads consent (publish_enabled=false)');
SELECT pg_temp.eq(postona_ai.set_enabled_v2(:'b','x',true)->>'code','ok','X enable');
SELECT pg_temp.eq(postona_ai.set_enabled_v2(:'b','threads',true)->>'code','ok','Threads enable');
RESET ROLE; INSERT INTO postona_ai.plans_v2 VALUES(:'u',true,true,20);
-- All case data and mutations are rolled back, including save/start.
-- Synthetic fixture failure only. No production-like credential is involved.
SET LOCAL ROLE kb_postona_rb41_owner;
CREATE FUNCTION vault.survey_error_marker(value text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'SURVEY_PRIVATE_ERROR_MARKER';
END $$;
RESET ROLE;
CREATE FUNCTION pg_temp.run_case(u uuid,b text,p text,case_name text,fault text,want text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  run_id uuid:=gen_random_uuid();
  res_id uuid:=gen_random_uuid();
  attempt uuid:=gen_random_uuid();
  result jsonb;
  credential record;
  replay record;
  state text;
  released boolean;
BEGIN
  BEGIN
    SET LOCAL ROLE postona_ai_daily_runner;
    result:=postona_ai.generate_save_v2(u,b,date_trunc('minute',clock_timestamp()),
      jsonb_build_array(jsonb_build_object('provider',p,'runId',run_id,'reservationId',res_id,
        'body','Synthetic local greeting','intentSha256',repeat('a',64))));
    RESET ROLE;
    PERFORM pg_temp.eq(result->>'code','ok',case_name||' save');
    SET LOCAL ROLE postona_resv_worker;
    result:=postona_ai.start_v2(run_id,attempt);
    RESET ROLE;
    PERFORM pg_temp.eq(result->>'code','ok',case_name||' start');
    IF fault<>'' THEN
      SET LOCAL ROLE kb_postona_rb41_owner;
      EXECUTE fault;
      RESET ROLE;
    END IF;
    SET LOCAL ROLE postona_resv_worker;
    IF p='x' THEN
      SELECT * INTO STRICT credential FROM postona_ai.x_credential_for_ai_start_v2(res_id,attempt);
    ELSE
      SELECT * INTO STRICT credential FROM postona_ai.threads_credential_for_ai_start_v2(res_id,attempt);
    END IF;
    RESET ROLE;
    PERFORM pg_temp.eq(credential.code,want,case_name||' credential result');
    SELECT outcome||':'||(credential_issued_at IS NOT NULL)::text INTO STRICT state FROM postona_ai.daily_starts_v2 WHERE reservation_id=res_id;
    IF want='ok' THEN
      PERFORM pg_temp.eq(state,'started:true',case_name||' ledger');
      -- Compare only a boolean; never output the value or a mismatched value.
      PERFORM pg_temp.eq((credential.access_token=CASE p WHEN 'x' THEN 'synthetic-x-access-0001' ELSE 'synthetic-threads-0001' END)::text,'true',case_name||' synthetic value matches');
      PERFORM pg_temp.eq(credential.refresh_generation::text,CASE p WHEN 'x' THEN '7' ELSE '0' END,case_name||' refresh generation');
      SET LOCAL ROLE postona_resv_worker;
      IF p='x' THEN SELECT * INTO STRICT replay FROM postona_ai.x_credential_for_ai_start_v2(res_id,attempt);
      ELSE SELECT * INTO STRICT replay FROM postona_ai.threads_credential_for_ai_start_v2(res_id,attempt); END IF;
      PERFORM pg_temp.eq(replay.code,'CREDENTIAL_ALREADY_ISSUED',case_name||' second issuance refused');
      PERFORM pg_temp.eq((replay.access_token IS NULL AND replay.credential_generation IS NULL AND replay.refresh_generation IS NULL)::text,'true',case_name||' second issuance empty');
      result:=postona_ai.complete_v2(res_id,attempt,'published','8100001','PUBLISHED');
      RESET ROLE;
      PERFORM pg_temp.eq(result->>'code','ok',case_name||' complete');
      PERFORM pg_temp.eq((SELECT outcome FROM postona_ai.daily_starts_v2 WHERE reservation_id=res_id),'sent_confirmed',case_name||' completed ledger');
      IF p='x' THEN PERFORM pg_temp.eq((SELECT (released_at IS NULL)::text FROM postona_ai.x_daily_quota_v2 WHERE reservation_id=res_id),'true',case_name||' sent quota held'); END IF;
    ELSE
      PERFORM pg_temp.eq(state,'not_sent:false',case_name||' ledger');
      PERFORM pg_temp.eq((credential.access_token IS NULL AND credential.credential_generation IS NULL AND credential.refresh_generation IS NULL)::text,'true',case_name||' no credential');
      IF p='x' THEN
        PERFORM pg_temp.eq((SELECT status||':'||outcome_code FROM postona_x_resv.reservations WHERE id=res_id),'failed:'||want,case_name||' failed reservation');
        SELECT released_at IS NOT NULL INTO STRICT released FROM postona_ai.x_daily_quota_v2 WHERE reservation_id=res_id;
        PERFORM pg_temp.eq(released::text,'true',case_name||' quota released');
      ELSE
        PERFORM pg_temp.eq((SELECT status||':'||outcome_code FROM postona_threads_resv.reservations WHERE id=res_id),'failed:'||want,case_name||' failed reservation');
      END IF;
    END IF;
    RAISE EXCEPTION USING ERRCODE='P7777';
  EXCEPTION WHEN SQLSTATE 'P7777' THEN NULL;
  END;
END $$;
SELECT pg_temp.run_case(:'u',:'b','x','X normal','','ok');
SELECT pg_temp.run_case(:'u',:'b','threads','Threads normal','','ok');
SELECT pg_temp.run_case(:'u',:'b','x','X switch OFF','UPDATE public.social_accounts SET publish_enabled=false WHERE platform=''x''','PUBLISH_DISABLED');
SELECT pg_temp.run_case(:'u',:'b','x','X authority revoked','INSERT INTO public.x_account_publish_authority(social_account_id,state,reason_code) SELECT id,''revoked'',''TEST'' FROM public.social_accounts WHERE platform=''x''','PUBLISH_DISABLED');
SELECT pg_temp.run_case(:'u',:'b','x','X expires within 60 seconds','UPDATE public.x_account_refresh_state_v2 SET access_expires_at=clock_timestamp()+interval ''60 seconds''','CREDENTIAL_EXPIRED');
SELECT pg_temp.run_case(:'u',:'b','x','X expires after 60 seconds','UPDATE public.x_account_refresh_state_v2 SET access_expires_at=clock_timestamp()+interval ''61 seconds''','ok');
SELECT pg_temp.run_case(:'u',:'b','x','X expired','UPDATE public.x_account_refresh_state_v2 SET access_expires_at=now()-interval ''1 second''','CREDENTIAL_EXPIRED');
SELECT pg_temp.run_case(:'u',:'b','x','X expiry unknown','UPDATE public.x_account_refresh_state_v2 SET access_expires_at=NULL','ok');
SELECT pg_temp.run_case(:'u',:'b','x','X wrong access purpose','UPDATE vault.secrets SET name=''wrong-purpose'' WHERE name LIKE ''%_access_token'' AND secret=''synthetic-x-access-0001''','CREDENTIAL_UNAVAILABLE');
SELECT pg_temp.run_case(:'u',:'b','x','X wrong refresh purpose','UPDATE vault.secrets SET name=''wrong-refresh-purpose'' WHERE name LIKE ''%_refresh_token''','CREDENTIAL_UNAVAILABLE');
SELECT pg_temp.run_case(:'u',:'b','x','X invalid format','UPDATE vault.secrets SET secret=''bad token'' WHERE secret=''synthetic-x-access-0001''','CREDENTIAL_UNAVAILABLE');
SELECT pg_temp.run_case(:'u',:'b','x','X missing access object','DELETE FROM vault.secrets WHERE secret=''synthetic-x-access-0001''','CREDENTIAL_UNAVAILABLE');
SELECT pg_temp.run_case(:'u',:'b','x','X alias','UPDATE public.social_accounts SET vault_refresh_token_secret_id=vault_access_token_secret_id WHERE platform=''x''','CREDENTIAL_UNAVAILABLE');
SELECT pg_temp.run_case(:'u',:'b','x','X shared reference','UPDATE public.social_accounts SET vault_access_token_secret_id=(SELECT vault_access_token_secret_id FROM public.social_accounts WHERE platform=''x'') WHERE platform=''threads''','CREDENTIAL_UNAVAILABLE');
SELECT pg_temp.run_case(:'u',:'b','x','X refresh in progress','UPDATE public.x_account_refresh_state_v2 SET status=''refreshing''','CREDENTIAL_BUSY');
SELECT pg_temp.run_case(:'u',:'b','x','X refresh uncertain','UPDATE public.x_account_refresh_state_v2 SET status=''uncertain''','REAUTH_REQUIRED');
SELECT pg_temp.run_case(:'u',:'b','x','X reauthentication required','UPDATE public.x_account_refresh_state_v2 SET status=''reauth_required''','REAUTH_REQUIRED');
SELECT pg_temp.run_case(:'u',:'b','x','X connect pending','UPDATE postona_g4_x_oauth.connections SET latest_state_id=gen_random_uuid()','CREDENTIAL_BUSY');
SELECT pg_temp.run_case(:'u',:'b','x','X disconnected','UPDATE public.social_accounts SET connection_status=''unconnected'' WHERE platform=''x''','ACCOUNT_NOT_CONNECTED');
SELECT pg_temp.run_case(:'u',:'b','x','X connection generation changes','UPDATE postona_g4_x_oauth.connections SET connection_epoch=connection_epoch+1','CREDENTIAL_GENERATION_CHANGED');
SELECT pg_temp.run_case(:'u',:'b','threads','Threads expires within 5 minutes','UPDATE public.threads_account_credential_custody SET expires_at=clock_timestamp()+interval ''5 minutes''','CREDENTIAL_EXPIRED');
SELECT pg_temp.run_case(:'u',:'b','threads','Threads expires after 5 minutes','UPDATE public.threads_account_credential_custody SET expires_at=clock_timestamp()+interval ''5 minutes 1 second''','ok');
SELECT pg_temp.run_case(:'u',:'b','threads','Threads expired','UPDATE public.threads_account_credential_custody SET expires_at=now()-interval ''1 second''','CREDENTIAL_EXPIRED');
SELECT pg_temp.run_case(:'u',:'b','threads','Threads stale custody','UPDATE public.threads_account_credential_custody SET recorded_at=now()-interval ''1 hour''','CREDENTIAL_EXPIRED');
SELECT pg_temp.run_case(:'u',:'b','threads','Threads wrong purpose','UPDATE vault.secrets SET name=''wrong-thread-purpose'' WHERE secret=''synthetic-threads-0001''','CREDENTIAL_UNAVAILABLE');
SELECT pg_temp.run_case(:'u',:'b','threads','Threads unreadable','UPDATE vault.secrets SET secret=''bad token'' WHERE secret=''synthetic-threads-0001''','CREDENTIAL_UNAVAILABLE');
SELECT pg_temp.run_case(:'u',:'b','threads','Threads shared reference','UPDATE public.social_accounts SET vault_refresh_token_secret_id=(SELECT vault_access_token_secret_id FROM public.social_accounts WHERE platform=''threads'') WHERE platform=''x''','CREDENTIAL_UNAVAILABLE');
SELECT pg_temp.run_case(:'u',:'b','threads','Threads new binding','UPDATE postona_threads_binding.bindings SET oauth_state_id=gen_random_uuid()','CREDENTIAL_GENERATION_CHANGED');
SELECT pg_temp.run_case(:'u',:'b','threads','Threads binding missing','DELETE FROM postona_threads_binding.bindings','ACCOUNT_NOT_CONNECTED');
SELECT pg_temp.run_case(:'u',:'b','x','X fixed code on Vault exception',
  'CREATE OR REPLACE VIEW vault.decrypted_secrets AS SELECT s.id,vault.survey_error_marker(s.secret) AS decrypted_secret,s.name FROM vault.secrets s','CREDENTIAL_UNAVAILABLE');
SELECT pg_temp.run_case(:'u',:'b','threads','Threads fixed code on Vault exception',
  'CREATE OR REPLACE VIEW vault.decrypted_secrets AS SELECT s.id,vault.survey_error_marker(s.secret) AS decrypted_secret,s.name FROM vault.secrets s','CREDENTIAL_UNAVAILABLE');
SELECT pg_temp.eq((SELECT string_agg(r,',') FROM unnest(ARRAY['anon','authenticated','service_role','authenticator','postona_resv_worker','postona_resv_api','postona_ai_g3_owner','postona_ai_g5_owner','postona_ai_stop_owner','postona_ai_daily_runner','postona_ai_g4_owner']) r WHERE has_function_privilege(r,'postona_ai.send_credential_read_v2(uuid,text,text)','EXECUTE')),'postona_ai_g4_owner','EXECUTE only G4 owner');
SELECT pg_temp.eq((SELECT count(*)::text FROM pg_proc p,aclexplode(p.proacl) a WHERE p.pronamespace='private'::regnamespace AND a.grantee IN (SELECT oid FROM pg_roles WHERE rolname LIKE 'postona_ai_%')),'0','no M2 grants on private');
SELECT pg_temp.eq((SELECT count(*)::text FROM pg_roles WHERE rolname LIKE 'postona_ai_%' AND has_schema_privilege(rolname,'private','USAGE')),'0','no private schema usage');
SELECT pg_temp.eq((SELECT count(*)::text FROM pg_roles WHERE rolname LIKE 'postona_ai_%' AND has_any_column_privilege(rolname,'public.social_accounts','SELECT')),'0','no direct account SELECT');
ROLLBACK;
