-- Design 65 §3.1: run only on a synthetic disposable candidate world.
\set ON_ERROR_STOP on
BEGIN;
CREATE FUNCTION pg_temp.require(ok boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'M7 GUARD FAIL %', label; END IF;
  RAISE NOTICE 'M7 GUARD PASS %', label;
END;
$$;

CREATE FUNCTION pg_temp.seed(p_user uuid, workspace boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE s uuid:=gen_random_uuid();
BEGIN
  SET LOCAL ROLE kb_postona_rb41_owner;
  PERFORM public.fixture_login(p_user);
  INSERT INTO auth.sessions(id,user_id) VALUES(s,p_user);
  PERFORM set_config('request.jwt.claims',jsonb_build_object(
    'sub',p_user,'role','authenticated','session_id',s,'is_anonymous',false)::text,true);
  PERFORM set_config('request.jwt.claim.sub',p_user::text,true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claim.session_id',s::text,true);
  PERFORM set_config('request.jwt.claim.is_anonymous','false',true);
  PERFORM pg_temp.require(public.start_x_autopost_service()->>'status'='active','seed active');
  IF workspace THEN PERFORM private.social_mobile_ensure_personal_workspace(p_user); END IF;
  RESET ROLE;
END;
$$;

CREATE FUNCTION pg_temp.try_acquire(p_user uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  RETURN public.social_mobile_account_deletion_acquire(p_user,'social_only',false);
EXCEPTION WHEN raise_exception THEN
  IF SQLERRM IS DISTINCT FROM 'DELETION_LIFECYCLE_REQUIRED' THEN RAISE; END IF;
  RETURN jsonb_build_object('status',SQLERRM);
END;
$$;

SELECT 'acquire_definition_sha256='||encode(sha256(convert_to(pg_get_functiondef(
  'public.social_mobile_account_deletion_acquire(uuid,text,boolean,integer)'::regprocedure),'UTF8')),'hex');
SELECT pg_temp.require(NOT EXISTS (
  SELECT 1 FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role','authenticator')
    AND has_function_privilege(r.oid,'private.guard_social_mobile_deletion_lifecycle()','EXECUTE')
), 'guard has no API-role grants');

DO $$
DECLARE
  u uuid; sentinel uuid:=gen_random_uuid(); status text; retained boolean; label text;
  op uuid; service_lease uuid; svc jsonb; answer jsonb; fixture_lease uuid;
  sentinel_before jsonb; row_before jsonb;
BEGIN
  PERFORM pg_temp.seed(sentinel,true);
  SELECT to_jsonb(b) INTO STRICT sentinel_before FROM public.brands b
    WHERE id=public.social_mobile_account_deletion_workspace(sentinel);
  FOREACH status IN ARRAY ARRAY['active','deleting','ended'] LOOP
    FOREACH retained IN ARRAY ARRAY[false,true] LOOP
      u:=gen_random_uuid();
      label:=status||CASE WHEN retained THEN '/retained' ELSE '/fresh' END;
      PERFORM pg_temp.seed(u,status<>'ended');

      IF status<>'active' THEN
        SET LOCAL ROLE service_role;
        svc:=public.begin_service_deletion(u,'x_autopost');
        PERFORM pg_temp.require(svc->>'status'='started',label||' begin');
        op:=(svc->>'operation_id')::uuid;
        IF status='ended' THEN
          svc:=public.claim_service_deletion(u,'x_autopost',op);
          PERFORM pg_temp.require(svc->>'status'='acquired',label||' own service');
          service_lease:=(svc->>'lease')::uuid;
          PERFORM pg_temp.require(public.record_owned_service_deletion_provider_result(
            u,'x_autopost',op,service_lease,'x','done')->>'status'='recorded',label||' record X');
          PERFORM pg_temp.require(public.postona_ai_service_end_erase(u)->>'code'='ok',label||' erase before finish');
          PERFORM pg_temp.require(public.finish_owned_service_deletion(u,'x_autopost',op,service_lease)->>'status'='ended',
            label||' finish');
        END IF;
        RESET ROLE;
      END IF;

      IF retained THEN
        INSERT INTO public.social_mobile_account_deletions(user_id,workspace_id,scope,state,credential_set)
          VALUES(u,public.social_mobile_account_deletion_workspace(u),'social_only','started','[]');
      END IF;
      SELECT to_jsonb(d) INTO row_before FROM public.social_mobile_account_deletions d WHERE user_id=u;
      SET LOCAL ROLE service_role;
      answer:=pg_temp.try_acquire(u);
      RESET ROLE;
      PERFORM pg_temp.require(answer->>'status'='DELETION_LIFECYCLE_REQUIRED',label||' no ownership refuses acquire');
      PERFORM pg_temp.require((SELECT to_jsonb(d) FROM public.social_mobile_account_deletions d WHERE user_id=u)
        IS NOT DISTINCT FROM row_before,label||' no saga row change');
      PERFORM pg_temp.require((SELECT e.status FROM public.service_entitlements e WHERE e.user_id=u AND e.service_key='x_autopost')
        =status,label||' entitlement unchanged');
      IF status='deleting' THEN
        SET LOCAL ROLE service_role;
        svc:=public.claim_service_deletion(u,'x_autopost',op);
        PERFORM pg_temp.require(svc->>'status'='acquired',label||' new owner');
        service_lease:=(svc->>'lease')::uuid;
        answer:=pg_temp.try_acquire(u);
        PERFORM pg_temp.require(answer->>'status'='acquired',label||' owned acquire');
        fixture_lease:=(answer->>'lease')::uuid;
        PERFORM pg_temp.require(public.release_service_deletion_claim(u,'x_autopost',op,service_lease)->>'status'='released',
          label||' owner lease released');
        PERFORM public.social_mobile_account_deletion_release(u,fixture_lease);
        RESET ROLE;
        PERFORM pg_temp.require((SELECT lease_token IS NULL AND lease_expires_at IS NULL
          FROM public.social_mobile_account_deletions WHERE user_id=u),label||' old lease can be released without ownership');
        SET LOCAL ROLE service_role;
        answer:=pg_temp.try_acquire(u);
        RESET ROLE;
        PERFORM pg_temp.require(answer->>'status'='DELETION_LIFECYCLE_REQUIRED',label||' released lease cannot be taken back');
      END IF;
      PERFORM pg_temp.require((SELECT to_jsonb(b) FROM public.brands b
        WHERE id=public.social_mobile_account_deletion_workspace(sentinel))=sentinel_before,label||' other person unchanged');
    END LOOP;
  END LOOP;
END;
$$;

-- The common-account path claims the common operation and its POSTONA service
-- operation before the legacy X saga. Both the verified login and exact scope
-- survive the acquisition; only the existing account-delete owner ends the login.
DO $$
DECLARE
  u uuid:=gen_random_uuid(); version bigint; account_id uuid; account_lease uuid; result jsonb;
BEGIN
  PERFORM pg_temp.seed(u,true);
  SELECT lifecycle_version INTO STRICT version FROM public.common_accounts WHERE user_id=u;
  SET LOCAL ROLE service_role;
  result:=public.begin_common_account_deletion(u,version);
  PERFORM pg_temp.require(result->>'status'='started','common account begins');
  account_id:=(result->>'operation_id')::uuid;
  result:=public.claim_common_account_deletion(u,account_id);
  PERFORM pg_temp.require(result->>'status'='acquired','common account owned');
  account_lease:=(result->>'lease')::uuid;
  result:=public.begin_service_deletion(u,'x_autopost');
  PERFORM pg_temp.require(result->>'status'='started','common account starts POSTONA end');
  result:=public.claim_service_deletion(u,'x_autopost',(result->>'operation_id')::uuid,account_id,account_lease);
  PERFORM pg_temp.require(result->>'status'='acquired','common account owns POSTONA end');
  PERFORM pg_temp.require(pg_temp.try_acquire(u)->>'status'='acquired','common account may acquire legacy X saga');
  RESET ROLE;
  PERFORM pg_temp.require(EXISTS(SELECT 1 FROM auth.users WHERE id=u),'common account acquire keeps login');
END;
$$;
ROLLBACK;
