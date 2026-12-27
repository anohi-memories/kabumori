\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.eq(a text,b text,l text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF a IS DISTINCT FROM b THEN RAISE EXCEPTION 'FAIL %',l; END IF; RAISE NOTICE 'PASS %',l; END $$;
GRANT EXECUTE ON FUNCTION pg_temp.eq(text,text,text) TO PUBLIC;
SET LOCAL ROLE kb_postona_rb41_owner;
\set u 00000000-0000-4000-8000-000000000081
\set s 00000000-0000-4000-8000-000000000082
SELECT public.fixture_login(:'u');
INSERT INTO auth.sessions(id,user_id) VALUES(:'s',:'u');
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',:'u','role','authenticated','session_id',:'s','is_anonymous',false)::text,true),
 set_config('request.jwt.claim.sub',:'u',true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.session_id',:'s',true),set_config('request.jwt.claim.is_anonymous','false',true);
SELECT public.start_kabumori_service(); SELECT public.start_x_autopost_service(); SELECT private.social_mobile_ensure_personal_workspace(:'u');
SELECT 'u_'||substr(md5(:'u'),1,24) AS b, lifecycle_version AS lc FROM public.common_accounts WHERE user_id=:'u' \gset
SELECT coalesce((SELECT id FROM public.social_accounts WHERE brand_id=:'b' AND platform='x'),'sa_'||substr(md5(:'b'||':x'),1,24)) AS x, 'sa_survey_threads' AS t, gen_random_uuid() AS xa, gen_random_uuid() AS xr, gen_random_uuid() AS ta \gset
INSERT INTO vault.secrets(id,name,secret) VALUES(:'xa',:'x'||'_access_token','synthetic-x-access-0001'),(:'xr',:'x'||'_refresh_token','synthetic-x-refresh-0001'),(:'ta',:'t'||'_access_token','synthetic-threads-0001');
INSERT INTO public.social_accounts(id,brand_id,platform,platform_user_id,connection_status,publish_enabled,verified_at,vault_access_token_secret_id,vault_refresh_token_secret_id)
 VALUES(:'x',:'b','x','81001','identity_verified',true,now(),:'xa',:'xr') ON CONFLICT(id) DO UPDATE SET platform_user_id='81001',connection_status='identity_verified',publish_enabled=true,verified_at=now(),vault_access_token_secret_id=:'xa',vault_refresh_token_secret_id=:'xr';
INSERT INTO public.social_account_oauth_states(social_account_id,brand_id,state_hash,initiated_by_user_id,consumed_at) VALUES(:'x',:'b',md5('a')||md5('b'),:'u',now()) RETURNING id AS st \gset
INSERT INTO postona_g4_x_oauth.connections(social_account_id,connection_epoch) VALUES(:'x',2);
INSERT INTO postona_g4_x_oauth.state_bindings(oauth_state_id,initiated_by,brand_id,social_account_id,owner_epoch,connection_epoch) VALUES(:'st',:'u',:'b',:'x',:lc,1);
INSERT INTO public.social_accounts(id,brand_id,platform,platform_user_id,connection_status,publish_enabled,verified_at,vault_access_token_secret_id) VALUES(:'t',:'b','threads','81002','identity_verified',false,now(),:'ta');
INSERT INTO postona_threads_binding.bindings(social_account_id,brand_id,threads_user_id,bound_by,oauth_state_id,connect_proof,lifecycle_version) VALUES(:'t',:'b','81002',:'u',gen_random_uuid(),gen_random_uuid(),:lc);
INSERT INTO public.threads_account_credential_custody(social_account_id,vault_secret_id,expires_at,recorded_by) VALUES(:'t',:'ta',now()+interval '1 day',:'u');
INSERT INTO public.x_account_refresh_state_v2(social_account_id,generation,access_expires_at,last_refreshed_at) VALUES(:'x',7,now()+interval '10 minutes',now()) ON CONFLICT(social_account_id) DO UPDATE SET generation=7,access_expires_at=excluded.access_expires_at,last_refreshed_at=excluded.last_refreshed_at;
INSERT INTO public.x_account_refresh_rollout(social_account_id,mode,reason_code) VALUES(:'x','enabled','FIXTURE_LOCAL');
RESET ROLE; SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(postona_ai.update_settings_with_consent_v2(:'b','x','{"theme":"i"}',0,repeat('a',64))->>'code','ok','X consent');
SELECT pg_temp.eq(postona_ai.update_settings_with_consent_v2(:'b','threads','{"theme":"i"}',0,repeat('a',64))->>'code','ok','Threads consent (publish_enabled=false)');
SELECT pg_temp.eq(postona_ai.set_enabled_v2(:'b','x',true)->>'code','ok','X enable');
SELECT pg_temp.eq(postona_ai.set_enabled_v2(:'b','threads',true)->>'code','ok','Threads enable');
RESET ROLE; INSERT INTO postona_ai.plans_v2 VALUES(:'u',true,true,20);
\pset tuples_only on
\pset format unaligned
SELECT pg_temp.eq(public.social_mobile_account_deletion_scope(:'u'),'social_only','fixture keeps the common login');
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generate_save_v2(:'u',:'b',date_trunc('minute',clock_timestamp()),
  jsonb_build_array(
    jsonb_build_object('provider','x','runId','00000000-0000-4000-8000-000000001001','reservationId','00000000-0000-4000-8000-000000001002','body','Synthetic X','intentSha256',repeat('a',64)),
    jsonb_build_object('provider','threads','runId','00000000-0000-4000-8000-000000001003','reservationId','00000000-0000-4000-8000-000000001004','body','Synthetic Threads','intentSha256',repeat('a',64))))->>'code','ok','dual provider save');
RESET ROLE;
\set xr_run 00000000-0000-4000-8000-000000001001
\set xr_res 00000000-0000-4000-8000-000000001002
\set th_run 00000000-0000-4000-8000-000000001003
\set th_res 00000000-0000-4000-8000-000000001004
\set x_attempt 00000000-0000-4000-8000-000000001005
\set t_attempt 00000000-0000-4000-8000-000000001006
\set op 00000000-0000-4000-8000-000000001007
CREATE FUNCTION pg_temp.count_v2(p_user uuid) RETURNS TABLE(name text,rows bigint) LANGUAGE plpgsql AS $$
DECLARE v record;
BEGIN
  FOR v IN SELECT relname FROM pg_class WHERE relnamespace='postona_ai'::regnamespace AND relkind='r' AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=pg_class.oid AND attname='user_id' AND NOT attisdropped) ORDER BY relname LOOP
    name:=v.relname;
    EXECUTE format('SELECT count(*) FROM postona_ai.%I WHERE user_id=$1',v.relname) INTO rows USING p_user;
    RETURN NEXT;
  END LOOP;
END;
$$;
SELECT 'catalog:'||c.conrelid::regclass::text||' -> '||c.confrelid::regclass::text||'/'||c.confdeltype::text
  FROM pg_constraint c WHERE c.contype='f' AND
  (c.connamespace='postona_ai'::regnamespace
    OR c.conrelid IN ('postona_x_resv.reservations'::regclass,'postona_threads_resv.reservations'::regclass)) ORDER BY 1;
SELECT 'catalog_inbound_v2:'||count(*) FROM pg_constraint c WHERE c.contype='f'
 AND c.confrelid IN (SELECT oid FROM pg_class WHERE relnamespace IN ('postona_ai'::regnamespace,'postona_x_resv'::regnamespace,'postona_threads_resv'::regnamespace))
 AND c.connamespace NOT IN ('postona_ai'::regnamespace,'postona_x_resv'::regnamespace,'postona_threads_resv'::regnamespace);
