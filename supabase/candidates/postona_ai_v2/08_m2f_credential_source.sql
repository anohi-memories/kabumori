-- POSTONA M2 v2.5 source candidate. Disposable PG17 only.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
DO $$
DECLARE
  v_dependency record;
  v_owner oid := current_user::regrole::oid;
BEGIN
  IF (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname = current_user) IS DISTINCT FROM false
     OR (SELECT relowner FROM pg_catalog.pg_class WHERE oid = 'postona_x_resv.reservations'::regclass)
        IS DISTINCT FROM current_user::regrole::oid THEN
    RAISE EXCEPTION 'POSTONA_AI_V2_WORLD_OWNER_REQUIRED';
  END IF;
  FOR v_dependency IN SELECT * FROM (VALUES
    ('postona_g4_credential.threads_publish_credential_verdict(uuid,text)','fb93a0ad84c44c6781521eec4618fff4'),
    ('postona_g4_credential.x_publish_credential_verdict(uuid,text)','46643d50a4a6c6a82867061328de05bf'),
    ('public.postona_x_refresh_precheck_v1(text)','d1dc5883450182ad32e2746d4516e951'),
    ('postona_x_resv.g4_x_account_verified(uuid,text)','6b0483845232219802aad0b0325869ae'),
    ('postona_x_resv.x_credential_generation(text)','f4afeda6fbb4277c4ec5d3800387fc17'),
    ('postona_threads_resv.g4_threads_account_verified(uuid,text)','83cecbf2c922281da0a2cea2f3a5e9d5'),
    ('postona_threads_resv.threads_credential_generation(text)','2bf92368f597328ca8a7da52f6949d0c'),
    ('public.threads_account_credential_expires_at(text)','0d63f9e609f4bc4380c8afa1b86d0916'),
    ('postona_x_resv.row_publishable(postona_x_resv.reservations)','8ae093568fdaf130f94ebdeca2ac00bf')
  ) AS expected(signature,body_md5) LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc p
      WHERE p.oid=pg_catalog.to_regprocedure(v_dependency.signature)
        AND p.proowner=v_owner AND p.prosecdef AND p.provolatile='s'
        AND p.proconfig @> ARRAY['search_path=""'] AND md5(p.prosrc)=v_dependency.body_md5
    ) THEN RAISE EXCEPTION 'POSTONA_M2F_DEPENDENCY_MISMATCH';
    END IF;
  END LOOP;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_trigger t ON t.tgfoid=p.oid
    WHERE p.oid=pg_catalog.to_regprocedure('postona_x_resv.pin_claim_credential()')
      AND p.proowner=v_owner AND p.prosecdef AND p.provolatile='v'
      AND p.proconfig @> ARRAY['search_path=""']
      AND md5(p.prosrc)='02ac60e1cc70b93576b12a4f16550351'
      AND t.tgrelid='postona_x_resv.reservations'::regclass
      AND t.tgname='reservations_claim_credential_pin' AND t.tgenabled='O'
  ) THEN RAISE EXCEPTION 'POSTONA_M2F_DEPENDENCY_MISMATCH';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
      WHERE attrelid=pg_catalog.to_regclass('vault.secrets') AND attname='name' AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
      WHERE attrelid=pg_catalog.to_regclass('public.x_account_refresh_state_v2') AND attname='access_expires_at'
      AND atttypid='timestamptz'::regtype AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc
      WHERE oid=pg_catalog.to_regprocedure('postona_ai.g4_send_credential_source_v2(uuid,text,text)')
      AND proowner='postona_ai_g4_owner'::regrole AND md5(prosrc)='168ccc076e2184a6d9991b1e7132f99c')
  THEN RAISE EXCEPTION 'POSTONA_M2F_PRECONDITION_MISMATCH';
  END IF;
END;
$$;
-- M2g: observed refresh expiry is valid only for this connection lineage.
CREATE FUNCTION postona_ai.x_access_expiry_v2(p_social_account_id text) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN s.verified_at IS NULL THEN NULL
    WHEN r.last_refreshed_at>=s.verified_at THEN coalesce(r.access_expires_at,r.last_refreshed_at+interval '90 minutes')
    ELSE s.verified_at+interval '90 minutes' END
  FROM public.social_accounts s LEFT JOIN public.x_account_refresh_state_v2 r ON r.social_account_id=s.id
  WHERE s.id=p_social_account_id AND s.platform='x';
$$;
REVOKE ALL ON FUNCTION postona_ai.x_access_expiry_v2(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION postona_ai.send_credential_read_v2(p_user uuid,p_provider text,p_social_account_id text)
RETURNS TABLE(code text,access_token text,refresh_generation bigint)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_a public.social_accounts;
  v_ok boolean;
  v_code text;
  v_text text;
  v_name text;
  v_name2 text;
  v_token text;
  v_gen bigint := 0;
  v_exp timestamptz;
BEGIN
  IF p_user IS NULL OR p_provider IS NULL OR p_provider NOT IN ('x','threads') OR p_social_account_id IS NULL THEN
    RETURN QUERY SELECT 'CREDENTIAL_UNAVAILABLE'::text,NULL::text,NULL::bigint; RETURN; END IF;
  -- L9 is already held FOR SHARE by the caller; this repeats it and never upgrades it.
  SELECT s.* INTO v_a FROM public.social_accounts s WHERE s.id=p_social_account_id AND s.platform=p_provider FOR SHARE;
  IF NOT FOUND OR private.account_lifecycle_brand_owner(v_a.brand_id) IS DISTINCT FROM p_user THEN
    RETURN QUERY SELECT 'ACCOUNT_NOT_CONNECTED'::text,NULL::text,NULL::bigint; RETURN; END IF;
  IF p_provider='x' THEN
    SELECT r.verified,r.code INTO v_ok,v_code FROM postona_g4_credential.x_publish_credential_verdict(p_user,v_a.id) r;
  ELSE
    SELECT r.verified,r.code INTO v_ok,v_code FROM postona_g4_credential.threads_publish_credential_verdict(p_user,v_a.id) r;
  END IF;
  IF v_ok IS NOT TRUE OR v_code IS DISTINCT FROM 'VERIFIED' THEN
    RETURN QUERY SELECT CASE WHEN v_code IN ('REAUTH_REQUIRED','REFRESH_UNCERTAIN') THEN 'REAUTH_REQUIRED'
      WHEN v_code='CREDENTIAL_EXPIRED' THEN 'CREDENTIAL_EXPIRED'
      WHEN v_code IN ('REFRESH_IN_PROGRESS','CONNECT_PENDING') THEN 'CREDENTIAL_BUSY' ELSE 'ACCOUNT_NOT_CONNECTED' END,NULL::text,NULL::bigint; RETURN; END IF;
  IF p_provider='x' THEN
    IF public.postona_x_refresh_precheck_v1(v_a.id) IS DISTINCT FROM 'allow' THEN
      RETURN QUERY SELECT 'ACCOUNT_NOT_CONNECTED'::text,NULL::text,NULL::bigint; RETURN; END IF;
    IF v_a.publish_enabled IS DISTINCT FROM true THEN
      RETURN QUERY SELECT 'PUBLISH_DISABLED'::text,NULL::text,NULL::bigint; RETURN; END IF;
    IF to_regclass('public.x_account_publish_authority') IS NOT NULL THEN
      EXECUTE 'SELECT pa.state FROM public.x_account_publish_authority pa WHERE pa.social_account_id=$1' INTO v_text USING v_a.id;
      IF v_text='revoked' THEN RETURN QUERY SELECT 'PUBLISH_DISABLED'::text,NULL::text,NULL::bigint; RETURN; END IF;
    END IF;
    SELECT r.generation INTO v_gen FROM public.x_account_refresh_state_v2 r WHERE r.social_account_id=v_a.id;
    v_gen:=coalesce(v_gen,0);
    v_exp:=postona_ai.x_access_expiry_v2(v_a.id);
    IF v_exp IS NULL OR v_exp<=clock_timestamp()+interval '60 seconds' THEN
      RETURN QUERY SELECT 'CREDENTIAL_EXPIRED'::text,NULL::text,NULL::bigint; RETURN; END IF;
  ELSE
    v_exp:=public.threads_account_credential_expires_at(v_a.id);
    IF v_exp IS NULL OR v_exp<=clock_timestamp()+interval '5 minutes' THEN
      RETURN QUERY SELECT 'CREDENTIAL_EXPIRED'::text,NULL::text,NULL::bigint; RETURN; END IF;
  END IF;
  IF v_a.vault_access_token_secret_id IS NULL
    OR (p_provider='x' AND (v_a.vault_refresh_token_secret_id IS NULL OR v_a.vault_refresh_token_secret_id=v_a.vault_access_token_secret_id))
    OR (p_provider='threads' AND v_a.vault_refresh_token_secret_id IS NOT NULL)
    OR EXISTS(SELECT 1 FROM public.social_accounts o WHERE o.id<>v_a.id AND (
         o.vault_access_token_secret_id IN (v_a.vault_access_token_secret_id,v_a.vault_refresh_token_secret_id)
      OR o.vault_refresh_token_secret_id IN (v_a.vault_access_token_secret_id,v_a.vault_refresh_token_secret_id))) THEN
    RETURN QUERY SELECT 'CREDENTIAL_UNAVAILABLE'::text,NULL::text,NULL::bigint; RETURN; END IF;
  SELECT s.name INTO v_name FROM vault.secrets s WHERE s.id=v_a.vault_access_token_secret_id;
  SELECT s.name INTO v_name2 FROM vault.secrets s WHERE s.id=v_a.vault_refresh_token_secret_id;
  IF v_name IS DISTINCT FROM v_a.id||'_access_token' OR (p_provider='x' AND v_name2 IS DISTINCT FROM v_a.id||'_refresh_token') THEN
    RETURN QUERY SELECT 'CREDENTIAL_UNAVAILABLE'::text,NULL::text,NULL::bigint; RETURN; END IF;
  SELECT d.decrypted_secret INTO v_token FROM vault.decrypted_secrets d WHERE d.id=v_a.vault_access_token_secret_id;
  IF v_token IS NULL OR v_token !~ '^[!-~]+$' OR length(v_token) NOT BETWEEN 16 AND 4096 THEN
    RETURN QUERY SELECT 'CREDENTIAL_UNAVAILABLE'::text,NULL::text,NULL::bigint; RETURN; END IF;
  RETURN QUERY SELECT 'ok'::text,v_token,v_gen;
EXCEPTION WHEN lock_not_available THEN RETURN QUERY SELECT 'CREDENTIAL_BUSY'::text,NULL::text,NULL::bigint;
  WHEN OTHERS THEN RETURN QUERY SELECT 'CREDENTIAL_UNAVAILABLE'::text,NULL::text,NULL::bigint;
END; $$;
REVOKE ALL ON FUNCTION postona_ai.send_credential_read_v2(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.send_credential_read_v2(uuid,text,text) TO postona_ai_g4_owner;
GRANT postona_ai_g4_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
GRANT CREATE ON SCHEMA postona_ai TO postona_ai_g4_owner;
SET LOCAL ROLE postona_ai_g4_owner;
CREATE OR REPLACE FUNCTION postona_ai.g4_send_credential_source_v2(p_user uuid,p_provider text,p_social_account_id text)
RETURNS TABLE(code text,access_token text,refresh_generation bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
  SELECT * FROM postona_ai.send_credential_read_v2(p_user,p_provider,p_social_account_id);
$$;
RESET ROLE;
REVOKE CREATE ON SCHEMA postona_ai FROM postona_ai_g4_owner;
REVOKE postona_ai_g4_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
COMMIT;
