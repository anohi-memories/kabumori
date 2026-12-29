-- SQL 24: bind cleanup to the caller's live operation. Requires 18 and the
-- common ownership migrations. Does not depend on candidate 23.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';

DO $$
DECLARE f regprocedure;
BEGIN
  IF current_user <> session_user OR (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) THEN
    RAISE EXCEPTION 'CLEANUP_OWNER_REQUIRED';
  END IF;
  FOREACH f IN ARRAY ARRAY['public.postona_ai_service_end_erase(uuid)'::regprocedure,
      'public.cleanup_threads_provider_footprint(uuid)'::regprocedure,
      'public.withdraw_kabumori_service(uuid)'::regprocedure] LOOP
    IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=f AND proowner=current_user::regrole AND prosecdef)
       OR NOT has_function_privilege('service_role', f, 'EXECUTE')
       OR has_function_privilege('public', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'CLEANUP_PRECONDITION';
    END IF;
  END LOOP;
  PERFORM 'public.common_account_ai_ledger_erase(uuid,uuid,uuid)'::regprocedure;
END;
$$;

-- Login -> account -> entitlements -> parent -> service. Keep all locks
-- through the old owner's implementation and its read-back. No lease refresh.
CREATE FUNCTION postona_ai.lock_cleanup_owner_v2(
  p_user_id uuid, p_operation_id uuid, p_lease uuid,
  p_account_operation_id uuid, p_account_lease uuid, p_target text
) RETURNS timestamptz
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  acct public.common_accounts;
  entitlement text;
  parent private.account_lifecycle_operations;
  child private.account_lifecycle_operations;
  deadline timestamptz;
BEGIN
  IF p_user_id IS NULL OR p_operation_id IS NULL OR p_lease IS NULL
     OR (p_account_operation_id IS NULL) <> (p_account_lease IS NULL) THEN
    RETURN NULL;
  END IF;
  acct := private.account_lifecycle_lock(p_user_id, false);
  IF acct.user_id IS NULL THEN RETURN NULL; END IF;
  -- The standalone withdrawal may need to create its entitlement in the nested call.
  PERFORM 1 FROM public.service_entitlements WHERE user_id=p_user_id
    ORDER BY service_key FOR UPDATE;
  SELECT status INTO entitlement FROM public.service_entitlements
   WHERE user_id=p_user_id AND service_key='x_autopost';

  -- Parent-only Threads cleanup covers a leftover connection with no active service.
  IF p_target = 'common' OR p_account_operation_id IS NOT NULL
     OR (p_target='threads' AND acct.status='deleting' AND (entitlement IS NULL OR entitlement='ended')) THEN
    IF acct.status IS DISTINCT FROM 'deleting' THEN RETURN NULL; END IF;
    SELECT * INTO parent FROM private.account_lifecycle_operations
     WHERE id=coalesce(p_account_operation_id,p_operation_id) AND user_id=p_user_id
       AND operation_type='account_deletion' AND status='in_progress' AND current_step='cleanup'
     FOR UPDATE;
    IF NOT FOUND OR parent.owner_lease IS DISTINCT FROM coalesce(p_account_lease,p_lease)
       OR parent.owner_lease_expires_at IS NULL THEN RETURN NULL; END IF;
    deadline := parent.owner_lease_expires_at;
  ELSIF acct.status IS DISTINCT FROM 'active' THEN
    RETURN NULL;
  END IF;

  IF p_target = 'common' THEN
    -- Only the common operation is allowed to withdraw the other service.
    IF p_account_operation_id IS NOT NULL THEN RETURN NULL; END IF;
  ELSIF p_target = 'ai' OR p_account_operation_id IS NOT NULL OR deadline IS NULL THEN
    IF entitlement IS DISTINCT FROM 'deleting' THEN RETURN NULL; END IF;
    SELECT * INTO child FROM private.account_lifecycle_operations
     WHERE id=p_operation_id AND user_id=p_user_id AND operation_type='service_deletion'
       AND service_key='x_autopost' AND status='in_progress' FOR UPDATE;
    IF NOT FOUND OR child.owner_lease IS DISTINCT FROM p_lease
       OR child.owner_lease_expires_at IS NULL THEN RETURN NULL; END IF;
    deadline := least(deadline,child.owner_lease_expires_at);
  END IF;
  IF deadline IS NULL OR deadline <= clock_timestamp() THEN RETURN NULL; END IF;
  RETURN deadline;
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.lock_cleanup_owner_v2(uuid,uuid,uuid,uuid,uuid,text)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.cleanup_threads_provider_footprint(
  p_user_id uuid, p_operation_id uuid, p_lease uuid,
  p_account_operation_id uuid, p_account_lease uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  deadline timestamptz;
  result jsonb;
BEGIN
  deadline := postona_ai.lock_cleanup_owner_v2(
    p_user_id,p_operation_id,p_lease,p_account_operation_id,p_account_lease,'threads');
  IF deadline IS NULL THEN RETURN '{"outcome":"blocked","code":"LEASE_NOT_HELD"}'; END IF;
  result := public.cleanup_threads_provider_footprint(p_user_id);
  -- Roll back even a completed nested RPC if a later lock wait exhausted the claim.
  IF deadline <= clock_timestamp() THEN RAISE SQLSTATE 'P2401'; END IF;
  RETURN result;
EXCEPTION
  WHEN SQLSTATE 'P2401' THEN RETURN '{"outcome":"blocked","code":"LEASE_NOT_HELD"}';
  WHEN lock_not_available OR deadlock_detected THEN RETURN '{"outcome":"blocked","code":"BUSY"}';
END;
$$;

CREATE FUNCTION public.postona_ai_service_end_erase(
  p_user_id uuid, p_operation_id uuid, p_lease uuid,
  p_account_operation_id uuid, p_account_lease uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  deadline timestamptz;
  result jsonb;
BEGIN
  deadline := postona_ai.lock_cleanup_owner_v2(
    p_user_id,p_operation_id,p_lease,p_account_operation_id,p_account_lease,'ai');
  IF deadline IS NULL THEN RETURN '{"code":"LEASE_NOT_HELD"}'; END IF;
  result := public.postona_ai_service_end_erase(p_user_id);
  -- Roll back even a completed nested RPC if a later lock wait exhausted the claim.
  IF deadline <= clock_timestamp() THEN RAISE SQLSTATE 'P2401'; END IF;
  RETURN result;
EXCEPTION
  WHEN SQLSTATE 'P2401' THEN RETURN '{"code":"LEASE_NOT_HELD"}';
  WHEN lock_not_available OR deadlock_detected THEN RETURN '{"code":"BUSY"}';
END;
$$;

CREATE FUNCTION public.withdraw_owned_kabumori_service(
  p_user_id uuid, p_operation_id uuid, p_lease uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  deadline timestamptz;
  result jsonb;
BEGIN
  deadline := postona_ai.lock_cleanup_owner_v2(
    p_user_id,p_operation_id,p_lease,NULL,NULL,'common');
  IF deadline IS NULL THEN RETURN '{"status":"LEASE_NOT_HELD"}'; END IF;
  result := public.withdraw_kabumori_service(p_user_id);
  -- Roll back even a completed nested RPC if a later lock wait exhausted the claim.
  IF deadline <= clock_timestamp() THEN RAISE SQLSTATE 'P2401'; END IF;
  RETURN result;
EXCEPTION
  WHEN SQLSTATE 'P2401' THEN RETURN '{"status":"LEASE_NOT_HELD"}';
  WHEN lock_not_available OR deadlock_detected THEN RETURN '{"status":"busy"}';
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_threads_provider_footprint(uuid), public.postona_ai_service_end_erase(uuid)
  FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.cleanup_threads_provider_footprint(uuid,uuid,uuid,uuid,uuid),
  public.postona_ai_service_end_erase(uuid,uuid,uuid,uuid,uuid),
  public.withdraw_owned_kabumori_service(uuid,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.cleanup_threads_provider_footprint(uuid,uuid,uuid,uuid,uuid),
  public.postona_ai_service_end_erase(uuid,uuid,uuid,uuid,uuid),
  public.withdraw_owned_kabumori_service(uuid,uuid,uuid)
  TO service_role;

DO $$
DECLARE f regprocedure;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.cleanup_threads_provider_footprint(uuid)'::regprocedure,
      'public.postona_ai_service_end_erase(uuid)'::regprocedure] LOOP
    IF has_function_privilege('service_role', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'LEGACY_CLEANUP_STILL_GRANTED';
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.cleanup_threads_provider_footprint(uuid,uuid,uuid,uuid,uuid)'::regprocedure,
      'public.postona_ai_service_end_erase(uuid,uuid,uuid,uuid,uuid)'::regprocedure,
      'public.withdraw_owned_kabumori_service(uuid,uuid,uuid)'::regprocedure] LOOP
    IF NOT has_function_privilege('service_role', f, 'EXECUTE')
       OR EXISTS (SELECT FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
                   WHERE p.oid=f AND a.grantee<>p.proowner
                     AND (a.grantee<>'service_role'::regrole OR a.privilege_type<>'EXECUTE' OR a.is_grantable)) THEN
      RAISE EXCEPTION 'OWNED_CLEANUP_GRANT';
    END IF;
  END LOOP;
END;
$$;
COMMIT;
