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
SELECT public.start_x_autopost_service(); SELECT private.social_mobile_ensure_personal_workspace(:'u');
SELECT 'u_'||substr(md5(:'u'),1,24) AS b, lifecycle_version AS lc FROM public.common_accounts WHERE user_id=:'u' \gset
SELECT coalesce((SELECT id FROM public.social_accounts WHERE brand_id=:'b' AND platform='x'),'sa_survey_x') AS x, 'sa_survey_threads' AS t, gen_random_uuid() AS xa, gen_random_uuid() AS xr, gen_random_uuid() AS ta \gset
INSERT INTO vault.secrets(id,name,secret) VALUES(:'xa',:'x'||'_access_token','synthetic-x-access-0001'),(:'xr',:'x'||'_refresh_token','synthetic-x-refresh-0001'),(:'ta',:'t'||'_access_token','synthetic-threads-0001');
INSERT INTO public.social_accounts(id,brand_id,platform,platform_user_id,connection_status,publish_enabled,verified_at,vault_access_token_secret_id,vault_refresh_token_secret_id)
 VALUES(:'x',:'b','x','81001','identity_verified',true,now(),:'xa',:'xr') ON CONFLICT(id) DO UPDATE SET platform_user_id='81001',connection_status='identity_verified',publish_enabled=true,verified_at=now(),vault_access_token_secret_id=:'xa',vault_refresh_token_secret_id=:'xr';
INSERT INTO public.social_account_oauth_states(social_account_id,brand_id,state_hash,initiated_by_user_id,consumed_at) VALUES(:'x',:'b',md5('a')||md5('b'),:'u',now()) RETURNING id AS st \gset
INSERT INTO postona_g4_x_oauth.connections(social_account_id,connection_epoch) VALUES(:'x',2);
INSERT INTO postona_g4_x_oauth.state_bindings(oauth_state_id,initiated_by,brand_id,social_account_id,owner_epoch,connection_epoch) VALUES(:'st',:'u',:'b',:'x',:lc,1);

SELECT pg_temp.eq(public.postona_x_refresh_precheck_v1(:'x'),'allow','precheck');
INSERT INTO public.x_account_refresh_state_v2(social_account_id,generation,last_refreshed_at,access_expires_at) VALUES(:'x',7,now(),now()+interval '10 minutes');
-- fixture-only rollout, the product rollout stays untouched
INSERT INTO public.x_account_refresh_rollout(social_account_id,mode,reason_code) VALUES(:'x','enabled','FIXTURE_LOCAL');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(postona_ai.update_settings_with_consent_v2(:'b','x','{"theme":"i"}',0,repeat('a',64))->>'code','ok','X consent');
SELECT pg_temp.eq(postona_ai.set_enabled_v2(:'b','x',true)->>'code','ok','X enable');
RESET ROLE;
INSERT INTO postona_ai.plans_v2 VALUES(:'u',true,true,20);
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generate_save_v2(:'u',:'b',date_trunc('minute',clock_timestamp()),jsonb_build_array(jsonb_build_object('provider','x','runId','00000000-0000-4000-8000-000000000083','reservationId','00000000-0000-4000-8000-000000000084','body','Synthetic local greeting','intentSha256',repeat('a',64))))->>'code','ok','save planned');
RESET ROLE;
-- In this proof, all fixture rows roll back at the end.

SELECT id AS x, brand_id AS b FROM public.social_accounts WHERE platform='x' AND platform_user_id='81001' \gset
\set u 00000000-0000-4000-8000-000000000081
SELECT pg_temp.eq((SELECT string_agg(r,',' ORDER BY r) FROM unnest(ARRAY['postona_x_refresh_runner','postona_resv_worker','postona_resv_api','postona_ai_g3_owner','postona_ai_g4_owner','postona_ai_g5_owner','postona_ai_stop_owner','authenticated','service_role','anon']) r WHERE has_function_privilege(r,'postona_ai.x_refresh_begin_v2(text,uuid)','EXECUTE')),'postona_x_refresh_runner','only the runner may begin');
SELECT pg_temp.eq(has_table_privilege('kb_postona_rb41_owner','postona_ai.controls_v2','SELECT')::text,'false','world owner still cannot read STOP rows');
SELECT pg_temp.eq((SELECT string_agg(a.grantee::regrole::text,',' ORDER BY 1) FROM pg_proc p,aclexplode(p.proacl) a WHERE p.oid='postona_ai.ai_not_stopped_v2(uuid,text,text)'::regprocedure AND a.grantee<>p.proowner),'kb_postona_rb41_owner','STOP answer: world owner only');
SELECT pg_temp.eq((SELECT count(*)::text FROM pg_roles r CROSS JOIN pg_class c
  WHERE c.oid IN ('postona_ai.x_refresh_ops_v2'::regclass,'postona_ai.x_refresh_requests_v2'::regclass)
    AND NOT r.rolsuper AND r.oid<>c.relowner AND (r.rolcanlogin OR r.rolname IN ('postona_x_refresh_runner','postona_resv_worker','postona_resv_api','postona_ai_daily_runner','postona_ai_g3_owner','postona_ai_g4_owner','postona_ai_g5_owner','postona_ai_stop_owner','authenticated','service_role','anon','authenticator')) AND (has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
      OR has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))),'0','new tables have no product runtime non-owner grants');
SELECT pg_temp.eq((SELECT count(*)::text FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
  WHERE c.oid IN ('postona_ai.x_refresh_ops_v2'::regclass,'postona_ai.x_refresh_requests_v2'::regclass) AND a.grantee<>c.relowner),
  '0','new tables have only owner ACLs');
SELECT pg_temp.eq((SELECT (count(*)=2 AND bool_and(relrowsecurity))::text FROM pg_class
  WHERE oid IN ('postona_ai.x_refresh_ops_v2'::regclass,'postona_ai.x_refresh_requests_v2'::regclass)),'true','new tables use RLS');
SELECT pg_temp.eq((SELECT (NOT(rolcanlogin OR rolinherit OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls))::text
  FROM pg_roles WHERE rolname='postona_x_refresh_runner'),'true','runner role flags');
-- STOP on: AI row alone gives no reason
SAVEPOINT scenario; UPDATE postona_ai.controls_v2 SET stopped=true WHERE user_id=:'u' AND scope='x';
SET LOCAL ROLE postona_x_refresh_runner;
SELECT pg_temp.eq((SELECT count(*)::text FROM postona_ai.x_refresh_candidates_v2(10)),'0','stopped: no candidate');
SELECT pg_temp.eq((SELECT code FROM postona_ai.x_refresh_begin_v2(:'x',gen_random_uuid())),'X_REFRESH_NOT_NEEDED','stopped: begin refused'); ROLLBACK TO scenario; RELEASE SAVEPOINT scenario;
SAVEPOINT scenario; UPDATE postona_ai.controls_v2 SET stopped=true WHERE user_id=:'u' AND scope='threads'; SET LOCAL ROLE postona_x_refresh_runner;
SELECT pg_temp.eq((SELECT count(*)::text FROM postona_ai.x_refresh_candidates_v2(10)),'1','Threads stop does not stop X'); ROLLBACK TO scenario; RELEASE SAVEPOINT scenario;
SAVEPOINT scenario; DELETE FROM postona_ai.controls_v2 WHERE user_id=:'u' AND scope='all'; SET LOCAL ROLE postona_x_refresh_runner;
SELECT pg_temp.eq((SELECT count(*)::text FROM postona_ai.x_refresh_candidates_v2(10)),'0','missing STOP row: closed'); ROLLBACK TO scenario; RELEASE SAVEPOINT scenario;
-- in-flight send blocks
SAVEPOINT scenario; SET LOCAL ROLE postona_resv_worker; SELECT pg_temp.eq(postona_ai.start_v2('00000000-0000-4000-8000-000000000083','00000000-0000-4000-8000-0000000000b0')->>'code','ok','start claims'); RESET ROLE;
INSERT INTO postona_ai.x_refresh_requests_v2 VALUES(:'x',:'u',clock_timestamp()); SET LOCAL ROLE postona_x_refresh_runner;
SELECT pg_temp.eq((SELECT code FROM postona_ai.x_refresh_begin_v2(:'x',gen_random_uuid())),'X_SEND_IN_FLIGHT','send in flight'); ROLLBACK TO scenario; RELEASE SAVEPOINT scenario;
-- 429 keeps the account usable, then backs off
SAVEPOINT scenario; SET LOCAL ROLE postona_x_refresh_runner;
SELECT code,lease_token AS l FROM postona_ai.x_refresh_begin_v2(:'x','00000000-0000-4000-8000-0000000000a1') \gset
SELECT pg_temp.eq(:'code','ok','begin a1');
SELECT pg_temp.eq(postona_ai.x_refresh_release_v2('00000000-0000-4000-8000-0000000000a1',:'l','not_rotated','X_REFRESH_RATE_LIMITED'),'not_rotated','release 429');
SELECT pg_temp.eq((SELECT code FROM postona_ai.x_refresh_begin_v2(:'x',gen_random_uuid())),'X_REFRESH_BACKOFF','backoff after 429');
SELECT pg_temp.eq((SELECT code FROM postona_ai.x_refresh_begin_v2(:'x','00000000-0000-4000-8000-0000000000a1')),'X_REFRESH_OP_USED','op reuse');
RESET ROLE; SELECT pg_temp.eq(public.postona_x_refresh_precheck_v1(:'x'),'allow','429 leaves G4 verdict open'); ROLLBACK TO scenario; RELEASE SAVEPOINT scenario;
-- Client authentication errors must not leave an account-side error.
SAVEPOINT client_refusal;
SET LOCAL ROLE postona_x_refresh_runner;
SELECT lease_token AS l FROM postona_ai.x_refresh_begin_v2(:'x','00000000-0000-4000-8000-0000000000ac') \gset
SELECT pg_temp.eq(postona_ai.x_refresh_release_v2('00000000-0000-4000-8000-0000000000ac',:'l','not_rotated','X_REFRESH_CLIENT_REJECTED_401'),'not_rotated','client rejection settled');
RESET ROLE; SELECT pg_temp.eq((SELECT (last_connection_error_code IS NULL)::text FROM public.social_accounts WHERE id=:'x'),'true','client rejection leaves account usable');
ROLLBACK TO client_refusal; RELEASE SAVEPOINT client_refusal;
-- account changed during refresh
SAVEPOINT scenario; SET LOCAL ROLE postona_x_refresh_runner; SELECT lease_token AS l FROM postona_ai.x_refresh_begin_v2(:'x','00000000-0000-4000-8000-0000000000a2') \gset
RESET ROLE; UPDATE postona_g4_x_oauth.connections SET connection_epoch=connection_epoch+1 WHERE social_account_id=:'x'; SET LOCAL ROLE postona_x_refresh_runner;
SELECT pg_temp.eq(postona_ai.x_refresh_commit_v2('00000000-0000-4000-8000-0000000000a2',:'l','synthetic-x-access-9999','synthetic-x-refresh-9999',7200),'account_changed','epoch moved: not stored'); ROLLBACK TO scenario; RELEASE SAVEPOINT scenario;
-- person request while fresh / near expiry / refreshing
SAVEPOINT scenario; UPDATE public.x_account_refresh_state_v2 SET access_expires_at=clock_timestamp()+interval '100 seconds' WHERE social_account_id=:'x';
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',:'u','role','authenticated','session_id','00000000-0000-4000-8000-000000000082','is_anonymous',false)::text,true),set_config('request.jwt.claim.sub',:'u',true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.session_id','00000000-0000-4000-8000-000000000082',true),set_config('request.jwt.claim.is_anonymous','false',true);
SET LOCAL ROLE postona_resv_api; SELECT pg_temp.eq(postona_ai.x_refresh_request_v2(:'x'),'requested','person request');
RESET ROLE; UPDATE postona_ai.controls_v2 SET stopped=true WHERE user_id=:'u' AND scope='x';
SET LOCAL ROLE postona_x_refresh_runner; SELECT pg_temp.eq((SELECT code FROM postona_ai.x_refresh_begin_v2(:'x',gen_random_uuid())),'ok','begin from request');
RESET ROLE; SET LOCAL ROLE postona_resv_api; SELECT pg_temp.eq(postona_ai.x_refresh_request_v2(:'x'),'busy','request while refreshing'); ROLLBACK TO scenario; RELEASE SAVEPOINT scenario;
-- Additional independently written gate and expiry tests on the real W-G4R candidate.
CREATE FUNCTION pg_temp.expect_single(p_account text,p_request uuid,p_expected text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v_state text;
BEGIN
  SELECT state INTO v_state FROM postona_x_resv.post_now_begin(p_account,p_request,'synthetic manual',
    encode(sha256(convert_to('synthetic manual','UTF8')),'hex'));
  PERFORM pg_temp.eq(v_state,p_expected,'single post result');
EXCEPTION WHEN SQLSTATE 'P0001' THEN
  IF SQLERRM IS DISTINCT FROM p_expected THEN RAISE; END IF;
  RAISE NOTICE 'PASS single post refusal %',p_expected;
END $$;
CREATE FUNCTION pg_temp.save_next(p_user uuid,p_brand text) RETURNS jsonb
LANGUAGE sql AS $$
  SELECT postona_ai.generate_save_v2(p_user,p_brand,date_trunc('minute',clock_timestamp())+interval '1 minute',
    jsonb_build_array(jsonb_build_object('provider','x','runId','00000000-0000-4000-8000-000000000095',
      'reservationId','00000000-0000-4000-8000-000000000096','body','Synthetic second','intentSha256',repeat('a',64))))
$$;
CREATE FUNCTION pg_temp.counts() RETURNS text
LANGUAGE sql AS $$
  SELECT concat_ws(':',(SELECT count(*) FROM postona_ai.daily_starts_v2),
    (SELECT count(*) FROM postona_ai.x_daily_quota_v2),(SELECT count(*) FROM postona_ai.generation_receipts_v2),
    (SELECT count(*) FROM postona_ai.runs_v2),(SELECT count(*) FROM postona_x_resv.reservations),
    (SELECT count(*) FROM postona_x_resv.audit))
$$;
SELECT pg_temp.eq(postona_ai.ai_not_stopped_v2(NULL,:'b','x')::text,'false','STOP null user');
SELECT pg_temp.eq(postona_ai.ai_not_stopped_v2(:'u',:'b','unknown')::text,'false','STOP unknown provider');
SELECT pg_temp.eq(postona_ai.x_access_gate_v2(:'x'),'ready','gate ready');
SELECT pg_temp.eq((SELECT (postona_ai.x_access_expiry_v2(:'x')=access_expires_at)::text
   FROM public.x_account_refresh_state_v2 WHERE social_account_id=:'x'),'true','same connection expiry');
SAVEPOINT expiry;
UPDATE public.x_account_refresh_state_v2 SET last_refreshed_at=now()-interval '1 minute',access_expires_at=now()-interval '1 minute' WHERE social_account_id=:'x';
SELECT pg_temp.eq((SELECT (postona_ai.x_access_expiry_v2(:'x')=verified_at+interval '90 minutes')::text FROM public.social_accounts WHERE id=:'x'),'true','reconnect ignores stale expiry');
UPDATE public.x_account_refresh_state_v2 SET last_refreshed_at=now(),access_expires_at=NULL WHERE social_account_id=:'x';
SELECT pg_temp.eq((postona_ai.x_access_expiry_v2(:'x')=now()+interval '90 minutes')::text,'true','missing refreshed expiry fallback');
UPDATE public.social_accounts SET verified_at=NULL WHERE id=:'x';
SELECT pg_temp.eq((postona_ai.x_access_expiry_v2(:'x') IS NULL)::text,'true','unknown verification expiry NULL');
ROLLBACK TO expiry; RELEASE SAVEPOINT expiry;

-- Create one real manual scheduled reservation and one previously unclaimed single request.
SET LOCAL ROLE postona_resv_api;
SELECT reservation_id AS manual_id FROM postona_x_resv.create_batch(:'x','00000000-0000-4000-8000-000000000097',1,'manual_exact',NULL,
  jsonb_build_array(jsonb_build_object('draft_id','manual:synthetic','scheduled_at',clock_timestamp()+interval '3 hours','body','synthetic scheduled',
  'consent',jsonb_build_object('confirmed',true,'content_sha256',encode(sha256(convert_to('synthetic scheduled','UTF8')),'hex'))))) \gset
SELECT reservation_id AS single_id FROM postona_x_resv.post_now_begin(:'x','00000000-0000-4000-8000-000000000098','synthetic manual',
  encode(sha256(convert_to('synthetic manual','UTF8')),'hex')) \gset
RESET ROLE;
UPDATE postona_x_resv.reservations SET scheduled_at=now()-interval '1 minute',consent_scheduled_at=now()-interval '1 minute',expires_at=now()+interval '6 hours' WHERE id=:'manual_id';
UPDATE postona_x_resv.reservations SET status='planned',lease_token=NULL,lease_expires_at=NULL,claimed_by=NULL WHERE id=:'single_id';
SAVEPOINT gates_ready;
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(pg_temp.save_next(:'u',:'b')->>'code','ok','ready save');
RESET ROLE; SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.eq(postona_ai.start_v2('00000000-0000-4000-8000-000000000083',gen_random_uuid())->>'code','ok','ready AI start');
SELECT pg_temp.eq((SELECT count(*)::text FROM postona_x_resv.claim_due('m2g',120,10) WHERE reservation_id=:'manual_id'),'1','ready claim due');
RESET ROLE; SET LOCAL ROLE postona_resv_api;
SELECT pg_temp.expect_single(:'x',gen_random_uuid(),'claimed');
SELECT pg_temp.expect_single(:'x','00000000-0000-4000-8000-000000000098','claimed');
RESET ROLE; ROLLBACK TO gates_ready; RELEASE SAVEPOINT gates_ready;

SAVEPOINT gates_refresh;
UPDATE public.x_account_refresh_state_v2 SET access_expires_at=clock_timestamp()+interval '180 seconds' WHERE social_account_id=:'x';
SELECT pg_temp.eq(postona_ai.x_access_gate_v2(:'x'),'refresh','gate boundary 180s');
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(pg_temp.save_next(:'u',:'b')->>'code','ok','refresh save proceeds');
RESET ROLE; SELECT pg_temp.counts() AS before_counts \gset
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.eq(postona_ai.start_v2('00000000-0000-4000-8000-000000000083',gen_random_uuid())->>'code','CREDENTIAL_REFRESH_REQUIRED','refresh AI start refuses');
SELECT pg_temp.eq((SELECT count(*)::text FROM postona_x_resv.claim_due('m2g',120,10) WHERE reservation_id=:'manual_id'),'0','refresh claim skips');
RESET ROLE; SET LOCAL ROLE postona_resv_api;
SELECT pg_temp.expect_single(:'x',gen_random_uuid(),'POSTONA_RESV_X_REFRESH_REQUIRED');
SELECT pg_temp.expect_single(:'x','00000000-0000-4000-8000-000000000098','POSTONA_RESV_X_REFRESH_REQUIRED');
RESET ROLE;
SELECT pg_temp.eq(pg_temp.counts(),:'before_counts','refresh refusals have zero side effects');
ROLLBACK TO gates_refresh; RELEASE SAVEPOINT gates_refresh;

SAVEPOINT gates_busy;
SET LOCAL ROLE postona_x_refresh_runner;
SELECT pg_temp.eq((SELECT code FROM postona_ai.x_refresh_begin_v2(:'x',gen_random_uuid())),'ok','begin for busy gates');
RESET ROLE;
SELECT pg_temp.eq(postona_ai.x_access_gate_v2(:'x'),'busy','gate busy');
SELECT pg_temp.counts() AS before_counts \gset
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(pg_temp.save_next(:'u',:'b')->>'code','CREDENTIAL_BUSY','busy save refuses');
RESET ROLE; SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.eq(postona_ai.start_v2('00000000-0000-4000-8000-000000000083',gen_random_uuid())->>'code','CREDENTIAL_BUSY','busy AI start refuses');
SELECT pg_temp.eq((SELECT count(*)::text FROM postona_x_resv.claim_due('m2g',120,10) WHERE reservation_id=:'manual_id'),'0','busy claim skips');
RESET ROLE; SET LOCAL ROLE postona_resv_api;
SELECT pg_temp.expect_single(:'x',gen_random_uuid(),'POSTONA_RESV_SERVICE_BUSY');
SELECT pg_temp.expect_single(:'x','00000000-0000-4000-8000-000000000098','POSTONA_RESV_SERVICE_BUSY');
SELECT pg_temp.eq(postona_ai.x_refresh_request_v2(:'x'),'busy','refresh request busy');
RESET ROLE;
SELECT pg_temp.eq(pg_temp.counts(),:'before_counts','busy refusals have zero side effects');
ROLLBACK TO gates_busy; RELEASE SAVEPOINT gates_busy;

SAVEPOINT gate_blocked;
UPDATE public.x_account_refresh_state_v2 SET status='uncertain',last_error_code='X_REFRESH_TEST' WHERE social_account_id=:'x';
SELECT pg_temp.eq(postona_ai.x_access_gate_v2(:'x'),'blocked','gate blocked');
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(pg_temp.save_next(:'u',:'b')->>'code','ACCOUNT_NOT_CONNECTED','blocked save existing skip behavior');
RESET ROLE; SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.eq(postona_ai.start_v2('00000000-0000-4000-8000-000000000083','00000000-0000-4000-8000-000000000099')->>'code','ok','blocked starts existing credential path');
SELECT pg_temp.eq((SELECT code||':'||(access_token IS NULL) FROM postona_ai.x_credential_for_ai_start_v2('00000000-0000-4000-8000-000000000084','00000000-0000-4000-8000-000000000099')),'ACCOUNT_NOT_CONNECTED:true','blocked credential refuses');
SELECT pg_temp.eq((SELECT count(*)::text FROM postona_x_resv.claim_due('m2g',120,10) WHERE reservation_id=:'manual_id'),'0','blocked claim existing refusal');
RESET ROLE; SET LOCAL ROLE postona_resv_api;
SELECT pg_temp.expect_single(:'x',gen_random_uuid(),'POSTONA_RESV_X_ACCOUNT_NOT_VERIFIED');
SELECT pg_temp.expect_single(:'x','00000000-0000-4000-8000-000000000098','POSTONA_RESV_X_ACCOUNT_NOT_VERIFIED');
RESET ROLE; ROLLBACK TO gate_blocked; RELEASE SAVEPOINT gate_blocked;

SAVEPOINT swept;
SET LOCAL ROLE postona_x_refresh_runner;
SELECT lease_token AS l FROM postona_ai.x_refresh_begin_v2(:'x','00000000-0000-4000-8000-0000000000aa') \gset
RESET ROLE;
UPDATE public.x_account_refresh_state_v2 SET leased_at=clock_timestamp()-interval '11 minutes' WHERE social_account_id=:'x';
SET LOCAL ROLE postona_x_refresh_runner;
SELECT pg_temp.eq(postona_ai.x_refresh_sweep_v2()::text,'1','worker disappearance sweep');
SELECT pg_temp.eq(postona_ai.x_refresh_op_v2('00000000-0000-4000-8000-0000000000aa'),'uncertain','sweep op marked uncertain');
SELECT pg_temp.eq(postona_ai.x_refresh_commit_v2('00000000-0000-4000-8000-0000000000aa',:'l','synthetic-x-access-9999','synthetic-x-refresh-9999',7200),'lease_lost','late swept response not stored');
RESET ROLE; ROLLBACK TO swept; RELEASE SAVEPOINT swept;

-- success, committed for the later start
SAVEPOINT scenario;
SELECT count(*) AS c0,md5(string_agg(c::text,'|' ORDER BY c::text)) AS g0 FROM postona_ai.consents_v2 c WHERE user_id=:'u' \gset
SELECT md5(string_agg(c::text,'|' ORDER BY c::text)) AS settings0 FROM postona_ai.settings_v2 c WHERE user_id=:'u' \gset
SET ROLE postona_x_refresh_runner;
SELECT code,lease_token AS l,(refresh_token='synthetic-x-refresh-0001') AS tok FROM postona_ai.x_refresh_begin_v2(:'x','00000000-0000-4000-8000-0000000000a3') \gset
SELECT pg_temp.eq(:'code'||:'tok','okt','begin gives the refresh credential once');
RESET ROLE; UPDATE public.social_accounts SET publish_enabled=false,updated_at=clock_timestamp() WHERE id=:'x';
UPDATE postona_ai.controls_v2 SET stopped=true WHERE user_id=:'u' AND scope='x';
SET ROLE postona_x_refresh_runner;
SELECT pg_temp.eq(postona_ai.x_refresh_commit_v2('00000000-0000-4000-8000-0000000000a3',:'l','synthetic-x-access-0002','synthetic-x-refresh-0002',7200),'committed','STOP and publish OFF during refresh: rotated credential is kept');
SELECT pg_temp.eq(postona_ai.x_refresh_commit_v2('00000000-0000-4000-8000-0000000000a3',:'l','synthetic-x-access-0002','synthetic-x-refresh-0002',7200),'committed','commit repeated: same answer');
RESET ROLE; UPDATE public.social_accounts SET publish_enabled=true WHERE id=:'x'; UPDATE postona_ai.controls_v2 SET stopped=false WHERE user_id=:'u' AND scope='x';
SELECT pg_temp.eq((SELECT status||generation::text FROM public.x_account_refresh_state_v2 WHERE social_account_id=:'x'),'idle8','generation moved once');
SELECT pg_temp.eq((SELECT string_agg(d.decrypted_secret,',' ORDER BY d.decrypted_secret) FROM vault.decrypted_secrets d JOIN public.social_accounts s ON d.id IN(s.vault_access_token_secret_id,s.vault_refresh_token_secret_id) WHERE s.id=:'x'),'synthetic-x-access-0002,synthetic-x-refresh-0002','both stored');
SELECT pg_temp.eq((SELECT connection_epoch::text FROM postona_g4_x_oauth.connections WHERE social_account_id=:'x'),'2','connection epoch unchanged');
SELECT pg_temp.eq((SELECT count(*)||':'||md5(string_agg(c::text,'|' ORDER BY c::text)) FROM postona_ai.consents_v2 c WHERE user_id=:'u'),:'c0'||':'||:'g0','consent unchanged');
SELECT pg_temp.eq((SELECT md5(string_agg(c::text,'|' ORDER BY c::text)) FROM postona_ai.settings_v2 c WHERE user_id=:'u'),:'settings0','AI settings unchanged');
SELECT pg_temp.eq(public.postona_x_refresh_precheck_v1(:'x'),'allow','usable after refresh');
SET ROLE postona_resv_worker;
SELECT pg_temp.eq(postona_ai.start_v2('00000000-0000-4000-8000-000000000083','00000000-0000-4000-8000-0000000000b1')->>'code','ok','AI start after refresh');
SELECT pg_temp.eq((SELECT code||':'||(access_token='synthetic-x-access-0002') FROM postona_ai.x_credential_for_ai_start_v2('00000000-0000-4000-8000-000000000084','00000000-0000-4000-8000-0000000000b1')),'ok:true','AI start receives the new credential');
RESET ROLE;
SET LOCAL ROLE postona_resv_api;
SELECT reservation_id AS after_id,lease_token AS after_lease FROM postona_x_resv.post_now_begin(:'x',gen_random_uuid(),'synthetic manual',
  encode(sha256(convert_to('synthetic manual','UTF8')),'hex')) \gset
RESET ROLE; SET LOCAL ROLE service_role;
SELECT pg_temp.eq((SELECT code||':'||(access_token='synthetic-x-access-0002') FROM public.postona_x_send_credential_for_claim_v1(:'after_id',:'after_lease',:'x',:'s')),'VERIFIED:true','manual now gets new credential');
RESET ROLE; SET LOCAL ROLE postona_resv_worker;
SELECT lease_token AS after_scheduled_lease FROM postona_x_resv.claim_due('m2g-after',120,10) WHERE reservation_id=:'manual_id' \gset
RESET ROLE; SET LOCAL ROLE service_role;
SELECT pg_temp.eq((SELECT code||':'||(access_token='synthetic-x-access-0002') FROM public.postona_x_send_credential_for_claim_v1(:'manual_id',:'after_scheduled_lease',:'x',NULL)),'VERIFIED:true','manual scheduled gets new credential');
RESET ROLE;
ROLLBACK;
