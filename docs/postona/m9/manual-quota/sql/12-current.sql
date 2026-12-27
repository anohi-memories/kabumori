-- Load m4/readers/fixture.sql first in this transaction. SQL 15 added reconnectSoon.
CREATE FUNCTION pg_temp.keys(p_document jsonb,p_keys text[],p_label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_keys text[];
BEGIN
  SELECT array_agg(k ORDER BY k) INTO v_keys FROM jsonb_object_keys(p_document) k;
  PERFORM pg_temp.eq(v_keys::text,(SELECT array_agg(k ORDER BY k)::text FROM unnest(p_keys) k),p_label);
END;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.keys(jsonb,text[],text) TO PUBLIC;
CREATE FUNCTION pg_temp.state(p_brand text,p_provider text,p_expected text,p_label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.eq((SELECT p->>'state' FROM jsonb_array_elements(postona_ai.ai_overview_v2(p_brand)->'providers') p
    WHERE p->>'provider'=p_provider),p_expected,p_label);
END;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.state(text,text,text,text) TO PUBLIC;
SET LOCAL ROLE authenticated;
SELECT pg_temp.state(:'b','x','running','X running');
SELECT pg_temp.state(:'b','threads','running','Threads running without publish_enabled');
SELECT postona_ai.ai_overview_v2(:'b') AS overview \gset
SELECT pg_temp.keys(:'overview'::jsonb,ARRAY['checkedAt','stopAll','providers','xToday'],'overview exact keys');
SELECT pg_temp.keys(p,ARRAY['provider','accountHandle','reconnectSoon','state','stopped','settings','settingsVersion','slotTimes'],'provider exact keys')
 FROM jsonb_array_elements(:'overview'::jsonb->'providers') p;
SELECT pg_temp.keys(p->'settings',ARRAY['theme','tone','perDay','start','end'],'settings exact keys')
 FROM jsonb_array_elements(:'overview'::jsonb->'providers') p;
SELECT pg_temp.keys(:'overview'::jsonb->'xToday',ARRAY['used','limit'],'quota exact keys');
SELECT pg_temp.eq((:'overview'::jsonb->'providers'->0->'slotTimes')::text,'["09:00", "15:00", "21:00"]'::jsonb::text,'slot_times_v2 screen formatting');
SELECT pg_temp.eq(:'overview'::jsonb->'providers'->0->>'accountHandle','synthetic_x','owned public handle');
SELECT pg_temp.eq(:'overview'::jsonb->>'stopAll','false','stopAll false');
SELECT pg_temp.eq(:'overview'::jsonb->'providers'->0->>'stopped','false','individual stopped false');
SELECT pg_temp.eq((:'overview'::jsonb->'xToday')::text,'{"used":0,"limit":5}'::jsonb::text,'known zero quota');
RESET ROLE;

SAVEPOINT paused;
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(postona_ai.stop_v2(:'b','all',true)->>'code','ok','pause all');
SELECT pg_temp.state(:'b','x','paused','global pause X');
SELECT pg_temp.state(:'b','threads','paused','global pause Threads');
SELECT pg_temp.eq(postona_ai.ai_overview_v2(:'b')->>'stopAll','true','global pause flag');
SELECT pg_temp.eq(postona_ai.ai_overview_v2(:'b')->'providers'->0->>'stopped','false','global pause does not set individual flag');
SELECT pg_temp.eq(postona_ai.stop_v2(:'b','all',false)->>'code','ok','resume all');
SELECT pg_temp.eq(postona_ai.stop_v2(:'b','x',true)->>'code','ok','pause X');
SELECT pg_temp.state(:'b','x','paused','individual pause X');
SELECT pg_temp.state(:'b','threads','running','Threads independent');
SELECT pg_temp.eq(postona_ai.ai_overview_v2(:'b')->'providers'->0->>'stopped','true','individual pause flag');
SELECT pg_temp.eq(postona_ai.ai_overview_v2(:'b')->>'stopAll','false','individual pause does not set global flag');
RESET ROLE;
ROLLBACK TO paused; RELEASE paused;

SAVEPOINT inactive;
UPDATE public.service_entitlements SET status='suspended' WHERE user_id=:'u' AND service_key='x_autopost';
UPDATE postona_ai.settings_v2 SET enabled=false WHERE user_id=:'u';
UPDATE postona_ai.controls_v2 SET stopped=true WHERE user_id=:'u';
SET LOCAL ROLE authenticated;
SELECT pg_temp.state(:'b','x','unavailable','unavailable outranks off pause and connection');
SELECT pg_temp.state(:'b','threads','unavailable','unavailable Threads');
SELECT pg_temp.eq((postona_ai.ai_overview_v2(:'b')->'xToday')::text,'null','unavailable quota is null');
SELECT pg_temp.eq(postona_ai.ai_posts_v2(:'b',clock_timestamp()-interval '1 day',clock_timestamp()+interval '1 day')::text,
 '{"posts":[],"truncated":false}'::jsonb::text,'inactive no history');
RESET ROLE;
ROLLBACK TO inactive; RELEASE inactive;

SAVEPOINT no_connection;
UPDATE public.x_account_refresh_state_v2 SET status='reauth_required' WHERE social_account_id=:'x';
UPDATE postona_ai.settings_v2 SET enabled=false WHERE user_id=:'u' AND provider='x';
UPDATE postona_ai.controls_v2 SET stopped=true WHERE user_id=:'u';
SET LOCAL ROLE authenticated;
SELECT pg_temp.state(:'b','x','needs_connection','reauth outranks off pause');
RESET ROLE;
DELETE FROM postona_ai.settings_v2 WHERE user_id=:'u' AND provider='x';
SET LOCAL ROLE authenticated;
SELECT pg_temp.state(:'b','x','needs_connection','reauth outranks missing setup');
RESET ROLE;
ROLLBACK TO no_connection; RELEASE no_connection;

SAVEPOINT threads_expired;
UPDATE public.threads_account_credential_custody SET expires_at=clock_timestamp()-interval '1 second' WHERE social_account_id=:'t';
SET LOCAL ROLE authenticated;
SELECT pg_temp.state(:'b','threads','needs_connection','expired Threads verification');
RESET ROLE;
ROLLBACK TO threads_expired; RELEASE threads_expired;

SAVEPOINT no_setup;
DELETE FROM postona_ai.settings_v2 WHERE user_id=:'u' AND provider='x';
UPDATE postona_ai.controls_v2 SET stopped=true WHERE user_id=:'u';
SET LOCAL ROLE authenticated;
SELECT pg_temp.state(:'b','x','not_set_up','missing setup outranks pause');
SELECT pg_temp.eq(postona_ai.ai_overview_v2(:'b')->'providers'->0->>'settingsVersion','0','missing settings version zero');
SELECT pg_temp.eq((postona_ai.ai_overview_v2(:'b')->'providers'->0->'settings')::text,'null','missing settings null');
RESET ROLE;
ROLLBACK TO no_setup; RELEASE no_setup;

SAVEPOINT malformed;
UPDATE postona_ai.settings_v2 SET frequency='{"perDay":"3"}',posting_window='{"start":"25:00","end":"00:00"}' WHERE user_id=:'u' AND provider='x';
SET LOCAL ROLE authenticated;
SELECT pg_temp.state(:'b','x','not_set_up','malformed schedule not configured');
SELECT pg_temp.eq((postona_ai.ai_overview_v2(:'b')->'providers'->0->'slotTimes')::text,'[]','invalid slot_times empty');
RESET ROLE;
ROLLBACK TO malformed; RELEASE malformed;

SAVEPOINT off;
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(postona_ai.stop_v2(:'b','all',true)->>'code','ok','pause before off');
SELECT pg_temp.eq(postona_ai.set_enabled_v2(:'b','x',false)->>'code','ok','X off');
SELECT pg_temp.state(:'b','x','off','off outranks revoked consent and pause');
RESET ROLE;
ROLLBACK TO off; RELEASE off;

SAVEPOINT consent;
UPDATE postona_ai.controls_v2 SET stopped=true WHERE user_id=:'u';
UPDATE postona_ai.consents_v2 SET revoked_at=clock_timestamp(),revoke_reason='user_revoked' WHERE user_id=:'u' AND provider='x';
SET LOCAL ROLE authenticated;
SELECT pg_temp.state(:'b','x','needs_consent','revoked consent outranks pause');
RESET ROLE;
ROLLBACK TO consent; RELEASE consent;
SAVEPOINT version_mismatch;
UPDATE postona_ai.settings_v2 SET settings_version=settings_version+1 WHERE user_id=:'u' AND provider='x';
SET LOCAL ROLE authenticated;
SELECT pg_temp.state(:'b','x','needs_consent','different settings version');
RESET ROLE;
ROLLBACK TO version_mismatch; RELEASE version_mismatch;
SAVEPOINT generation_mismatch;
UPDATE postona_ai.consents_v2 SET credential_generation=repeat('b',64) WHERE user_id=:'u' AND provider='threads';
SET LOCAL ROLE authenticated;
SELECT pg_temp.state(:'b','threads','needs_consent','different credential generation');
RESET ROLE;
ROLLBACK TO generation_mismatch; RELEASE generation_mismatch;
SAVEPOINT consent_missing;
DELETE FROM postona_ai.runs_v2 WHERE user_id=:'u' AND provider='x';
DELETE FROM postona_ai.consents_v2 WHERE user_id=:'u' AND provider='x';
SET LOCAL ROLE authenticated;
SELECT pg_temp.state(:'b','x','needs_consent','missing consent');
RESET ROLE;
ROLLBACK TO consent_missing; RELEASE consent_missing;

SAVEPOINT refreshing;
UPDATE public.x_account_refresh_state_v2 SET access_expires_at=clock_timestamp()+interval '100 seconds' WHERE social_account_id=:'x';
SET LOCAL ROLE postona_resv_api;
SELECT pg_temp.eq(postona_ai.x_refresh_request_v2(:'x'),'requested','refresh request');
RESET ROLE; SET LOCAL ROLE postona_x_refresh_runner;
SELECT pg_temp.eq((SELECT code FROM postona_ai.x_refresh_begin_v2(:'x',:'op')),'ok','refresh in progress');
RESET ROLE; SET LOCAL ROLE authenticated;
SELECT pg_temp.state(:'b','x','running','temporary refresh preserves connected consent');
RESET ROLE;
ROLLBACK TO refreshing; RELEASE refreshing;

SAVEPOINT quota;
INSERT INTO postona_ai.x_daily_quota_v2(user_id,jst_date,reservation_id,origin,claimed_at,slot_no,released_at,release_reason) VALUES
 (:'u',(clock_timestamp() AT TIME ZONE 'Asia/Tokyo')::date,gen_random_uuid(),'manual_now',clock_timestamp(),1,NULL,NULL),
 (:'u',(clock_timestamp() AT TIME ZONE 'Asia/Tokyo')::date,gen_random_uuid(),'ai_generated',clock_timestamp(),2,NULL,NULL),
 (:'u',(clock_timestamp() AT TIME ZONE 'Asia/Tokyo')::date,gen_random_uuid(),'manual_scheduled',clock_timestamp(),3,clock_timestamp(),'SYNTHETIC_RELEASE'),
 (:'u',(clock_timestamp() AT TIME ZONE 'Asia/Tokyo')::date-1,gen_random_uuid(),'ai_generated',clock_timestamp(),1,NULL,NULL),
 ('00000000-0000-4000-8000-00000000ffff',(clock_timestamp() AT TIME ZONE 'Asia/Tokyo')::date,gen_random_uuid(),'ai_generated',clock_timestamp(),1,NULL,NULL);
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq((postona_ai.ai_overview_v2(:'b')->'xToday')::text,'{"used":2,"limit":5}'::jsonb::text,'JST today active quota only, including manual');
RESET ROLE;
ROLLBACK TO quota; RELEASE quota;

-- Real second logged-in person and an unknown brand produce identical NULL.
SAVEPOINT foreign_brand;
SET LOCAL ROLE kb_postona_rb41_owner;
\set other 00000000-0000-4000-8000-000000000071
\set others 00000000-0000-4000-8000-000000000072
SELECT public.fixture_login(:'other');
INSERT INTO auth.sessions(id,user_id) VALUES(:'others',:'other');
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',:'other','role','authenticated','session_id',:'others','is_anonymous',false)::text,true),
 set_config('request.jwt.claim.sub',:'other',true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.session_id',:'others',true),set_config('request.jwt.claim.is_anonymous','false',true);
SELECT public.start_x_autopost_service(); SELECT private.social_mobile_ensure_personal_workspace(:'other');
RESET ROLE; SET LOCAL ROLE authenticated;
SELECT pg_temp.eq((postona_ai.ai_overview_v2(:'b') IS NULL)::text,'true','other person overview hidden');
SELECT pg_temp.eq((postona_ai.ai_posts_v2(:'b',now()-interval '1 day',now()+interval '1 day') IS NULL)::text,'true','other person posts hidden');
SELECT pg_temp.eq((postona_ai.ai_overview_v2('u_ffffffffffffffffffffffff') IS NULL)::text,'true','nonexistent overview identical');
SELECT pg_temp.eq((postona_ai.ai_posts_v2('u_ffffffffffffffffffffffff',now()-interval '1 day',now()+interval '1 day') IS NULL)::text,'true','nonexistent posts identical');
RESET ROLE;
ROLLBACK TO foreign_brand; RELEASE foreign_brand;

SAVEPOINT anonymous;
SELECT set_config('request.jwt.claim.is_anonymous','true',true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq((postona_ai.ai_overview_v2(:'b') IS NULL)::text,'true','authenticated anonymous overview hidden');
SELECT pg_temp.eq((postona_ai.ai_posts_v2(:'b',now()-interval '1 day',now()+interval '1 day') IS NULL)::text,'true','authenticated anonymous posts hidden');
RESET ROLE;
ROLLBACK TO anonymous; RELEASE anonymous;
SAVEPOINT unauthenticated;
SELECT set_config('request.jwt.claim.sub','',true),set_config('request.jwt.claims','',true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq((postona_ai.ai_overview_v2(:'b') IS NULL)::text,'true','no JWT overview hidden');
SELECT pg_temp.eq((postona_ai.ai_posts_v2(:'b',now()-interval '1 day',now()+interval '1 day') IS NULL)::text,'true','no JWT posts hidden');
RESET ROLE;
ROLLBACK TO unauthenticated; RELEASE unauthenticated;
SAVEPOINT revoked_session;
DELETE FROM auth.sessions WHERE id=:'s';
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq((postona_ai.ai_overview_v2(:'b') IS NULL)::text,'true','revoked session hidden');
SELECT pg_temp.eq((postona_ai.ai_posts_v2(:'b',now()-interval '1 day',now()+interval '1 day') IS NULL)::text,'true','revoked session posts hidden');
RESET ROLE;
ROLLBACK TO revoked_session; RELEASE revoked_session;

-- Simulate the JSON-only trusted JWT setting used by the existing data facade.
SAVEPOINT json_claims;
SELECT set_config('request.jwt.claim.sub','',true),set_config('request.jwt.claim.role','',true),
 set_config('request.jwt.claim.session_id','',true),set_config('request.jwt.claim.is_anonymous','',true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.state(:'b','x','running','JSON-only valid person JWT');
RESET ROLE;
ROLLBACK TO json_claims; RELEASE json_claims;
SAVEPOINT string_anonymous;
SELECT set_config('request.jwt.claim.sub','',true),set_config('request.jwt.claim.role','',true),
 set_config('request.jwt.claim.session_id','',true),set_config('request.jwt.claim.is_anonymous','',true),
 set_config('request.jwt.claims',jsonb_build_object('sub',:'u','role','authenticated','session_id',:'s','is_anonymous','false'::text)::text,true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq((postona_ai.ai_overview_v2(:'b') IS NULL)::text,'true','string anonymous flag cannot authorize');
SELECT pg_temp.eq((postona_ai.ai_posts_v2(:'b',now()-interval '1 day',now()+interval '1 day') IS NULL)::text,'true','malformed flag posts hidden');
RESET ROLE;
ROLLBACK TO string_anonymous; RELEASE string_anonymous;

-- Existing auth ACL denies non-authenticated roles directly.
SELECT pg_temp.eq(has_function_privilege('anon','postona_ai.ai_overview_v2(text)','EXECUTE')::text,'false','anon cannot execute overview');
SELECT pg_temp.eq(has_function_privilege('anon','postona_ai.ai_posts_v2(text,timestamptz,timestamptz)','EXECUTE')::text,'false','anon cannot execute posts');
SELECT pg_temp.eq(has_function_privilege('service_role','postona_ai.ai_overview_v2(text)','EXECUTE')::text,'false','service role cannot execute overview');
SELECT pg_temp.eq(has_function_privilege('postona_resv_worker','postona_ai.ai_posts_v2(text,timestamptz,timestamptz)','EXECUTE')::text,'false','worker cannot execute posts');

-- Exercise real start/finish for two rows, and owner-local synthetic status
-- fixtures for the historical states and dates outside the write horizon.
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.eq(postona_ai.start_v2(:'xr_run',:'x_attempt')->>'code','ok','X start for sending');
SELECT pg_temp.eq(postona_ai.start_v2(:'th_run',:'t_attempt')->>'code','ok','Threads start for posted');
SELECT pg_temp.eq((SELECT code FROM postona_ai.threads_credential_for_ai_start_v2(:'th_res',:'t_attempt')),'ok','Threads synthetic issuance');
SELECT pg_temp.eq(postona_ai.complete_v2(:'th_res',:'t_attempt','published','987654',NULL)->>'code','ok','Threads synthetic posted result');
RESET ROLE;

CREATE FUNCTION pg_temp.add_run(p_user uuid,p_brand text,p_provider text,p_account text,p_at timestamptz,
  p_status text,p_reason text,p_body text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_receipt uuid;
  v_run uuid:=gen_random_uuid();
  v_res uuid:=gen_random_uuid();
  v_consent postona_ai.consents_v2;
  v_xid xid8:=pg_current_xact_id();
  v_lifecycle bigint;
BEGIN
  SELECT * INTO v_consent FROM postona_ai.consents_v2 c WHERE c.user_id=p_user AND c.brand_id=p_brand
    AND c.provider=p_provider AND c.revoked_at IS NULL;
  SELECT lifecycle_version INTO v_lifecycle FROM public.common_accounts WHERE user_id=p_user;
  INSERT INTO postona_ai.generation_receipts_v2(user_id,brand_id,slot_at,generation_run_id,mode,saved_xid)
    VALUES(p_user,p_brand,p_at,gen_random_uuid(),'mock',v_xid) RETURNING id INTO v_receipt;
  INSERT INTO postona_ai.runs_v2(id,user_id,brand_id,receipt_id,provider,consent_id,consent_generation,settings_version,
    social_account_id,credential_generation,intent_sha256,body,body_sha256,reservation_id,saved_xid)
  VALUES(v_run,p_user,p_brand,v_receipt,p_provider,v_consent.id,v_consent.consent_generation,v_consent.settings_version,
    p_account,v_consent.credential_generation,repeat('a',64),p_body,encode(sha256(convert_to(p_body,'UTF8')),'hex'),v_res,v_xid);
  PERFORM postona_ai.insert_reservation_v2(p_user,p_brand,p_provider,p_account,v_run,v_res,p_at,p_body,v_lifecycle);
  SET LOCAL ROLE postona_ai_g3_owner;
  IF p_provider='x' THEN
    UPDATE postona_x_resv.reservations SET status=p_status,outcome_code=p_reason,
      provider_post_id=CASE WHEN p_status='published' THEN '456789' END WHERE id=v_res;
  ELSE
    UPDATE postona_threads_resv.reservations SET status=p_status,outcome_code=p_reason,
      provider_post_id=CASE WHEN p_status='published' THEN '456789' END WHERE id=v_res;
  END IF;
  RESET ROLE;
  RETURN jsonb_build_object('runId',v_run,'reservationId',v_res,'receiptId',v_receipt,'at',p_at);
END;
$$;
SELECT date_trunc('minute',clock_timestamp()) AS now_min \gset
SELECT pg_temp.add_run(:'u',:'b','x',:'x',:'now_min'::timestamptz+interval '1 minute','planned',NULL,'Synthetic planned') AS planned \gset
SELECT pg_temp.add_run(:'u',:'b','x',:'x',:'now_min'::timestamptz-interval '1 minute','failed','SEND_REFUSED','Synthetic failed') AS failed \gset
SELECT pg_temp.add_run(:'u',:'b','threads',:'t',:'now_min'::timestamptz-interval '2 minutes','uncertain','SEND_RESULT_UNKNOWN','Synthetic checking') AS checking \gset
SELECT pg_temp.add_run(:'u',:'b','threads',:'t',:'now_min'::timestamptz-interval '3 minutes','cancelled',NULL,'Synthetic cancelled') AS cancelled \gset
SELECT pg_temp.add_run(:'u',:'b','x',:'x',:'now_min'::timestamptz-interval '4 minutes','expired','LEASE_EXPIRED','Synthetic expired') AS expired \gset

-- Old and new saved-claim shapes, each with one skip and one real run.
SELECT pg_temp.add_run(:'u',:'b','x',:'x',:'now_min'::timestamptz+interval '2 minutes','planned',NULL,'Synthetic old form saved') AS old_form \gset
SELECT pg_temp.add_run(:'u',:'b','threads',:'t',:'now_min'::timestamptz+interval '3 minutes','planned',NULL,'Synthetic new form saved') AS new_form \gset
INSERT INTO postona_ai.generation_claims_v2(user_id,brand_id,slot_at,state,items,claimed_at,lease_expires_at,finished_at,receipt_id)
VALUES (:'u',:'b',:'now_min'::timestamptz+interval '2 minutes','saved',
 jsonb_build_array(jsonb_build_object('provider','x','runId',:'old_form'::jsonb->>'runId','reservationId',:'old_form'::jsonb->>'reservationId'),
  jsonb_build_object('provider','threads','skip','PLAN_THREADS_NOT_ALLOWED')),
 now(),now()+interval '10 minutes',now(),(:'old_form'::jsonb->>'receiptId')::uuid),
 (:'u',:'b',:'now_min'::timestamptz+interval '3 minutes','saved',
 jsonb_build_array(jsonb_build_object('provider','threads','runId',:'new_form'::jsonb->>'runId','reservationId',:'new_form'::jsonb->>'reservationId'),
  jsonb_build_object('provider','x','skip','CREDENTIAL_BUSY','bodySha256',repeat('b',64))),
 now(),now()+interval '10 minutes',now(),(:'new_form'::jsonb->>'receiptId')::uuid);
INSERT INTO postona_ai.generation_claims_v2(user_id,brand_id,slot_at,state,items,reason_code,claimed_at,lease_expires_at,finished_at)
VALUES (:'u',:'b',:'now_min'::timestamptz+interval '4 minutes','failed',
 '[{"provider":"x","runId":"80000000-0000-4000-8000-000000000001"},{"provider":"threads","skip":"PLAN_THREADS_NOT_ALLOWED"}]',
 'GENERATION_FAILED',now(),now()+interval '10 minutes',now()),
 (:'u',:'b',:'now_min'::timestamptz+interval '5 minutes','skipped',
 '[{"provider":"x","skip":"PLAN_X_DAILY_LIMIT"},{"provider":"threads","skip":"INTERNAL_SECRET_TOKEN"}]',
 'NO_ELIGIBLE_PROVIDER',now(),now()+interval '10 minutes',now()),
 (:'u',:'b',:'now_min'::timestamptz+interval '6 minutes','claimed',
 '[{"provider":"x","runId":"80000000-0000-4000-8000-000000000002"},{"provider":"threads","skip":"STOPPED"}]',
 NULL,now(),now()+interval '10 minutes',NULL);
-- Both manual providers share the person/brand but must be excluded.
INSERT INTO postona_x_resv.batches(user_id,brand_id,social_account_id,client_batch_id,revision,mode,origin,time_zone,payload_sha256)
 VALUES(:'u',:'b',:'x',gen_random_uuid(),1,'manual_exact','user_authored','Asia/Tokyo',repeat('a',64)) RETURNING id AS manual_batch \gset
INSERT INTO postona_x_resv.reservations(batch_id,user_id,brand_id,social_account_id,draft_id,position,origin,mode,body,
 content_sha256,scheduled_at,fixed,status,consent_state,expires_at)
 VALUES(:'manual_batch',:'u',:'b',:'x','manual-test',0,'user_authored','manual_exact','Synthetic manual X',
 repeat('a',64),:'now_min'::timestamptz,true,'planned','confirmed',now()+interval '1 day');
INSERT INTO postona_threads_resv.reservations(user_id,brand_id,social_account_id,client_request_id,body,content_sha256,scheduled_at)
 VALUES(:'u',:'b',:'t',gen_random_uuid(),'Synthetic manual Threads',repeat('a',64),:'now_min'::timestamptz);

SET LOCAL ROLE authenticated;
SELECT postona_ai.ai_posts_v2(:'b',:'now_min'::timestamptz-interval '1 day',:'now_min'::timestamptz+interval '1 day') AS history \gset
SELECT pg_temp.keys(:'history'::jsonb,ARRAY['posts','truncated'],'posts envelope exact keys');
SELECT pg_temp.keys(p,ARRAY['ref','provider','at','state','reason','body'],'post exact keys')
 FROM jsonb_array_elements(:'history'::jsonb->'posts') p;
SELECT pg_temp.eq(jsonb_array_length(:'history'::jsonb->'posts')::text,'15','five reservation statuses + two real + both partial claims + failed/skipped');
SELECT pg_temp.eq((SELECT count(DISTINCT p->>'state') FROM jsonb_array_elements(:'history'::jsonb->'posts') p)::text,'7','all seven display states');
SELECT pg_temp.eq((SELECT p->>'state' FROM jsonb_array_elements(:'history'::jsonb->'posts') p WHERE p->>'body'='Synthetic X'),'sending','claimed maps sending');
SELECT pg_temp.eq((SELECT p->>'state' FROM jsonb_array_elements(:'history'::jsonb->'posts') p WHERE p->>'body'='Synthetic Threads'),'posted','published maps posted');
SELECT pg_temp.eq((SELECT p->>'state' FROM jsonb_array_elements(:'history'::jsonb->'posts') p WHERE p->>'body'='Synthetic planned'),'scheduled','planned maps scheduled');
SELECT pg_temp.eq((SELECT p->>'state' FROM jsonb_array_elements(:'history'::jsonb->'posts') p WHERE p->>'body'='Synthetic failed'),'failed','failed maps failed');
SELECT pg_temp.eq((SELECT p->>'state' FROM jsonb_array_elements(:'history'::jsonb->'posts') p WHERE p->>'body'='Synthetic checking'),'checking','uncertain maps checking');
SELECT pg_temp.eq((SELECT p->>'state' FROM jsonb_array_elements(:'history'::jsonb->'posts') p WHERE p->>'body'='Synthetic cancelled'),'cancelled','cancelled maps cancelled');
SELECT pg_temp.eq((SELECT (p->>'state')||':'||(p->>'reason') FROM jsonb_array_elements(:'history'::jsonb->'posts') p WHERE p->>'body'='Synthetic expired'),'failed:AI_SLOT_EXPIRED','expired fixed failure');
SELECT pg_temp.eq((SELECT count(*) FROM jsonb_array_elements(:'history'::jsonb->'posts') p WHERE p->>'state'='skipped')::text,'6','one skip per provider per final claim');
SELECT pg_temp.eq((SELECT count(*) FROM jsonb_array_elements(:'history'::jsonb->'posts') p WHERE (p->>'at')::timestamptz=:'now_min'::timestamptz+interval '2 minutes')::text,'2','old partial form has exactly two entries');
SELECT pg_temp.eq((SELECT count(*) FROM jsonb_array_elements(:'history'::jsonb->'posts') p WHERE (p->>'at')::timestamptz=:'now_min'::timestamptz+interval '3 minutes')::text,'2','new partial form has exactly two entries');
SELECT pg_temp.eq((SELECT count(*) FROM jsonb_array_elements(:'history'::jsonb->'posts') p WHERE (p->>'at')::timestamptz=:'now_min'::timestamptz+interval '6 minutes')::text,'0','claimed generation omitted');
SELECT pg_temp.eq((SELECT count(*) FROM jsonb_array_elements(:'history'::jsonb->'posts') p WHERE p->>'body' LIKE 'Synthetic manual%')::text,'0','manual rows excluded');
SELECT pg_temp.eq((SELECT count(*) FROM jsonb_array_elements(:'history'::jsonb->'posts') p WHERE p->>'state'='skipped' AND p->'body' IS DISTINCT FROM 'null'::jsonb)::text,'0','skipped body null');
SELECT pg_temp.eq((SELECT count(DISTINCT p->>'ref') FROM jsonb_array_elements(:'history'::jsonb->'posts') p)::text,'15','unique refs incl two skips one claim');
SELECT pg_temp.eq((SELECT bool_and(p->>'ref' ~ '^[a-f0-9]{32}$') FROM jsonb_array_elements(:'history'::jsonb->'posts') p)::text,'true','hashed references format');
SELECT pg_temp.eq((SELECT p->>'ref' FROM jsonb_array_elements(:'history'::jsonb->'posts') p WHERE p->>'body'='Synthetic X'),
 left(encode(sha256(convert_to('postona-post:'||:'xr_res','UTF8')),'hex'),32),'reservation reference design hash');
SELECT pg_temp.eq((:'history'::jsonb::text LIKE '%INTERNAL_SECRET_TOKEN%' OR :'history'::jsonb::text LIKE '%'||repeat('b',64)||'%' OR :'history'::jsonb::text LIKE '%'||:'xr_run'||'%' OR :'history'::jsonb::text LIKE '%'||:'xr_res'||'%')::text,'false','no internal codes hash or raw ids');
SELECT pg_temp.eq((SELECT bool_and(at<=previous_at) FROM (
 SELECT (p->>'at')::timestamptz at,lag((p->>'at')::timestamptz) OVER(ORDER BY n) previous_at
 FROM jsonb_array_elements(:'history'::jsonb->'posts') WITH ORDINALITY AS q(p,n)) ordered)::text,'true','posts newest first');
SELECT pg_temp.eq(:'history'::jsonb->>'truncated','false','small range untruncated');
RESET ROLE;

-- Actual time arithmetic through JST midnight, independent of the test day.
SELECT pg_temp.add_run(:'u',:'b','x',:'x','2030-01-01 23:50+09','planned',NULL,'Synthetic lower bound');
SELECT pg_temp.add_run(:'u',:'b','threads',:'t','2030-01-02 00:05+09','planned',NULL,'Synthetic after midnight');
SELECT pg_temp.add_run(:'u',:'b','x',:'x','2030-01-02 00:10+09','planned',NULL,'Synthetic upper bound');
SET LOCAL ROLE authenticated;
SELECT postona_ai.ai_posts_v2(:'b','2030-01-01 23:50+09','2030-01-02 00:10+09') AS midnight \gset
SELECT pg_temp.eq(jsonb_array_length(:'midnight'::jsonb->'posts')::text,'2','cross-midnight half-open range');
SELECT pg_temp.eq(:'midnight'::jsonb->'posts'->0->>'body','Synthetic after midnight','cross-midnight newest');
SELECT pg_temp.eq(:'midnight'::jsonb->'posts'->1->>'body','Synthetic lower bound','range lower included');
SELECT pg_temp.eq((postona_ai.ai_posts_v2(:'b',NULL,now()) IS NULL)::text,'true','null range refused');
SELECT pg_temp.eq((postona_ai.ai_posts_v2(:'b',now(),now()) IS NULL)::text,'true','empty range refused');
SELECT pg_temp.eq((postona_ai.ai_posts_v2(:'b','-infinity',now()) IS NULL)::text,'true','nonfinite range refused');
RESET ROLE;

-- 110 skipped rows plus one newer real reservation, verifying the merged cap.
INSERT INTO postona_ai.generation_claims_v2(user_id,brand_id,slot_at,state,items,reason_code,claimed_at,lease_expires_at,finished_at)
SELECT :'u',:'b','2030-02-10 00:00+09'::timestamptz+make_interval(mins=>n),'skipped',
 '[{"provider":"x","skip":"PLAN_X_DAILY_LIMIT"}]','NO_ELIGIBLE_PROVIDER',now(),now()+interval '10 minutes',now()
FROM generate_series(1,110) n;
SELECT pg_temp.add_run(:'u',:'b','threads',:'t','2030-02-10 02:00+09','planned',NULL,'Synthetic newest real');
SET LOCAL ROLE authenticated;
SELECT postona_ai.ai_posts_v2(:'b','2030-02-10 00:00+09','2030-02-11 00:00+09') AS capped \gset
SELECT pg_temp.eq(jsonb_array_length(:'capped'::jsonb->'posts')::text,'100','100 entry cap merged across sources');
SELECT pg_temp.eq(:'capped'::jsonb->>'truncated','true','101st entry indicates continuation');
SELECT pg_temp.eq(:'capped'::jsonb->'posts'->0->>'body','Synthetic newest real','newer real reservation precedes skips');
SELECT pg_temp.eq((SELECT count(*) FROM jsonb_array_elements(:'capped'::jsonb->'posts') q WHERE q->>'state'='skipped')::text,'99','99 skip rows plus one real');
RESET ROLE;

SELECT pg_temp.add_run(:'u',:'b','x',:'x','2030-03-02 00:00+09','planned',NULL,'Synthetic eight day edge');
SELECT pg_temp.add_run(:'u',:'b','threads',:'t','2030-03-01 23:59+09','planned',NULL,'Synthetic beyond edge');
SELECT pg_temp.add_run(:'u',:'b','threads',:'t','2030-03-10 00:00+09','planned',NULL,'Synthetic beyond end');
SET LOCAL ROLE authenticated;
SELECT postona_ai.ai_posts_v2(:'b','2030-03-01 00:00+09','2030-03-10 00:00+09') AS wide \gset
SELECT pg_temp.eq(jsonb_array_length(:'wide'::jsonb->'posts')::text,'1','clamped to newest 8 days');
SELECT pg_temp.eq(:'wide'::jsonb->'posts'->0->>'body','Synthetic eight day edge','eight-day boundary included');
SELECT pg_temp.eq(:'wide'::jsonb->>'truncated','true','clipped range tells caller');
SELECT pg_temp.eq(postona_ai.ai_posts_v2(:'b','2030-03-02 00:00+09','2030-03-10 00:00+09')->>'truncated','false','exact eight days not clipped');
SELECT pg_temp.eq(postona_ai.ai_posts_v2(:'b','4712-01-01 BC','294275-01-01+00')->>'truncated','true','extreme finite timestamps bounded without subtraction overflow');
RESET ROLE;
ROLLBACK;
