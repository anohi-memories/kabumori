-- 29. Initial admission only. Remove this gate separately from the permanent checks in 28.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
-- Verify every pinned body before changing any object.
DO $pin$
DECLARE item record;
BEGIN
  IF (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'M11_OWNER_REQUIRED';
  END IF;
  FOR item IN SELECT * FROM (VALUES
    ('public.start_x_autopost_service()',current_user::text,'de698e360c012d52afcf5ed810728eaacdc52bdc2c813a0fae2772a7e098efd7'),
    ('public.reactivate_x_autopost_service(bigint)',current_user::text,'d008f1d9a5c2442b0213661de287666ffcd15daf9375ce39bc65602af4a795a0'),
    ('private.account_lifecycle_residue(uuid)',current_user::text,'885e4bf8c5e5ad8ef2056f0a4781bef91696f3beec4581958fd296d95a0e66bf')
  ) AS pinned(signature,owner_name,digest) LOOP
    IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=to_regprocedure(item.signature)
        AND proowner=item.owner_name::regrole AND prosecdef
        AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=item.digest) THEN
      RAISE EXCEPTION 'M11_DEFINITION_MISMATCH: %',item.signature;
    END IF;
  END LOOP;
END;
$pin$;

-- No API, operator RPC, service role or workspace-membership policy.
CREATE TABLE private.postona_first_release (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  granted_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK (isfinite(granted_at)),
  revoked_at timestamptz CHECK (isfinite(revoked_at) AND revoked_at >= granted_at),
  approval_number bigint NOT NULL UNIQUE CHECK (approval_number > 0)
);
ALTER TABLE private.postona_first_release ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.postona_first_release FROM PUBLIC,anon,authenticated,service_role;

-- No account creation here. The shared row lock serializes with cancellation
-- through commit. Lock the login first, as the deletion path does.
CREATE FUNCTION private.postona_admitted(p_user uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s'
AS $admission$
BEGIN
  IF p_user IS NULL OR current_setting('transaction_isolation') <> 'read committed' THEN
    RETURN false;
  END IF;
  PERFORM 1 FROM auth.users WHERE id=p_user FOR KEY SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM 1 FROM private.postona_first_release
   WHERE user_id=p_user AND revoked_at IS NULL AND granted_at<=clock_timestamp()
   FOR SHARE;
  RETURN FOUND;
EXCEPTION WHEN OTHERS THEN
  RETURN false;
END;
$admission$;
REVOKE ALL ON FUNCTION private.postona_admitted(uuid) FROM PUBLIC,anon,authenticated,service_role;
DO $closed$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')
      AND (has_table_privilege(oid,'private.postona_first_release','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
           OR has_any_column_privilege(oid,'private.postona_first_release','SELECT,INSERT,UPDATE,REFERENCES')
           OR has_function_privilege(oid,'private.postona_admitted(uuid)','EXECUTE'))) THEN
    RAISE EXCEPTION 'M11_PERMISSION_DRIFT';
  END IF;
END;
$closed$;

-- public.start_x_autopost_service(): retain the existing owner, signature, function configuration and ACL.
DO $edit$
BEGIN
  EXECUTE replace(pg_get_functiondef('public.start_x_autopost_service()'::regprocedure),
    $from$  return private.account_lifecycle_start_service(v_user_id, 'x_autopost');$from$,
    $to$  if private.postona_admitted(v_user_id) is not true then
    return jsonb_build_object('status','blocked','reason','SERVICE_NOT_READY');
  end if;
  return private.account_lifecycle_start_service(v_user_id, 'x_autopost');$to$);
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
        WHERE oid='public.start_x_autopost_service()'::regprocedure) IS DISTINCT FROM 'c1dbc491bc7a508e065b33310ca3b86b956454b5149e1d06a43c0368fe81773b' THEN
    RAISE EXCEPTION 'M11_POSTCONDITION_FAILED';
  END IF;
END;
$edit$;

-- public.reactivate_x_autopost_service(bigint): retain the existing owner, signature, function configuration and ACL.
DO $edit$
BEGIN
  EXECUTE replace(pg_get_functiondef('public.reactivate_x_autopost_service(bigint)'::regprocedure),
    $from$  return private.account_lifecycle_reactivate_service(v_user_id, 'x_autopost', p_expected_lifecycle_version);$from$,
    $to$  if private.postona_admitted(v_user_id) is not true then
    return jsonb_build_object('status','blocked','reason','SERVICE_NOT_READY');
  end if;
  return private.account_lifecycle_reactivate_service(v_user_id, 'x_autopost', p_expected_lifecycle_version);$to$);
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
        WHERE oid='public.reactivate_x_autopost_service(bigint)'::regprocedure) IS DISTINCT FROM 'dfe3773f74a13fd9f21a554af8f6ed42077ee3b0c23dc871eb2b19c70fdadf44' THEN
    RAISE EXCEPTION 'M11_POSTCONDITION_FAILED';
  END IF;
END;
$edit$;

-- private.account_lifecycle_residue(uuid): retain the existing owner, signature, function configuration and ACL.
DO $edit$
BEGIN
  EXECUTE replace(pg_get_functiondef('private.account_lifecycle_residue(uuid)'::regprocedure),
    $from$  v_footprint := private.account_lifecycle_footprint(p_user_id);$from$,
    $to$  if exists (select from private.postona_first_release where user_id = p_user_id) then
    return 'RESIDUAL_ACCOUNT_STATE';
  end if;
  v_footprint := private.account_lifecycle_footprint(p_user_id);$to$);
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
        WHERE oid='private.account_lifecycle_residue(uuid)'::regprocedure) IS DISTINCT FROM '94088a575b79e1c732ac2d3003c8224cc7ab6cafb7b0ae9a619cb09a7c47663d' THEN
    RAISE EXCEPTION 'M11_POSTCONDITION_FAILED';
  END IF;
END;
$edit$;

COMMIT;
