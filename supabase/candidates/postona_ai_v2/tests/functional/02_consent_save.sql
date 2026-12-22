-- W-IR12: test real v2 consent and atomic save, using only synthetic rows.
BEGIN;
CREATE FUNCTION pg_temp.assert_code(p_result jsonb,p_code text,p_label text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF p_result->>'code' IS DISTINCT FROM p_code THEN
    RAISE EXCEPTION 'FAIL %: expected %, got %',p_label,p_code,p_result->>'code';
  END IF;
END;
$$;
SELECT public.fixture_user_with_workspace('00000000-0000-4000-8000-00000000f202','m2-save');
SELECT public.fixture_login('00000000-0000-4000-8000-00000000f202');
INSERT INTO auth.sessions(id,user_id) VALUES ('00000000-0000-4000-8000-00000000f212','00000000-0000-4000-8000-00000000f202');
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','00000000-0000-4000-8000-00000000f202','role','authenticated','session_id','00000000-0000-4000-8000-00000000f212','is_anonymous',false)::text,true);
SELECT 'u_'||substr(md5('00000000-0000-4000-8000-00000000f202'),1,24) AS brand \gset
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_code(jsonb_build_object('code',public.start_x_autopost_service()->>'status'),'active','enrolment');
RESET ROLE;
UPDATE public.social_accounts SET connection_status='identity_verified',verified_at=now(),last_connection_error_code=NULL,publish_enabled=true WHERE brand_id=:'brand';
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_code(postona_ai.update_settings_with_consent_v2(:'brand','x','{"theme":"initial","tone":"plain"}',0,repeat('a',64)),'ok','atomic settings consent');
SELECT pg_temp.assert_code(postona_ai.set_enabled_v2(:'brand','x',true),'ok','enable');
SELECT pg_temp.assert_code(postona_ai.stop_v2(:'brand','x',true),'ok','stop');
SELECT pg_temp.assert_code(postona_ai.grant_consent_v2(:'brand','x',1,repeat('a',64)),'STOPPED','consent when stopped');
SELECT pg_temp.assert_code(postona_ai.stop_v2(:'brand','x',false),'ok','resume');
SELECT pg_temp.assert_code(postona_ai.update_settings_with_consent_v2(:'brand','x','{"theme":"wrong"}',1,'bad'),'INVALID_ARGUMENT','atomic refusal');
SELECT pg_temp.assert_code(postona_ai.grant_consent_v2(:'brand','x',1,repeat('a',64)),'ok','version remained one');
SELECT pg_temp.assert_code(postona_ai.set_enabled_v2(:'brand','x',false),'ok','off');
SELECT pg_temp.assert_code(postona_ai.set_enabled_v2(:'brand','x',true),'ok','on');
SELECT pg_temp.assert_code(postona_ai.grant_consent_v2(:'brand','x',1,repeat('a',64)),'ok','fresh consent');
RESET ROLE;
ROLLBACK;
SELECT 'M2_CONSENT_PASS';
