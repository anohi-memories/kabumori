-- Withdraw only the precise closed candidate under its original owner.
BEGIN;

DO $non_apply$
BEGIN
  RAISE EXCEPTION 'POSTONA_X_ISSUANCE_RECOVERY_G3_ROLLBACK_NON_APPLY' USING ERRCODE = '42501';
END;
$non_apply$;

DO $identity$
DECLARE
  v_function oid := pg_catalog.to_regprocedure('private.postona_x_issued_run_evidence_read_v1(uuid,xid8)');
BEGIN
  IF NOT EXISTS (
       SELECT FROM pg_catalog.pg_proc p
       WHERE p.oid = v_function AND p.proowner = (CURRENT_USER::pg_catalog.regrole)::oid
         AND p.prokind = 'f' AND p.prosecdef AND p.provolatile = 's' AND NOT p.proretset
         AND p.prorettype = 'jsonb'::pg_catalog.regtype::oid
         AND p.proconfig = ARRAY['search_path=""']::text[]
         AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc, 'UTF8')), 'hex')
             = '2c01b22065c08eed0369d8e9a6840d01374f12b061f5504de7f47de377d6abd5'
     ) OR EXISTS (
       SELECT FROM pg_catalog.pg_proc p CROSS JOIN LATERAL
         pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
       WHERE p.oid = v_function AND (a.grantee <> p.proowner OR a.grantor <> p.proowner)
     ) OR EXISTS (
       SELECT FROM pg_catalog.pg_roles r WHERE r.rolcanlogin AND NOT r.rolsuper
         AND pg_catalog.has_function_privilege(r.oid, v_function, 'EXECUTE')
     )
  THEN RAISE EXCEPTION 'POSTONA_X_ISSUANCE_RECOVERY_G3_ROLLBACK_IDENTITY_REFUSED' USING ERRCODE = '42501'; END IF;
END;
$identity$;

DROP FUNCTION private.postona_x_issued_run_evidence_read_v1(uuid,xid8) RESTRICT;

ROLLBACK;
