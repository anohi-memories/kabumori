-- Partial functional proof in W-IR12. No networking or secret output.
BEGIN;
CREATE FUNCTION pg_temp.assert_code(p_result jsonb,p_code text,p_label text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF p_result->>'code' IS DISTINCT FROM p_code THEN
    RAISE EXCEPTION 'FAIL %: expected %, got %',p_label,p_code,p_result->>'code';
  END IF;
END;
$$;
SELECT public.fixture_user_with_workspace('00000000-0000-4000-8000-00000000f201','m2a-settings');
SELECT public.fixture_login('00000000-0000-4000-8000-00000000f201');
INSERT INTO auth.sessions(id,user_id) VALUES ('00000000-0000-4000-8000-00000000f211','00000000-0000-4000-8000-00000000f201');
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','00000000-0000-4000-8000-00000000f201','role','authenticated','session_id','00000000-0000-4000-8000-00000000f211','is_anonymous',false)::text,true);
SELECT 'u_'||substr(md5('00000000-0000-4000-8000-00000000f201'),1,24) AS brand \gset
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_code(jsonb_build_object('code',public.start_x_autopost_service()->>'status'),'active','enrolment');
SELECT pg_temp.assert_code(postona_ai.stop_v2('other_brand','all',true),'NOT_OWNER','foreign stop');
SELECT pg_temp.assert_code(postona_ai.stop_v2(:'brand','invalid',true),'INVALID_ARGUMENT','invalid scope');
SELECT pg_temp.assert_code(postona_ai.update_settings_v2(:'brand','x','{"theme":"initial","tone":"plain"}',0),'ok','initialize settings');
SELECT pg_temp.assert_code(postona_ai.update_settings_v2(:'brand','x','{"theme":"wrong version"}',0),'SETTINGS_VERSION_MISMATCH','stale settings');
SELECT pg_temp.assert_code(postona_ai.update_settings_v2(:'brand','x','{"display_settings":{"density":"compact"}}',1),'ok','display settings');
SELECT pg_temp.assert_code(postona_ai.set_enabled_v2(:'brand','x',true),'ok','enable without consent');
SELECT pg_temp.assert_code(postona_ai.update_settings_v2(:'brand','x','{"theme":"updated"}',1),'ok','important settings');
SELECT pg_temp.assert_code(postona_ai.set_enabled_v2(:'brand','x',false),'ok','off');
SELECT pg_temp.assert_code(postona_ai.stop_v2(:'brand','x',true),'ok','stop');
SELECT pg_temp.assert_code(postona_ai.stop_v2(:'brand','x',false),'ok','resume');
RESET ROLE;
ROLLBACK;
SELECT 'M2_PARTIAL_STOP_SETTINGS_PASS';
