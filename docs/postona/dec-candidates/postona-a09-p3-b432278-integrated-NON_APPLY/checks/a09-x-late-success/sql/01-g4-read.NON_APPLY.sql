BEGIN;
DO $hold$ BEGIN
  RAISE EXCEPTION 'POSTONA_A09_X_LATE_G4_NON_APPLY' USING ERRCODE = '42501';
END $hold$;

-- G4 owner candidate: resolve the attempt from the historical source. The
-- original receipt store and its limited reader LOGIN are not adopted.
-- The reader must capture its own RR read-only snapshot and original capture
-- commit visibility, on a physically independent session.
CREATE FUNCTION private.postona_x_daily_result_evidence_read_v1(p_attempt uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $read$
DECLARE
  v_reader CONSTANT name := NULL;
BEGIN
  IF p_attempt IS NULL OR v_reader IS NULL OR SESSION_USER IS DISTINCT FROM v_reader
     OR pg_catalog.current_setting('transaction_read_only') <> 'on'
     OR pg_catalog.current_setting('transaction_isolation') <> 'repeatable read'
  THEN RAISE EXCEPTION 'POSTONA_A09_X_LATE_G4_READER_UNADOPTED' USING ERRCODE = '42501'; END IF;
  RAISE EXCEPTION 'POSTONA_A09_X_LATE_G4_CAPTURE_SOURCE_UNADOPTED' USING ERRCODE = '42501';
END $read$;
REVOKE ALL ON FUNCTION private.postona_x_daily_result_evidence_read_v1(uuid) FROM PUBLIC;
ROLLBACK;
