\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.eq(a text,b text,l text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF a IS DISTINCT FROM b THEN RAISE EXCEPTION 'FAIL %',l; END IF; RAISE NOTICE 'PASS %',l; END $$;
GRANT EXECUTE ON FUNCTION pg_temp.eq(text,text,text) TO PUBLIC;
SET LOCAL ROLE kb_postona_rb41_owner;
\set u 00000000-0000-4000-8000-000000000081
\set s 00000000-0000-4000-8000-000000000082
SELECT public.fixture_login(:'u');
INSERT INTO auth.sessions(id,user_id) VALUES(:'s',:'u');
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',:'u','role','authenticated','session_id',:'s','is_anonymous',false)::text,true),
 set_config('request.jwt.claim.sub',:'u',true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.session_id',:'s',true),set_config('request.jwt.claim.is_anonymous','false',true);
SELECT public.start_kabumori_service(); SELECT public.start_x_autopost_service(); SELECT private.social_mobile_ensure_personal_workspace(:'u');
SELECT 'u_'||substr(md5(:'u'),1,24) AS b, lifecycle_version AS lc FROM public.common_accounts WHERE user_id=:'u' \gset
SELECT coalesce((SELECT id FROM public.social_accounts WHERE brand_id=:'b' AND platform='x'),'sa_'||substr(md5(:'b'||':x'),1,24)) AS x, 'sa_survey_threads' AS t, gen_random_uuid() AS xa, gen_random_uuid() AS xr, gen_random_uuid() AS ta \gset
INSERT INTO vault.secrets(id,name,secret) VALUES(:'xa',:'x'||'_access_token','synthetic-x-access-0001'),(:'xr',:'x'||'_refresh_token','synthetic-x-refresh-0001'),(:'ta',:'t'||'_access_token','synthetic-threads-0001');
INSERT INTO public.social_accounts(id,brand_id,platform,platform_user_id,connection_status,publish_enabled,verified_at,vault_access_token_secret_id,vault_refresh_token_secret_id)
 VALUES(:'x',:'b','x','81001','identity_verified',true,now(),:'xa',:'xr') ON CONFLICT(id) DO UPDATE SET platform_user_id='81001',connection_status='identity_verified',publish_enabled=true,verified_at=now(),vault_access_token_secret_id=:'xa',vault_refresh_token_secret_id=:'xr';
INSERT INTO public.social_account_oauth_states(social_account_id,brand_id,state_hash,initiated_by_user_id,consumed_at) VALUES(:'x',:'b',md5('a')||md5('b'),:'u',now()) RETURNING id AS st \gset
INSERT INTO postona_g4_x_oauth.connections(social_account_id,connection_epoch) VALUES(:'x',2);
INSERT INTO postona_g4_x_oauth.state_bindings(oauth_state_id,initiated_by,brand_id,social_account_id,owner_epoch,connection_epoch) VALUES(:'st',:'u',:'b',:'x',:lc,1);
INSERT INTO public.social_accounts(id,brand_id,platform,platform_user_id,connection_status,publish_enabled,verified_at,vault_access_token_secret_id) VALUES(:'t',:'b','threads','81002','identity_verified',false,now(),:'ta');
INSERT INTO postona_threads_binding.bindings(social_account_id,brand_id,threads_user_id,bound_by,oauth_state_id,connect_proof,lifecycle_version) VALUES(:'t',:'b','81002',:'u',gen_random_uuid(),gen_random_uuid(),:lc);
INSERT INTO public.threads_account_credential_custody(social_account_id,vault_secret_id,expires_at,recorded_by) VALUES(:'t',:'ta',now()+interval '1 day',:'u');
INSERT INTO public.x_account_refresh_state_v2(social_account_id,generation,access_expires_at,last_refreshed_at) VALUES(:'x',7,now()+interval '10 minutes',now()) ON CONFLICT(social_account_id) DO UPDATE SET generation=7,access_expires_at=excluded.access_expires_at,last_refreshed_at=excluded.last_refreshed_at;
INSERT INTO public.x_account_refresh_rollout(social_account_id,mode,reason_code) VALUES(:'x','enabled','FIXTURE_LOCAL');
RESET ROLE; SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(postona_ai.update_settings_with_consent_v2(:'b','x','{"theme":"i"}',0,repeat('a',64))->>'code','ok','X consent');
SELECT pg_temp.eq(postona_ai.update_settings_with_consent_v2(:'b','threads','{"theme":"i"}',0,repeat('a',64))->>'code','ok','Threads consent (publish_enabled=false)');
SELECT pg_temp.eq(postona_ai.set_enabled_v2(:'b','x',true)->>'code','ok','X enable');
SELECT pg_temp.eq(postona_ai.set_enabled_v2(:'b','threads',true)->>'code','ok','Threads enable');
RESET ROLE; INSERT INTO postona_ai.plans_v2 VALUES(:'u',true,true,20);
\pset tuples_only on
\pset format unaligned
SELECT pg_temp.eq(public.social_mobile_account_deletion_scope(:'u'),'social_only','fixture keeps the common login');
SET LOCAL ROLE postona_ai_daily_runner;
SELECT pg_temp.eq(postona_ai.generate_save_v2(:'u',:'b',date_trunc('minute',clock_timestamp()),
  jsonb_build_array(
    jsonb_build_object('provider','x','runId','00000000-0000-4000-8000-000000001001','reservationId','00000000-0000-4000-8000-000000001002','body','Synthetic X','intentSha256',repeat('a',64)),
    jsonb_build_object('provider','threads','runId','00000000-0000-4000-8000-000000001003','reservationId','00000000-0000-4000-8000-000000001004','body','Synthetic Threads','intentSha256',repeat('a',64))))->>'code','ok','dual provider save');
RESET ROLE;
\set xr_run 00000000-0000-4000-8000-000000001001
\set xr_res 00000000-0000-4000-8000-000000001002
\set th_run 00000000-0000-4000-8000-000000001003
\set th_res 00000000-0000-4000-8000-000000001004
\set x_attempt 00000000-0000-4000-8000-000000001005
\set t_attempt 00000000-0000-4000-8000-000000001006
\set op 00000000-0000-4000-8000-000000001007
CREATE FUNCTION pg_temp.count_v2(p_user uuid) RETURNS TABLE(name text,rows bigint) LANGUAGE plpgsql AS $$
DECLARE v record;
BEGIN
  FOR v IN SELECT relname FROM pg_class WHERE relnamespace='postona_ai'::regnamespace AND relkind='r' AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=pg_class.oid AND attname='user_id' AND NOT attisdropped) ORDER BY relname LOOP
    name:=v.relname;
    EXECUTE format('SELECT count(*) FROM postona_ai.%I WHERE user_id=$1',v.relname) INTO rows USING p_user;
    RETURN NEXT;
  END LOOP;
END;
$$;
SELECT 'catalog:'||c.conrelid::regclass::text||' -> '||c.confrelid::regclass::text||'/'||c.confdeltype::text
  FROM pg_constraint c WHERE c.contype='f' AND
  (c.connamespace='postona_ai'::regnamespace
    OR c.conrelid IN ('postona_x_resv.reservations'::regclass,'postona_threads_resv.reservations'::regclass)) ORDER BY 1;
SELECT 'catalog_inbound_v2:'||count(*) FROM pg_constraint c WHERE c.contype='f'
 AND c.confrelid IN (SELECT oid FROM pg_class WHERE relnamespace IN ('postona_ai'::regnamespace,'postona_x_resv'::regnamespace,'postona_threads_resv'::regnamespace))
 AND c.connamespace NOT IN ('postona_ai'::regnamespace,'postona_x_resv'::regnamespace,'postona_threads_resv'::regnamespace);

-- Fingerprint only synthetic test rows. Compare every column, not only counts.
CREATE FUNCTION pg_temp.fingerprint(p_user uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE t record; v text; all_rows text:='';
BEGIN
  FOR t IN SELECT relname FROM pg_class WHERE relnamespace='postona_ai'::regnamespace AND relkind='r'
      AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=pg_class.oid AND attname='user_id' AND NOT attisdropped)
      ORDER BY relname LOOP
    EXECUTE format('SELECT coalesce(md5(string_agg(to_jsonb(r)::text, '','' ORDER BY to_jsonb(r)::text)),'''') FROM postona_ai.%I r WHERE user_id=$1',t.relname)
      INTO v USING p_user;
    all_rows:=all_rows||t.relname||v;
  END LOOP;
  SELECT coalesce(md5(string_agg(to_jsonb(r)::text, ',' ORDER BY to_jsonb(r)::text)), '') INTO v
    FROM postona_x_resv.reservations r WHERE r.user_id=p_user;
  all_rows:=all_rows||'x_reservations'||v;
  SELECT coalesce(md5(string_agg(to_jsonb(r)::text, ',' ORDER BY to_jsonb(r)::text)), '') INTO v
    FROM postona_threads_resv.reservations r WHERE r.user_id=p_user;
  all_rows:=all_rows||'threads_reservations'||v;
  SELECT coalesce(md5(string_agg(to_jsonb(r)::text, ',' ORDER BY to_jsonb(r)::text)), '') INTO v
    FROM public.x_account_refresh_state_v2 r JOIN public.social_accounts a ON a.id=r.social_account_id
    WHERE a.brand_id=public.social_mobile_account_deletion_workspace(p_user);
  all_rows:=all_rows||'refresh_state'||v;
  SELECT coalesce(md5(string_agg(to_jsonb(e)::text, ',' ORDER BY to_jsonb(e)::text)), '') INTO v
    FROM postona_ai.unconfirmed_posts_v2 e WHERE e.subject_sha256=public.social_mobile_account_deletion_subject(p_user);
  RETURN md5(all_rows||'unconfirmed'||v);
END;
$$;
CREATE FUNCTION pg_temp.assert_erase(p_user uuid,p_expected text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_before text:=pg_temp.fingerprint(p_user); v_code text;
BEGIN
  SET LOCAL ROLE service_role;
  v_code:=public.postona_ai_service_end_erase(p_user)->>'code';
  RESET ROLE;
  PERFORM pg_temp.eq(v_code,p_expected,p_expected);
  PERFORM pg_temp.eq(pg_temp.fingerprint(p_user),v_before,p_expected||' leaves all user rows identical');
END;
$$;
SELECT pg_temp.assert_erase(:'u','DELETION_NOT_IN_PROGRESS');
SAVEPOINT inactive_enrollment;
UPDATE public.service_entitlements SET status='suspended' WHERE user_id=:'u' AND service_key='x_autopost';
SELECT pg_temp.fingerprint(:'u') AS inactive_before \gset
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(postona_ai.grant_consent_v2(:'b','x',1,repeat('a',64))->>'code','SERVICE_NOT_ACTIVE','inactive service cannot grant consent');
RESET ROLE;
SELECT pg_temp.eq(pg_temp.fingerprint(:'u'),:'inactive_before','no data change on inactive grant');
ROLLBACK TO inactive_enrollment; RELEASE inactive_enrollment;

SAVEPOINT claimed;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.eq(postona_ai.start_v2(:'th_run',:'t_attempt')->>'code','ok','claimed fixture');
SELECT pg_temp.eq(postona_ai.start_v2(:'xr_run',:'x_attempt')->>'code','ok','claimed X fixture');
RESET ROLE;
CREATE FUNCTION pg_temp.try_delete_claimed_x(p_id uuid) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM postona_x_resv.reservations WHERE id=p_id;
  RETURN 'unexpected success';
EXCEPTION WHEN lock_not_available THEN RETURN SQLSTATE||':'||SQLERRM;
END;
$$;
SELECT pg_temp.eq(pg_temp.try_delete_claimed_x(:'xr_res'),'55P03:POSTONA_POST_IN_FLIGHT','claimed AI X protected');
SELECT pg_temp.eq((SELECT count(*) FROM postona_x_resv.reservations WHERE id=:'xr_res' AND status='claimed')::text,'1','claimed X survives');
SET LOCAL ROLE service_role;
SELECT (public.begin_service_deletion(:'u','x_autopost')->>'operation_id') AS service_op \gset
SELECT (public.claim_service_deletion(:'u','x_autopost',:'service_op')->>'lease') AS service_lease \gset
RESET ROLE;
SELECT pg_temp.assert_erase(:'u','POSTONA_POST_IN_FLIGHT');
ROLLBACK TO claimed; RELEASE claimed;

SAVEPOINT remaining;
SET LOCAL ROLE service_role;
SELECT (public.begin_service_deletion(:'u','x_autopost')->>'operation_id') AS service_op \gset
SELECT (public.claim_service_deletion(:'u','x_autopost',:'service_op')->>'lease') AS service_lease \gset
RESET ROLE;
SELECT pg_temp.assert_erase(:'u','POSTONA_RESERVATIONS_REMAIN');
ROLLBACK TO remaining; RELEASE remaining;

SAVEPOINT refreshing;
UPDATE public.x_account_refresh_state_v2 SET access_expires_at=clock_timestamp()+interval '100 seconds' WHERE social_account_id=:'x';
SET LOCAL ROLE postona_resv_api;
SELECT pg_temp.eq(postona_ai.x_refresh_request_v2(:'x'),'requested','refresh request created');
RESET ROLE; SET LOCAL ROLE postona_x_refresh_runner;
SELECT code AS begin_code FROM postona_ai.x_refresh_begin_v2(:'x',:'op') \gset
SELECT pg_temp.eq(:'begin_code','ok','refresh operation started');
RESET ROLE;
-- Provider rows are removed in this synthetic fixture solely to reach the refresh check.
DELETE FROM postona_x_resv.reservations WHERE user_id=:'u';
DELETE FROM postona_threads_resv.reservations WHERE user_id=:'u';
SET LOCAL ROLE service_role;
SELECT (public.begin_service_deletion(:'u','x_autopost')->>'operation_id') AS service_op \gset
SELECT (public.claim_service_deletion(:'u','x_autopost',:'service_op')->>'lease') AS service_lease \gset
RESET ROLE;
SELECT pg_temp.assert_erase(:'u','CREDENTIAL_REFRESH_IN_PROGRESS');
SAVEPOINT orphan_refresh;
DELETE FROM public.x_account_refresh_state_v2 WHERE social_account_id=:'x';
SELECT pg_temp.assert_erase(:'u','CREDENTIAL_REFRESH_IN_PROGRESS');
UPDATE postona_ai.x_refresh_ops_v2 SET started_at=clock_timestamp()-interval '11 minutes' WHERE id=:'op';
SET LOCAL ROLE service_role;
SELECT pg_temp.eq(public.postona_ai_service_end_erase(:'u')->>'code','ok','expired orphan refresh erased');
RESET ROLE;
SELECT pg_temp.eq((SELECT coalesce(sum(rows),0) FROM pg_temp.count_v2(:'u'))::text,'0','orphan refresh data erased');
ROLLBACK TO orphan_refresh; RELEASE orphan_refresh;
UPDATE public.x_account_refresh_state_v2 SET leased_at=clock_timestamp()-interval '11 minutes' WHERE social_account_id=:'x';
UPDATE postona_ai.x_refresh_ops_v2 SET started_at=clock_timestamp()-interval '11 minutes' WHERE id=:'op';
SET LOCAL ROLE service_role;
SELECT pg_temp.eq(public.postona_ai_service_end_erase(:'u')->>'code','ok','expired refresh erased');
RESET ROLE;
SELECT pg_temp.eq(status,'uncertain','actual sweep resolved expired lease') FROM public.x_account_refresh_state_v2 WHERE social_account_id=:'x';
SELECT pg_temp.eq((SELECT coalesce(sum(rows),0) FROM pg_temp.count_v2(:'u'))::text,'0','expired refresh leaves no v2 rows');
ROLLBACK TO refreshing; RELEASE refreshing;

SAVEPOINT residual;
DELETE FROM postona_x_resv.reservations WHERE user_id=:'u';
DELETE FROM postona_threads_resv.reservations WHERE user_id=:'u';
SET LOCAL ROLE service_role;
SELECT (public.begin_service_deletion(:'u','x_autopost')->>'operation_id') AS service_op \gset
SELECT (public.claim_service_deletion(:'u','x_autopost',:'service_op')->>'lease') AS service_lease \gset
RESET ROLE;
CREATE FUNCTION pg_temp.prevent_delete() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RETURN NULL; END;$$;
CREATE TRIGGER synthetic_residual BEFORE DELETE ON postona_ai.plans_v2 FOR EACH ROW EXECUTE FUNCTION pg_temp.prevent_delete();
SELECT pg_temp.assert_erase(:'u','POSTONA_AI_DATA_REMAINS');
ROLLBACK TO residual; RELEASE residual;

SAVEPOINT lease_expires;
DELETE FROM postona_x_resv.reservations WHERE user_id=:'u';
DELETE FROM postona_threads_resv.reservations WHERE user_id=:'u';
SET LOCAL ROLE service_role;
SELECT (public.begin_service_deletion(:'u','x_autopost')->>'operation_id') AS service_op \gset
SELECT (public.claim_service_deletion(:'u','x_autopost',:'service_op')->>'lease') AS service_lease \gset
RESET ROLE;
CREATE FUNCTION pg_temp.slow_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM pg_sleep(1.2); RETURN OLD; END;
$$;
CREATE TRIGGER synthetic_slow_delete BEFORE DELETE ON postona_ai.plans_v2 FOR EACH ROW EXECUTE FUNCTION pg_temp.slow_delete();
UPDATE private.account_lifecycle_operations SET owner_lease_expires_at=clock_timestamp()+interval '1 second' WHERE id=:'service_op';
SELECT pg_temp.assert_erase(:'u','DELETION_NOT_IN_PROGRESS');
ROLLBACK TO lease_expires; RELEASE lease_expires;

SAVEPOINT optional_claims;
DELETE FROM postona_x_resv.reservations WHERE user_id=:'u';
DELETE FROM postona_threads_resv.reservations WHERE user_id=:'u';
CREATE TABLE postona_ai.generation_claims_v2(id uuid PRIMARY KEY,user_id uuid NOT NULL);
ALTER TABLE postona_ai.generation_claims_v2 OWNER TO postona_ai_g5_owner;
INSERT INTO postona_ai.generation_claims_v2 VALUES(gen_random_uuid(),:'u'),(gen_random_uuid(),'00000000-0000-4000-8000-00000000ffff');
SET LOCAL ROLE service_role;
SELECT (public.begin_service_deletion(:'u','x_autopost')->>'operation_id') AS service_op \gset
SELECT (public.claim_service_deletion(:'u','x_autopost',:'service_op')->>'lease') AS service_lease \gset
SELECT pg_temp.eq(public.postona_ai_service_end_erase(:'u')->>'code','ok','optional claim erased');
RESET ROLE;
SELECT pg_temp.eq((SELECT count(*) FROM postona_ai.generation_claims_v2 WHERE user_id=:'u')::text,'0','own claims zero');
SELECT pg_temp.eq((SELECT count(*) FROM postona_ai.generation_claims_v2)::text,'1','other user claims preserved');
ROLLBACK TO optional_claims; RELEASE optional_claims;

SAVEPOINT kabumori_only;
SET LOCAL ROLE kb_postona_rb41_owner;
\set k 00000000-0000-4000-8000-00000000cc01
\set ks 00000000-0000-4000-8000-00000000cc02
SELECT public.fixture_login(:'k');
INSERT INTO auth.sessions(id,user_id) VALUES(:'ks',:'k');
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',:'k','role','authenticated','session_id',:'ks','is_anonymous',false)::text,true),
 set_config('request.jwt.claim.sub',:'k',true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.session_id',:'ks',true),set_config('request.jwt.claim.is_anonymous','false',true);
SELECT public.start_kabumori_service();
RESET ROLE;
DELETE FROM auth.users WHERE id=:'k';
SELECT pg_temp.eq((SELECT count(*) FROM auth.users WHERE id=:'k')::text,'0','Kabumori-only auth deletion unaffected');
ROLLBACK TO kabumori_only; RELEASE kabumori_only;
ROLLBACK;
