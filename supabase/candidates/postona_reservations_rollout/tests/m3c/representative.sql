-- M3c local-only probe. Prepend the M2g implementation-v2.7/functional.sql setup prefix
-- ending immediately before "-- In this proof, all fixture rows roll back at the end."
-- Run against the synthetic full-world fixture with 018, 007 and v2 installed, as postgres.
-- This file closes the fixture transaction with ROLLBACK; no external provider calls.
-- Executed after the unchanged M2g setup prefix inside the same transaction.
-- All user/credential values are synthetic. No simulated provider call is made.
UPDATE public.x_account_refresh_state_v2 SET access_expires_at=now()+interval '2 hours' WHERE social_account_id=:'x';

SET LOCAL ROLE postona_resv_api;
SELECT reservation_id AS cancel_id,revision AS cancel_rev FROM postona_x_resv.create_batch(:'x',gen_random_uuid(),1,'manual_exact',NULL,
  jsonb_build_array(jsonb_build_object('draft_id','manual:cancel','scheduled_at',clock_timestamp()+interval '3 hours','body','synthetic cancel',
  'consent',jsonb_build_object('confirmed',true,'content_sha256',encode(sha256(convert_to('synthetic cancel','UTF8')),'hex'))))) \gset
SELECT pg_temp.eq((SELECT status FROM postona_x_resv.cancel(:'cancel_id',:'cancel_rev')),'cancelled','owner cancels real scheduled reservation');
SELECT pg_temp.eq((SELECT status FROM postona_x_resv.get_reservation(:'cancel_id')),'cancelled','017 owner get sees cancelled state');
SELECT pg_temp.eq((SELECT count(*)::text FROM postona_x_resv.list_reservations(:'x') WHERE reservation_id=:'cancel_id'),'1','017 owner list sees same reservation');
RESET ROLE;
SELECT pg_temp.eq((SELECT count(*)::text FROM postona_ai.x_daily_quota_v2 WHERE user_id=:'u' AND released_at IS NULL),'0','cancelled reservation no quota');

-- Reserve and claim a real scheduled row, with only fixture-clock advancement.
SET LOCAL ROLE postona_resv_api;
SELECT reservation_id AS scheduled_id FROM postona_x_resv.create_batch(:'x',gen_random_uuid(),1,'manual_exact',NULL,
  jsonb_build_array(jsonb_build_object('draft_id','manual:scheduled','scheduled_at',clock_timestamp()+interval '3 hours','body','synthetic scheduled',
  'consent',jsonb_build_object('confirmed',true,'content_sha256',encode(sha256(convert_to('synthetic scheduled','UTF8')),'hex'))))) \gset
RESET ROLE;
UPDATE postona_x_resv.reservations SET scheduled_at=now()-interval '1 minute',consent_scheduled_at=now()-interval '1 minute',expires_at=now()+interval '1 hour' WHERE id=:'scheduled_id';
SET LOCAL ROLE postona_resv_worker;
SELECT lease_token AS scheduled_lease FROM postona_x_resv.claim_due('m3-survey',120,10) WHERE reservation_id=:'scheduled_id' \gset
SELECT pg_temp.eq((SELECT verdict FROM postona_x_resv.pre_publish_check_bound(:'scheduled_id',:'scheduled_lease')),'OK','015 bound preflight uses v2 quota gate');
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT pg_temp.eq((SELECT code||':'||(access_token='synthetic-x-access-0001') FROM public.postona_x_send_credential_for_claim_v1(:'scheduled_id',:'scheduled_lease',:'x',NULL)),'VERIFIED:true','G4 credential for scheduled manual');
RESET ROLE;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.eq(postona_x_resv.finish(:'scheduled_id',:'scheduled_lease','published','8100101',NULL),'published','record synthetic outcome');
RESET ROLE;

-- Use a real AI start path, with the genuine M2f reader.
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.eq(postona_ai.start_v2('00000000-0000-4000-8000-000000000083','00000000-0000-4000-8000-0000000000b1')->>'code','ok','AI start');
SELECT pg_temp.eq((SELECT code||':'||(access_token='synthetic-x-access-0001') FROM postona_ai.x_credential_for_ai_start_v2('00000000-0000-4000-8000-000000000084','00000000-0000-4000-8000-0000000000b1')),'ok:true','AI credential once');
SELECT pg_temp.eq((SELECT code||':'||(access_token IS NULL) FROM postona_ai.x_credential_for_ai_start_v2('00000000-0000-4000-8000-000000000084','00000000-0000-4000-8000-0000000000b1')),'CREDENTIAL_ALREADY_ISSUED:true','AI credential retry refused');
SELECT pg_temp.eq(postona_ai.complete_v2('00000000-0000-4000-8000-000000000084','00000000-0000-4000-8000-0000000000b1','published','8100102',NULL)->>'code','ok','AI synthetic completion');
RESET ROLE;

SELECT pg_temp.eq((SELECT count(*)::text FROM postona_x_resv.reservation_events WHERE reservation_id='00000000-0000-4000-8000-000000000084'),'0','AI events zero');
-- Stop through the genuine user RPC and inspect the actual flag/gate.
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(postona_ai.stop_v2(:'b','x',true)->>'code','ok','AI user STOP');
RESET ROLE;
SELECT pg_temp.eq(postona_ai.ai_not_stopped_v2(:'u',:'b','x')::text,'false','AI STOP scope enforced');
-- STOP leaves manual publishing available. Three more actual instant
-- preflights exhaust the shared quota (one scheduled + one AI + three instant).
SET LOCAL ROLE postona_resv_api;
CREATE FUNCTION pg_temp.one_instant(p_account text,p_i int) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v record; v_body text := 'synthetic instant '||p_i;
BEGIN
  SELECT * INTO v FROM postona_x_resv.post_now_begin(p_account,gen_random_uuid(),v_body,encode(sha256(convert_to(v_body,'UTF8')),'hex'));
  PERFORM pg_temp.eq(v.state,'claimed','instant claimed '||p_i);
  PERFORM pg_temp.eq((SELECT verdict FROM postona_x_resv.post_now_preflight(v.reservation_id,v.lease_token)),'OK','instant preflight '||p_i);
  PERFORM pg_temp.eq(postona_x_resv.post_now_record(v.reservation_id,v.lease_token,'published',('810011'||p_i),NULL,'simulated'),'published','instant simulated completion '||p_i);
END $$;
SELECT pg_temp.one_instant(:'x',i) FROM generate_series(1,3) i;
RESET ROLE;
SELECT pg_temp.eq((SELECT count(*)::text FROM postona_ai.x_daily_quota_v2 WHERE user_id=:'u' AND released_at IS NULL),'5','shared daily quota exactly five');
SET LOCAL ROLE postona_resv_api;
CREATE FUNCTION pg_temp.sixth(p_account text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM postona_x_resv.post_now_begin(p_account,gen_random_uuid(),'synthetic sixth',encode(sha256(convert_to('synthetic sixth','UTF8')),'hex'));
  RETURN 'unexpected_success';
EXCEPTION WHEN SQLSTATE 'P0001' THEN RETURN SQLERRM;
END $$;
SELECT pg_temp.eq(pg_temp.sixth(:'x'),'POSTONA_RESV_X_DAILY_LIMIT','sixth instant denied');
RESET ROLE;
SELECT pg_temp.eq((SELECT count(*)::text FROM postona_ai.x_daily_quota_v2 WHERE user_id=:'u' AND released_at IS NULL),'5','sixth does not increase quota');
ROLLBACK;
