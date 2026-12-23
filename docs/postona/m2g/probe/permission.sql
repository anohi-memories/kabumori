-- Read back current roles; demonstrate actual permission denial on a planned, eligible AI row.
\pset tuples_only on
SELECT 'planned_due='||count(*) FROM postona_x_resv.reservations WHERE id='00000000-0000-4000-8000-000000000084' AND ai_run_id IS NOT NULL AND status='planned';
SELECT 'controls_active='||count(*) FROM postona_ai.controls_v2 WHERE user_id='00000000-0000-4000-8000-000000000081' AND scope IN ('all','x') AND NOT stopped;
SELECT 'world_owner_controls_select='||has_table_privilege('kb_postona_rb41_owner','postona_ai.controls_v2','SELECT');
SELECT 'world_owner_stop_owner_member='||pg_has_role('kb_postona_rb41_owner','postona_ai_stop_owner','MEMBER');
SELECT 'stop_role_membership_options='||coalesce(string_agg(m.inherit_option::text||':'||m.set_option::text||':'||m.admin_option::text,','),'none') FROM pg_auth_members m WHERE m.roleid='postona_ai_stop_owner'::regrole AND m.member='kb_postona_rb41_owner'::regrole;
SELECT 'world_owner_stop_lock_execute='||has_function_privilege('kb_postona_rb41_owner','postona_ai.stop_lock_v2(uuid,text,text)','EXECUTE');
SELECT 'runner_begin='||has_function_privilege('postona_x_refresh_runner','postona_ai.probe_x_refresh_begin_v2(text,uuid)','EXECUTE');
SELECT 'worker_begin='||has_function_privilege('postona_resv_worker','postona_ai.probe_x_refresh_begin_v2(text,uuid)','EXECUTE');
SELECT 'gate='||postona_ai.x_access_gate_v2((SELECT id FROM public.social_accounts WHERE platform='x' AND platform_user_id='81001'));
SELECT 'precheck='||public.postona_x_refresh_precheck_v1((SELECT id FROM public.social_accounts WHERE platform='x' AND platform_user_id='81001'));
SELECT 'authority='||coalesce(public.x_account_refresh_authority((SELECT id FROM public.social_accounts WHERE platform='x' AND platform_user_id='81001')),'allow');
SELECT id AS x FROM public.social_accounts WHERE platform='x' AND platform_user_id='81001' \gset
BEGIN;
SET LOCAL ROLE kb_postona_rb41_owner;
UPDATE public.x_account_refresh_state_v2 SET access_expires_at=clock_timestamp()+interval '120 seconds' WHERE social_account_id=:'x';
SELECT 'gate_expiry='||postona_ai.x_access_gate_v2(:'x');
UPDATE public.x_account_refresh_state_v2 SET status='uncertain' WHERE social_account_id=:'x';
SELECT 'gate_uncertain='||postona_ai.x_access_gate_v2(:'x');
ROLLBACK;
SET ROLE postona_x_refresh_runner;
\set ON_ERROR_STOP off
SELECT postona_ai.probe_x_refresh_begin_v2(:'x','00000000-0000-4000-8000-000000000085');
\echo begin_SQLSTATE=:SQLSTATE
\set ON_ERROR_STOP on
RESET ROLE;
SELECT 'state='||status||':generation='||generation::text||':lease_null='||(lease_token IS NULL)::text FROM public.x_account_refresh_state_v2 WHERE social_account_id=:'x';
