-- POSTONA M7 source candidate. Isolated PG17 only. Design 62 §§3.2–3.4.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';

DO $$
BEGIN
  IF session_user IS DISTINCT FROM current_user
     OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'POSTONA_M7_WORLD_OWNER_REQUIRED';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    WHERE p.oid = to_regprocedure('public.social_mobile_account_deletion_scope(uuid)')
      AND p.proowner = current_user::regrole
      AND p.prosecdef AND p.provolatile = 's' AND p.prorettype = 'text'::regtype
      AND p.proconfig = ARRAY['search_path=""']
      AND encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') = '41736ade68f66f045b516a7bf919014a42d286ebf9126c261b71a4b46dd2cb05'
  ) THEN
    RAISE EXCEPTION 'POSTONA_M7_DELETION_SCOPE_CHANGED';
  END IF;
END;
$$;

-- Keep the existing scope function's ACL and all previously acquired deletion rows.
CREATE OR REPLACE FUNCTION public.social_mobile_account_deletion_scope(p_user_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id)
    OR EXISTS (SELECT 1 FROM public.common_accounts WHERE user_id = p_user_id)
    THEN 'social_only' ELSE 'social_and_login' END;
$$;

-- The only output is the number of still-retained Threads witnesses for the verified subject.
CREATE FUNCTION public.postona_ai_unconfirmed_threads_v2(p_user_id uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT count(*)::integer
  FROM postona_ai.unconfirmed_posts_v2
  WHERE provider = 'threads'
    AND subject_sha256 = public.social_mobile_account_deletion_subject(p_user_id)
    AND expires_at > statement_timestamp();
$$;
REVOKE ALL ON FUNCTION public.postona_ai_unconfirmed_threads_v2(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.postona_ai_unconfirmed_threads_v2(uuid) TO service_role;

DO $$
DECLARE
  v_reader regprocedure := 'public.postona_ai_unconfirmed_threads_v2(uuid)'::regprocedure;
BEGIN
  IF NOT has_function_privilege('service_role', v_reader, 'EXECUTE')
     OR EXISTS (
       SELECT 1
       FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
       WHERE p.oid = v_reader AND a.grantee <> p.proowner
         AND (a.grantee <> 'service_role'::regrole OR a.is_grantable)
     )
     OR EXISTS (
       SELECT 1 FROM pg_roles r
       WHERE r.rolname IN ('anon','authenticated','authenticator')
         AND has_function_privilege(r.oid, v_reader, 'EXECUTE')
     ) THEN
    RAISE EXCEPTION 'POSTONA_M7_THREADS_COUNT_ACL';
  END IF;
END;
$$;


-- Reviewed grant from common_account_provider_registration. Only the two adapter calls are opened to service_role.

do $$
declare
  v_fn regprocedure;
  v_owner oid;
begin
  foreach v_fn in array array[
    to_regprocedure('public.threads_provider_connection_state(uuid)'),
    to_regprocedure('public.cleanup_threads_provider_footprint(uuid)'),
    to_regprocedure('public.threads_cleanup_authorized(uuid)')] loop
    if v_fn is null then
      raise exception 'THREADS_CLEANUP_GRANT_PRECONDITION_FUNCTION_MISSING';
    end if;
    select p.proowner into v_owner from pg_proc p where p.oid = v_fn;
    if v_owner is distinct from (select r.oid from pg_roles r where r.rolname = current_user) then
      raise exception 'THREADS_CLEANUP_GRANT_PRECONDITION_OWNER';
    end if;
    if exists (select 1 from pg_roles r
                where r.rolname in ('anon', 'authenticated', 'service_role', 'authenticator')
                  and has_function_privilege(r.oid, v_fn, 'EXECUTE'))
       or has_function_privilege('public', v_fn, 'EXECUTE') then
      raise exception 'THREADS_CLEANUP_GRANT_PRECONDITION_ALREADY_REACHABLE';
    end if;
  end loop;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    raise exception 'THREADS_CLEANUP_GRANT_PRECONDITION_ROLE';
  end if;
end;
$$;

grant execute on function public.threads_provider_connection_state(uuid) to service_role;
grant execute on function public.cleanup_threads_provider_footprint(uuid) to service_role;

do $$
declare v_fn regprocedure;
begin
  foreach v_fn in array array[
    'public.threads_provider_connection_state(uuid)'::regprocedure,
    'public.cleanup_threads_provider_footprint(uuid)'::regprocedure] loop
    if not has_function_privilege('service_role', v_fn, 'EXECUTE')
       or exists (select 1 from pg_roles r where r.rolname in ('anon', 'authenticated', 'authenticator') and has_function_privilege(r.oid, v_fn, 'EXECUTE'))
       or has_function_privilege('public', v_fn, 'EXECUTE') then
      raise exception 'THREADS_CLEANUP_GRANT_POSTCONDITION';
    end if;
  end loop;
  if exists (select 1 from pg_roles r
              where r.rolname in ('anon', 'authenticated', 'service_role', 'authenticator')
                and has_function_privilege(r.oid, 'public.threads_cleanup_authorized(uuid)'::regprocedure, 'EXECUTE')) then
    raise exception 'THREADS_CLEANUP_GRANT_POSTCONDITION_INTERNAL';
  end if;
end;
$$;


-- Legacy acquire remains available to a live lifecycle owner. An old row may
-- release its lease even after ownership is lost; it cannot acquire a new one.
CREATE FUNCTION private.guard_social_mobile_deletion_lifecycle() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.lease_token IS NOT NULL
     AND private.account_lifecycle_cleanup_authorized(NEW.user_id) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'DELETION_LIFECYCLE_REQUIRED' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.guard_social_mobile_deletion_lifecycle()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER social_mobile_deletion_lifecycle_required
BEFORE INSERT OR UPDATE OF lease_token ON public.social_mobile_account_deletions
FOR EACH ROW EXECUTE FUNCTION private.guard_social_mobile_deletion_lifecycle();

COMMIT;
