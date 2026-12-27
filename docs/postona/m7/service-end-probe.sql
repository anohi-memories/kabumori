-- Only on the disposable 01–15 + 17 PG17 candidate world.
\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.assert_true(value boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF value IS DISTINCT FROM true THEN RAISE EXCEPTION 'M7 FAIL %', label; END IF;
  RAISE NOTICE 'M7 PASS %', label;
END;
$$;

SELECT pg_temp.assert_true(
  has_function_privilege('service_role', 'public.postona_ai_unconfirmed_threads_v2(uuid)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.threads_provider_connection_state(uuid)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.cleanup_threads_provider_footprint(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'public.threads_cleanup_authorized(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'public.social_mobile_account_deletion_scope(uuid)', 'EXECUTE'),
  'service role exact public RPC grants'
);
SELECT pg_temp.assert_true(
  NOT EXISTS (
    SELECT 1
    FROM pg_roles r
    CROSS JOIN (VALUES ('public.postona_ai_unconfirmed_threads_v2(uuid)'),
     ('public.threads_provider_connection_state(uuid)'), ('public.cleanup_threads_provider_footprint(uuid)'),
     ('public.threads_cleanup_authorized(uuid)'), ('public.social_mobile_account_deletion_scope(uuid)')) AS fn(signature)
    WHERE r.rolname IN ('anon','authenticated','authenticator') AND has_function_privilege(r.oid, fn.signature, 'EXECUTE')
  )
  AND NOT has_table_privilege('service_role', 'postona_ai.unconfirmed_posts_v2', 'SELECT')
  AND NOT has_function_privilege('public', 'public.postona_ai_unconfirmed_threads_v2(uuid)', 'EXECUTE'),
  'API roles cannot read private witness rows or execute unauthorized functions'
);

-- Only one provider and one subject contributes. Expiry is inclusive at the end of the retention window.
\set x_only 00000000-0000-4000-8000-000000007001
\set t_only 00000000-0000-4000-8000-000000007002
\set both 00000000-0000-4000-8000-000000007003
\set other 00000000-0000-4000-8000-000000007004
INSERT INTO postona_ai.unconfirmed_posts_v2
  (reservation_id,provider,subject_sha256,origin,scheduled_at,recorded_at,expires_at)
SELECT gen_random_uuid(), v.provider, public.social_mobile_account_deletion_subject(v.user_id),
  'manual', now(), now(), CASE WHEN v.expired THEN now()-interval '1 second' ELSE now()+interval '90 days' END
FROM (VALUES
  (:'x_only'::uuid, 'x', false), (:'x_only'::uuid, 'threads', true),
  (:'t_only'::uuid, 'threads', false),
  (:'both'::uuid, 'x', false), (:'both'::uuid, 'threads', false), (:'both'::uuid, 'threads', false),
  (:'both'::uuid, 'threads', true), (:'other'::uuid, 'threads', false)
) v(user_id,provider,expired);

SET LOCAL ROLE service_role;
SELECT pg_temp.assert_true(public.postona_ai_unconfirmed_threads_v2(:'x_only')=0, 'X-only and expired Threads excluded');
SELECT pg_temp.assert_true(public.postona_ai_unconfirmed_threads_v2(:'t_only')=1, 'Threads-only count');
SELECT pg_temp.assert_true(public.postona_ai_unconfirmed_threads_v2(:'both')=2, 'both providers, count Threads only');
SELECT pg_temp.assert_true(public.postona_ai_unconfirmed_threads_v2(:'both')=2, 'retry counts the same witness set');
SELECT pg_temp.assert_true(public.postona_ai_unconfirmed_threads_v2(:'other')=1, 'other subject isolated');
SELECT pg_temp.assert_true(public.threads_provider_connection_state(:'other')='not_connected', 'registered Threads read RPC callable');
RESET ROLE;

-- Confirm the scope change while the PostgreSQL lifecycle owns the decision.
CREATE FUNCTION pg_temp.seed_person(p_user uuid, population text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE sess uuid:=gen_random_uuid();
BEGIN
  SET LOCAL ROLE kb_postona_rb41_owner;
  PERFORM public.fixture_login(p_user);
  INSERT INTO auth.sessions(id,user_id) VALUES(sess,p_user);
  PERFORM set_config('request.jwt.claims',jsonb_build_object(
    'sub',p_user,'role','authenticated','session_id',sess,'is_anonymous',false)::text,true);
  PERFORM set_config('request.jwt.claim.sub',p_user::text,true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claim.session_id',sess::text,true);
  PERFORM set_config('request.jwt.claim.is_anonymous','false',true);
  PERFORM pg_temp.assert_true(public.start_x_autopost_service()->>'status'='active','seed POSTONA');
  IF population<>'postona' THEN
    PERFORM pg_temp.assert_true(public.start_kabumori_service()->>'status'='active','seed Kabumori');
  END IF;
  RESET ROLE;
  IF population='former_kabumori' THEN
    SET LOCAL ROLE service_role;
    PERFORM pg_temp.assert_true(public.withdraw_kabumori_service(p_user)->>'status'='ended','seed former Kabumori');
    RESET ROLE;
  END IF;
  INSERT INTO postona_ai.plans_v2 VALUES(p_user,true,true,20);
END;
$$;

DO $$
DECLARE
  p text; action text; u uuid; sentinel uuid:=gen_random_uuid();
  account_op uuid; account_lease uuid; op uuid; lease uuid; attempt jsonb; finished jsonb;
  initial_profile boolean; initial_version bigint; label text;
BEGIN
  PERFORM pg_temp.seed_person(sentinel,'both');
  FOREACH p IN ARRAY ARRAY['postona','both','former_kabumori'] LOOP
    FOREACH action IN ARRAY ARRAY['postona','kabumori','account'] LOOP
      u:=gen_random_uuid();
      label:=p||'/'||action;
      account_op:=NULL;
      account_lease:=NULL;
      PERFORM pg_temp.seed_person(u,p);
      SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id=u) INTO initial_profile;
      PERFORM pg_temp.assert_true(initial_profile=(p='both'),label||' profile fixture');
      SELECT lifecycle_version INTO STRICT initial_version FROM public.common_accounts WHERE user_id=u;
      SET LOCAL ROLE service_role;
      PERFORM pg_temp.assert_true(public.social_mobile_account_deletion_preview(u)->>'scope'='social_only',label||' login scope');
      IF action='kabumori' THEN
        attempt:=public.withdraw_kabumori_service(u);
        PERFORM pg_temp.assert_true(attempt->>'status'=CASE p WHEN 'postona' THEN 'not_registered'
          WHEN 'former_kabumori' THEN 'already_ended' ELSE 'ended' END,label||' only Kabumori outcome');
      ELSE
        IF action='account' THEN
          attempt:=public.begin_common_account_deletion(u,initial_version);
          PERFORM pg_temp.assert_true(attempt->>'status'='started',label||' common account intent');
          account_op:=(attempt->>'operation_id')::uuid;
          attempt:=public.claim_common_account_deletion(u,account_op);
          PERFORM pg_temp.assert_true(attempt->>'status'='acquired',label||' common account claim');
          account_lease:=(attempt->>'lease')::uuid;
        END IF;
        attempt:=public.begin_service_deletion(u,'x_autopost');
        PERFORM pg_temp.assert_true(attempt->>'status'='started',label||' service intent');
        op:=(attempt->>'operation_id')::uuid;
        attempt:=public.claim_service_deletion(u,'x_autopost',op,account_op,account_lease);
        PERFORM pg_temp.assert_true(attempt->>'status'='acquired',label||' service claim');
        lease:=(attempt->>'lease')::uuid;
        PERFORM pg_temp.assert_true(public.record_owned_service_deletion_provider_result(
          u,'x_autopost',op,lease,'x','done')->>'status'='recorded',label||' synthetic X result');
        BEGIN
          PERFORM public.finish_owned_service_deletion(u,'x_autopost',op,lease);
          RAISE EXCEPTION 'M7 finish accepted unerased data';
        EXCEPTION WHEN raise_exception THEN
          IF SQLERRM<>'POSTONA_AI_DATA_REMAINS' THEN RAISE; END IF;
        END;
        PERFORM pg_temp.assert_true(public.postona_ai_service_end_erase(u)->>'code'='ok',label||' erase');
        finished:=public.finish_owned_service_deletion(u,'x_autopost',op,lease);
        PERFORM pg_temp.assert_true(finished->>'status'='ended',label||' finish');
        IF action='account' THEN PERFORM public.withdraw_kabumori_service(u); END IF;
      END IF;
      RESET ROLE;
      PERFORM pg_temp.assert_true(EXISTS (SELECT FROM auth.users WHERE id=u),label||' service RPCs retain login');
      PERFORM pg_temp.assert_true(EXISTS (SELECT FROM public.profiles WHERE id=u)=(action='postona' AND initial_profile),label||' own profile');
      PERFORM pg_temp.assert_true(EXISTS (SELECT FROM postona_ai.plans_v2 WHERE user_id=u)=(action='kabumori'),label||' own POSTONA plan');
      PERFORM pg_temp.assert_true((SELECT status FROM public.service_entitlements WHERE user_id=u AND service_key='x_autopost')
        =CASE WHEN action='kabumori' THEN 'active' ELSE 'ended' END,label||' own POSTONA entitlement');
      PERFORM pg_temp.assert_true(EXISTS (SELECT FROM auth.users WHERE id=sentinel)
        AND EXISTS (SELECT FROM public.profiles WHERE id=sentinel)
        AND EXISTS (SELECT FROM postona_ai.plans_v2 WHERE user_id=sentinel)
        AND (SELECT status FROM public.service_entitlements WHERE user_id=sentinel AND service_key='x_autopost')='active',
        label||' other user unaffected');
    END LOOP;
  END LOOP;
END;
$$;

-- Preview and acquire must continue honoring a scope saved before migration 17.
\set existing 00000000-0000-4000-8000-000000007005
SELECT pg_temp.seed_person(:'existing','postona');
INSERT INTO public.social_mobile_account_deletions(user_id,workspace_id,scope,state,credential_set)
  VALUES (:'existing',public.social_mobile_account_deletion_workspace(:'existing'),'social_and_login','started','[]'::jsonb);
SET LOCAL ROLE service_role;
SELECT pg_temp.assert_true(public.social_mobile_account_deletion_preview(:'existing')->>'scope'='social_and_login','existing stored scope preserved');
RESET ROLE;
ROLLBACK;
