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
      AND encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') = '4104c4d611eae878d202c25f26d17e883b4d42a0cdc5f821296597a457dfee7e'
  ) THEN
    RAISE EXCEPTION 'POSTONA_M7_DELETION_SCOPE_CHANGED';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    WHERE p.oid = to_regprocedure('public.postona_ai_unconfirmed_threads_v2(uuid)')
      AND p.proowner = current_user::regrole
      AND p.prosecdef AND p.provolatile = 's' AND p.prorettype = 'integer'::regtype
      AND p.proconfig = ARRAY['search_path=""']
      AND encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') = 'f6fe947d171fdfc2877e49de61abf186cefff7bcfb0db313d7d979752c998da2'
  ) THEN
    RAISE EXCEPTION 'POSTONA_M7_THREADS_COUNT_CHANGED';
  END IF;
END;
$$;

DROP TRIGGER social_mobile_deletion_lifecycle_required ON public.social_mobile_account_deletions;
DROP FUNCTION private.guard_social_mobile_deletion_lifecycle();

REVOKE EXECUTE ON FUNCTION public.threads_provider_connection_state(uuid) FROM service_role;
REVOKE EXECUTE ON FUNCTION public.cleanup_threads_provider_footprint(uuid) FROM service_role;

DROP FUNCTION public.postona_ai_unconfirmed_threads_v2(uuid);

CREATE OR REPLACE FUNCTION public.social_mobile_account_deletion_scope(p_user_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ select case when exists (select 1 from public.profiles where id = p_user_id) then 'social_only' else 'social_and_login' end $$;

COMMIT;
