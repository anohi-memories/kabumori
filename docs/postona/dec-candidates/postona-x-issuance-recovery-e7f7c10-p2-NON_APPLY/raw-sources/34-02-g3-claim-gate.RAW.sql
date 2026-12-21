-- Isolated A, G3 owner. Restore the exact fixed definition in the reverse lane.
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '2s';
DO $hold$ BEGIN RAISE EXCEPTION 'POSTONA_X_ATOMIC_G3_CLAIM_FORWARD_NON_APPLY' USING ERRCODE='42501'; END $hold$;
DO $replace$
DECLARE prior pg_catalog.pg_proc; observed pg_catalog.pg_proc;
BEGIN
  SELECT * INTO STRICT prior FROM pg_catalog.pg_proc WHERE oid=pg_catalog.to_regprocedure('private.postona_ai_personal_daily_claim_v1(uuid)');
  IF prior.proowner IS DISTINCT FROM (CURRENT_USER::pg_catalog.regrole)::oid
     OR prior.prosecdef IS DISTINCT FROM false OR prior.provolatile IS DISTINCT FROM 'v'
     OR prior.proconfig IS DISTINCT FROM ARRAY['search_path=""']::text[]
     OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(prior.prosrc,'UTF8')),'hex')
        IS DISTINCT FROM '30b02d9f18c98908d69563d2bfb4bed2fa85bd626a8d1a12c597f4437529459a'
     OR EXISTS (
       SELECT FROM pg_catalog.aclexplode(COALESCE(prior.proacl,pg_catalog.acldefault('f',prior.proowner))) a
       WHERE a.grantee<>prior.proowner OR a.grantor<>prior.proowner
     )
  THEN RAISE EXCEPTION 'POSTONA_X_ATOMIC_CLAIM_PREDECESSOR_DRIFT' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_proc g5 ON g5.proowner=p.proowner
    WHERE p.oid=pg_catalog.to_regprocedure('private.postona_x_generation_context_lock_v1(uuid)')
      AND g5.oid=pg_catalog.to_regprocedure('private.account_lifecycle_service_state_refusal(uuid,text)')
      AND p.proowner<>prior.proowner AND p.prosecdef AND p.provolatile='v'
      AND p.proconfig=ARRAY['search_path=""']::text[]
      AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex')='13b4910223811fca78b07db1d1758f2cf10eb26243ae1b13dc7e8a91753ae937'
  ) THEN RAISE EXCEPTION 'POSTONA_X_SCHEDULE_G5_PREFIX_DRIFT' USING ERRCODE='42501'; END IF;
  EXECUTE $definition$CREATE OR REPLACE FUNCTION private.postona_ai_personal_daily_claim_v1(p_intent_id uuid)
RETURNS TABLE (
  outcome text, run_id uuid, occurrence_id uuid, scheduled_at text,
  consent_id uuid, settings_version text, revocation_version text,
  budget_slot integer
)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = '' AS $claim$
DECLARE
  v_claim_login CONSTANT name := NULL;
BEGIN
  -- Preserve the existing argument name for the same-function replacement.
  -- Its UUID is now the G5 pre-claim schedule key. It is never a run selector.
  IF v_claim_login IS NULL OR SESSION_USER IS DISTINCT FROM v_claim_login
     OR CURRENT_USER IS DISTINCT FROM SESSION_USER
     OR p_intent_id IS NULL OR pg_catalog.pg_is_in_recovery()
     OR pg_catalog.current_setting('transaction_isolation') <> 'read committed'
     OR pg_catalog.current_setting('transaction_read_only') <> 'off'
  THEN RAISE EXCEPTION 'POSTONA_X_SCHEDULE_CLAIM_ACTOR_UNBOUND' USING ERRCODE='42501'; END IF;
  PERFORM private.postona_x_generation_context_lock_v1(p_intent_id);
  -- This remains closed even if a future G5 implementation returns.
  -- Do not fall through to the old multi-owner locks or any G3 write.
  RAISE EXCEPTION 'POSTONA_X_SCHEDULE_G3_HANDOFF_UNBOUND' USING ERRCODE='42501';
END;
$claim$;
$definition$;
  SELECT * INTO STRICT observed FROM pg_catalog.pg_proc WHERE oid=prior.oid;
  IF (observed.proowner,observed.proacl,observed.proargtypes,observed.proargmodes,observed.proargnames,
      observed.proallargtypes,observed.prorettype,observed.proretset,observed.proconfig,
      observed.provolatile,observed.prolang)
     IS DISTINCT FROM (prior.proowner,prior.proacl,prior.proargtypes,prior.proargmodes,prior.proargnames,
      prior.proallargtypes,prior.prorettype,prior.proretset,prior.proconfig,prior.provolatile,prior.prolang)
     OR observed.prosecdef IS DISTINCT FROM false
     OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(observed.prosrc,'UTF8')),'hex')
        IS DISTINCT FROM '016875afdade315a0238f154143800c5ebdd62c4a5bfe3bba79ef689e0f1461f'
  THEN RAISE EXCEPTION 'POSTONA_X_ATOMIC_CLAIM_CATALOG_DRIFT' USING ERRCODE='42501'; END IF;
END $replace$;
ROLLBACK;
