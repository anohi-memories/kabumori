-- Only synthetic rows in the dedicated disposable PG17 cluster.
BEGIN;
DO $$
DECLARE
  u uuid := '00000000-0000-4000-8000-000000000081';
  s uuid := '00000000-0000-4000-8000-000000000082';
  b text := 'u_' || substr(md5(u::text),1,24);
  x text := 'sa_survey_x';
  t text := 'sa_survey_threads';
  xa uuid; xr uuid; ta uuid; st uuid; lifecycle bigint;
  v_code text; v_verified boolean; v_claim record;
BEGIN
  PERFORM public.fixture_login(u);
  INSERT INTO auth.sessions(id,user_id) VALUES(s,u);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated','session_id',s,'is_anonymous',false)::text,true);
  PERFORM set_config('request.jwt.claim.sub',u::text,true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claim.session_id',s::text,true);
  PERFORM set_config('request.jwt.claim.is_anonymous','false',true);
  PERFORM public.start_x_autopost_service();
  PERFORM private.social_mobile_ensure_personal_workspace(u);
  SELECT lifecycle_version INTO STRICT lifecycle FROM public.common_accounts WHERE user_id=u;
  -- Existing service start may create the personal workspace but must not create a
  -- second one. Its actual x account id, if already present, is reused.
  SELECT coalesce((SELECT id FROM public.social_accounts WHERE brand_id=b AND platform='x'),x) INTO x;
  INSERT INTO vault.secrets(name,secret) VALUES(x||'_access_token','synthetic-survey-access-only') RETURNING id INTO xa;
  INSERT INTO vault.secrets(name,secret) VALUES(x||'_refresh_token','synthetic-survey-refresh-only') RETURNING id INTO xr;
  INSERT INTO public.social_accounts(id,brand_id,platform,platform_user_id,connection_status,publish_enabled,verified_at,vault_access_token_secret_id,vault_refresh_token_secret_id)
  VALUES(x,b,'x','81001','identity_verified',true,now(),xa,xr)
  ON CONFLICT(id) DO UPDATE SET platform_user_id=excluded.platform_user_id,connection_status=excluded.connection_status,
    publish_enabled=true,verified_at=excluded.verified_at,vault_access_token_secret_id=xa,vault_refresh_token_secret_id=xr;
  INSERT INTO public.social_account_oauth_states(social_account_id,brand_id,state_hash,initiated_by_user_id,consumed_at)
  VALUES(x,b,md5('survey-state')||md5('survey-state#'),u,now()) RETURNING id INTO st;
  INSERT INTO postona_g4_x_oauth.connections(social_account_id,connection_epoch) VALUES(x,2);
  INSERT INTO postona_g4_x_oauth.state_bindings(oauth_state_id,initiated_by,brand_id,social_account_id,owner_epoch,connection_epoch)
  VALUES(st,u,b,x,lifecycle,1);
  SELECT verified,code INTO STRICT v_verified,v_code FROM postona_g4_credential.x_publish_credential_verdict(u,x);
  IF v_verified IS DISTINCT FROM true OR v_code <> 'VERIFIED' THEN RAISE EXCEPTION 'X verdict: %',v_code; END IF;
  RAISE NOTICE 'X_VERDICT=VERIFIED';
  v_code := public.postona_x_refresh_precheck_v1(x);
  IF to_regrole('postona_ai_g4_owner') IS NULL THEN
    IF v_code IS DISTINCT FROM 'allow' THEN RAISE EXCEPTION 'X refresh precheck before M2: %',v_code; END IF;
  ELSE
    IF v_code IS DISTINCT FROM 'DB_PROFILE_MISMATCH' THEN RAISE EXCEPTION 'Unexpected M2 profile result: %',v_code; END IF;
  END IF;
  RAISE NOTICE 'X_PRECHECK=%',v_code;
  IF to_regrole('postona_ai_g4_owner') IS NULL THEN
    SELECT * INTO STRICT v_claim FROM postona_x_resv.post_now_begin(x,gen_random_uuid(),'Synthetic local proof',postona_x_resv.sha256_hex('Synthetic local proof'));
    IF v_claim.state IS DISTINCT FROM 'claimed' THEN RAISE EXCEPTION 'Synthetic manual claim did not begin'; END IF;
    SELECT code INTO STRICT v_code FROM public.postona_x_send_credential_for_claim_v1(v_claim.reservation_id,v_claim.lease_token,x,s);
    IF v_code IS DISTINCT FROM 'VERIFIED' THEN RAISE EXCEPTION 'X 003 synthetic claim: %',v_code; END IF;
    RAISE NOTICE 'X_003_VALID_CLAIM=VERIFIED';
  END IF;

  INSERT INTO vault.secrets(name,secret) VALUES(t||'_access_token','synthetic-survey-threads-only') RETURNING id INTO ta;
  INSERT INTO public.social_accounts(id,brand_id,platform,platform_user_id,connection_status,publish_enabled,verified_at,vault_access_token_secret_id)
  VALUES(t,b,'threads','81002','identity_verified',false,now(),ta);
  INSERT INTO postona_threads_binding.bindings(social_account_id,brand_id,threads_user_id,bound_by,oauth_state_id,connect_proof,lifecycle_version)
  VALUES(t,b,'81002',u,gen_random_uuid(),gen_random_uuid(),lifecycle);
  INSERT INTO public.threads_account_credential_custody(social_account_id,vault_secret_id,expires_at,recorded_by)
  VALUES(t,ta,now()+interval '1 day',u);
  SELECT verified,code INTO STRICT v_verified,v_code FROM postona_g4_credential.threads_publish_credential_verdict(u,t);
  IF v_verified IS DISTINCT FROM true OR v_code <> 'VERIFIED' THEN RAISE EXCEPTION 'Threads verdict: %',v_code; END IF;
  RAISE NOTICE 'THREADS_VERDICT=VERIFIED';
  BEGIN
    UPDATE public.social_accounts SET publish_enabled=true WHERE id=t;
    RAISE EXCEPTION 'Unexpected support for Threads publish_enabled=true';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE '%social_accounts_meta_publish_disabled%' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'THREADS_PUBLISH_FLAG_INCOMPATIBLE=true';
  IF postona_threads_resv.g4_threads_account_verified(u,t) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'G3 Threads verdict consumer did not allow';
  END IF;
  RAISE NOTICE 'G3_THREADS_PREDICATE=true';
  v_verified := postona_x_resv.g4_x_account_verified(u,x);
  IF v_verified IS DISTINCT FROM (to_regrole('postona_ai_g4_owner') IS NULL) THEN
    RAISE EXCEPTION 'Unexpected G3 X predicate result: %',v_verified;
  END IF;
  RAISE NOTICE 'G3_X_PREDICATE=%',v_verified;
  -- 003 is bound to the existing legacy claim path. A nonexistent attempt must
  -- refuse, and the negative test never asks for or prints any credential.
  SELECT code INTO STRICT v_code FROM public.postona_x_send_credential_for_claim_v1(gen_random_uuid(),gen_random_uuid(),x,NULL);
  IF v_code <> 'CLAIM_INVALID' THEN RAISE EXCEPTION 'Unexpected invalid-claim result: %',v_code; END IF;
  RAISE NOTICE 'X_003_INVALID_CLAIM=CLAIM_INVALID';
END $$;
SELECT jsonb_build_object('role',r,
  'g4_schema',has_schema_privilege(r,'postona_g4_credential','USAGE'),
  'x_verdict',has_function_privilege(r,'postona_g4_credential.x_publish_credential_verdict(uuid,text)','EXECUTE'),
  'threads_verdict',has_function_privilege(r,'postona_g4_credential.threads_publish_credential_verdict(uuid,text)','EXECUTE'),
  'x_claim_read',has_function_privilege(r,'public.postona_x_send_credential_for_claim_v1(uuid,uuid,text,uuid)','EXECUTE'),
  'vault_schema',has_schema_privilege(r,'vault','USAGE'),
  'vault_names',has_column_privilege(r,'vault.secrets','name','SELECT'),
  'vault_view',has_column_privilege(r,'vault.decrypted_secrets','decrypted_secret','SELECT'),
  'binding_schema',has_schema_privilege(r,'postona_threads_binding','USAGE'),
  'binding_table',has_table_privilege(r,'postona_threads_binding.bindings','SELECT'),
  'custody_table',has_table_privilege(r,'public.threads_account_credential_custody','SELECT'),
  'can_set_world_owner',pg_has_role(r,current_user,'SET'))
FROM unnest(ARRAY[current_user::text,'postona_ai_g4_owner','postona_ai_g3_owner','postona_ai_g5_owner','anon','authenticated','service_role','authenticator']) r WHERE to_regrole(r) IS NOT NULL;
ROLLBACK;
