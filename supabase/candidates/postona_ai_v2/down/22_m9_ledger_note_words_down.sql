-- Roll back only the M9 note vocabulary. Existing rows remain unchanged.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
DO $$
BEGIN
  IF session_user <> current_user OR (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) IS DISTINCT FROM false
    OR (SELECT proowner FROM pg_proc WHERE oid='ai_ledger.check_note_word()'::regprocedure)
       IS DISTINCT FROM current_user::regrole::oid
  THEN RAISE EXCEPTION 'POSTONA_M9_LEDGER_OWNER_REQUIRED'; END IF;
END;
$$;
DROP TRIGGER billing_observations_note_word ON ai_ledger.billing_observations;
DROP TRIGGER budget_policies_note_word ON ai_ledger.budget_policies;
DROP FUNCTION ai_ledger.check_note_word();
COMMIT;
