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

-- X refresh in progress: real begin and the actual old deletion blocker.
SAVEPOINT x_refresh;
SET LOCAL ROLE postona_x_refresh_runner;
SELECT code AS begin_code FROM postona_ai.x_refresh_begin_v2(:'x',:'op') \gset
SELECT pg_temp.eq(:'begin_code','ok','X refresh started');
RESET ROLE;
SELECT 'X_REFRESH_BLOCKER:'||coalesce(public.social_mobile_account_deletion_blocker(:'u',:'b'),'NONE');
SET LOCAL ROLE service_role;
SELECT 'X_REFRESH_ACQUIRE:'||(public.social_mobile_account_deletion_acquire(:'u','social_only',false)->>'reason');
RESET ROLE;
ROLLBACK TO x_refresh; RELEASE SAVEPOINT x_refresh;

-- Threads in flight, after actual AI start and credential issuance.
SAVEPOINT threads_claimed;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.eq(postona_ai.start_v2(:'th_run',:'t_attempt')->>'code','ok','Threads claimed');
SELECT pg_temp.eq((SELECT code FROM postona_ai.threads_credential_for_ai_start_v2(:'th_res',:'t_attempt')),'ok','Threads credential issued');
RESET ROLE; SET LOCAL ROLE service_role;
SELECT (public.begin_service_deletion(:'u','x_autopost')->>'operation_id') AS service_op \gset
SELECT (public.claim_service_deletion(:'u','x_autopost',:'service_op')->>'lease') AS service_lease \gset
RESET ROLE; SET LOCAL ROLE kb_postona_rb41_owner;
SELECT public.cleanup_threads_provider_footprint(:'u') AS cleanup_result \gset
SELECT 'THREADS_CLAIMED_CLEANUP:'||:'cleanup_result';
SELECT pg_temp.eq((:'cleanup_result'::jsonb->>'code'),'BUSY','claimed cleanup blocked');
RESET ROLE;
SELECT pg_temp.eq(count(*)::text,'1','claimed Threads reservation survived') FROM postona_threads_resv.reservations WHERE id=:'th_res';
SELECT 'THREADS_CLAIMED_LEDGER:'||outcome||':'||(credential_issued_at IS NOT NULL)::text FROM postona_ai.daily_starts_v2 WHERE reservation_id=:'th_res';
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.eq(postona_ai.complete_v2(:'th_res',:'t_attempt','published','98765',NULL)->>'code','ok','claimed Threads late complete');
RESET ROLE;
ROLLBACK TO threads_claimed; RELEASE SAVEPOINT threads_claimed;

-- X claimed: the old acquire blocker and, when installed, the actual reservation stop.
SAVEPOINT x_claimed;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.eq(postona_ai.start_v2(:'xr_run',:'x_attempt')->>'code','ok','X claimed');
SELECT pg_temp.eq((SELECT code FROM postona_ai.x_credential_for_ai_start_v2(:'xr_res',:'x_attempt')),'ok','X credential issued');
RESET ROLE; SET LOCAL ROLE service_role;
SELECT (public.begin_service_deletion(:'u','x_autopost')->>'operation_id') AS service_op \gset
SELECT (public.claim_service_deletion(:'u','x_autopost',:'service_op')->>'lease') AS service_lease \gset
RESET ROLE; SET LOCAL ROLE kb_postona_rb41_owner;
SELECT 'X_CLAIMED_OTHER_CLEANUP:'||public.cleanup_threads_provider_footprint(:'u')::text;
RESET ROLE;
SELECT 'X_CLAIMED_BLOCKER:'||coalesce(public.social_mobile_account_deletion_blocker(:'u',:'b'),'NONE');
SET LOCAL ROLE service_role;
SELECT public.social_mobile_account_deletion_acquire(:'u','social_only',false) AS acquire \gset
SELECT 'X_CLAIMED_ACQUIRE:'||(:'acquire'::jsonb->>'status');
SELECT (:'acquire'::jsonb->>'lease') AS saga_lease \gset
RESET ROLE;
SELECT (to_regprocedure('public.social_mobile_account_deletion_stop_x(uuid,uuid)') IS NOT NULL) AS has_stop \gset
\if :has_stop
SET LOCAL ROLE service_role;
SELECT 'X_CLAIMED_STOP:'||(public.social_mobile_account_deletion_stop_x(:'u',:'saga_lease')->>'reason');
RESET ROLE;
\endif
SELECT 'X_CLAIMED_LEDGER:'||outcome||':'||(credential_issued_at IS NOT NULL)::text FROM postona_ai.daily_starts_v2 WHERE reservation_id=:'xr_res';
ROLLBACK TO x_claimed; RELEASE SAVEPOINT x_claimed;

-- State transitions distinct from deletion.
SAVEPOINT ai_stop;
SET LOCAL ROLE authenticated;
SELECT 'AI_STOP:'||(postona_ai.stop_v2(:'b','x',true)->>'code');
RESET ROLE; SET LOCAL ROLE postona_resv_worker;
SELECT 'AI_STOP_START:'||(postona_ai.start_v2(:'xr_run',:'x_attempt')->>'code');
RESET ROLE;
SELECT 'AI_STOP_CONSENT_ACTIVE:'||count(*) FROM postona_ai.consents_v2 WHERE user_id=:'u' AND provider='x' AND revoked_at IS NULL;
SELECT 'AI_STOP_SETTINGS_ENABLED:'||enabled::text FROM postona_ai.settings_v2 WHERE user_id=:'u' AND provider='x';
SELECT 'AI_STOP_RES:'||status FROM postona_x_resv.reservations WHERE id=:'xr_res';
SET LOCAL ROLE authenticated;
SELECT 'AI_OFF:'||(postona_ai.set_enabled_v2(:'b','x',false)->>'code');
RESET ROLE;
SELECT 'AI_OFF_CONSENT_ACTIVE:'||count(*) FROM postona_ai.consents_v2 WHERE user_id=:'u' AND provider='x' AND revoked_at IS NULL;
ROLLBACK TO ai_stop; RELEASE SAVEPOINT ai_stop;

SAVEPOINT x_disconnect;
SELECT postona_g4_x_oauth.set_x_disconnect_enabled(true);
SET LOCAL ROLE authenticated;
SELECT 'X_DISCONNECT:'||public.disconnect_social_mobile_x_connection();
RESET ROLE;
SELECT 'X_DISCONNECT_STATE:'||connection_status||':'||publish_enabled::text||':'||(vault_access_token_secret_id IS NOT NULL AND vault_refresh_token_secret_id IS NOT NULL)::text FROM public.social_accounts WHERE id=:'x';
SELECT 'X_DISCONNECT_RES:'||status FROM postona_x_resv.reservations WHERE id=:'xr_res';
SELECT 'X_DISCONNECT_CONSENT_ACTIVE:'||count(*) FROM postona_ai.consents_v2 WHERE user_id=:'u' AND provider='x' AND revoked_at IS NULL;
SET LOCAL ROLE postona_resv_worker;
SELECT 'X_DISCONNECT_START:'||(postona_ai.start_v2(:'xr_run',:'x_attempt')->>'code');
SELECT 'X_DISCONNECT_CREDENTIAL:'||(SELECT code FROM postona_ai.x_credential_for_ai_start_v2(:'xr_res',:'x_attempt'));
RESET ROLE;
ROLLBACK TO x_disconnect; RELEASE SAVEPOINT x_disconnect;

-- Make every v2 table non-empty using the normal refresh, save, start and complete entrypoints.
CREATE TEMP TABLE old_consent AS SELECT * FROM postona_ai.consents_v2 WHERE user_id=:'u';
CREATE TEMP TABLE old_settings AS SELECT * FROM postona_ai.settings_v2 WHERE user_id=:'u';
CREATE TEMP TABLE old_controls AS SELECT * FROM postona_ai.controls_v2 WHERE user_id=:'u';
CREATE TEMP TABLE old_plan AS SELECT * FROM postona_ai.plans_v2 WHERE user_id=:'u';
CREATE TEMP TABLE old_receipt AS SELECT * FROM postona_ai.generation_receipts_v2 WHERE user_id=:'u';
CREATE TEMP TABLE old_run AS SELECT * FROM postona_ai.runs_v2 WHERE user_id=:'u';
-- Synthetic manual rows, only for the proof of reservation-delete triggers.
CREATE FUNCTION pg_temp.manual_pair(p_user uuid,p_brand text,p_x text,p_threads text,p_state text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_batch uuid;
BEGIN
  INSERT INTO postona_x_resv.batches(user_id,brand_id,social_account_id,client_batch_id,revision,mode,origin,time_zone,payload_sha256)
  VALUES(p_user,p_brand,p_x,gen_random_uuid(),1,'manual_exact','user_authored','Asia/Tokyo',repeat('a',64)) RETURNING id INTO v_batch;
  INSERT INTO postona_x_resv.reservations(batch_id,user_id,brand_id,social_account_id,draft_id,position,origin,mode,body,
    content_sha256,scheduled_at,fixed,status,consent_state,expires_at,provider_post_id,outcome_code)
  VALUES(v_batch,p_user,p_brand,p_x,'manual:'||gen_random_uuid(),0,'user_authored','manual_exact','synthetic private manual body',
    repeat('a',64),clock_timestamp(),true,p_state,'confirmed',clock_timestamp()+interval '1 day',
    CASE WHEN p_state='published' THEN '77777' END,CASE WHEN p_state='uncertain' THEN 'PROVIDER_UNKNOWN' END);
  INSERT INTO postona_threads_resv.reservations(user_id,brand_id,social_account_id,client_request_id,body,content_sha256,
    scheduled_at,status,provider_post_id,outcome_code)
  VALUES(p_user,p_brand,p_threads,gen_random_uuid(),'synthetic private manual body',repeat('a',64),clock_timestamp(),
    p_state,CASE WHEN p_state='published' THEN '77777' END,CASE WHEN p_state='uncertain' THEN 'PROVIDER_UNKNOWN' END);
END;
$$;

SAVEPOINT full_end;
UPDATE public.x_account_refresh_state_v2 SET access_expires_at=clock_timestamp()+interval '100 seconds' WHERE social_account_id=:'x';
SET LOCAL ROLE postona_resv_api;
SELECT pg_temp.eq(postona_ai.x_refresh_request_v2(:'x'),'requested','refresh request created');
RESET ROLE; SET LOCAL ROLE postona_x_refresh_runner;
SELECT code AS begin_code,lease_token AS rlease FROM postona_ai.x_refresh_begin_v2(:'x',:'op') \gset
SELECT pg_temp.eq(:'begin_code','ok','refresh operation created');
SELECT pg_temp.eq(postona_ai.x_refresh_release_v2(:'op',:'rlease','not_rotated','X_REFRESH_RATE_LIMITED'),'not_rotated','release refresh operation');
RESET ROLE;
UPDATE public.x_account_refresh_state_v2 SET access_expires_at=clock_timestamp()+interval '10 minutes' WHERE social_account_id=:'x';
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.eq(postona_ai.start_v2(:'xr_run',:'x_attempt')->>'code','ok','X start before unknown');
SELECT pg_temp.eq((SELECT code FROM postona_ai.x_credential_for_ai_start_v2(:'xr_res',:'x_attempt')),'ok','X credential before unknown');
SELECT pg_temp.eq(postona_ai.complete_v2(:'xr_res',:'x_attempt','uncertain',NULL,'PROVIDER_UNKNOWN')->>'code','ok','X unknown');
SELECT pg_temp.eq(postona_ai.start_v2(:'th_run',:'t_attempt')->>'code','ok','Threads start before unknown');
SELECT pg_temp.eq((SELECT code FROM postona_ai.threads_credential_for_ai_start_v2(:'th_res',:'t_attempt')),'ok','Threads credential before unknown');
SELECT pg_temp.eq(postona_ai.complete_v2(:'th_res',:'t_attempt','uncertain',NULL,'PROVIDER_UNKNOWN')->>'code','ok','Threads unknown');
RESET ROLE;
SELECT pg_temp.manual_pair(:'u',:'b',:'x',:'t','uncertain');
SELECT 'BEFORE:'||name||':'||rows FROM pg_temp.count_v2(:'u');
SELECT pg_temp.eq((SELECT (count(*)=10 AND bool_and(rows>0))::text FROM pg_temp.count_v2(:'u')),'true','all ten v2 tables populated');
SET LOCAL ROLE service_role;
SELECT (public.begin_service_deletion(:'u','x_autopost')->>'operation_id') AS service_op \gset
SELECT (public.claim_service_deletion(:'u','x_autopost',:'service_op')->>'lease') AS service_lease \gset
RESET ROLE; SET LOCAL ROLE kb_postona_rb41_owner;
SELECT 'THREADS_UNKNOWN_CLEANUP:'||public.cleanup_threads_provider_footprint(:'u')::text;
RESET ROLE;
SELECT 'THREADS_UNKNOWN_RESERVATIONS:'||count(*) FROM postona_threads_resv.reservations WHERE id=:'th_res';
SELECT 'THREADS_UNKNOWN_LEDGER:'||outcome FROM postona_ai.daily_starts_v2 WHERE reservation_id=:'th_res';
SET LOCAL ROLE service_role;
SELECT 'G5_ACK:'||(public.acknowledge_owned_remote_unverified(:'u','x_autopost',:'service_op',:'service_lease',ARRAY['threads'])->>'status');
SELECT 'G5_THREADS_RECORD:'||(public.record_owned_service_deletion_provider_result(:'u','x_autopost',:'service_op',:'service_lease','threads','local_removed_remote_unverified')->>'status');
SELECT public.social_mobile_account_deletion_acquire(:'u','social_only',false) AS acquire \gset
SELECT 'FULL_X_ACQUIRE:'||(:'acquire'::jsonb->>'status');
SELECT (:'acquire'::jsonb->>'lease') AS saga_lease \gset
RESET ROLE;
\if :has_stop
SET LOCAL ROLE service_role;
SELECT public.social_mobile_account_deletion_stop_x(:'u',:'saga_lease') AS halted \gset
SELECT 'FULL_X_STOP:'||(:'halted'::jsonb->>'status')||':uncertain='||coalesce(:'halted'::jsonb->>'x_posts_unconfirmed','0');
RESET ROLE;
\endif
-- This is a synthetic revocation checkpoint only. There is no remote revocation call.
SELECT jsonb_build_array(jsonb_build_object('id',:'x','access_sha256',public.social_mobile_account_deletion_fingerprint(:'xa'),
  'refresh_sha256',public.social_mobile_account_deletion_fingerprint(:'xr'))) AS synthetic_revoked \gset
SET LOCAL ROLE service_role;
SELECT 'X_SYNTHETIC_MARK:'||(public.social_mobile_account_deletion_mark_x_revoked(:'u',:'saga_lease',:'synthetic_revoked')->>'status');
\if :has_stop
SELECT 'X_PREPURGE_STOP:'||(public.social_mobile_account_deletion_stop_x(:'u',:'saga_lease')->>'status');
\endif
RESET ROLE;
CREATE FUNCTION pg_temp.try_purge(p_user uuid,p_lease uuid) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  RETURN public.social_mobile_account_deletion_purge(p_user,p_lease)->>'status';
EXCEPTION WHEN OTHERS THEN
  RETURN 'ERROR:'||SQLSTATE||':'||SQLERRM;
END;
$$;
CREATE FUNCTION pg_temp.try_finish(p_user uuid,p_op uuid,p_lease uuid) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  RETURN public.finish_owned_service_deletion(p_user,'x_autopost',p_op,p_lease)->>'status';
EXCEPTION WHEN OTHERS THEN
  RETURN 'ERROR:'||SQLSTATE||':'||SQLERRM;
END;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.try_finish(uuid,uuid,uuid) TO PUBLIC;
CREATE FUNCTION pg_temp.try_delete_auth(p_user uuid) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM auth.users WHERE id=p_user;
  RETURN 'DELETED';
EXCEPTION WHEN OTHERS THEN
  RETURN 'ERROR:'||SQLSTATE||':'||SQLERRM;
END;
$$;
SET LOCAL ROLE service_role;
SELECT pg_temp.try_purge(:'u',:'saga_lease') AS purged \gset
SELECT 'X_PURGE:'||:'purged';
SELECT (:'purged'='purged') AS did_purge \gset
\if :did_purge
SELECT 'X_FINALIZE:'||(public.social_mobile_account_deletion_finalize(:'u',:'saga_lease')->>'status');
SELECT 'G5_X_RECORD:'||(public.record_owned_service_deletion_provider_result(:'u','x_autopost',:'service_op',:'service_lease','x','done')->>'status');
SELECT pg_temp.eq(pg_temp.try_finish(:'u',:'service_op',:'service_lease'),'ERROR:P0001:POSTONA_AI_DATA_REMAINS','G5 finish blocked before erase');
RESET ROLE;
SELECT pg_temp.eq(pg_temp.try_delete_auth(:'u'),'ERROR:P0001:POSTONA_AI_DATA_REMAINS','direct Auth row deletion blocked');
SET LOCAL ROLE service_role;
SELECT public.postona_ai_service_end_erase(:'u') AS erased \gset
SELECT pg_temp.eq(:'erased'::jsonb::text,'{"code":"ok","unknown":{"x":2,"threads":2}}'::jsonb::text,'erase all tables and count evidence');
SELECT pg_temp.eq(public.postona_ai_service_end_erase(:'u')::text,:'erased'::jsonb::text,'repeat erase same retained evidence');
SELECT 'G5_FINISH:'||public.finish_owned_service_deletion(:'u','x_autopost',:'service_op',:'service_lease')::text;
\endif
RESET ROLE;
SELECT 'AFTER_SERVICE:'||name||':'||rows FROM pg_temp.count_v2(:'u');
SELECT 'AFTER_SERVICE_X_RES:'||count(*) FROM postona_x_resv.reservations WHERE user_id=:'u';
SELECT 'AFTER_SERVICE_THREADS_RES:'||count(*) FROM postona_threads_resv.reservations WHERE user_id=:'u';
SELECT 'AFTER_SERVICE_X_STATE:'||count(*) FROM public.x_account_refresh_state_v2 WHERE social_account_id=:'x';
SELECT 'AFTER_SERVICE_AUTH:'||count(*) FROM auth.users WHERE id=:'u';
SELECT 'AFTER_SERVICE_G5_FOOTPRINT:'||private.account_lifecycle_footprint(:'u')::text;
SELECT pg_temp.eq((SELECT count(*)=10 AND bool_and(rows=0) FROM pg_temp.count_v2(:'u'))::text,'true','all ten v2 rows erased');
SELECT pg_temp.eq((SELECT count(*) FROM postona_ai.unconfirmed_posts_v2)::text,'4','four minimal evidence rows');
SELECT lifecycle_version AS ended_version FROM public.common_accounts WHERE user_id=:'u' \gset
SELECT service_started_at AS prior_instance FROM old_consent WHERE provider='x' \gset
COMMIT;

-- Actual reactivation in a new transaction. Inject only synthetic old rows to
-- prove the independent service-instance defence even if stale data reappears.
BEGIN;
SET LOCAL ROLE kb_postona_rb41_owner;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',:'u','role','authenticated','session_id',:'s','is_anonymous',false)::text,true),
 set_config('request.jwt.claim.sub',:'u',true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.session_id',:'s',true),set_config('request.jwt.claim.is_anonymous','false',true);
RESET ROLE; SET LOCAL ROLE authenticated;
SELECT 'RESTART_G5:'||(public.reactivate_x_autopost_service(:ended_version)->>'status');
SELECT social_account_id AS restarted_x FROM public.begin_social_mobile_x_oauth_connection(repeat('b',64),'https://example.invalid/callback',now()+interval '10 minutes') \gset
SELECT oauth_state_id AS restarted_state FROM public.consume_social_mobile_x_oauth_state(repeat('b',64)) \gset
SELECT public.complete_social_mobile_x_oauth_connection(:'restarted_state','81999','synthetic_restart','synthetic-restart-access-0001','synthetic-restart-refresh-0001');
RESET ROLE;
SELECT pg_temp.eq((postona_ai.service_instance_v2(:'u')>:'prior_instance'::timestamptz)::text,'true','new transaction has new service instance');
SELECT pg_temp.eq((:'restarted_x'=:'x')::text,'true','account id reused');
SELECT pg_temp.eq(connection_epoch::text,'2','epoch reused') FROM postona_g4_x_oauth.connections WHERE social_account_id=:'restarted_x';
SELECT pg_temp.eq((platform_user_id='81999')::text,'true','identity changed') FROM public.social_accounts WHERE id=:'restarted_x';
UPDATE public.social_accounts SET publish_enabled=true WHERE id=:'restarted_x';
INSERT INTO postona_ai.consents_v2 SELECT * FROM old_consent;
INSERT INTO postona_ai.settings_v2 SELECT * FROM old_settings;
INSERT INTO postona_ai.controls_v2 SELECT * FROM old_controls;
INSERT INTO postona_ai.plans_v2 SELECT * FROM old_plan;
SELECT pg_temp.eq((credential_generation=postona_x_resv.x_credential_generation(:'restarted_x'))::text,'true','old credential generation ABA') FROM old_consent WHERE provider='x';
SET LOCAL ROLE postona_ai_daily_runner;
SELECT postona_ai.generate_save_v2(:'u',:'b',date_trunc('minute',clock_timestamp())-interval '1 minute',
  jsonb_build_array(jsonb_build_object('provider','x','runId','00000000-0000-4000-8000-000000001008','reservationId','00000000-0000-4000-8000-000000001009','body','Synthetic restart','intentSha256',repeat('a',64)))) AS stale_save \gset
SELECT 'RESTART_WITH_OLD_CONSENT_SAVE:'||:'stale_save';
RESET ROLE;
SELECT pg_temp.eq((:'stale_save'::jsonb->'skipped'->0->>'code'),'CONSENT_REVOKED','old consent refused at save');
SELECT pg_temp.eq(count(*)::text,'0','stale save did not create run') FROM postona_ai.runs_v2 WHERE id='00000000-0000-4000-8000-000000001008';
-- Test context/start against old run rows without fabricating the service timestamp.
INSERT INTO postona_ai.generation_receipts_v2 SELECT * FROM old_receipt;
INSERT INTO postona_ai.runs_v2 SELECT * FROM old_run;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.eq(postona_ai.start_v2(:'xr_run',:'x_attempt')->>'code','CONSENT_REVOKED','old run rejected at start');
SELECT pg_temp.eq((SELECT code FROM postona_ai.x_credential_for_ai_start_v2(:'xr_res',:'x_attempt')),'START_NOT_ACTIVE','no new credential');
RESET ROLE;
ROLLBACK;

BEGIN;
SELECT pg_temp.eq(pg_temp.try_delete_auth(:'u'),'DELETED','Auth row can be deleted after erase');
SELECT pg_temp.eq((SELECT count(*) FROM postona_ai.unconfirmed_posts_v2)::text,'4','evidence survives Auth deletion');
SELECT pg_temp.eq((SELECT count(*)=10 AND bool_and(rows=0) FROM pg_temp.count_v2(:'u'))::text,'true','no user rows after Auth delete');
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.eq(postona_ai.unconfirmed_purge_v2(100)::text,'0','live evidence cannot be purged');
RESET ROLE;
-- Synthetic expiry fault injection, only after proving the 90-day retention.
UPDATE postona_ai.unconfirmed_posts_v2 SET expires_at=clock_timestamp()-interval '1 second';
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.eq(postona_ai.unconfirmed_purge_v2(100)::text,'4','expired evidence purged');
RESET ROLE;
COMMIT;
