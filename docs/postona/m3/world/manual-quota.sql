-- Independent actual manual sends (simulated outcome only) under user AI STOP.
UPDATE public.x_account_refresh_state_v2 SET access_expires_at=now()+interval '2 hours' WHERE social_account_id=:'x';
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(postona_ai.stop_v2(:'b','x',true)->>'code','ok','AI user STOP');
RESET ROLE;
SELECT pg_temp.eq(postona_ai.ai_not_stopped_v2(:'u',:'b','x')::text,'false','AI STOP scope enforced');
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.eq(postona_ai.start_v2('00000000-0000-4000-8000-000000000083',gen_random_uuid())->>'code','STOPPED','AI start refuses stopped user');
RESET ROLE;
SET LOCAL ROLE postona_resv_api;
CREATE FUNCTION pg_temp.one_instant(p_account text,p_i int) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v record; v_body text := 'synthetic instant '||p_i;
BEGIN
  SELECT * INTO v FROM postona_x_resv.post_now_begin(p_account,gen_random_uuid(),v_body,encode(sha256(convert_to(v_body,'UTF8')),'hex'));
  PERFORM pg_temp.eq(v.state,'claimed','instant claimed '||p_i);
  PERFORM pg_temp.eq((SELECT verdict FROM postona_x_resv.post_now_preflight(v.reservation_id,v.lease_token)),'OK','instant preflight '||p_i);
  PERFORM pg_temp.eq(postona_x_resv.post_now_record(v.reservation_id,v.lease_token,'published',('810011'||p_i),NULL,'simulated'),'published','instant simulated completion '||p_i);
END $$;
SELECT pg_temp.one_instant(:'x',i) FROM generate_series(1,5) i;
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
