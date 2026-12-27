-- Additional ACL checks for M3a's public entry and evidence table.
DO $$
DECLARE v_oid oid:='public.postona_ai_service_end_erase(uuid)'::regprocedure;
BEGIN
  IF NOT EXISTS (
      SELECT 1 FROM pg_proc p WHERE p.oid=v_oid AND p.proowner='kb_postona_rb41_owner'::regrole
        AND p.prosecdef AND p.proconfig @> ARRAY['search_path=""','lock_timeout=3s']::text[])
     OR (SELECT array_agg(pg_get_userbyid(a.grantee) ORDER BY a.grantee) FROM pg_proc p
         CROSS JOIN LATERAL aclexplode(p.proacl) a WHERE p.oid=v_oid AND a.grantee<>p.proowner)
          IS DISTINCT FROM ARRAY['service_role'::name]
     OR EXISTS (SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
                WHERE p.oid=v_oid AND a.grantee<>p.proowner AND a.is_grantable)
     OR NOT has_function_privilege('service_role',v_oid,'EXECUTE')
     OR EXISTS (SELECT 1 FROM pg_roles r WHERE rolname IN ('anon','authenticated','authenticator',
          'postona_resv_api','postona_resv_worker','postona_ai_daily_runner','postona_x_refresh_runner',
          'postona_ai_stop_owner','postona_ai_g3_owner','postona_ai_g4_owner','postona_ai_g5_owner')
        AND has_function_privilege(r.oid,v_oid,'EXECUTE')) THEN
    RAISE EXCEPTION 'M3A_PUBLIC_ERASE_ACL';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid='postona_ai.unconfirmed_posts_v2'::regclass
      AND relowner='kb_postona_rb41_owner'::regrole AND relrowsecurity)
     OR (SELECT count(*) FROM pg_trigger WHERE tgname='postona_ai_v2_unconfirmed_keep' AND tgenabled='O')<>2
     OR (SELECT count(*) FROM pg_trigger WHERE tgname='postona_ai_v2_claimed_delete' AND tgenabled='O')<>2
     OR (SELECT count(*) FROM pg_trigger WHERE tgname IN ('postona_ai_v2_service_end','postona_ai_v2_account_delete') AND tgenabled='O')<>2 THEN
    RAISE EXCEPTION 'M3A_EVIDENCE_OR_GUARDS';
  END IF;
END;
$$;
