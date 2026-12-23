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

-- Schedule a new eligible slot through the real settings, consent and claim APIs.
SELECT to_char(clock_timestamp() AT TIME ZONE 'Asia/Tokyo' + interval '2 minutes','HH24:MI') AS due_time \gset
SELECT jsonb_build_object('theme','synthetic theme','tone','plain','frequency',jsonb_build_object('perDay',1),
 'posting_window',jsonb_build_object('start',:'due_time','end',:'due_time')) AS new_settings \gset
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(postona_ai.update_settings_with_consent_v2(:'b','x',:'new_settings',1,repeat('a',64))->>'code','ok','new X consent');
SELECT pg_temp.eq(postona_ai.update_settings_with_consent_v2(:'b','threads',:'new_settings',1,repeat('a',64))->>'code','ok','new Threads consent');
SELECT pg_temp.eq(postona_ai.set_enabled_v2(:'b','x',true)->>'code','ok','X enabled after update');
SELECT pg_temp.eq(postona_ai.set_enabled_v2(:'b','threads',true)->>'code','ok','Threads enabled after update');
RESET ROLE;
SET LOCAL ROLE postona_ai_daily_runner;
SELECT postona_ai.generation_claim_v2(1) AS answer \gset
SELECT pg_temp.eq(jsonb_array_length(:'answer'::jsonb->'claims')::text,'1','real claim returned');
SELECT pg_temp.eq(jsonb_array_length(:'answer'::jsonb->'claims'->0->'items')::text,'2','real combined claim');
SELECT :'answer'::jsonb->'claims'->0->>'claimId' AS claim \gset
SELECT pg_temp.eq(postona_ai.generation_context_v2(:'claim')::text,'{"x":["Synthetic X"],"threads":["Synthetic Threads"]}'::jsonb::text,'bodies only, dual provider, historical consent');
RESET ROLE;

-- Synthetic historical rows, with real reservation inserts for the reason reader.
SELECT gr.slot_at AS now_min FROM postona_ai.generation_receipts_v2 gr JOIN postona_ai.runs_v2 r ON r.receipt_id=gr.id WHERE r.id=:'xr_run' \gset
SELECT pg_temp.add_run(:'u',:'b','x',:'x',:'now_min'::timestamptz-i*interval '1 minute','failed',
 CASE i WHEN 1 THEN 'X_REJECTED_400' WHEN 2 THEN 'X_REJECTED_401' WHEN 3 THEN 'X_REJECTED_403'
 WHEN 4 THEN 'X_REJECTED_429' ELSE 'INTERNAL_PRIVATE_REASON' END,'Synthetic X history '||i)
 FROM generate_series(1,12) i;
SELECT pg_temp.add_run(:'u',:'b','threads',:'t',:'now_min'::timestamptz-interval '13 minutes','planned',NULL,'Synthetic Threads newer');
SELECT pg_temp.add_run(:'u',:'b','threads',:'t',:'now_min'::timestamptz-interval '14 days'+interval '1 minute','planned',NULL,'Synthetic Threads edge');
SELECT pg_temp.add_run(:'u',:'b','threads',:'t',:'now_min'::timestamptz-interval '14 days'-interval '1 minute','planned',NULL,'Synthetic Threads outside');
SELECT pg_temp.add_run(:'u',:'b','threads',:'t',:'now_min'::timestamptz+interval '5 minutes','planned',NULL,'Synthetic Threads future');

SET LOCAL ROLE authenticated;
SELECT postona_ai.ai_posts_v2(:'b',:'now_min'::timestamptz-interval '1 day',:'now_min'::timestamptz+interval '1 day') AS page \gset
SELECT pg_temp.eq(p->>'reason',expected,'failed reason '||expected)
 FROM jsonb_array_elements(:'page'::jsonb->'posts') p
 JOIN (VALUES ('Synthetic X history 1','X_REJECTED_400'),('Synthetic X history 2','X_REJECTED_401'),
 ('Synthetic X history 3','X_REJECTED_403'),('Synthetic X history 4','X_REJECTED_429')) e(body,expected) ON p->>'body'=e.body;
SELECT pg_temp.eq(count(*)::text,'4','four known rejection rows')
 FROM jsonb_array_elements(:'page'::jsonb->'posts') p WHERE p->>'reason' IN ('X_REJECTED_400','X_REJECTED_401','X_REJECTED_403','X_REJECTED_429');
SELECT pg_temp.eq((p->'reason')::text,'null','unknown failed reason null')
 FROM jsonb_array_elements(:'page'::jsonb->'posts') p WHERE p->>'body'='Synthetic X history 5';
SELECT pg_temp.eq(count(*)::text,'8','unknown failed reasons present with null')
 FROM jsonb_array_elements(:'page'::jsonb->'posts') p WHERE p->>'state'='failed' AND p->'reason'='null'::jsonb;
RESET ROLE;

-- A real second personal workspace; even its authenticated JWT cannot read
-- the first claim. The globally trusted daily runner selects by claim owner.
SET LOCAL ROLE kb_postona_rb41_owner;
\set other 00000000-0000-4000-8000-000000000071
\set others 00000000-0000-4000-8000-000000000072
SELECT public.fixture_login(:'other');
INSERT INTO auth.sessions(id,user_id) VALUES(:'others',:'other');
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',:'other','role','authenticated','session_id',:'others','is_anonymous',false)::text,true),
 set_config('request.jwt.claim.sub',:'other',true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.session_id',:'others',true),set_config('request.jwt.claim.is_anonymous','false',true);
SELECT public.start_x_autopost_service(); SELECT private.social_mobile_ensure_personal_workspace(:'other');
SELECT 'u_'||substr(md5(:'other'),1,24) AS other_brand \gset
RESET ROLE;
CREATE FUNCTION pg_temp.denied(p_claim uuid) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN PERFORM postona_ai.generation_context_v2(p_claim); RETURN false;
EXCEPTION WHEN insufficient_privilege THEN RETURN true; END;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.denied(uuid) TO PUBLIC;
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(pg_temp.denied(:'claim')::text,'true','other authenticated person actual call denied');
RESET ROLE;
SELECT pg_temp.eq(has_function_privilege(role,'postona_ai.generation_context_v2(uuid)','EXECUTE')::text,'false','no execute '||role)
FROM unnest(ARRAY['anon','authenticated','service_role','postona_resv_worker','postona_resv_api','postona_x_refresh_runner']) role;

-- Foreign-user and foreign-brand claim data, with current service instance
-- for the real second user. No history data crosses the owner/brand pair.
INSERT INTO postona_ai.generation_claims_v2(user_id,brand_id,slot_at,state,items,claimed_at,lease_expires_at)
VALUES (:'other',:'other_brand',:'now_min'::timestamptz,'claimed','[{"provider":"x"}]',now(),now()+interval '10 minutes') RETURNING id AS other_claim \gset
INSERT INTO postona_ai.generation_claims_v2(user_id,brand_id,slot_at,state,items,claimed_at,lease_expires_at)
VALUES (:'other',:'b',:'now_min'::timestamptz,'claimed','[{"provider":"x"}]',now(),now()+interval '10 minutes') RETURNING id AS spoof_claim \gset
INSERT INTO postona_ai.consents_v2(user_id,brand_id,provider,consent_generation,settings_version,
 social_account_id,credential_generation,service_started_at,terms_sha256)
VALUES (:'other',:'other_brand','x',1,1,'foreign_synthetic_account',repeat('e',64),
 postona_ai.m4b_active_instance_v2(:'other',:'other_brand'),repeat('a',64)) RETURNING id AS foreign_consent \gset
INSERT INTO postona_ai.generation_receipts_v2(user_id,brand_id,slot_at,generation_run_id,mode,saved_xid)
VALUES (:'other',:'other_brand',:'now_min'::timestamptz-interval '30 seconds',gen_random_uuid(),'mock',pg_current_xact_id()) RETURNING id AS foreign_receipt \gset
INSERT INTO postona_ai.runs_v2(id,user_id,brand_id,receipt_id,provider,consent_id,consent_generation,settings_version,
 social_account_id,credential_generation,intent_sha256,body,body_sha256,reservation_id,saved_xid)
VALUES (gen_random_uuid(),:'other',:'other_brand',:'foreign_receipt','x',:'foreign_consent',1,1,'foreign_synthetic_account',
 repeat('e',64),repeat('a',64),'Foreign own body',encode(sha256(convert_to('Foreign own body','UTF8')),'hex'),gen_random_uuid(),pg_current_xact_id());

-- Deliberately seed a same-instance foreign history to exercise both the
-- user and brand predicates independently of differing instance timestamps.
INSERT INTO postona_ai.consents_v2(user_id,brand_id,provider,consent_generation,settings_version,
 social_account_id,credential_generation,service_started_at,terms_sha256,revoked_at,revoke_reason)
VALUES (:'other',:'other_brand','x',2,1,'foreign_synthetic_account',repeat('e',64),
 postona_ai.m4b_active_instance_v2(:'u',:'b'),repeat('a',64),now(),'settings_changed') RETURNING id AS cross_consent \gset
INSERT INTO postona_ai.generation_receipts_v2(user_id,brand_id,slot_at,generation_run_id,mode,saved_xid)
VALUES (:'other',:'other_brand',:'now_min'::timestamptz-interval '20 seconds',gen_random_uuid(),'mock',pg_current_xact_id()) RETURNING id AS cross_receipt \gset
INSERT INTO postona_ai.runs_v2(id,user_id,brand_id,receipt_id,provider,consent_id,consent_generation,settings_version,
 social_account_id,credential_generation,intent_sha256,body,body_sha256,reservation_id,saved_xid)
VALUES (gen_random_uuid(),:'other',:'other_brand',:'cross_receipt','x',:'cross_consent',2,1,'foreign_synthetic_account',
 repeat('e',64),repeat('a',64),'Foreign cross body',encode(sha256(convert_to('Foreign cross body','UTF8')),'hex'),gen_random_uuid(),pg_current_xact_id());
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq((postona_ai.generation_context_v2(:'other_claim')->'x' ? 'Foreign own body')::text,'true','other owner receives own body');
SELECT pg_temp.eq((NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(postona_ai.generation_context_v2(:'other_claim')->'x') b WHERE b LIKE 'Synthetic%'))::text,'true','other owner never sees first history');
SELECT pg_temp.eq(postona_ai.generation_context_v2(:'spoof_claim')::text,NULL,'mismatched owner/brand claim rejected');
SELECT pg_temp.eq(postona_ai.generation_context_v2(gen_random_uuid())::text,NULL,'unknown claim');
SELECT pg_temp.eq(postona_ai.generation_context_v2(NULL)::text,NULL,'null claim');
SELECT postona_ai.generation_context_v2(:'claim') AS ctx \gset
SELECT pg_temp.eq((:'ctx'::jsonb->'x')::text,
 (SELECT jsonb_agg(body ORDER BY n)::text FROM (SELECT 0 n,'Synthetic X' body UNION ALL SELECT i,'Synthetic X history '||i FROM generate_series(1,9) i) s),
 'newest 10 in descending order');
SELECT pg_temp.eq((:'ctx'::jsonb->'threads')::text,'["Synthetic Threads","Synthetic Threads newer","Synthetic Threads edge"]'::jsonb::text,'14 day cutoff, exclude future');
SELECT pg_temp.eq((SELECT array_agg(k ORDER BY k)::text FROM jsonb_object_keys(:'ctx'::jsonb) k),'{threads,x}','only provider keys, body strings');
RESET ROLE;

SAVEPOINT expired;
UPDATE postona_ai.generation_claims_v2 SET claimed_at=now()-interval '11 minutes',
 lease_expires_at=now()-interval '1 minute' WHERE id=:'claim';
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_context_v2(:'claim')::text,NULL,'expired claim');
RESET ROLE;
ROLLBACK TO expired; RELEASE expired;

SAVEPOINT saved;
UPDATE postona_ai.generation_claims_v2 SET state='saved',finished_at=now(),
 receipt_id=(SELECT receipt_id FROM postona_ai.runs_v2 WHERE id=:'xr_run') WHERE id=:'claim';
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_context_v2(:'claim')::text,NULL,'saved claim');
RESET ROLE;
ROLLBACK TO saved; RELEASE saved;
SAVEPOINT failed;
UPDATE postona_ai.generation_claims_v2 SET state='failed',finished_at=now() WHERE id=:'claim';
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_context_v2(:'claim')::text,NULL,'failed claim');
RESET ROLE;
ROLLBACK TO failed; RELEASE failed;
SAVEPOINT skipped;
UPDATE postona_ai.generation_claims_v2 SET state='skipped',finished_at=now() WHERE id=:'claim';
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_context_v2(:'claim')::text,NULL,'skipped claim');
RESET ROLE;
ROLLBACK TO skipped; RELEASE skipped;
SAVEPOINT partial_claim;
UPDATE postona_ai.generation_claims_v2 SET items='[{"provider":"threads","skip":"STOPPED"},{"provider":"x"}]' WHERE id=:'claim';
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq((SELECT array_agg(k)::text FROM jsonb_object_keys(postona_ai.generation_context_v2(:'claim')) k),'{x}','skipped provider absent');
RESET ROLE;
ROLLBACK TO partial_claim; RELEASE partial_claim;
SAVEPOINT malformed_claim;
UPDATE postona_ai.generation_claims_v2 SET items='[{"provider":"x"},{"provider":"x"}]' WHERE id=:'claim';
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_context_v2(:'claim')::text,NULL,'duplicate claim providers rejected');
RESET ROLE;
ROLLBACK TO malformed_claim; RELEASE malformed_claim;
SAVEPOINT inactive;
UPDATE public.service_entitlements SET status='suspended' WHERE user_id=:'u' AND service_key='x_autopost';
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generation_context_v2(:'claim')::text,NULL,'inactive service claim rejected');
RESET ROLE;
ROLLBACK TO inactive; RELEASE inactive;
ROLLBACK;
