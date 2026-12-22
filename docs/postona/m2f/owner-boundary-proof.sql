-- Test-only harmless boolean marker: no credential material returned or read.
BEGIN;
SET LOCAL ROLE kb_postona_rb41_owner;
CREATE FUNCTION postona_ai.survey_acl_marker() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT current_user = 'kb_postona_rb41_owner'
    AND has_schema_privilege(current_user,'vault','USAGE')
    AND has_column_privilege(current_user,'vault.decrypted_secrets','decrypted_secret','SELECT')
    AND has_table_privilege(current_user,'postona_threads_binding.bindings','SELECT')
    AND has_table_privilege(current_user,'public.threads_account_credential_custody','SELECT');
$$;
REVOKE ALL ON FUNCTION postona_ai.survey_acl_marker() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.survey_acl_marker() TO postona_ai_g4_owner;
RESET ROLE;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role','authenticator','postona_resv_worker','postona_resv_api','postona_ai_g3_owner','postona_ai_g5_owner','postona_ai_stop_owner','postona_ai_daily_runner']) r
    WHERE has_function_privilege(r,'postona_ai.survey_acl_marker()','EXECUTE')
  ) THEN RAISE EXCEPTION 'Unexpected EXECUTE privilege'; END IF;
END $$;
SET LOCAL ROLE postona_ai_g4_owner;
DO $$
BEGIN
  IF postona_ai.survey_acl_marker() IS DISTINCT FROM true
    OR has_schema_privilege(current_user,'vault','USAGE')
    OR has_table_privilege(current_user,'public.threads_account_credential_custody','SELECT')
    OR pg_has_role(current_user,'kb_postona_rb41_owner','SET')
  THEN RAISE EXCEPTION 'Invalid owner boundary'; END IF;
  RAISE NOTICE 'OWNER_DEFINER_EXECUTE_ONLY=PASS';
END $$;
ROLLBACK;
