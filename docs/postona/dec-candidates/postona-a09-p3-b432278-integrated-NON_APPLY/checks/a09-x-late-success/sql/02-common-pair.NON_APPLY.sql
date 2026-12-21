BEGIN;
DO $hold$ BEGIN
  RAISE EXCEPTION 'POSTONA_A09_X_LATE_COMMON_NON_APPLY' USING ERRCODE = '42501';
END $hold$;

-- Common Stop owner. This is a historical lookup under the original pair lock,
-- held until the G3 append completes. No current delivery authorization or G4
-- network/reader call belongs here.
CREATE FUNCTION postona_common_stop.daily_ai_reconciliation_context_v1(p_attempt uuid, p_permit uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $pair$
DECLARE
  v_common_owner CONSTANT name := NULL;
  v_reconcile_login CONSTANT name := NULL;
  v_approved_a_scope jsonb; -- Immutable isolated-A authorization for synthetic, non-withdrawn owner.
  a postona_common_stop.daily_ai_starts%ROWTYPE;
BEGIN
  IF v_common_owner IS NULL OR CURRENT_USER IS DISTINCT FROM v_common_owner
     OR v_reconcile_login IS NULL OR SESSION_USER IS DISTINCT FROM v_reconcile_login
     OR v_approved_a_scope IS NULL
  THEN RAISE EXCEPTION 'POSTONA_A09_X_LATE_COMMON_SCOPE_UNADOPTED' USING ERRCODE = '42501'; END IF;

  SELECT d.* INTO STRICT a FROM postona_common_stop.daily_ai_starts d
    WHERE d.attempt_id = p_attempt AND d.permit_id = p_permit FOR UPDATE OF d;
  IF pg_catalog.pg_xact_status(a.start_xid) IS DISTINCT FROM 'committed'
     OR pg_catalog.pg_visible_in_snapshot(a.start_xid, pg_catalog.pg_current_snapshot()) IS NOT TRUE
  THEN RAISE EXCEPTION 'POSTONA_A09_X_LATE_ORIGINAL_START_REFUSED' USING ERRCODE = '42501'; END IF;
  -- Selecting the binding and the compatible terminal state from both
  -- Common Stop sources requires the adopted shared closure contract.
  RAISE EXCEPTION 'POSTONA_A09_X_LATE_COMMON_TERMINAL_SOURCE_UNADOPTED' USING ERRCODE = '42501';
END $pair$;
REVOKE ALL ON FUNCTION postona_common_stop.daily_ai_reconciliation_context_v1(uuid,uuid) FROM PUBLIC;
ROLLBACK;
