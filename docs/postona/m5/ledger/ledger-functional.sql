\set ON_ERROR_STOP on
CREATE FUNCTION pg_temp.eq(a text,b text,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF a IS DISTINCT FROM b THEN RAISE EXCEPTION 'FAIL %: expected %, actual %',label,b,a; END IF; RAISE NOTICE 'PASS %',label; END $$;
GRANT EXECUTE ON FUNCTION pg_temp.eq(text,text,text) TO PUBLIC;
BEGIN;
CREATE FUNCTION pg_temp.clone(p_source uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  INSERT INTO postona_ai.generation_claims_v2(user_id,brand_id,slot_at,state,items,claimed_at,lease_expires_at)
   SELECT user_id,brand_id,clock_timestamp(),'claimed',items,now(),now()+interval '10 minutes' FROM postona_ai.generation_claims_v2 WHERE id=p_source
   RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
\set u 00000000-0000-4000-8000-000000000081
\set s 00000000-0000-4000-8000-000000000082
\set other 00000000-0000-4000-8000-000000000091
SELECT brand_id AS b,id AS base FROM postona_ai.generation_claims_v2 WHERE user_id=:'u' \gset
SELECT id AS other_claim FROM postona_ai.generation_claims_v2 WHERE user_id=:'other' \gset
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',:'u','role','authenticated','session_id',:'s','is_anonymous',false)::text,true),
 set_config('request.jwt.claim.sub',:'u',true),set_config('request.jwt.claim.role','authenticated',true),
 set_config('request.jwt.claim.session_id',:'s',true),set_config('request.jwt.claim.is_anonymous','false',true);
\set result_ok '{"outcome":"succeeded","cost_basis":"measured","estimated_cost_usd":0.01,"price_catalog_version":"synthetic-v1","input_tokens":100,"output_tokens":50,"http_status":200}'
\set result_429 '{"outcome":"failed","cost_basis":"measured","estimated_cost_usd":0,"price_catalog_version":"synthetic-v1","input_tokens":0,"output_tokens":0,"http_status":429,"error_code":"RATE_LIMIT"}'
\set result_500 '{"outcome":"unknown","cost_basis":"upper_bound","estimated_cost_usd":0.02,"price_catalog_version":"synthetic-v1","http_status":500,"error_code":"SERVER_ERROR"}'
\set result_timeout '{"outcome":"unknown","cost_basis":"upper_bound","estimated_cost_usd":0.02,"price_catalog_version":"synthetic-v1","error_code":"TIMEOUT"}'
\set model synthetic-openai
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'base',1,:'model',0.02)->>'code','NO_MATCHING_POLICY','no budget denies');
RESET ROLE;
SELECT pg_temp.eq(count(*)::text,'0','no reservation without policy') FROM ai_ledger.reservations;
INSERT INTO ai_ledger.budget_policies(policy_key,scope_provider,scope_application,scope_feature,scope_logical_role,scope_subject_kind,per_user,period,max_estimated_usd,max_usd_per_call,max_calls) VALUES('postona.autopilot.user.day','openai','postona','autopilot_generation','postona.autopilot.generate','user',true,'day',100,1,100),('postona.autopilot.all.day','openai','postona','autopilot_generation','postona.autopilot.generate','user',false,'day',100,1,100);

-- Real claim, fixed business identity and one-time send permission.
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(gen_random_uuid(),1,:'model',0.02)->>'code','CLAIM_NOT_ELIGIBLE','unknown claim');
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'base',1,:'model',1.1)->>'code','PER_CALL_LIMIT','budget per call cap');
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'base',2,:'model',0.02)->>'code','RETRY_NOT_ALLOWED','attempt 2 before first denied');
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'base',3,:'model',0.02)->>'code','INVALID_ARGUMENT','attempt 3 denied');
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'base',1,:'model',0.02)::text,'{"code":"ok"}'::jsonb::text,'reserve returns no internal id');
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'base',1,:'model',0.02)->>'code','ok','reserve replay idempotent');
SELECT pg_temp.eq(postona_ai.generation_ai_settle_v2(:'base',1,:'result_429')->>'code','SEND_NOT_CONFIRMED','unsent cannot manufacture 429');
SELECT pg_temp.eq(postona_ai.generation_ai_mark_sent_v2(:'base',1)::text,'{"code":"ok","maySend":true}'::jsonb::text,'one-time permit');
SELECT pg_temp.eq(postona_ai.generation_ai_mark_sent_v2(:'base',1)->>'code','SEND_NOT_CONFIRMED','mark replay denied');
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'base',1,:'model',0.02)->>'code','ATTEMPT_IN_FLIGHT','reserve after send denied');
SELECT pg_temp.eq(postona_ai.generation_ai_release_v2(:'base',1)->>'released','false','release cannot erase sent');
SELECT pg_temp.eq(postona_ai.generation_ai_settle_v2(:'base',1,:'result_ok'::jsonb||'{"user_id":"00000000-0000-4000-8000-000000000091"}')->>'code','INVALID_ARGUMENT','caller cannot substitute user');
SELECT pg_temp.eq(postona_ai.generation_ai_settle_v2(:'base',1,:'result_ok')->>'code','ok','settle measured');
SELECT pg_temp.eq(postona_ai.generation_ai_settle_v2(:'base',1,:'result_ok')->>'code','ok','settlement replay');
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'base',2,:'model',0.02)->>'code','RETRY_NOT_ALLOWED','success cannot retry');
RESET ROLE;
SELECT pg_temp.eq((user_id=:'u'::uuid AND brand_id IS NULL AND provider='openai' AND application='postona'
 AND feature='autopilot_generation' AND logical_role='postona.autopilot.generate' AND subject_kind='user')::text,'true','DB derives subject and identity')
 FROM ai_ledger.reservations WHERE request_id='postona-auto:'||encode(sha256(convert_to('postona-autopilot-generation:'||:'base','UTF8')),'hex');
SELECT pg_temp.eq(count(*)::text,'1','one usage row for replay') FROM ai_ledger.usage_events;

-- Actual separate person's claim has separate user attribution.
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'other_claim',1,:'model',0.02)->>'code','ok','other actual claim');
SELECT pg_temp.eq(postona_ai.generation_ai_mark_sent_v2(:'other_claim',1)->>'code','ok','other permit');
SELECT pg_temp.eq(postona_ai.generation_ai_settle_v2(:'other_claim',1,:'result_ok')->>'code','ok','other settlement');
RESET ROLE;
SELECT pg_temp.eq((user_id=:'other'::uuid)::text,'true','other own charge only')
 FROM ai_ledger.usage_events WHERE request_id='postona-auto:'||encode(sha256(convert_to('postona-autopilot-generation:'||:'other_claim','UTF8')),'hex');
SELECT pg_temp.eq(count(*)::text,'2','separate per-user counters') FROM ai_ledger.budget_buckets WHERE policy_id=(SELECT id FROM ai_ledger.budget_policies WHERE policy_key='postona.autopilot.user.day');

-- 429 is the sole allowed attempt-two state, with a measured zero cost.
SELECT pg_temp.clone(:'base') AS rate \gset
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'rate',1,:'model',0.02)->>'code','ok','429 first reserve');
SELECT pg_temp.eq(postona_ai.generation_ai_mark_sent_v2(:'rate',1)->>'code','ok','429 first permit');
SELECT pg_temp.eq(postona_ai.generation_ai_mark_sent_v2(:'rate',2)->>'code','RETRY_NOT_ALLOWED','second before settlement denied');
SELECT pg_temp.eq(postona_ai.generation_ai_settle_v2(:'rate',1,:'result_429')->>'code','ok','429 first settle');
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'rate',2,:'model',0.02)->>'code','ok','429 second reserve');
SELECT pg_temp.eq(postona_ai.generation_ai_mark_sent_v2(:'rate',2)->>'code','ok','429 second permit');
SELECT pg_temp.eq(postona_ai.generation_ai_mark_sent_v2(:'rate',2)->>'code','SEND_NOT_CONFIRMED','second permit once');
SELECT pg_temp.eq(postona_ai.generation_ai_settle_v2(:'rate',2,:'result_ok')->>'code','ok','second settle');
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'rate',3,:'model',0.02)->>'code','INVALID_ARGUMENT','no attempt three');
RESET ROLE;
SELECT pg_temp.clone(:'base') AS five \gset
SELECT pg_temp.clone(:'base') AS timed \gset
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'five',1,:'model',0.02)->>'code','ok','500 reserve');
SELECT pg_temp.eq(postona_ai.generation_ai_mark_sent_v2(:'five',1)->>'code','ok','500 permit');
SELECT pg_temp.eq(postona_ai.generation_ai_settle_v2(:'five',1,:'result_500')->>'code','ok','500 settled unknown');
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'five',2,:'model',0.02)->>'code','RETRY_NOT_ALLOWED','500 no attempt two');
SELECT pg_temp.eq(postona_ai.generation_ai_mark_sent_v2(:'five',2)->>'code','RETRY_NOT_ALLOWED','500 no direct mark two');
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'timed',1,:'model',0.02)->>'code','ok','timeout reserve');
SELECT pg_temp.eq(postona_ai.generation_ai_mark_sent_v2(:'timed',1)->>'code','ok','timeout permit');
SELECT pg_temp.eq(postona_ai.generation_ai_settle_v2(:'timed',1,:'result_timeout')->>'code','ok','timeout settled unknown');
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'timed',2,:'model',0.02)->>'code','RETRY_NOT_ALLOWED','timeout no attempt two');
RESET ROLE;

SAVEPOINT stopped;
SELECT pg_temp.clone(:'base') AS stopped_claim \gset
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'stopped_claim',1,:'model',0.02)->>'code','ok','reserve before stop');
RESET ROLE; SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(postona_ai.stop_v2(:'b','all',true)->>'code','ok','actual stop all');
RESET ROLE; SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_ai_mark_sent_v2(:'stopped_claim',1)->>'code','CLAIM_NOT_ELIGIBLE','stop prevents mark');
SELECT pg_temp.eq(postona_ai.generation_ai_release_v2(:'stopped_claim',1)->>'released','true','release unsent after stop');
RESET ROLE;
SELECT pg_temp.eq((sent_at IS NULL AND status='released')::text,'true','stopped charge never marked') FROM ai_ledger.reservations
 WHERE request_id='postona-auto:'||encode(sha256(convert_to('postona-autopilot-generation:'||:'stopped_claim','UTF8')),'hex');
ROLLBACK TO stopped; RELEASE stopped;

SAVEPOINT one_active;
SELECT pg_temp.clone(:'base') AS one_claim \gset
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(postona_ai.stop_v2(:'b','x',true)->>'code','ok','one provider stopped');
RESET ROLE; SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'one_claim',1,:'model',0.02)->>'code','ok','remaining provider eligible');
SELECT pg_temp.eq(postona_ai.generation_ai_mark_sent_v2(:'one_claim',1)->>'code','ok','remaining provider mark');
RESET ROLE; ROLLBACK TO one_active; RELEASE one_active;

SAVEPOINT revoked;
SELECT pg_temp.clone(:'base') AS revoked_claim \gset
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'revoked_claim',1,:'model',0.02)->>'code','ok','reserve before consent revoke');
RESET ROLE; SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(postona_ai.set_enabled_v2(:'b','x',false)->>'code','ok','X off');
SELECT pg_temp.eq(postona_ai.set_enabled_v2(:'b','threads',false)->>'code','ok','Threads off');
RESET ROLE; SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_ai_mark_sent_v2(:'revoked_claim',1)->>'code','CLAIM_NOT_ELIGIBLE','consent revoke prevents mark');
RESET ROLE; ROLLBACK TO revoked; RELEASE revoked;

SAVEPOINT settings_changed;
SELECT pg_temp.clone(:'base') AS changed_claim \gset
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'changed_claim',1,:'model',0.02)->>'code','ok','reserve before settings change');
RESET ROLE; SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(postona_ai.update_settings_v2(:'b','x','{"theme":"new synthetic theme"}',2)->>'code','ok','actual X settings update');
SELECT pg_temp.eq(postona_ai.update_settings_v2(:'b','threads','{"theme":"new synthetic theme"}',2)->>'code','ok','actual Threads settings update');
RESET ROLE; SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_ai_mark_sent_v2(:'changed_claim',1)->>'code','CLAIM_NOT_ELIGIBLE','settings change prevents mark');
RESET ROLE; ROLLBACK TO settings_changed; RELEASE settings_changed;

SAVEPOINT short_lease;
SELECT pg_temp.clone(:'base') AS short_claim \gset
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'short_claim',1,:'model',0.02)->>'code','ok','reserve before lease shortage');
RESET ROLE;
UPDATE postona_ai.generation_claims_v2 SET claimed_at=now()-interval '9 minutes 30 seconds',lease_expires_at=now()+interval '30 seconds' WHERE id=:'short_claim';
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_ai_mark_sent_v2(:'short_claim',1)->>'code','CLAIM_NOT_ELIGIBLE','less than 60 seconds prevents mark');
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'short_claim',1,:'model',0.02)->>'code','CLAIM_NOT_ELIGIBLE','less than 60 seconds prevents reserve');
RESET ROLE; ROLLBACK TO short_lease; RELEASE short_lease;

SAVEPOINT nonclaimed;
SELECT pg_temp.clone(:'base') AS failed_claim \gset
UPDATE postona_ai.generation_claims_v2 SET state='failed',finished_at=now() WHERE id=:'failed_claim';
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'failed_claim',1,:'model',0.02)->>'code','CLAIM_NOT_ELIGIBLE','nonclaimed state prevents reserve');
SELECT pg_temp.eq(postona_ai.generation_ai_mark_sent_v2(:'failed_claim',1)->>'code','CLAIM_NOT_ELIGIBLE','nonclaimed state prevents mark');
RESET ROLE; ROLLBACK TO nonclaimed; RELEASE nonclaimed;
SAVEPOINT spoofed;
SELECT pg_temp.clone(:'base') AS spoofed_claim \gset
UPDATE postona_ai.generation_claims_v2 SET brand_id=(SELECT brand_id FROM postona_ai.generation_claims_v2 WHERE id=:'other_claim') WHERE id=:'spoofed_claim';
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'spoofed_claim',1,:'model',0.02)->>'code','CLAIM_NOT_ELIGIBLE','foreign brand in synthetic claim rejected');
RESET ROLE; ROLLBACK TO spoofed; RELEASE spoofed;

SAVEPOINT service_end;
SELECT pg_temp.clone(:'base') AS service_claim \gset
SELECT pg_temp.clone(:'base') AS deleting_claim \gset
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'service_claim',1,:'model',0.02)->>'code','ok','reserve before service end');
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'deleting_claim',1,:'model',0.02)->>'code','ok','reserve before claim erase');
SELECT pg_temp.eq(postona_ai.generation_ai_mark_sent_v2(:'deleting_claim',1)->>'code','ok','permit before claim erase');
RESET ROLE; SET LOCAL ROLE service_role;
SELECT public.begin_service_deletion(:'u','x_autopost')->>'operation_id' AS service_op \gset
SELECT public.claim_service_deletion(:'u','x_autopost',:'service_op')->>'lease' AS service_lease \gset
RESET ROLE; SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_ai_mark_sent_v2(:'service_claim',1)->>'code','CLAIM_NOT_ELIGIBLE','service deletion prevents mark');
SELECT pg_temp.eq(postona_ai.generation_ai_release_v2(:'service_claim',1)->>'released','true','release before erasure');
RESET ROLE; SET LOCAL ROLE service_role;
SELECT pg_temp.eq(public.ai_ledger_erase_user(jsonb_build_object('user_id',:'u'))->>'reason','LEDGER_IN_FLIGHT','erasure refuses unsettled send');
SELECT pg_temp.eq(public.postona_ai_service_end_erase(:'u')->>'code','ok','actual service end erases claims');
RESET ROLE;
SELECT pg_temp.eq(count(*)::text,'0','claim row gone') FROM postona_ai.generation_claims_v2 WHERE user_id=:'u';
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_ai_mark_sent_v2(:'deleting_claim',1)->>'code','CLAIM_NOT_ELIGIBLE','erased claim cannot send');
SELECT pg_temp.eq(postona_ai.generation_ai_settle_v2(:'deleting_claim',1,:'result_ok')->>'code','ok','settle after actual claim erase');
RESET ROLE;
SELECT pg_temp.eq(estimated_cost_usd::text,'0.01000000','cost survives account-side erase') FROM ai_ledger.usage_events WHERE
 request_id='postona-auto:'||encode(sha256(convert_to('postona-autopilot-generation:'||:'deleting_claim','UTF8')),'hex');
SET LOCAL ROLE service_role;
SELECT pg_temp.eq(public.ai_ledger_erase_user(jsonb_build_object('user_id',:'u'))->>'erased','true','common ledger actual erasure');
RESET ROLE;
SELECT pg_temp.eq(count(*)::text,'0','old user removed from ledger') FROM ai_ledger.reservations WHERE user_id=:'u';
SELECT pg_temp.eq(count(*)::text,'0','old user removed from usage') FROM ai_ledger.usage_events WHERE user_id=:'u';
SELECT pg_temp.eq((estimated_cost_usd=0.01 AND user_id::text LIKE '00000000-0000-0000-%')::text,'true','pseudonymised cost preserved') FROM ai_ledger.usage_events WHERE
 request_id='postona-auto:'||encode(sha256(convert_to('postona-autopilot-generation:'||:'deleting_claim','UTF8')),'hex');
SELECT pg_temp.eq(count(*)::text,'1','other user cost unaffected') FROM ai_ledger.usage_events WHERE user_id=:'other';
ROLLBACK TO service_end; RELEASE service_end;

-- Exact role boundary: no internal/table/direct ledger authority granted.
SELECT pg_temp.eq(has_schema_privilege('postona_ai_daily_runner','ai_ledger','USAGE')::text,'false','daily no ledger schema');
SELECT pg_temp.eq(has_table_privilege('postona_ai_daily_runner','ai_ledger.reservations','SELECT,INSERT,UPDATE,DELETE')::text,'false','daily no ledger table');
SELECT pg_temp.eq(has_table_privilege('postona_ai_daily_runner','postona_ai.generation_claims_v2','SELECT,INSERT,UPDATE,DELETE')::text,'false','daily no claim table');
SELECT pg_temp.eq(has_function_privilege('postona_ai_daily_runner',f,'EXECUTE')::text,'false','daily no direct '||f)
 FROM unnest(ARRAY['public.ai_ledger_reserve(jsonb)','public.ai_ledger_mark_sent(jsonb)','public.ai_ledger_settle(jsonb)','public.ai_ledger_release(jsonb)',
 'postona_ai.generation_ai_ledger_internal_v2(text,uuid,integer,uuid,timestamptz,text,numeric,jsonb)','postona_ai.generation_ai_authorize_v2(uuid)']) f;
SELECT pg_temp.eq(has_function_privilege(role,f,'EXECUTE')::text,'false','unauthorised '||role||' '||f)
 FROM unnest(ARRAY['anon','authenticated','service_role','postona_resv_worker']) role CROSS JOIN unnest(ARRAY[
 'postona_ai.generation_ai_reserve_v2(uuid,integer,text,numeric)','postona_ai.generation_ai_mark_sent_v2(uuid,integer)',
 'postona_ai.generation_ai_settle_v2(uuid,integer,jsonb)','postona_ai.generation_ai_release_v2(uuid,integer)']) f;
SELECT pg_temp.eq((SELECT array_agg(p.proname::text ORDER BY p.proname)::text FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='postona_ai'
 AND has_function_privilege('postona_ai_daily_runner',p.oid,'EXECUTE')),
 '{generate_save_retry_v2,generate_save_v2,generation_ai_mark_sent_v2,generation_ai_release_v2,generation_ai_reserve_v2,generation_ai_settle_v2,generation_claim_v2,generation_context_v2,generation_fail_v2,generation_ledger_recover_v2,generation_save_v2,generation_sweep_v2,slot_times_v2}',
 'daily exact function inventory');
SELECT pg_temp.eq((SELECT array_agg(p.proname::text ORDER BY p.proname)::text FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='postona_ai'
 AND has_function_privilege('postona_ai_daily_runner',p.oid,'EXECUTE') AND CASE WHEN p.prokind='f' THEN strpos(pg_get_functiondef(p.oid),'''claimId''')>0 ELSE false END),
 '{generation_claim_v2}','only claim API outputs claimId key');
SELECT pg_temp.eq((SELECT bool_and(id::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')::text
 FROM postona_ai.generation_claims_v2),'true','generated claim IDs use UUIDv4');
CREATE FUNCTION pg_temp.denied(p_claim uuid) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN PERFORM public.ai_ledger_reserve(jsonb_build_object('request_id',p_claim::text)); RETURN false; EXCEPTION WHEN insufficient_privilege THEN RETURN true; END $$;
GRANT EXECUTE ON FUNCTION pg_temp.denied(uuid) TO PUBLIC;
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(pg_temp.denied(:'base')::text,'true','actual direct ledger call refused');
RESET ROLE;
ROLLBACK;
BEGIN ISOLATION LEVEL REPEATABLE READ;
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_ai_reserve_v2(:'base',1,:'model',0.02)->>'code','ISOLATION_REQUIRED','repeatable read reserve denied');
SELECT pg_temp.eq(postona_ai.generation_ai_mark_sent_v2(:'base',1)->>'code','ISOLATION_REQUIRED','repeatable read mark denied');
RESET ROLE;
ROLLBACK;
