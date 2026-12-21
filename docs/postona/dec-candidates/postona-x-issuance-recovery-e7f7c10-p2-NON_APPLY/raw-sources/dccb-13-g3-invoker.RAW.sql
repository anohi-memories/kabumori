BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '2s';
DO $hold$ BEGIN
  RAISE EXCEPTION 'POSTONA_X_HANDOFF_FINAL_INVOKER_NON_APPLY' USING ERRCODE='42501';
END $hold$;
DO $check$
BEGIN
  IF NOT pg_catalog.current_setting('server_version_num')::integer / 10000 = 17
     OR NOT EXISTS (SELECT FROM pg_catalog.pg_roles r WHERE r.rolname=CURRENT_USER
                 AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole))
     OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc p
    WHERE p.oid=pg_catalog.to_regprocedure('private.postona_x_generation_context_lock_v1(uuid)') AND p.prosecdef IS TRUE
      AND p.provolatile='v' AND p.proconfig=ARRAY['search_path=""']::text[]
      AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex')='73c82aace742cadb189fd6f25e38a5e2b5aa90e24948e19a381093c502326630'
  )
  THEN RAISE EXCEPTION 'POSTONA_X_HANDOFF_OWNER_OR_SOURCE_DRIFT' USING ERRCODE='42501'; END IF;
END $check$;
DO $check$
BEGIN
  IF NOT pg_catalog.current_setting('server_version_num')::integer / 10000 = 17
     OR NOT EXISTS (SELECT FROM pg_catalog.pg_roles r WHERE r.rolname=CURRENT_USER
                 AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole))
     OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc p
    WHERE p.oid=pg_catalog.to_regprocedure('private.postona_ai_personal_daily_claim_v1(uuid)') AND p.proowner=(CURRENT_USER::pg_catalog.regrole)::oid
  )
     OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc p
    WHERE p.oid=pg_catalog.to_regprocedure('private.postona_ai_personal_daily_claim_v1(uuid)') AND p.prosecdef IS FALSE
      AND p.provolatile='v' AND p.proconfig=ARRAY['search_path=""']::text[]
      AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex')='016875afdade315a0238f154143800c5ebdd62c4a5bfe3bba79ef689e0f1461f'
  )
  THEN RAISE EXCEPTION 'POSTONA_X_HANDOFF_OWNER_OR_SOURCE_DRIFT' USING ERRCODE='42501'; END IF;
END $check$;
DO $replace$
DECLARE old_proc pg_catalog.pg_proc; new_proc pg_catalog.pg_proc;
BEGIN
  SELECT * INTO STRICT old_proc FROM pg_catalog.pg_proc WHERE oid=pg_catalog.to_regprocedure('private.postona_ai_personal_daily_claim_v1(uuid)');
  EXECUTE $definition$CREATE OR REPLACE FUNCTION private.postona_ai_personal_daily_claim_v1(p_intent_id uuid)
RETURNS TABLE (
  outcome text, run_id uuid, occurrence_id uuid, scheduled_at text,
  consent_id uuid, settings_version text, revocation_version text,
  budget_slot integer
)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = '' AS $claim$
DECLARE
  v_claim_login CONSTANT name := NULL;
  v_result jsonb;
BEGIN
  -- Preserve the existing argument name for the same-function replacement.
  -- Its UUID is now the G5 pre-claim schedule key. It is never a run selector.
  IF v_claim_login IS NULL OR SESSION_USER IS DISTINCT FROM v_claim_login
     OR CURRENT_USER IS DISTINCT FROM SESSION_USER
     OR p_intent_id IS NULL OR pg_catalog.pg_is_in_recovery()
     OR pg_catalog.current_setting('transaction_isolation') <> 'read committed'
     OR pg_catalog.current_setting('transaction_read_only') <> 'off'
  THEN RAISE EXCEPTION 'POSTONA_X_SCHEDULE_CLAIM_ACTOR_UNBOUND' USING ERRCODE='42501'; END IF;
  v_result := private.postona_x_generation_context_lock_v1(p_intent_id);
  IF v_result->>'outcome' IS NULL OR v_result->>'outcome' NOT IN ('existing','inserted_pending_commit')
     OR (v_result->>'run') IS NULL OR (v_result->>'occurrence') IS NULL
     OR (v_result->>'scheduledAt') IS NULL OR (v_result->>'consent') IS NULL
     OR (v_result->>'settingsVersion') IS NULL OR (v_result->>'revocationVersion') IS NULL
     OR (v_result->>'budgetSlot')::integer IS NULL
  THEN RAISE EXCEPTION 'POSTONA_X_FINAL_RESULT_REFUSED' USING ERRCODE='42501'; END IF;
  RETURN QUERY SELECT v_result->>'outcome',(v_result->>'run')::uuid,(v_result->>'occurrence')::uuid,
    pg_catalog.to_char((v_result->>'scheduledAt')::timestamptz AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    (v_result->>'consent')::uuid,v_result->>'settingsVersion',v_result->>'revocationVersion',
    (v_result->>'budgetSlot')::integer;
END;
$claim$;
$definition$;
  SELECT * INTO STRICT new_proc FROM pg_catalog.pg_proc WHERE oid=old_proc.oid;
  IF (new_proc.proowner,new_proc.proacl,new_proc.proargtypes,new_proc.proargmodes,new_proc.proargnames,
      new_proc.proallargtypes,new_proc.prorettype,new_proc.proretset,new_proc.provolatile,new_proc.prosecdef,new_proc.proconfig)
     IS DISTINCT FROM
     (old_proc.proowner,old_proc.proacl,old_proc.proargtypes,old_proc.proargmodes,old_proc.proargnames,
      old_proc.proallargtypes,old_proc.prorettype,old_proc.proretset,old_proc.provolatile,old_proc.prosecdef,old_proc.proconfig)
     OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(new_proc.prosrc,'UTF8')),'hex')
         IS DISTINCT FROM '5319155370ac040fd64c8410b7178c235f40f8591b8ed23b69513e907156e540'
  THEN RAISE EXCEPTION 'POSTONA_X_FINAL_REPLACE_DRIFT' USING ERRCODE='42501'; END IF;
END $replace$;
ROLLBACK;
