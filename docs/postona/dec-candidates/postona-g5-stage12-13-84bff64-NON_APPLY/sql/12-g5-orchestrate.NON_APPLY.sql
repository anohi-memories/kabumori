-- G5 forward 12 review candidate, authorization portion only.
-- The daily orchestration entry remains unbound.
BEGIN ISOLATION LEVEL READ COMMITTED;

DO $non_apply$
BEGIN
  RAISE EXCEPTION 'POSTONA_X_G5_FORWARD12_NON_APPLY' USING ERRCODE = '42501';
END;
$non_apply$;

DO $preflight$
DECLARE
  v_owner oid := (CURRENT_USER::pg_catalog.regrole)::oid;
  v_source record;
  v_proc pg_catalog.pg_proc;
BEGIN
  IF pg_catalog.current_setting('server_version_num')::integer / 10000 <> 17
     OR NOT EXISTS (
       SELECT FROM pg_catalog.pg_roles r WHERE r.oid = v_owner
         AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole)
     )
     OR EXISTS (
       SELECT FROM pg_catalog.pg_proc p
       JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'private' AND p.proname = 'postona_x_daily_g5_lifecycle_v1'
     )
  THEN
    RAISE EXCEPTION 'POSTONA_X_G5_FORWARD12_OWNER_OR_NAME_REFUSED' USING ERRCODE = '42501';
  END IF;

  FOR v_source IN
    SELECT * FROM (VALUES
      ('private.account_lifecycle_lock(uuid,boolean,boolean)', 'public.common_accounts', 'v',
       ARRAY['search_path=""'], 'false', 'fc6e8c2f083a832c3819903c7dd002deef082f2eacd689c7a0162c56350d7597'),
      ('private.account_lifecycle_service_state_refusal(uuid,text)', 'text', 'v',
       ARRAY['search_path=""', 'lock_timeout=3s'], NULL, 'bf0f49823a1de26cad2f5fc264c3fe1ab2d6020e455f7886154bf308e3253b3a'),
      ('private.postona_personal_worker_verdict(uuid,text,text,bigint)', 'text', 's',
       ARRAY['search_path=""', 'row_security=off'], NULL, '25f2aff5e334502eeaac66c2f17c66883f1f945705a0cd4971dea73b0e6a529e')
    ) AS expected(signature, result_type, volatility, config, default_expression, body_sha256)
  LOOP
    SELECT * INTO v_proc FROM pg_catalog.pg_proc p
     WHERE p.oid = pg_catalog.to_regprocedure(v_source.signature);
    IF NOT FOUND
       OR v_proc.proowner IS DISTINCT FROM v_owner
       OR v_proc.prosecdef IS NOT TRUE
       OR v_proc.prokind <> 'f'
       OR v_proc.proretset
       OR v_proc.provolatile::text IS DISTINCT FROM v_source.volatility
       OR v_proc.prorettype IS DISTINCT FROM pg_catalog.to_regtype(v_source.result_type)::oid
       OR v_proc.prolang IS DISTINCT FROM (SELECT oid FROM pg_catalog.pg_language WHERE lanname = 'plpgsql')
       OR v_proc.proconfig IS DISTINCT FROM v_source.config
       OR pg_catalog.pg_get_expr(v_proc.proargdefaults, 0::oid) IS DISTINCT FROM v_source.default_expression
       OR EXISTS (
         SELECT FROM pg_catalog.pg_proc p
         WHERE p.pronamespace = v_proc.pronamespace AND p.proname = v_proc.proname AND p.oid <> v_proc.oid
       )
       OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_proc.prosrc, 'UTF8')), 'hex')
          IS DISTINCT FROM v_source.body_sha256
       OR v_proc.proacl IS DISTINCT FROM ARRAY[pg_catalog.format('%I=X/%I', CURRENT_USER, CURRENT_USER)::aclitem]
       OR EXISTS (
         SELECT FROM pg_catalog.pg_roles r
         WHERE r.rolname IN ('anon', 'authenticated', 'service_role', 'authenticator')
           AND (pg_catalog.has_function_privilege(r.oid, v_proc.oid, 'EXECUTE')
                OR pg_catalog.pg_has_role(r.oid, v_owner, 'MEMBER'))
       )
    THEN
      RAISE EXCEPTION 'POSTONA_X_G5_FORWARD12_SOURCE_DRIFT: %', v_source.signature USING ERRCODE = '42501';
    END IF;
  END LOOP;
END;
$preflight$;

-- Owner-internal component. Inputs must come from the future verified daily
-- binding. A positive result covers lifecycle and workspace eligibility only.
CREATE FUNCTION private.postona_x_daily_g5_lifecycle_v1(
  p_user_id uuid, p_workspace_id text, p_expected_lifecycle_version bigint
)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $adapter$
BEGIN
  IF p_user_id IS NULL OR p_workspace_id IS NULL
     OR p_expected_lifecycle_version IS NULL OR p_expected_lifecycle_version < 1
     OR pg_catalog.current_setting('transaction_isolation') IS DISTINCT FROM 'read committed'
     OR pg_catalog.current_setting('transaction_read_only') IS DISTINCT FROM 'off'
     OR pg_catalog.current_setting('session_replication_role') IS DISTINCT FROM 'origin'
  THEN
    RETURN false;
  END IF;

  IF private.account_lifecycle_service_state_refusal(p_user_id, 'x_autopost'::text) IS NOT NULL THEN
    RETURN false;
  END IF;

  -- A separate statement after the locking call gets a fresh RC snapshot.
  RETURN private.postona_personal_worker_verdict(
    p_user_id, p_workspace_id, 'x_autopost'::text, p_expected_lifecycle_version
  ) IS NOT DISTINCT FROM 'active';
END;
$adapter$;

REVOKE ALL ON FUNCTION private.postona_x_daily_g5_lifecycle_v1(uuid,text,bigint) FROM PUBLIC;

DO $postflight$
DECLARE
  v_adapter regprocedure := pg_catalog.to_regprocedure('private.postona_x_daily_g5_lifecycle_v1(uuid,text,bigint)');
  v_owner oid := (CURRENT_USER::pg_catalog.regrole)::oid;
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc p
    WHERE p.oid = v_adapter AND p.proowner = v_owner AND p.prosecdef IS FALSE
      AND p.prokind = 'f' AND p.proretset IS FALSE AND p.provolatile = 'v'
      AND p.prorettype = 'boolean'::pg_catalog.regtype::oid
      AND p.prolang = (SELECT oid FROM pg_catalog.pg_language WHERE lanname = 'plpgsql')
      AND p.proargnames = ARRAY['p_user_id', 'p_workspace_id', 'p_expected_lifecycle_version']::text[]
      AND p.pronargdefaults = 0 AND p.proconfig = ARRAY['search_path=""']::text[]
      AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc, 'UTF8')), 'hex')
          = 'b1157de7d83072108f809347adcafed06fcd7bbe62b1b6d79e6a78f837e8dbfe'
      AND p.proacl = ARRAY[pg_catalog.format('%I=X/%I', CURRENT_USER, CURRENT_USER)::aclitem]
  ) OR EXISTS (
    SELECT FROM pg_catalog.pg_roles r
    WHERE r.rolname IN ('anon', 'authenticated', 'service_role', 'authenticator')
      AND (pg_catalog.has_function_privilege(r.oid, v_adapter, 'EXECUTE')
           OR pg_catalog.pg_has_role(r.oid, v_owner, 'MEMBER'))
  ) THEN
    RAISE EXCEPTION 'POSTONA_X_G5_FORWARD12_ADAPTER_ACL_REFUSED' USING ERRCODE = '42501';
  END IF;
END;
$postflight$;

ROLLBACK;
