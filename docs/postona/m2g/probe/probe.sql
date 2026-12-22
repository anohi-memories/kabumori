-- Throwaway prototype of design 13.10.2/3 and the first four begin checks.
-- Nothing is issued, no external call, and no privilege is added for STOP.
BEGIN;
CREATE FUNCTION postona_ai.x_access_expiry_v2(p_social_account_id text)
RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN s.verified_at IS NULL THEN NULL
 WHEN r.last_refreshed_at>=s.verified_at THEN coalesce(r.access_expires_at,r.last_refreshed_at+interval '90 minutes')
 ELSE s.verified_at+interval '90 minutes' END
 FROM public.social_accounts s LEFT JOIN public.x_account_refresh_state_v2 r ON r.social_account_id=s.id
 WHERE s.id=p_social_account_id AND s.platform='x';
$$;
REVOKE ALL ON FUNCTION postona_ai.x_access_expiry_v2(text) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION postona_ai.x_access_gate_v2(p_social_account_id text)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.social_accounts; st text; expiry timestamptz;
BEGIN
 SELECT * INTO a FROM public.social_accounts WHERE id=p_social_account_id AND platform='x' FOR SHARE SKIP LOCKED;
 IF NOT FOUND THEN RETURN 'busy'; END IF;
 SELECT r.status INTO st FROM public.x_account_refresh_state_v2 r WHERE r.social_account_id=a.id;
 IF st='refreshing' THEN RETURN 'busy'; END IF;
 IF st IN ('uncertain','reauth_required') OR a.connection_status IS DISTINCT FROM 'identity_verified' THEN RETURN 'blocked'; END IF;
 expiry:=postona_ai.x_access_expiry_v2(a.id);
 IF expiry IS NULL OR expiry<=clock_timestamp()+interval '180 seconds' THEN RETURN 'refresh'; END IF;
 RETURN 'ready';
END $$;
REVOKE ALL ON FUNCTION postona_ai.x_access_gate_v2(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.x_access_gate_v2(text) TO postona_ai_g3_owner,postona_ai_g5_owner;
CREATE ROLE postona_x_refresh_runner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA postona_ai TO postona_x_refresh_runner;
CREATE FUNCTION postona_ai.probe_x_refresh_begin_v2(p_social_account_id text,p_op_id uuid)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE a public.social_accounts; st public.x_account_refresh_state_v2; needed boolean;
BEGIN
 LOCK TABLE public.social_accounts IN ROW EXCLUSIVE MODE;
 SELECT * INTO a FROM public.social_accounts WHERE id=p_social_account_id AND platform='x' FOR UPDATE;
 IF NOT FOUND THEN RETURN 'X_REFRESH_NOT_NEEDED'; END IF;
 INSERT INTO public.x_account_refresh_state_v2(social_account_id) VALUES(a.id) ON CONFLICT DO NOTHING;
 SELECT * INTO st FROM public.x_account_refresh_state_v2 WHERE social_account_id=a.id FOR UPDATE;
 IF current_setting('postona.probe_pause',true)='yes' THEN
   RAISE NOTICE 'PROBE_LOCKS_HELD';
   PERFORM pg_sleep(2);
 END IF;
 -- No op is reused, and no actual token issuance is done in the prototype.
 IF postona_ai.x_access_expiry_v2(a.id)>clock_timestamp()+interval '15 minutes' THEN RETURN 'X_REFRESH_NOT_NEEDED'; END IF;
 -- Needed for the due-reservation branch of 13.10.4 step 3. No STOP row locks.
 SELECT EXISTS(
 SELECT 1 FROM postona_x_resv.reservations r
 WHERE r.social_account_id=a.id AND r.status='planned'
 AND r.expires_at>clock_timestamp() AND r.scheduled_at<=clock_timestamp()+interval '10 minutes'
 AND (r.ai_run_id IS NULL OR (
 SELECT count(*)=2 AND coalesce(bool_and(NOT c.stopped),false)
 FROM postona_ai.controls_v2 c WHERE c.user_id=r.user_id AND c.brand_id=r.brand_id AND c.scope IN ('all','x'))))
 INTO needed;
 IF NOT needed THEN RETURN 'X_REFRESH_NOT_NEEDED'; END IF;
 IF EXISTS(SELECT 1 FROM postona_x_resv.reservations r WHERE r.social_account_id=a.id
   AND r.status='claimed' AND r.lease_expires_at>clock_timestamp()) THEN RETURN 'X_SEND_IN_FLIGHT'; END IF;
 IF public.postona_x_refresh_precheck_v1(a.id) IS DISTINCT FROM 'allow' THEN RETURN 'X_REFRESH_PRECHECK_REFUSED'; END IF;
 RETURN coalesce(public.x_account_refresh_authority(a.id),'PROBE_ELIGIBLE_NO_TOKEN');
END $$;
REVOKE ALL ON FUNCTION postona_ai.probe_x_refresh_begin_v2(text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION postona_ai.probe_x_refresh_begin_v2(text,uuid) TO postona_x_refresh_runner;
COMMIT;
