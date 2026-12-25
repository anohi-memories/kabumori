-- Run with psql in a disposable W-FULL-M3 only. All rows are synthetic.
\set ON_ERROR_STOP on
BEGIN;
\ir ../../../../tests/ai_provider_budget_ledger_fixture.sql
\ir ../../../../tests/ai_consumer_call_store_fixture.sql
\ir ../../../../tests/ai_ledger_user_erasure_fixture.sql

-- Check the complete effective role matrix, including implicit PUBLIC and inherited grants.
DO $$
DECLARE f regprocedure; r record;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.common_account_ai_ledger_erase(uuid,uuid,uuid)'::regprocedure,
                           'public.common_account_ai_ledger_remaining(uuid)'::regprocedure] LOOP
    PERFORM aue_test.check((SELECT prosecdef AND proconfig @> ARRAY['search_path=""']
      AND CASE WHEN pronargs=1 THEN provolatile='s' AND proisstrict AND prorettype='int4'::regtype
               ELSE provolatile='v' AND proconfig @> ARRAY['lock_timeout=3s'] AND prorettype='jsonb'::regtype END
      AND proowner=(SELECT nspowner FROM pg_namespace WHERE nspname='ai_ledger') FROM pg_proc WHERE oid=f),'definer settings');
    FOR r IN SELECT oid,rolname FROM pg_roles WHERE NOT rolsuper LOOP
      PERFORM aue_test.check(has_function_privilege(r.oid,f,'EXECUTE') =
        (r.rolname='service_role' OR pg_has_role(r.oid,(SELECT proowner FROM pg_proc WHERE oid=f),'USAGE')),
        'role matrix '||r.rolname);
    END LOOP;
    PERFORM aue_test.check(NOT EXISTS(SELECT FROM pg_proc p,aclexplode(p.proacl) a
      WHERE p.oid=f AND a.grantee<>p.proowner AND (a.grantee<>'service_role'::regrole OR a.is_grantable)), 'no extra grants');
  END LOOP;
END $$;

\set u 00000000-0000-4000-8000-0000000000a1
\set v 00000000-0000-4000-8000-0000000000b2
\set op 00000000-0000-4000-8000-0000000000c3
\set lease 00000000-0000-4000-8000-0000000000d4
\set erase 'public.common_account_ai_ledger_erase(' :'u' ',' :'op' ',' :'lease' ')'
\set left 'public.common_account_ai_ledger_remaining(' :'u' ')'
INSERT INTO auth.users(id) VALUES (:'u'),(:'v');
INSERT INTO public.common_accounts(user_id,status) VALUES (:'u','deleting');
INSERT INTO private.account_lifecycle_operations(id,user_id,subject_sha256,operation_type,owner_lease,owner_lease_expires_at,owner_fence)
VALUES (:'op',:'u',repeat('a',64),'account_deletion',:'lease',clock_timestamp()+interval '20 minutes',1);
SELECT public.social_mobile_account_deletion_workspace(:'u') AS workspace \gset
SELECT aue_test.check(public.common_account_ai_ledger_remaining(NULL) IS NULL,'null count');
SELECT aue_test.check(public.common_account_ai_ledger_erase(NULL,:'op',:'lease')->>'code'='lease_lost','null user');
SELECT aue_test.check(public.common_account_ai_ledger_erase(:'u',NULL,:'lease')->>'code'='lease_lost','null operation');
SELECT aue_test.check(public.common_account_ai_ledger_erase(:'u',:'op',NULL)->>'code'='lease_lost','null lease');
SELECT aue_test.check(public.common_account_ai_ledger_erase(:'v',:'op',:'lease')->>'code'='lease_lost','foreign user');
SELECT aue_test.check(public.common_account_ai_ledger_erase(:'u',:'op',:'v')->>'code'='lease_lost','foreign lease');
SELECT aue_test.check(public.common_account_ai_ledger_erase(:'u',:'v',:'lease')->>'code'='lease_lost','wrong op');
SAVEPOINT ready;
INSERT INTO public.service_entitlements(user_id,service_key,status,source,activated_at)
VALUES (:'u','x_autopost','active','self_service',now());
SELECT aue_test.check(:erase->>'code'='not_ready','POSTONA active');
ROLLBACK TO ready;
INSERT INTO public.service_entitlements(user_id,service_key,status,source,activated_at)
VALUES (:'u','kabumori','active','self_service',now());
SELECT aue_test.check(:erase->>'code'='not_ready','Kabumori active');
ROLLBACK TO ready;
INSERT INTO public.brands(id,display_name,is_active,publish_mode,code_profile_key)
VALUES (:'workspace','Fixture',false,'disabled','social_mobile_user_v1');
SELECT aue_test.check(:erase->>'code'='not_ready','workspace remains');
ROLLBACK TO ready;

-- Synthetic ledger writes go through the existing reserve/mark/settle RPCs.
insert into ai_ledger.budget_policies
  (policy_key, scope_provider, scope_model, scope_application, scope_feature, scope_subject_kind, per_user, period, max_calls, max_estimated_usd)
values
  ('anthropic.postona.consult.user.daily', 'anthropic', 'claude-haiku-5-5', 'postona', 'consult', 'user', true, 'day', 1000, 10),
  ('anthropic.postona.consult.user.monthly', 'anthropic', 'claude-haiku-5-5', 'postona', 'consult', 'user', true, 'month', 1000, 10);
insert into ai_ledger.budget_policies (policy_key, scope_application, scope_subject_kind, scope_user_id, period, max_calls)
values ('override.user.a1', 'postona', 'user', '00000000-0000-4000-8000-0000000000a1', 'month', 500),
       ('override.user.b2', 'postona', 'user', '00000000-0000-4000-8000-0000000000b2', 'month', 500);
SELECT aue_test.seed_user(:'u','m8-owner');
SELECT aue_test.seed_user(:'v','m8-other');
SELECT aue_test.totals() AS totals,public.common_account_ai_ledger_remaining(:'v') AS other_count \gset
CREATE FUNCTION pg_temp.mock_call(n text, u uuid, b text, active boolean default false)
RETURNS void LANGUAGE sql AS $$
 INSERT INTO ai_calls.consumer_calls(call_key,tenant_tag,fingerprint,application,feature,subject_kind,user_id,
   brand_ref,claim_token,state,result,audit,completed_at)
 VALUES ('h5m2_'||repeat(n,64),repeat('c',64),repeat('d',64),'postona','consult',
  CASE WHEN u IS NULL THEN 'system' ELSE 'user' END,u,b,gen_random_uuid(),
  CASE WHEN active THEN 'acquired' ELSE 'complete' END,
  CASE WHEN NOT active THEN '{}'::jsonb END,CASE WHEN NOT active THEN '{}'::jsonb END,
  CASE WHEN NOT active THEN now() END);
$$;
SELECT pg_temp.mock_call('a',:'u',:'workspace');
SELECT pg_temp.mock_call('b',NULL,:'workspace');
SELECT pg_temp.mock_call('c',NULL,'operator');
SELECT pg_temp.mock_call('d',:'v',NULL);
SELECT :left AS initial \gset
SAVEPOINT seeded;
SELECT pg_temp.mock_call('e',NULL,:'workspace',true);
SELECT aue_test.check(:erase->>'code'='busy','system pending');
ROLLBACK TO seeded;
SELECT pg_temp.mock_call('e',:'u',NULL,true);
SELECT aue_test.check(:erase->>'code'='busy','personal pending');
ROLLBACK TO seeded;
SELECT pg_temp.mock_call('e',:'v',:'workspace');
SELECT aue_test.check(:erase->>'code'='remains' AND :left=:initial+1,'foreign brand tag');
SELECT aue_test.check((SELECT count(*)=5 FROM ai_calls.consumer_calls),'late footprint rollback');
ROLLBACK TO seeded;
UPDATE ai_ledger.budget_policies SET note=:'u' WHERE policy_key='override.user.b2';
SELECT aue_test.check(:erase->>'code'='remains','foreign note');
SELECT aue_test.check((SELECT count(*)=4 FROM ai_calls.consumer_calls),'foreign note rollback');
ROLLBACK TO seeded;
SELECT ail_test.reserve(aue_test.request('m8-held'),1,'anthropic','claude-haiku-5-5','postona','consult','user',:'u',null,0.0044) AS hold \gset
SELECT aue_test.check(:erase->>'code'='busy','held');
SELECT ail_test.mark_sent(:'hold');
SELECT aue_test.check(:erase->>'code'='busy','sent');
ROLLBACK TO seeded;
-- A policy key collision happens after both call deletes. Refuse all.
INSERT INTO ai_ledger.budget_policies(policy_key,scope_provider,period,max_calls)
SELECT 'erased.'||id::text,'anthropic','month',1 FROM ai_ledger.budget_policies WHERE scope_user_id=:'u';
SELECT aue_test.check(:erase->>'code'='remains','erased policy collision');
SELECT aue_test.check((SELECT count(*)=4 FROM ai_calls.consumer_calls),'collision rollback');
ROLLBACK TO seeded;

-- Unexpected database failures must escape, rather than masquerading as busy.
CREATE FUNCTION pg_temp.fail_write() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE SQLSTATE 'P7701'; END $$;
CREATE TRIGGER m8_error BEFORE DELETE ON ai_calls.consumer_calls FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_write();
DO $$
BEGIN
  PERFORM public.common_account_ai_ledger_erase('00000000-0000-4000-8000-0000000000a1',
    '00000000-0000-4000-8000-0000000000c3','00000000-0000-4000-8000-0000000000d4');
  RAISE EXCEPTION 'unexpected error was swallowed';
EXCEPTION WHEN SQLSTATE 'P7701' THEN NULL;
END $$;
SELECT aue_test.check(:left=:initial,'DB exception rolled back');
ROLLBACK TO seeded;

CREATE FUNCTION pg_temp.pause_write() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM pg_sleep(0.3); RETURN OLD; END $$;
CREATE TRIGGER m8_pause BEFORE DELETE ON ai_calls.consumer_calls FOR EACH ROW EXECUTE FUNCTION pg_temp.pause_write();
UPDATE private.account_lifecycle_operations SET owner_lease_expires_at=clock_timestamp()+interval '0.2 second' WHERE id=:'op';
SELECT aue_test.check(:erase->>'code'='lease_lost','lease expires mid-write');
SELECT aue_test.check(:left=:initial,'lease rollback');
ROLLBACK TO seeded;
SET LOCAL ROLE service_role;
SELECT :erase AS answer \gset
SELECT :erase AS retry \gset
RESET ROLE;
SELECT aue_test.check(:'answer'::jsonb='{"code":"ok","calls":2,"reservations":4,"usage_events":3,"budget_buckets":2,"budget_policies":1}'::jsonb, 'counts '||:'answer');
SELECT aue_test.check(:'retry'::jsonb='{"code":"ok","calls":0,"reservations":0,"usage_events":0,"budget_buckets":0,"budget_policies":0}'::jsonb,'replay');
SELECT aue_test.check(:left=0,'zero footprint');
SELECT aue_test.check(aue_test.totals()=:'totals','cost and totals preserved');
SELECT aue_test.check(public.common_account_ai_ledger_remaining(:'v')=:other_count+1,'other unchanged');
SELECT aue_test.check((SELECT count(*)=2 FROM ai_calls.consumer_calls WHERE user_id=:'v' OR brand_ref='operator'),'operator and foreign intact');
SELECT pg_temp.mock_call('f',NULL,:'workspace');
SELECT aue_test.check(:left=1,'late system activity');
SELECT pg_temp.mock_call('e',:'u',NULL);
SELECT aue_test.check(:left=2,'late user activity');
ROLLBACK;
