-- Local W-IR12, switch only for superuser-owned synthetic plan fixture.
-- All connections remain on the harness-provided Unix socket.
\connect - postgres
BEGIN;
CREATE FUNCTION pg_temp.assert_code(p_result jsonb,p_code text,p_label text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF p_result->>'code' IS DISTINCT FROM p_code THEN
    RAISE EXCEPTION 'FAIL %: expected %, got %',p_label,p_code,p_result->>'code';
  END IF;
END;
$$;
SET LOCAL ROLE kb_postona_rb41_owner;
SELECT public.fixture_user_with_workspace('00000000-0000-4000-8000-00000000f203','m2-save-atomic');
SELECT public.fixture_login('00000000-0000-4000-8000-00000000f203');
INSERT INTO auth.sessions(id,user_id) VALUES ('00000000-0000-4000-8000-00000000f213','00000000-0000-4000-8000-00000000f203');
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','00000000-0000-4000-8000-00000000f203','role','authenticated','session_id','00000000-0000-4000-8000-00000000f213','is_anonymous',false)::text,true);
SELECT 'u_'||substr(md5('00000000-0000-4000-8000-00000000f203'),1,24) AS brand \gset
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_code(jsonb_build_object('code',public.start_x_autopost_service()->>'status'),'active','enrolment');
RESET ROLE;
SET LOCAL ROLE kb_postona_rb41_owner;
UPDATE public.social_accounts SET connection_status='identity_verified',verified_at=now(),last_connection_error_code=NULL,publish_enabled=true WHERE brand_id=:'brand';
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_code(postona_ai.update_settings_with_consent_v2(:'brand','x','{"theme":"initial","tone":"plain"}',0,repeat('a',64)),'ok','atomic settings consent');
SELECT pg_temp.assert_code(postona_ai.set_enabled_v2(:'brand','x',true),'ok','enable');
RESET ROLE;
INSERT INTO postona_ai.plans_v2(user_id,x_allowed,threads_allowed,daily_generation_quota)
VALUES ('00000000-0000-4000-8000-00000000f203',true,true,5);
SELECT date_trunc('minute',clock_timestamp()) AS slot,
 jsonb_build_array(jsonb_build_object('provider','x','runId','00000000-0000-4000-8000-00000000f223','reservationId','00000000-0000-4000-8000-00000000f233','body','synthetic greeting','intentSha256',repeat('b',64))) AS items \gset
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.assert_code(postona_ai.generate_save_v2('00000000-0000-4000-8000-00000000f203',:'brand',:'slot',:'items'),'ok','save');
SELECT pg_temp.assert_code(postona_ai.generate_save_v2('00000000-0000-4000-8000-00000000f203',:'brand',:'slot',:'items'),'SLOT_ALREADY_SAVED','duplicate slot');
SELECT pg_temp.assert_code(postona_ai.generate_save_retry_v2('00000000-0000-4000-8000-00000000f203',:'brand',:'slot',:'items',pg_current_xact_id()),'RETRY_NOT_ABORTED','in-progress retry');
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM postona_ai.generation_receipts_v2 WHERE user_id='00000000-0000-4000-8000-00000000f203')<>1
 OR NOT EXISTS(SELECT 1 FROM postona_x_resv.reservations WHERE id='00000000-0000-4000-8000-00000000f233'
 AND ai_run_id='00000000-0000-4000-8000-00000000f223' AND origin='ai_generated' AND body IS NULL AND status='planned')
 THEN RAISE EXCEPTION 'FAIL save binding'; END IF;
END $$;
ROLLBACK;
SELECT 'M2_SAVE_ATOMIC_PASS';
