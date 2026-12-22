-- TEST DOUBLE ONLY. Disposable W-IR12 only; never install as a candidate.
-- The driver first verifies the real source refuses, saves its definition,
-- applies this body to the existing G4-owned routine, and restores the original.
CREATE OR REPLACE FUNCTION postona_ai.g4_send_credential_source_v2(
  p_user uuid, p_provider text, p_social_account_id text
) RETURNS TABLE(code text, access_token text, refresh_generation bigint)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s'
AS $$
BEGIN
  IF p_user IS NULL OR p_provider NOT IN ('x','threads') OR p_social_account_id IS NULL THEN
    RETURN QUERY SELECT 'ACCOUNT_NOT_CONNECTED'::text,NULL::text,NULL::bigint;
  ELSE
    RETURN QUERY SELECT 'ok'::text,'synthetic-h3-test-only-access'::text,1::bigint;
  END IF;
END;
$$;
