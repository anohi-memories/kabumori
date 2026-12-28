-- M9, design 92 §3. Install initial budget policies before this candidate.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';

DO $$
BEGIN
  IF session_user <> current_user OR (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) IS DISTINCT FROM false
    OR EXISTS (SELECT FROM unnest(ARRAY['ai_ledger.budget_policies','ai_ledger.billing_observations']) t
      WHERE (SELECT relowner FROM pg_class WHERE oid=to_regclass(t)) IS DISTINCT FROM current_user::regrole::oid)
  THEN RAISE EXCEPTION 'POSTONA_M9_LEDGER_OWNER_REQUIRED'; END IF;
END;
$$;

CREATE FUNCTION ai_ledger.check_note_word() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  -- Keep legacy text untouched on cap changes and pauses. Erasure may clear it.
  IF TG_OP = 'UPDATE' AND NEW.note IS NOT DISTINCT FROM OLD.note THEN RETURN NEW; END IF;
  IF NEW.note IS NULL OR NEW.note COLLATE "C" = '' THEN RETURN NEW; END IF;
  IF TG_RELID = 'ai_ledger.budget_policies'::regclass
     AND NEW.note COLLATE "C" IN ('TEST_CAP','DAILY_BRAKE','NORMAL_CAP','PAUSED') THEN RETURN NEW; END IF;
  IF TG_RELID = 'ai_ledger.billing_observations'::regclass
     AND NEW.note COLLATE "C" IN ('CONSOLE','COST_API','INVOICE','CORRECTION') THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'AI_LEDGER_NOTE_WORD_INVALID' USING ERRCODE = '22023';
END;
$$;
REVOKE ALL ON FUNCTION ai_ledger.check_note_word() FROM PUBLIC, anon, authenticated, service_role;

DO $$
DECLARE f regprocedure := 'ai_ledger.check_note_word()'::regprocedure;
BEGIN
  IF EXISTS (SELECT FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
             WHERE p.oid=f AND a.grantee<>p.proowner)
    OR EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r
               WHERE has_function_privilege(r,f,'EXECUTE'))
  THEN RAISE EXCEPTION 'POSTONA_M9_NOTE_EXECUTE_DENIED'; END IF;
END;
$$;

CREATE TRIGGER budget_policies_note_word BEFORE INSERT OR UPDATE OF note ON ai_ledger.budget_policies
  FOR EACH ROW EXECUTE FUNCTION ai_ledger.check_note_word();
-- The existing append-only trigger still refuses all billing updates.
CREATE TRIGGER billing_observations_note_word BEFORE INSERT OR UPDATE OF note ON ai_ledger.billing_observations
  FOR EACH ROW EXECUTE FUNCTION ai_ledger.check_note_word();
COMMIT;
