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
SELECT pg_temp.manual_pair(:'u',:'b',:'x',:'t','uncertain');
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.eq(postona_ai.start_v2(:'xr_run',:'x_attempt')->>'code','ok','X start');
SELECT pg_temp.eq((SELECT code FROM postona_ai.x_credential_for_ai_start_v2(:'xr_res',:'x_attempt')),'ok','X issuance');
SELECT pg_temp.eq(postona_ai.complete_v2(:'xr_res',:'x_attempt','uncertain',NULL,'PROVIDER_UNKNOWN')->>'code','ok','X unknown');
SELECT pg_temp.eq(postona_ai.start_v2(:'th_run',:'t_attempt')->>'code','ok','Threads start');
SELECT pg_temp.eq((SELECT code FROM postona_ai.threads_credential_for_ai_start_v2(:'th_res',:'t_attempt')),'ok','Threads issuance');
SELECT pg_temp.eq(postona_ai.complete_v2(:'th_res',:'t_attempt','uncertain',NULL,'PROVIDER_UNKNOWN')->>'code','ok','Threads unknown');
RESET ROLE;
SELECT pg_temp.eq((SELECT count(*) FROM postona_ai.unconfirmed_posts_v2)::text,'0','no witness until removal');
SAVEPOINT rollback_witness;
DELETE FROM postona_x_resv.reservations WHERE user_id=:'u';
DELETE FROM postona_threads_resv.reservations WHERE user_id=:'u';
SELECT pg_temp.eq((SELECT count(*) FROM postona_ai.unconfirmed_posts_v2)::text,'4','all 4 provider/origin combinations inserted');
ROLLBACK TO rollback_witness; RELEASE rollback_witness;
SELECT pg_temp.eq((SELECT count(*) FROM postona_ai.unconfirmed_posts_v2)::text,'0','rolled back deletion rolls back witnesses');
SELECT pg_temp.eq(((SELECT count(*) FROM postona_x_resv.reservations WHERE user_id=:'u')+
 (SELECT count(*) FROM postona_threads_resv.reservations WHERE user_id=:'u'))::text,'4','reservations restored');

SAVEPOINT failed_delete;
CREATE FUNCTION pg_temp.fail_after_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'SYNTHETIC_DELETE_FAILED'; END;
$$;
CREATE TRIGGER synthetic_delete_failure AFTER DELETE ON postona_threads_resv.reservations
  FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_after_delete();
CREATE FUNCTION pg_temp.try_delete_both(p_user uuid) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM postona_x_resv.reservations WHERE user_id=p_user;
  DELETE FROM postona_threads_resv.reservations WHERE user_id=p_user;
  RETURN 'unexpected success';
EXCEPTION WHEN SQLSTATE 'P0001' THEN RETURN SQLERRM;
END;
$$;
SELECT pg_temp.eq(pg_temp.try_delete_both(:'u'),'SYNTHETIC_DELETE_FAILED','a real exception rolls back both deletes');
SELECT pg_temp.eq((SELECT count(*) FROM postona_ai.unconfirmed_posts_v2)::text,'0','failure leaves no orphan witness');
SELECT pg_temp.eq(((SELECT count(*) FROM postona_x_resv.reservations WHERE user_id=:'u')+
 (SELECT count(*) FROM postona_threads_resv.reservations WHERE user_id=:'u'))::text,'4','failure restores every reservation');
ROLLBACK TO failed_delete; RELEASE failed_delete;

SAVEPOINT evidence_collision;
-- Synthetic UUID collision between separate provider tables. A conflicting
-- witness cannot quietly substitute for the other reservation.
UPDATE postona_threads_resv.reservations SET id=(SELECT id FROM postona_x_resv.reservations WHERE user_id=:'u' AND ai_run_id IS NULL)
  WHERE user_id=:'u' AND ai_run_id IS NULL;
CREATE FUNCTION pg_temp.try_collision(p_user uuid) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM postona_x_resv.reservations WHERE user_id=p_user;
  DELETE FROM postona_threads_resv.reservations WHERE user_id=p_user;
  RETURN 'unexpected success';
EXCEPTION WHEN SQLSTATE 'P0001' THEN RETURN SQLERRM;
END;
$$;
SELECT pg_temp.eq(pg_temp.try_collision(:'u'),'POSTONA_UNCONFIRMED_EVIDENCE_CONFLICT','different provider same UUID fails closed');
SELECT pg_temp.eq((SELECT count(*) FROM postona_ai.unconfirmed_posts_v2)::text,'0','collision does not lose either reservation or leave witness');
SELECT pg_temp.eq(((SELECT count(*) FROM postona_x_resv.reservations WHERE user_id=:'u')+
 (SELECT count(*) FROM postona_threads_resv.reservations WHERE user_id=:'u'))::text,'4','collision preserves all reservations');
ROLLBACK TO evidence_collision; RELEASE evidence_collision;

SAVEPOINT repeat_witness;
CREATE TEMP TABLE repeat_x AS SELECT * FROM postona_x_resv.reservations WHERE user_id=:'u' AND ai_run_id IS NULL;
DELETE FROM postona_x_resv.reservations WHERE user_id=:'u' AND ai_run_id IS NULL;
INSERT INTO postona_x_resv.reservations SELECT * FROM repeat_x;
DELETE FROM postona_x_resv.reservations WHERE user_id=:'u' AND ai_run_id IS NULL;
SELECT pg_temp.eq((SELECT count(*) FROM postona_ai.unconfirmed_posts_v2)::text,'1','same witness repeated is idempotent');
ROLLBACK TO repeat_witness; RELEASE repeat_witness;

SAVEPOINT claimed_manual;
SELECT pg_temp.manual_pair(:'u',:'b',:'x',:'t','planned');
UPDATE postona_threads_resv.reservations SET status='claimed',lease_token=gen_random_uuid(),
  lease_expires_at=clock_timestamp()+interval '120 seconds' WHERE user_id=:'u' AND ai_run_id IS NULL AND status='planned';
CREATE FUNCTION pg_temp.try_claimed_manual(p_user uuid) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM postona_threads_resv.reservations WHERE user_id=p_user AND status='claimed';
  RETURN 'unexpected success';
EXCEPTION WHEN lock_not_available THEN RETURN SQLSTATE||':'||SQLERRM;
END;
$$;
SELECT pg_temp.eq(pg_temp.try_claimed_manual(:'u'),'55P03:POSTONA_POST_IN_FLIGHT','claimed manual Threads protected');
SELECT pg_temp.eq((SELECT count(*) FROM postona_threads_resv.reservations WHERE user_id=:'u' AND status='claimed')::text,'1','manual claim survived');
ROLLBACK TO claimed_manual; RELEASE claimed_manual;

SAVEPOINT no_witness;
SELECT pg_temp.manual_pair(:'u',:'b',:'x',:'t','published');
SELECT pg_temp.manual_pair(:'u',:'b',:'x',:'t','failed');
SELECT pg_temp.manual_pair(:'u',:'b',:'x',:'t','cancelled');
SELECT pg_temp.manual_pair(:'u',:'b',:'x',:'t','planned');
DELETE FROM postona_x_resv.reservations WHERE user_id=:'u' AND status<>'uncertain';
DELETE FROM postona_threads_resv.reservations WHERE user_id=:'u' AND status<>'uncertain';
SELECT pg_temp.eq((SELECT count(*) FROM postona_ai.unconfirmed_posts_v2)::text,'0','published failed cancelled planned never witnessed');
ROLLBACK TO no_witness; RELEASE no_witness;

SAVEPOINT disconnect;
-- Test the existing gated candidate only inside this rolled-back synthetic transaction.
SET LOCAL ROLE kb_postona_rb41_owner;
CREATE OR REPLACE FUNCTION public.threads_disconnect_gate_open() RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$SELECT true$$;
UPDATE public.social_accounts SET handle='synthetic_threads' WHERE id=:'t';
SELECT postona_g4_x_oauth.set_x_disconnect_enabled(true);
RESET ROLE; SET LOCAL ROLE authenticated;
SELECT public.disconnect_threads_account(:'t','synthetic_threads') AS disconnected \gset
SELECT pg_temp.eq(:'disconnected'::jsonb->>'status','disconnected','real Threads disconnect');
SELECT pg_temp.eq(public.disconnect_threads_account(:'t','synthetic_threads')->>'status','not_connected','Threads disconnect repeat');
SELECT pg_temp.eq(public.disconnect_social_mobile_x_connection(),'unconnected','real X disconnect');
RESET ROLE;
SELECT pg_temp.eq((SELECT count(DISTINCT origin) FROM postona_ai.unconfirmed_posts_v2 WHERE provider='threads')::text,'2','Threads disconnect preserves manual and AI evidence');
SELECT pg_temp.eq((SELECT count(*) FROM postona_ai.unconfirmed_posts_v2 WHERE provider='x')::text,'0','X disconnect leaves reservation rows by design');
SELECT pg_temp.eq((SELECT count(*) FROM postona_x_resv.reservations WHERE user_id=:'u' AND status='uncertain')::text,'2','X unknown reservations remain available');
ROLLBACK TO disconnect; RELEASE disconnect;

-- Whole-account cleanup with a real owned G5 operation.
SET LOCAL ROLE service_role;
SELECT public.begin_common_account_deletion(:'u',:lc) AS account_begin \gset
SELECT pg_temp.eq(:'account_begin'::jsonb->>'status','started','begin whole account deletion');
SELECT (:'account_begin'::jsonb->>'operation_id') AS account_op \gset
SELECT public.claim_common_account_deletion(:'u',:'account_op') AS account_claim \gset
SELECT pg_temp.eq(:'account_claim'::jsonb->>'status','acquired','whole account cleanup leased');
RESET ROLE; SET LOCAL ROLE kb_postona_rb41_owner;
SELECT public.cleanup_threads_provider_footprint(:'u') AS tc \gset
SELECT pg_temp.eq(:'tc'::jsonb->>'code','LOCAL_REMOVED','Threads whole-account cleanup');
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT public.social_mobile_account_deletion_acquire(:'u','social_only',false) AS acquire \gset
SELECT 'ACCOUNT_X_ACQUIRE:'||:'acquire';
SELECT (:'acquire'::jsonb->>'lease') AS saga_lease \gset
SELECT public.social_mobile_account_deletion_stop_x(:'u',:'saga_lease') AS halted \gset
SELECT 'ACCOUNT_X_STOP:'||:'halted';
RESET ROLE;
SELECT jsonb_build_array(jsonb_build_object('id',:'x','access_sha256',public.social_mobile_account_deletion_fingerprint(:'xa'),
  'refresh_sha256',public.social_mobile_account_deletion_fingerprint(:'xr'))) AS synthetic_revoked \gset
SET LOCAL ROLE service_role;
SELECT public.social_mobile_account_deletion_mark_x_revoked(:'u',:'saga_lease',:'synthetic_revoked');
SELECT public.social_mobile_account_deletion_stop_x(:'u',:'saga_lease');
SELECT public.social_mobile_account_deletion_purge(:'u',:'saga_lease') AS purged \gset
SELECT pg_temp.eq(:'purged'::jsonb->>'status','purged','X deletion purges reservations');
SELECT public.social_mobile_account_deletion_finalize(:'u',:'saga_lease');
SELECT public.postona_ai_service_end_erase(:'u') AS erased \gset
SELECT pg_temp.eq(:'erased'::jsonb::text,'{"code":"ok","unknown":{"x":2,"threads":2}}'::jsonb::text,'returns all manual and AI witnesses');
RESET ROLE;
SELECT pg_temp.eq((SELECT count(*) FROM postona_ai.unconfirmed_posts_v2)::text,'4','whole account cleanup preserves four witnesses');
SELECT pg_temp.eq((SELECT count(DISTINCT (provider,origin)) FROM postona_ai.unconfirmed_posts_v2)::text,'4','all provider origin combinations');
SELECT pg_temp.eq((SELECT bool_and(subject_sha256=public.social_mobile_account_deletion_subject(:'u') AND expires_at=recorded_at+interval '90 days') FROM postona_ai.unconfirmed_posts_v2)::text,'true','pseudonym and exactly 90 days');
SELECT pg_temp.eq((SELECT array_agg(attname::text ORDER BY attnum)::text FROM pg_attribute WHERE attrelid='postona_ai.unconfirmed_posts_v2'::regclass AND attnum>0 AND NOT attisdropped),
 '{reservation_id,provider,subject_sha256,origin,scheduled_at,outcome_code,recorded_at,expires_at}','only approved evidence columns');
SELECT pg_temp.eq((SELECT count(*) FROM postona_ai.unconfirmed_posts_v2 e WHERE to_jsonb(e)::text LIKE '%'||:'u'||'%' OR to_jsonb(e)::text LIKE '%synthetic%' OR to_jsonb(e)::text LIKE '%'||:'x'||'%')::text,'0','no raw user, body or account ID in evidence');
SELECT pg_temp.eq((SELECT count(*) FROM pg_roles r WHERE rolname IN ('anon','authenticated','service_role','postona_resv_api','postona_resv_worker','postona_ai_daily_runner','postona_x_refresh_runner')
  AND (has_table_privilege(oid,'postona_ai.unconfirmed_posts_v2','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') OR has_function_privilege(oid,'postona_ai.unconfirmed_keep_v2()','EXECUTE')))::text,
 '0','runtime roles cannot read write or fabricate evidence');
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.eq(postona_ai.unconfirmed_purge_v2(1)::text,'0','nonexpired not purged');
RESET ROLE;
-- The runner next attempts the complete down with committed evidence.
COMMIT;
