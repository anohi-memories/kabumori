-- M8, design 84 §1. Disposable PG17 only. Roll back 20 FIRST, before 08 or any X connection change.
-- After ANY legacy interval, cancel all waiting X reservations or verify each original X user ID
-- before reinstalling the personal profile. Inspect missing identities too: legacy writes do not advance the epoch.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';

DO $$
DECLARE dep record;
BEGIN
  IF session_user <> current_user OR (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) IS DISTINCT FROM false
     OR (SELECT relowner FROM pg_class WHERE oid='postona_x_resv.reservations'::regclass) <> current_user::regrole
     OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='postona_ai_g4_owner'
       AND NOT (rolcanlogin OR rolbypassrls OR rolsuper OR rolinherit))
     OR EXISTS (SELECT FROM pg_auth_members WHERE roleid='postona_ai_g4_owner'::regrole AND (inherit_option OR set_option))
     OR EXISTS (SELECT FROM pg_proc WHERE pronamespace='postona_ai'::regnamespace
       AND proname IN ('x_credential_for_manual_now_v2','x_credential_for_manual_scheduled_v2'))
     OR NOT (SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid IN (
       'postona_x_resv.reservations'::regclass,'postona_x_resv.single_post_bindings'::regclass))
  THEN RAISE EXCEPTION 'M8_WORLD_MISMATCH'; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname IN ('postona_resv_api','postona_resv_worker')
        AND (rolsuper OR rolbypassrls OR rolcanlogin OR rolcreaterole))
     OR pg_has_role('postona_resv_api','postona_resv_worker','MEMBER')
     OR pg_has_role('postona_resv_worker','postona_resv_api','MEMBER')
     OR EXISTS (SELECT FROM pg_policy WHERE polname IN ('m8_claim_read','m8_claim_lock','m8_binding_read'))
  THEN RAISE EXCEPTION 'M8_ROLE_MISMATCH'; END IF;
  FOR dep IN SELECT * FROM (VALUES
    ('postona_x_resv.caller()','2c67ef746834a127721df59a5f9fce77'),
    ('postona_x_resv.single_post_fence(uuid,text)','0207f0116d4a26ce109b87355a0c544d'),
    ('postona_x_resv.x_credential_generation(text)','f4afeda6fbb4277c4ec5d3800387fc17'),
    ('postona_ai.send_credential_read_v2(uuid,text,text)','86762a1bf4d8a9cbbc7c49b20f55b385'),
    ('postona_x_resv.row_publishable(postona_x_resv.reservations)','8ae093568fdaf130f94ebdeca2ac00bf'),
    ('public.postona_x_connect_profile_v1()','be205910898f0d332b6494db014f31a8'),
    ('public.postona_x_refresh_precheck_v1(text)','d1dc5883450182ad32e2746d4516e951')
  ) signatures(sig,body_md5) LOOP
    IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(dep.sig)
       AND p.proowner=current_user::regrole AND md5(p.prosrc)=dep.body_md5
       AND p.proconfig @> ARRAY['search_path=""']
       AND (p.prosecdef OR dep.sig='public.postona_x_connect_profile_v1()'))
    THEN RAISE EXCEPTION 'M8_DEPENDENCY_MISMATCH'; END IF;
  END LOOP;
  IF public.postona_x_connect_profile_v1() IS DISTINCT FROM 'personal' THEN
    RAISE EXCEPTION 'M8_PERSONAL_REQUIRED';
  END IF;
END $$;

-- The credential owner gets no body, client request, direct identity-store or provider-secret grants.
-- UPDATE on one column is PG's prerequisite for SHARE. No row can pass the write check.
GRANT SELECT (id, user_id, brand_id, social_account_id, draft_id, status, origin, ai_run_id,
  lease_token, lease_expires_at, claimed_by, claim_credential_generation), UPDATE (lease_expires_at)
  ON postona_x_resv.reservations TO postona_ai_g4_owner;
GRANT SELECT (reservation_id,owner_user_id,brand_id,credential_generation,transport)
  ON postona_x_resv.single_post_bindings TO postona_ai_g4_owner;
GRANT EXECUTE ON FUNCTION postona_x_resv.caller(), postona_x_resv.single_post_fence(uuid,text),
  postona_x_resv.row_publishable(postona_x_resv.reservations) TO postona_ai_g4_owner;
CREATE POLICY m8_claim_read ON postona_x_resv.reservations FOR SELECT TO postona_ai_g4_owner
  USING (ai_run_id IS NULL AND status='claimed' AND origin='user_authored'
    AND postona_x_resv.row_publishable(reservations));
CREATE POLICY m8_claim_lock ON postona_x_resv.reservations FOR UPDATE TO postona_ai_g4_owner
  USING (ai_run_id IS NULL AND status='claimed') WITH CHECK (false);
CREATE POLICY m8_binding_read ON postona_x_resv.single_post_bindings FOR SELECT TO postona_ai_g4_owner
  USING (transport IS NULL AND recorded_at IS NULL);

GRANT postona_ai_g4_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
GRANT CREATE ON SCHEMA postona_ai TO postona_ai_g4_owner;
SET LOCAL ROLE postona_ai_g4_owner;

CREATE FUNCTION postona_ai.x_credential_for_manual_now_v2(p_reservation_id uuid,p_lease_token uuid)
RETURNS TABLE(code text, access_token text, credential_generation text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  r record;
  source record;
  generation text;
  actor uuid;
  binding postona_x_resv.single_post_bindings%ROWTYPE;
BEGIN
  code := 'UNAVAILABLE';
  IF p_reservation_id IS NULL OR p_lease_token IS NULL THEN RETURN NEXT; RETURN; END IF;
  -- As at begin: verified, non-anonymous, live user. The lease binds this dispatch, not a stored login id.
  actor := postona_x_resv.caller();
  IF actor IS NULL THEN RETURN NEXT; RETURN; END IF;
  -- RLS also requires the existing row_publishable verdict (consent, owner, lifecycle, service,
  -- verified connection). Unlike pre_publish_check this does not take a daily slot or finish a row.
  SELECT q.user_id,q.brand_id,q.social_account_id,q.lease_expires_at
    INTO r FROM postona_x_resv.reservations q
   WHERE q.id=p_reservation_id AND q.lease_token=p_lease_token AND q.status='claimed'
     AND q.social_account_id=coalesce(nullif(current_setting('postona.manual_x_account',true),''),q.social_account_id)
     AND q.ai_run_id IS NULL AND q.origin='user_authored' AND q.lease_expires_at>clock_timestamp()
     AND q.claimed_by='single_post' AND q.draft_id ~ '^single:' AND q.user_id=actor
   FOR SHARE OF q NOWAIT;
  IF NOT FOUND THEN RETURN NEXT; RETURN; END IF;
  SELECT b.owner_user_id,b.brand_id,b.credential_generation
    INTO binding.owner_user_id,binding.brand_id,binding.credential_generation
    FROM postona_x_resv.single_post_bindings b
   WHERE b.reservation_id=p_reservation_id AND b.transport IS NULL;
  IF NOT FOUND OR binding.owner_user_id IS DISTINCT FROM actor OR binding.brand_id IS DISTINCT FROM r.brand_id
     OR postona_x_resv.single_post_fence(actor,r.social_account_id) IS DISTINCT FROM r.brand_id
  THEN RETURN NEXT; RETURN; END IF;
  IF postona_ai.social_account_share_lock_v2(r.brand_id,'x',r.social_account_id) IS NOT TRUE
    THEN RETURN NEXT; RETURN; END IF;
  generation := postona_x_resv.x_credential_generation(r.social_account_id);
  IF generation IS NULL OR generation IS DISTINCT FROM binding.credential_generation
    THEN RETURN NEXT; RETURN; END IF;
  SELECT * INTO STRICT source FROM postona_ai.send_credential_read_v2(r.user_id,'x',r.social_account_id);
  IF source.code='ok' AND source.access_token IS NOT NULL AND source.refresh_generation IS NOT NULL
     AND r.lease_expires_at>clock_timestamp()
     AND postona_x_resv.x_credential_generation(r.social_account_id) IS NOT DISTINCT FROM generation THEN
    code := 'ok'; access_token := source.access_token; credential_generation := generation;
  END IF;
  RETURN NEXT;
EXCEPTION WHEN OTHERS THEN
  RETURN QUERY SELECT 'UNAVAILABLE'::text,NULL::text,NULL::text;
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.x_credential_for_manual_now_v2(uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role,postona_resv_worker,postona_resv_api;
GRANT EXECUTE ON FUNCTION postona_ai.x_credential_for_manual_now_v2(uuid,uuid) TO postona_resv_api;

CREATE FUNCTION postona_ai.x_credential_for_manual_scheduled_v2(p_reservation_id uuid,p_lease_token uuid)
RETURNS TABLE(code text, access_token text, credential_generation text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  r record;
  source record;
  generation text;
BEGIN
  code := 'UNAVAILABLE';
  IF p_reservation_id IS NULL OR p_lease_token IS NULL THEN RETURN NEXT; RETURN; END IF;
  -- RLS also requires the existing row_publishable verdict (consent, owner, lifecycle, service,
  -- verified connection). Unlike pre_publish_check this does not take a daily slot or finish a row.
  SELECT q.user_id,q.brand_id,q.social_account_id,q.lease_expires_at,q.claim_credential_generation
    INTO r FROM postona_x_resv.reservations q
   WHERE q.id=p_reservation_id AND q.lease_token=p_lease_token AND q.status='claimed'
     AND q.social_account_id=coalesce(nullif(current_setting('postona.manual_x_account',true),''),q.social_account_id)
     AND q.ai_run_id IS NULL AND q.origin='user_authored' AND q.lease_expires_at>clock_timestamp()
     AND q.claimed_by IS NOT NULL AND q.claimed_by<>'single_post' AND q.draft_id !~ '^single:'
   FOR SHARE OF q NOWAIT;
  IF NOT FOUND THEN RETURN NEXT; RETURN; END IF;
  IF r.claim_credential_generation IS NULL THEN RETURN NEXT; RETURN; END IF;
  IF postona_ai.social_account_share_lock_v2(r.brand_id,'x',r.social_account_id) IS NOT TRUE
    THEN RETURN NEXT; RETURN; END IF;
  generation := postona_x_resv.x_credential_generation(r.social_account_id);
  IF generation IS NULL OR generation IS DISTINCT FROM r.claim_credential_generation
    THEN RETURN NEXT; RETURN; END IF;
  SELECT * INTO STRICT source FROM postona_ai.send_credential_read_v2(r.user_id,'x',r.social_account_id);
  IF source.code='ok' AND source.access_token IS NOT NULL AND source.refresh_generation IS NOT NULL
     AND r.lease_expires_at>clock_timestamp()
     AND postona_x_resv.x_credential_generation(r.social_account_id) IS NOT DISTINCT FROM generation THEN
    code := 'ok'; access_token := source.access_token; credential_generation := generation;
  END IF;
  RETURN NEXT;
EXCEPTION WHEN OTHERS THEN
  RETURN QUERY SELECT 'UNAVAILABLE'::text,NULL::text,NULL::text;
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.x_credential_for_manual_scheduled_v2(uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role,postona_resv_worker,postona_resv_api;
GRANT EXECUTE ON FUNCTION postona_ai.x_credential_for_manual_scheduled_v2(uuid,uuid) TO postona_resv_worker;
RESET ROLE;
REVOKE CREATE ON SCHEMA postona_ai FROM postona_ai_g4_owner;
REVOKE postona_ai_g4_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
COMMIT;
