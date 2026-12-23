-- POSTONA M2 v2.3 SOURCE CANDIDATE ONLY. Disposable PG17 only.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
DO $$
BEGIN
  IF (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname = current_user) IS DISTINCT FROM false
     OR (SELECT relowner FROM pg_catalog.pg_class WHERE oid = 'postona_x_resv.reservations'::regclass)
        IS DISTINCT FROM current_user::regrole::oid THEN
    RAISE EXCEPTION 'POSTONA_AI_V2_WORLD_OWNER_REQUIRED';
  END IF;
END;
$$;

GRANT postona_ai_g4_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
GRANT CREATE ON SCHEMA postona_ai TO postona_ai_g4_owner;

-- M2f owns the real source. M2-core cannot acquire any real credentials.
CREATE FUNCTION postona_ai.g4_send_credential_source_v2(p_user uuid,p_provider text,p_social_account_id text)
RETURNS TABLE(code text,access_token text,refresh_generation bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
  SELECT 'CREDENTIAL_SOURCE_NOT_READY'::text,NULL::text,NULL::bigint;
$$;
REVOKE ALL ON FUNCTION postona_ai.g4_send_credential_source_v2(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION postona_ai.g4_send_credential_source_v2(uuid,text,text) OWNER TO postona_ai_g4_owner;

CREATE FUNCTION postona_ai.x_credential_for_ai_start_v2(p_reservation_id uuid,p_attempt_token uuid)
RETURNS TABLE(code text,credential_generation text,access_token text,refresh_generation bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE v_context jsonb; v_code text; v_generation text; v_source record; v_finished jsonb;
BEGIN
  v_context:=postona_ai.credential_begin_v2(p_reservation_id,p_attempt_token);
  v_code:=v_context->>'code';
  IF v_context->>'provider' IS NULL THEN
    RETURN QUERY SELECT v_code,NULL::text,NULL::text,NULL::bigint; RETURN; END IF;
  IF v_context->>'provider' IS DISTINCT FROM 'x' THEN
    RETURN QUERY SELECT 'START_NOT_ACTIVE'::text,NULL::text,NULL::text,NULL::bigint; RETURN; END IF;
  IF v_code='ok' THEN
    BEGIN
    IF NOT postona_ai.social_account_share_lock_v2(v_context->>'brandId','x',v_context->>'socialAccountId') THEN
      v_code:='ACCOUNT_NOT_CONNECTED';
    ELSE
      v_generation:=postona_x_resv.x_credential_generation(v_context->>'socialAccountId');
      IF v_generation IS NULL THEN
        -- Not usable right now: the source names the reason (it cannot answer ok without a verified generation).
        SELECT * INTO v_source FROM postona_ai.g4_send_credential_source_v2((v_context->>'userId')::uuid,'x',v_context->>'socialAccountId');
        v_code:=CASE WHEN v_source.code IN ('ACCOUNT_NOT_CONNECTED','REAUTH_REQUIRED','CREDENTIAL_EXPIRED','CREDENTIAL_BUSY') THEN v_source.code ELSE 'CREDENTIAL_GENERATION_CHANGED' END;
      ELSIF v_generation IS DISTINCT FROM v_context->>'credentialGeneration' THEN
        v_code:='CREDENTIAL_GENERATION_CHANGED';
      ELSIF postona_x_resv.g4_x_account_verified((v_context->>'userId')::uuid,v_context->>'socialAccountId') IS DISTINCT FROM true THEN
        v_code:='ACCOUNT_NOT_CONNECTED';
      ELSE
        SELECT * INTO v_source FROM postona_ai.g4_send_credential_source_v2((v_context->>'userId')::uuid,'x',v_context->>'socialAccountId');
        v_code:=CASE WHEN v_source.code='ok' AND v_source.access_token IS NOT NULL AND v_source.refresh_generation IS NOT NULL
                     THEN 'ok' WHEN v_source.code IN ('ACCOUNT_NOT_CONNECTED','PUBLISH_DISABLED','REAUTH_REQUIRED','CREDENTIAL_EXPIRED','CREDENTIAL_BUSY','CREDENTIAL_UNAVAILABLE')
                     THEN v_source.code ELSE 'CREDENTIAL_SOURCE_NOT_READY' END;
      END IF;
    END IF;
    -- Nothing is written between begin and finish; L1-L8 stay held outside this block.
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN v_code:='CREDENTIAL_BUSY';
      WHEN OTHERS THEN v_code:='CREDENTIAL_UNAVAILABLE';
    END;
  END IF;
  v_finished:=postona_ai.credential_finish_v2(p_reservation_id,p_attempt_token,v_code);
  v_code:=v_finished->>'code';
  IF v_code='ok' THEN
    RETURN QUERY SELECT v_code,v_generation,v_source.access_token,v_source.refresh_generation;
  ELSE
    RETURN QUERY SELECT v_code,NULL::text,NULL::text,NULL::bigint;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.x_credential_for_ai_start_v2(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION postona_ai.x_credential_for_ai_start_v2(uuid,uuid) OWNER TO postona_ai_g4_owner;

CREATE FUNCTION postona_ai.threads_credential_for_ai_start_v2(p_reservation_id uuid,p_attempt_token uuid)
RETURNS TABLE(code text,credential_generation text,access_token text,refresh_generation bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE v_context jsonb; v_code text; v_generation text; v_source record; v_finished jsonb;
BEGIN
  v_context:=postona_ai.credential_begin_v2(p_reservation_id,p_attempt_token);
  v_code:=v_context->>'code';
  IF v_context->>'provider' IS NULL THEN
    RETURN QUERY SELECT v_code,NULL::text,NULL::text,NULL::bigint; RETURN; END IF;
  IF v_context->>'provider' IS DISTINCT FROM 'threads' THEN
    RETURN QUERY SELECT 'START_NOT_ACTIVE'::text,NULL::text,NULL::text,NULL::bigint; RETURN; END IF;
  IF v_code='ok' THEN
    BEGIN
    IF NOT postona_ai.social_account_share_lock_v2(v_context->>'brandId','threads',v_context->>'socialAccountId') THEN
      v_code:='ACCOUNT_NOT_CONNECTED';
    ELSE
      v_generation:=postona_threads_resv.threads_credential_generation(v_context->>'socialAccountId');
      IF v_generation IS NULL THEN
        -- Not usable right now: the source names the reason (it cannot answer ok without a verified generation).
        SELECT * INTO v_source FROM postona_ai.g4_send_credential_source_v2((v_context->>'userId')::uuid,'threads',v_context->>'socialAccountId');
        v_code:=CASE WHEN v_source.code IN ('ACCOUNT_NOT_CONNECTED','REAUTH_REQUIRED','CREDENTIAL_EXPIRED','CREDENTIAL_BUSY') THEN v_source.code ELSE 'CREDENTIAL_GENERATION_CHANGED' END;
      ELSIF v_generation IS DISTINCT FROM v_context->>'credentialGeneration' THEN
        v_code:='CREDENTIAL_GENERATION_CHANGED';
      ELSIF postona_threads_resv.g4_threads_account_verified((v_context->>'userId')::uuid,v_context->>'socialAccountId') IS DISTINCT FROM true THEN
        v_code:='ACCOUNT_NOT_CONNECTED';
      ELSE
        SELECT * INTO v_source FROM postona_ai.g4_send_credential_source_v2((v_context->>'userId')::uuid,'threads',v_context->>'socialAccountId');
        v_code:=CASE WHEN v_source.code='ok' AND v_source.access_token IS NOT NULL AND v_source.refresh_generation IS NOT NULL
                     THEN 'ok' WHEN v_source.code IN ('ACCOUNT_NOT_CONNECTED','PUBLISH_DISABLED','REAUTH_REQUIRED','CREDENTIAL_EXPIRED','CREDENTIAL_BUSY','CREDENTIAL_UNAVAILABLE')
                     THEN v_source.code ELSE 'CREDENTIAL_SOURCE_NOT_READY' END;
      END IF;
    END IF;
    -- Nothing is written between begin and finish; L1-L8 stay held outside this block.
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN v_code:='CREDENTIAL_BUSY';
      WHEN OTHERS THEN v_code:='CREDENTIAL_UNAVAILABLE';
    END;
  END IF;
  v_finished:=postona_ai.credential_finish_v2(p_reservation_id,p_attempt_token,v_code);
  v_code:=v_finished->>'code';
  IF v_code='ok' THEN
    RETURN QUERY SELECT v_code,v_generation,v_source.access_token,v_source.refresh_generation;
  ELSE
    RETURN QUERY SELECT v_code,NULL::text,NULL::text,NULL::bigint;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.threads_credential_for_ai_start_v2(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION postona_ai.threads_credential_for_ai_start_v2(uuid,uuid) OWNER TO postona_ai_g4_owner;

REVOKE CREATE ON SCHEMA postona_ai FROM postona_ai_g4_owner;
REVOKE postona_ai_g4_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
COMMIT;
