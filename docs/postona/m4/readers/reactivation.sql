-- Staged old consent captures only synthetic fixture rows.
CREATE TEMP TABLE previous_x_consent AS SELECT * FROM postona_ai.consents_v2 WHERE user_id=:'u' AND provider='x';
SELECT service_started_at AS previous_instance FROM previous_x_consent \gset
INSERT INTO postona_ai.generation_claims_v2(user_id,brand_id,slot_at,state,items,reason_code,claimed_at,lease_expires_at,finished_at)
 VALUES(:'u',:'b',date_trunc('minute',clock_timestamp())+interval '1 minute','skipped',
 '[{"provider":"x","skip":"PLAN_X_DAILY_LIMIT"}]','NO_ELIGIBLE_PROVIDER',now(),now()+interval '10 minutes',now());
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(jsonb_array_length(postona_ai.ai_posts_v2(:'b',now()-interval '1 day',now()+interval '1 day')->'posts')::text,
 '3','history contains previous service runs and skip');
RESET ROLE; SET LOCAL ROLE service_role;
SELECT (public.begin_service_deletion(:'u','x_autopost')->>'operation_id') AS service_op \gset
SELECT (public.claim_service_deletion(:'u','x_autopost',:'service_op')->>'lease') AS service_lease \gset
RESET ROLE; SET LOCAL ROLE authenticated;
SELECT pg_temp.eq((postona_ai.ai_posts_v2(:'b',now()-interval '1 day',now()+interval '1 day')->'posts')::text,'[]','deleting service no history');
SELECT pg_temp.eq(postona_ai.ai_overview_v2(:'b')->'providers'->0->>'state','unavailable','deleting service unavailable');
RESET ROLE; SET LOCAL ROLE kb_postona_rb41_owner;
SELECT pg_temp.eq(public.cleanup_threads_provider_footprint(:'u')->>'code','LOCAL_REMOVED','Threads actual provider cleanup');
RESET ROLE; SET LOCAL ROLE service_role;
SELECT public.acknowledge_owned_remote_unverified(:'u','x_autopost',:'service_op',:'service_lease',ARRAY['threads']);
SELECT public.record_owned_service_deletion_provider_result(:'u','x_autopost',:'service_op',:'service_lease','threads','local_removed_remote_unverified');
SELECT public.social_mobile_account_deletion_acquire(:'u','social_only',false) AS acquire \gset
SELECT (:'acquire'::jsonb->>'lease') AS saga_lease \gset
SELECT public.social_mobile_account_deletion_stop_x(:'u',:'saga_lease') AS halted \gset
SELECT pg_temp.eq(:'halted'::jsonb->>'status','stopped','X actual stop');
RESET ROLE;
-- Synthetic revocation checkpoint only, no remote call.
SELECT jsonb_build_array(jsonb_build_object('id',:'x','access_sha256',public.social_mobile_account_deletion_fingerprint(:'xa'),
 'refresh_sha256',public.social_mobile_account_deletion_fingerprint(:'xr'))) AS synthetic_revoked \gset
SET LOCAL ROLE service_role;
SELECT public.social_mobile_account_deletion_mark_x_revoked(:'u',:'saga_lease',:'synthetic_revoked');
SELECT public.social_mobile_account_deletion_stop_x(:'u',:'saga_lease');
SELECT pg_temp.eq(public.social_mobile_account_deletion_purge(:'u',:'saga_lease')->>'status','purged','X actual local purge');
SELECT public.social_mobile_account_deletion_finalize(:'u',:'saga_lease');
SELECT public.record_owned_service_deletion_provider_result(:'u','x_autopost',:'service_op',:'service_lease','x','done');
SELECT pg_temp.eq(public.postona_ai_service_end_erase(:'u')::text,'{"code":"ok","unknown":{"x":0,"threads":0}}'::jsonb::text,'M3a erase includes claims');
SELECT public.finish_owned_service_deletion(:'u','x_autopost',:'service_op',:'service_lease');
RESET ROLE;
SELECT pg_temp.eq(status,'ended','real service ended') FROM public.service_entitlements WHERE user_id=:'u' AND service_key='x_autopost';
SELECT pg_temp.eq(count(*)::text,'0','old claim rows erased') FROM postona_ai.generation_claims_v2 WHERE user_id=:'u';
SELECT pg_temp.eq(count(*)::text,'0','old run rows erased') FROM postona_ai.runs_v2 WHERE user_id=:'u';
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(coalesce(jsonb_array_length(postona_ai.ai_posts_v2(:'b',now()-interval '1 day',now()+interval '1 day')->'posts'),0)::text,'0','service ended no history');
RESET ROLE;
SELECT lifecycle_version AS ended_version FROM public.common_accounts WHERE user_id=:'u' \gset
COMMIT;

-- Real G5 reactivation and G4 synthetic connection in a separate transaction.
BEGIN;
SET LOCAL ROLE kb_postona_rb41_owner;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',:'u','role','authenticated','session_id',:'s','is_anonymous',false)::text,true),
 set_config('request.jwt.claim.sub',:'u',true),set_config('request.jwt.claim.role','authenticated',true),
 set_config('request.jwt.claim.session_id',:'s',true),set_config('request.jwt.claim.is_anonymous','false',true);
RESET ROLE; SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(public.reactivate_x_autopost_service(:ended_version)->>'status','active','G5 real reactivation');
SELECT social_account_id AS restarted_x FROM public.begin_social_mobile_x_oauth_connection(repeat('b',64),'https://example.invalid/callback',now()+interval '10 minutes') \gset
SELECT oauth_state_id AS restarted_state FROM public.consume_social_mobile_x_oauth_state(repeat('b',64)) \gset
SELECT public.complete_social_mobile_x_oauth_connection(:'restarted_state','81999','synthetic_new_x','synthetic-new-access-0001','synthetic-new-refresh-0001');
RESET ROLE;
SELECT pg_temp.eq((postona_ai.service_instance_v2(:'u')>:'previous_instance'::timestamptz)::text,'true','different actual service instance');
SELECT pg_temp.eq((:'restarted_x'=:'x')::text,'true','same social account id recreated');
SELECT pg_temp.eq(connection_epoch::text,'2','same connection epoch recreated') FROM postona_g4_x_oauth.connections WHERE social_account_id=:'restarted_x';
SELECT pg_temp.eq((platform_user_id='81999')::text,'true','different X identity') FROM public.social_accounts WHERE id=:'restarted_x';
-- Model the user's publish-enable choice in the synthetic fixture.
UPDATE public.social_accounts SET publish_enabled=true WHERE id=:'restarted_x';
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(postona_ai.ai_overview_v2(:'b')->'providers'->0->>'state','not_set_up','after erase no settings (higher state priority)');
SELECT pg_temp.eq(jsonb_array_length(postona_ai.ai_posts_v2(:'b',now()-interval '1 day',now()+interval '1 day')->'posts')::text,'0','new service starts with empty history');
SELECT pg_temp.eq(postona_ai.update_settings_v2(:'b','x','{"theme":"new","tone":"plain","frequency":{"perDay":1},"posting_window":{"start":"09:00","end":"21:00"}}',0)->>'code','ok','configure new service');
SELECT pg_temp.eq(postona_ai.set_enabled_v2(:'b','x',true)->>'code','ok','enable new setup without consent');
SELECT pg_temp.eq(postona_ai.ai_overview_v2(:'b')->'providers'->0->>'state','needs_consent','new setup requires new consent');
RESET ROLE;
-- Fault injection: previous consent copied with its unchanged old timestamp.
INSERT INTO postona_ai.consents_v2 SELECT * FROM previous_x_consent;
SELECT pg_temp.eq((credential_generation=postona_x_resv.x_credential_generation(:'restarted_x'))::text,'true','old credential generation ABA') FROM previous_x_consent;
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(postona_ai.ai_overview_v2(:'b')->'providers'->0->>'state','needs_consent','old service consent cannot revive');
SELECT pg_temp.eq(postona_ai.grant_consent_v2(:'b','x',1,repeat('c',64))->>'code','ok','fresh instance consent');
SELECT pg_temp.eq(postona_ai.ai_overview_v2(:'b')->'providers'->0->>'state','running','fresh instance now running');
SELECT pg_temp.eq(jsonb_array_length(postona_ai.ai_posts_v2(:'b',now()-interval '1 day',now()+interval '1 day')->'posts')::text,'0','no prior service posts reappear');
RESET ROLE;
ROLLBACK;
