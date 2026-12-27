-- SQL 19: common deletion only. Shared ledger helpers retain their own guards.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';

DO $$
BEGIN
  IF session_user <> current_user OR (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) IS DISTINCT FROM false
    OR EXISTS (SELECT FROM unnest(ARRAY['ai_ledger','ai_calls','private']) s
               WHERE (SELECT nspowner FROM pg_namespace WHERE nspname=s) IS DISTINCT FROM current_user::regrole::oid)
    OR EXISTS (SELECT FROM unnest(ARRAY['public.ai_calls_forget_user(jsonb)','public.ai_calls_forget_system_brand(jsonb)',
       'public.ai_ledger_erase_user(jsonb)','public.ai_ledger_user_footprint(jsonb)',
       'private.account_lifecycle_owned_operation(uuid,uuid,uuid)','public.social_mobile_account_deletion_workspace(uuid)']) f
       WHERE (SELECT proowner FROM pg_proc WHERE oid=to_regprocedure(f)) IS DISTINCT FROM current_user::regrole::oid)
  THEN RAISE EXCEPTION 'POSTONA_M8_OWNER_MISMATCH'; END IF;
END;
$$;

CREATE FUNCTION public.common_account_ai_ledger_remaining(p_user_id uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER STRICT SET search_path = ''
AS $$
  -- Count the union once. A foreign user call tagged with this workspace
  -- blocks completion but must never be deleted by the system-brand RPC.
  SELECT (SELECT count(*) FROM ai_calls.consumer_calls c
          WHERE c.user_id=p_user_id OR c.brand_ref=public.social_mobile_account_deletion_workspace(p_user_id))
       + (SELECT count(*) FROM ai_ledger.reservations WHERE user_id=p_user_id)
       + (SELECT count(*) FROM ai_ledger.usage_events WHERE user_id=p_user_id)
       + (SELECT count(*) FROM ai_ledger.budget_buckets WHERE user_id=p_user_id)
       + (SELECT count(*) FROM ai_ledger.budget_policies WHERE scope_user_id=p_user_id
          OR ai_ledger.mentions_user(policy_key,p_user_id) OR ai_ledger.mentions_user(note,p_user_id))
$$;

CREATE FUNCTION public.common_account_ai_ledger_erase(p_user_id uuid,p_operation_id uuid,p_lease_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s'
AS $$
DECLARE
  op private.account_lifecycle_operations;
  workspace text;
  person jsonb;
  system_calls jsonb;
  erased jsonb;
  footprint jsonb;
  arg jsonb := jsonb_build_object('user_id',p_user_id);
BEGIN
  IF p_user_id IS NULL OR p_operation_id IS NULL OR p_lease_token IS NULL THEN
    RETURN '{"code":"lease_lost"}';
  END IF;
  -- Match the deletion saga's lock order, then hold ownership until commit.
  PERFORM private.account_lifecycle_lock(p_user_id,false);
  SELECT * INTO op FROM private.account_lifecycle_operations
   WHERE id=p_operation_id AND user_id=p_user_id AND operation_type='account_deletion'
     AND status='in_progress' AND owner_lease=p_lease_token FOR UPDATE;
  IF NOT FOUND OR op.owner_lease_expires_at IS NULL OR op.owner_lease_expires_at<=clock_timestamp() THEN
    RETURN '{"code":"lease_lost"}';
  END IF;
  workspace := public.social_mobile_account_deletion_workspace(p_user_id);
  PERFORM public.social_mobile_account_deletion_workspace_lock(workspace);
  IF NOT EXISTS (SELECT FROM public.common_accounts WHERE user_id=p_user_id AND status='deleting')
     OR EXISTS (SELECT FROM public.service_entitlements WHERE user_id=p_user_id AND status IS DISTINCT FROM 'ended')
     OR EXISTS (SELECT FROM public.brands WHERE id=workspace) THEN
    RETURN '{"code":"not_ready"}';
  END IF;
  IF EXISTS (SELECT FROM ai_calls.consumer_calls WHERE state='acquired'
             AND (user_id=p_user_id OR (subject_kind='system' AND brand_ref=workspace)))
     OR EXISTS (SELECT FROM ai_ledger.reservations WHERE user_id=p_user_id AND status IN ('reserved','sent')) THEN
    RETURN '{"code":"busy"}';
  END IF;

  -- A subtransaction is essential: even forget_system_brand may have
  -- removed completed calls before reporting a concurrent acquisition.
  person := public.ai_calls_forget_user(arg);
  system_calls := public.ai_calls_forget_system_brand(jsonb_build_object('brand_ref',workspace));
  IF person->>'reason'='CALLS_IN_FLIGHT' OR system_calls->>'reason'='CALLS_IN_FLIGHT' THEN
    RAISE SQLSTATE 'P1901';
  END IF;
  IF person->'forgotten' IS DISTINCT FROM 'true'::jsonb OR system_calls->'forgotten' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE SQLSTATE 'P1902';
  END IF;
  erased := public.ai_ledger_erase_user(arg);
  IF erased->>'reason'='LEDGER_IN_FLIGHT' THEN RAISE SQLSTATE 'P1901'; END IF;
  IF erased->'erased' IS DISTINCT FROM 'true'::jsonb THEN RAISE SQLSTATE 'P1902'; END IF;

  footprint := public.ai_ledger_user_footprint(arg||jsonb_build_object('brand_ref',workspace));
  IF footprint IS DISTINCT FROM '{"reservations":0,"usage_events":0,"budget_buckets":0,"budget_policies":0,"policy_mentions":0,"call_rows":0,"brand_call_rows":0}'::jsonb THEN
    RAISE SQLSTATE 'P1902';
  END IF;
  IF op.owner_lease_expires_at<=clock_timestamp() THEN RAISE SQLSTATE 'P1903'; END IF;
  RETURN jsonb_build_object('code','ok','calls',(person->>'deleted')::bigint+(system_calls->>'deleted')::bigint,
    'reservations',erased->'reservations','usage_events',erased->'usage_events',
    'budget_buckets',erased->'budget_buckets','budget_policies',erased->'budget_policies');
EXCEPTION
  WHEN lock_not_available OR SQLSTATE 'P1901' THEN RETURN '{"code":"busy"}';
  WHEN SQLSTATE 'P1902' THEN RETURN '{"code":"remains"}';
  WHEN SQLSTATE 'P1903' THEN RETURN '{"code":"lease_lost"}';
END;
$$;

REVOKE ALL ON FUNCTION public.common_account_ai_ledger_erase(uuid,uuid,uuid),
 public.common_account_ai_ledger_remaining(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.common_account_ai_ledger_erase(uuid,uuid,uuid),
 public.common_account_ai_ledger_remaining(uuid) TO service_role;

DO $$
DECLARE
  f regprocedure;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.common_account_ai_ledger_erase(uuid,uuid,uuid)'::regprocedure,
                           'public.common_account_ai_ledger_remaining(uuid)'::regprocedure] LOOP
    IF EXISTS (SELECT FROM pg_proc p,aclexplode(p.proacl) a WHERE p.oid=f AND a.grantee<>p.proowner
               AND (a.grantee<>'service_role'::regrole OR a.privilege_type<>'EXECUTE' OR a.is_grantable))
       OR NOT has_function_privilege('service_role',f,'EXECUTE')
       OR EXISTS (SELECT FROM pg_roles r WHERE r.rolname IN ('authenticated','anon')
                   AND has_function_privilege(r.oid,f,'EXECUTE')) THEN
      RAISE EXCEPTION 'POSTONA_M8_LEDGER_ACL';
    END IF;
  END LOOP;
END;
$$;
COMMIT;
