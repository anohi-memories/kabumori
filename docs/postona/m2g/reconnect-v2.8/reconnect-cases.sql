-- v2.8: use the existing G4 begin/consume/complete RPCs with local synthetic values.
CREATE FUNCTION pg_temp.reconnect_fixture(p_account text,p_label text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  v_state_hash text:=encode(sha256(convert_to('reconnect-fixture-'||p_label,'UTF8')),'hex');
  v_account text;
  v_state uuid;
BEGIN
  SELECT social_account_id INTO STRICT v_account
    FROM public.begin_social_mobile_x_oauth_connection(v_state_hash,'https://example.invalid/callback',now()+interval '10 minutes');
  PERFORM pg_temp.eq(v_account,p_account,p_label||': same account at reconnect');
  SELECT oauth_state_id INTO STRICT v_state FROM public.consume_social_mobile_x_oauth_state(v_state_hash);
  PERFORM public.complete_social_mobile_x_oauth_connection(v_state,'81001','synthetic_reconnect',
    'synthetic-x-reconnect-access','synthetic-x-reconnect-refresh');
END;
$$;

CREATE FUNCTION pg_temp.assert_reconnect_health(p_account text,p_label text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_health text;
BEGIN
  SELECT concat_ws('|',r.status,coalesce(r.last_error_code,'-'),s.connection_status,
      coalesce(s.last_connection_error_code,'-'),r.generation::text,c.connection_epoch::text)
  INTO v_health
  FROM public.x_account_refresh_state_v2 r JOIN public.social_accounts s ON s.id=r.social_account_id
  JOIN postona_g4_x_oauth.connections c ON c.social_account_id=s.id WHERE s.id=p_account;
  PERFORM pg_temp.eq(v_health,'idle|-|identity_verified|-|7|3',p_label||': health '||v_health);
  PERFORM pg_temp.eq((SELECT (r.status='idle' AND r.last_error_code IS NULL AND r.generation=7
      AND r.lease_token IS NULL AND r.lease_operation_id IS NULL AND r.lease_kind IS NULL AND r.leased_at IS NULL
      AND s.connection_status='identity_verified' AND s.platform_user_id='81001'
      AND s.last_connection_error_code IS NULL AND s.publish_enabled=false AND c.connection_epoch=3)::text
    FROM public.x_account_refresh_state_v2 r JOIN public.social_accounts s ON s.id=r.social_account_id
    JOIN postona_g4_x_oauth.connections c ON c.social_account_id=s.id WHERE s.id=p_account),
    'true',p_label||': healthy new connection and unchanged generation');
  PERFORM pg_temp.eq(public.postona_x_refresh_precheck_v1(p_account),'allow',p_label||': G4 precheck');
  PERFORM pg_temp.eq(postona_ai.x_access_gate_v2(p_account),'ready',p_label||': access gate');
  PERFORM pg_temp.eq((SELECT (a.decrypted_secret='synthetic-x-reconnect-access' AND f.decrypted_secret='synthetic-x-reconnect-refresh')::text
    FROM public.social_accounts s JOIN vault.decrypted_secrets a ON a.id=s.vault_access_token_secret_id
    JOIN vault.decrypted_secrets f ON f.id=s.vault_refresh_token_secret_id WHERE s.id=p_account),
    'true',p_label||': new token pair retained');
END;
$$;

CREATE FUNCTION pg_temp.assert_old_operation(p_op uuid,p_outcome text,p_code text,p_label text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  PERFORM pg_temp.eq((SELECT (o.outcome=p_outcome AND o.outcome_code=p_code AND o.finished_at IS NOT NULL
      AND o.connection_epoch=2 AND o.refresh_generation_before=7)::text
    FROM postona_ai.x_refresh_ops_v2 o WHERE o.id=p_op),
    'true',p_label||': original operation outcome and lineage retained');
END;
$$;

SAVEPOINT reconnect_case;
\set label reconnect_commit
\set op 00000000-0000-4000-8000-0000000000c1
SET LOCAL ROLE postona_x_refresh_runner;
SELECT code AS begin_code,lease_token AS old_lease FROM postona_ai.x_refresh_begin_v2(:'x',:'op') \gset
SELECT pg_temp.eq(:'begin_code','ok',:'label'||': old refresh began');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT pg_temp.reconnect_fixture(:'x',:'label');
RESET ROLE;
SET LOCAL ROLE postona_x_refresh_runner;
SELECT pg_temp.eq(postona_ai.x_refresh_commit_v2(:'op',:'old_lease','synthetic-x-access-9999','synthetic-x-refresh-9999',7200),'account_changed',:'label'||': old operation return');
RESET ROLE;
SELECT pg_temp.assert_old_operation(:'op','uncertain','X_REFRESH_ACCOUNT_CHANGED',:'label');
SELECT pg_temp.assert_reconnect_health(:'x',:'label');
-- The real reconnect intentionally turns publish OFF. Model the person's subsequent opt-in
-- in this fixture, then verify the real manual send credential read gets the new token.
UPDATE public.social_accounts SET publish_enabled=true WHERE id=:'x';
SET LOCAL ROLE postona_resv_api;
SELECT reservation_id AS new_id,lease_token AS new_lease FROM postona_x_resv.post_now_begin(:'x',gen_random_uuid(),'synthetic manual',
  encode(sha256(convert_to('synthetic manual','UTF8')),'hex')) \gset
RESET ROLE; SET LOCAL ROLE service_role;
SELECT pg_temp.eq((SELECT code||':'||(access_token='synthetic-x-reconnect-access')||':'||refresh_generation::text
  FROM public.postona_x_send_credential_for_claim_v1(:'new_id',:'new_lease',:'x',:'s')),
  'VERIFIED:true:7',:'label'||': manual posting receives the new credential');
RESET ROLE;
ROLLBACK TO reconnect_case; RELEASE SAVEPOINT reconnect_case;

SAVEPOINT reconnect_case;
\set label reconnect_invalid_grant
\set op 00000000-0000-4000-8000-0000000000c2
SET LOCAL ROLE postona_x_refresh_runner;
SELECT code AS begin_code,lease_token AS old_lease FROM postona_ai.x_refresh_begin_v2(:'x',:'op') \gset
SELECT pg_temp.eq(:'begin_code','ok',:'label'||': old refresh began');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT pg_temp.reconnect_fixture(:'x',:'label');
RESET ROLE;
SET LOCAL ROLE postona_x_refresh_runner;
SELECT pg_temp.eq(postona_ai.x_refresh_release_v2(:'op',:'old_lease','reauth_required','X_REFRESH_GRANT_REJECTED'),'reauth_required',:'label'||': old operation return');
RESET ROLE;
SELECT pg_temp.assert_old_operation(:'op','reauth_required','X_REFRESH_GRANT_REJECTED',:'label');
SELECT pg_temp.assert_reconnect_health(:'x',:'label');
-- The real reconnect intentionally turns publish OFF. Model the person's subsequent opt-in
-- in this fixture, then verify the real manual send credential read gets the new token.
UPDATE public.social_accounts SET publish_enabled=true WHERE id=:'x';
SET LOCAL ROLE postona_resv_api;
SELECT reservation_id AS new_id,lease_token AS new_lease FROM postona_x_resv.post_now_begin(:'x',gen_random_uuid(),'synthetic manual',
  encode(sha256(convert_to('synthetic manual','UTF8')),'hex')) \gset
RESET ROLE; SET LOCAL ROLE service_role;
SELECT pg_temp.eq((SELECT code||':'||(access_token='synthetic-x-reconnect-access')||':'||refresh_generation::text
  FROM public.postona_x_send_credential_for_claim_v1(:'new_id',:'new_lease',:'x',:'s')),
  'VERIFIED:true:7',:'label'||': manual posting receives the new credential');
RESET ROLE;
ROLLBACK TO reconnect_case; RELEASE SAVEPOINT reconnect_case;

SAVEPOINT reconnect_case;
\set label reconnect_uncertain
\set op 00000000-0000-4000-8000-0000000000c3
SET LOCAL ROLE postona_x_refresh_runner;
SELECT code AS begin_code,lease_token AS old_lease FROM postona_ai.x_refresh_begin_v2(:'x',:'op') \gset
SELECT pg_temp.eq(:'begin_code','ok',:'label'||': old refresh began');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT pg_temp.reconnect_fixture(:'x',:'label');
RESET ROLE;
SET LOCAL ROLE postona_x_refresh_runner;
SELECT pg_temp.eq(postona_ai.x_refresh_release_v2(:'op',:'old_lease','uncertain','X_REFRESH_NETWORK_UNCERTAIN'),'uncertain',:'label'||': old operation return');
RESET ROLE;
SELECT pg_temp.assert_old_operation(:'op','uncertain','X_REFRESH_NETWORK_UNCERTAIN',:'label');
SELECT pg_temp.assert_reconnect_health(:'x',:'label');
-- The real reconnect intentionally turns publish OFF. Model the person's subsequent opt-in
-- in this fixture, then verify the real manual send credential read gets the new token.
UPDATE public.social_accounts SET publish_enabled=true WHERE id=:'x';
SET LOCAL ROLE postona_resv_api;
SELECT reservation_id AS new_id,lease_token AS new_lease FROM postona_x_resv.post_now_begin(:'x',gen_random_uuid(),'synthetic manual',
  encode(sha256(convert_to('synthetic manual','UTF8')),'hex')) \gset
RESET ROLE; SET LOCAL ROLE service_role;
SELECT pg_temp.eq((SELECT code||':'||(access_token='synthetic-x-reconnect-access')||':'||refresh_generation::text
  FROM public.postona_x_send_credential_for_claim_v1(:'new_id',:'new_lease',:'x',:'s')),
  'VERIFIED:true:7',:'label'||': manual posting receives the new credential');
RESET ROLE;
ROLLBACK TO reconnect_case; RELEASE SAVEPOINT reconnect_case;

SAVEPOINT reconnect_case;
\set label reconnect_rejected_400
\set op 00000000-0000-4000-8000-0000000000c4
SET LOCAL ROLE postona_x_refresh_runner;
SELECT code AS begin_code,lease_token AS old_lease FROM postona_ai.x_refresh_begin_v2(:'x',:'op') \gset
SELECT pg_temp.eq(:'begin_code','ok',:'label'||': old refresh began');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT pg_temp.reconnect_fixture(:'x',:'label');
RESET ROLE;
SET LOCAL ROLE postona_x_refresh_runner;
SELECT pg_temp.eq(postona_ai.x_refresh_release_v2(:'op',:'old_lease','not_rotated','X_REFRESH_REQUEST_REJECTED_400'),'not_rotated',:'label'||': old operation return');
RESET ROLE;
SELECT pg_temp.assert_old_operation(:'op','not_rotated','X_REFRESH_REQUEST_REJECTED_400',:'label');
SELECT pg_temp.assert_reconnect_health(:'x',:'label');
-- The real reconnect intentionally turns publish OFF. Model the person's subsequent opt-in
-- in this fixture, then verify the real manual send credential read gets the new token.
UPDATE public.social_accounts SET publish_enabled=true WHERE id=:'x';
SET LOCAL ROLE postona_resv_api;
SELECT reservation_id AS new_id,lease_token AS new_lease FROM postona_x_resv.post_now_begin(:'x',gen_random_uuid(),'synthetic manual',
  encode(sha256(convert_to('synthetic manual','UTF8')),'hex')) \gset
RESET ROLE; SET LOCAL ROLE service_role;
SELECT pg_temp.eq((SELECT code||':'||(access_token='synthetic-x-reconnect-access')||':'||refresh_generation::text
  FROM public.postona_x_send_credential_for_claim_v1(:'new_id',:'new_lease',:'x',:'s')),
  'VERIFIED:true:7',:'label'||': manual posting receives the new credential');
RESET ROLE;
ROLLBACK TO reconnect_case; RELEASE SAVEPOINT reconnect_case;

SAVEPOINT reconnect_case;
\set label reconnect_sweep
\set op 00000000-0000-4000-8000-0000000000c5
SET LOCAL ROLE postona_x_refresh_runner;
SELECT code AS begin_code,lease_token AS old_lease FROM postona_ai.x_refresh_begin_v2(:'x',:'op') \gset
SELECT pg_temp.eq(:'begin_code','ok',:'label'||': old refresh began');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT pg_temp.reconnect_fixture(:'x',:'label');
RESET ROLE;
UPDATE public.x_account_refresh_state_v2 SET leased_at=clock_timestamp()-interval '11 minutes' WHERE social_account_id=:'x';
SET LOCAL ROLE postona_x_refresh_runner;
SELECT pg_temp.eq(postona_ai.x_refresh_sweep_v2()::text,'1',:'label'||': old operation return');
RESET ROLE;
SET LOCAL ROLE postona_x_refresh_runner;
SELECT pg_temp.eq(postona_ai.x_refresh_commit_v2(:'op',:'old_lease','synthetic-x-access-9999','synthetic-x-refresh-9999',7200),'lease_lost',:'label'||': old operation return');
RESET ROLE;
SELECT pg_temp.assert_old_operation(:'op','uncertain','X_REFRESH_LEASE_STALE',:'label');
SELECT pg_temp.assert_reconnect_health(:'x',:'label');
-- The real reconnect intentionally turns publish OFF. Model the person's subsequent opt-in
-- in this fixture, then verify the real manual send credential read gets the new token.
UPDATE public.social_accounts SET publish_enabled=true WHERE id=:'x';
SET LOCAL ROLE postona_resv_api;
SELECT reservation_id AS new_id,lease_token AS new_lease FROM postona_x_resv.post_now_begin(:'x',gen_random_uuid(),'synthetic manual',
  encode(sha256(convert_to('synthetic manual','UTF8')),'hex')) \gset
RESET ROLE; SET LOCAL ROLE service_role;
SELECT pg_temp.eq((SELECT code||':'||(access_token='synthetic-x-reconnect-access')||':'||refresh_generation::text
  FROM public.postona_x_send_credential_for_claim_v1(:'new_id',:'new_lease',:'x',:'s')),
  'VERIFIED:true:7',:'label'||': manual posting receives the new credential');
RESET ROLE;
ROLLBACK TO reconnect_case; RELEASE SAVEPOINT reconnect_case;

SAVEPOINT reconnect_case;
\set label disconnect_invalid_grant
\set op 00000000-0000-4000-8000-0000000000d1
SET LOCAL ROLE postona_x_refresh_runner;
SELECT code AS begin_code,lease_token AS old_lease FROM postona_ai.x_refresh_begin_v2(:'x',:'op') \gset
SELECT pg_temp.eq(:'begin_code','ok',:'label'||': old refresh began');
RESET ROLE;
-- Enable the local fixture's user disconnect switch inside the savepoint only.
SELECT postona_g4_x_oauth.set_x_disconnect_enabled(true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(public.disconnect_social_mobile_x_connection(),'unconnected',:'label'||': user disconnected');
RESET ROLE;
SET LOCAL ROLE postona_x_refresh_runner;
SELECT pg_temp.eq(postona_ai.x_refresh_release_v2(:'op',:'old_lease','reauth_required','X_REFRESH_GRANT_REJECTED'),'reauth_required',:'label'||': old operation return');
RESET ROLE;
SELECT pg_temp.assert_old_operation(:'op','reauth_required','X_REFRESH_GRANT_REJECTED',:'label');
SELECT pg_temp.eq((SELECT (r.status='idle' AND r.last_error_code IS NULL AND r.generation=7 AND r.lease_token IS NULL
    AND r.lease_kind IS NULL AND r.lease_operation_id IS NULL AND r.leased_at IS NULL
    AND s.connection_status='unconnected' AND s.last_connection_error_code IS NULL AND s.publish_enabled=false
    AND c.connection_epoch=3)::text
  FROM public.x_account_refresh_state_v2 r JOIN public.social_accounts s ON s.id=r.social_account_id
  JOIN postona_g4_x_oauth.connections c ON c.social_account_id=s.id WHERE s.id=:'x'),
  'true',:'label'||': disconnected without stale error');
ROLLBACK TO reconnect_case; RELEASE SAVEPOINT reconnect_case;

SAVEPOINT reconnect_case;
\set label same_connection_invalid_grant
\set op 00000000-0000-4000-8000-0000000000d2
SET LOCAL ROLE postona_x_refresh_runner;
SELECT code AS begin_code,lease_token AS old_lease FROM postona_ai.x_refresh_begin_v2(:'x',:'op') \gset
SELECT pg_temp.eq(:'begin_code','ok',:'label'||': old refresh began');
RESET ROLE;
SET LOCAL ROLE postona_x_refresh_runner;
SELECT pg_temp.eq(postona_ai.x_refresh_release_v2(:'op',:'old_lease','reauth_required','X_REFRESH_GRANT_REJECTED'),'reauth_required',:'label'||': old operation return');
RESET ROLE;
SELECT pg_temp.assert_old_operation(:'op','reauth_required','X_REFRESH_GRANT_REJECTED',:'label');
SELECT pg_temp.eq((SELECT (r.status='reauth_required' AND r.last_error_code='X_REFRESH_GRANT_REJECTED'
    AND r.generation=7 AND r.lease_token IS NULL AND r.lease_operation_id IS NULL
    AND s.connection_status='failed' AND s.last_connection_error_code='X_REFRESH_GRANT_REJECTED'
    AND c.connection_epoch=2)::text
  FROM public.x_account_refresh_state_v2 r JOIN public.social_accounts s ON s.id=r.social_account_id
  JOIN postona_g4_x_oauth.connections c ON c.social_account_id=s.id WHERE s.id=:'x'),
  'true',:'label'||': same connection still requires reauthorization');
ROLLBACK TO reconnect_case; RELEASE SAVEPOINT reconnect_case;

SAVEPOINT reconnect_case;
\set label same_lineage_identity_changed
\set op 00000000-0000-4000-8000-0000000000d3
SET LOCAL ROLE postona_x_refresh_runner;
SELECT code AS begin_code,lease_token AS old_lease FROM postona_ai.x_refresh_begin_v2(:'x',:'op') \gset
SELECT pg_temp.eq(:'begin_code','ok',:'label'||': old refresh began');
RESET ROLE;
UPDATE public.social_accounts SET platform_user_id='81999' WHERE id=:'x';
SET LOCAL ROLE postona_x_refresh_runner;
SELECT pg_temp.eq(postona_ai.x_refresh_commit_v2(:'op',:'old_lease','synthetic-x-access-9999','synthetic-x-refresh-9999',7200),'account_changed',:'label'||': old operation return');
RESET ROLE;
SELECT pg_temp.assert_old_operation(:'op','uncertain','X_REFRESH_ACCOUNT_CHANGED',:'label');
SELECT pg_temp.eq((SELECT (r.status='uncertain' AND r.last_error_code='X_REFRESH_ACCOUNT_CHANGED' AND r.generation=7
    AND r.lease_token IS NULL AND r.lease_operation_id IS NULL AND s.last_connection_error_code='X_REFRESH_ACCOUNT_CHANGED'
    AND s.platform_user_id='81999' AND c.connection_epoch=2 AND s.verified_at=o.verified_at
    AND a.decrypted_secret='synthetic-x-access-0001' AND f.decrypted_secret='synthetic-x-refresh-0001')::text
  FROM public.x_account_refresh_state_v2 r JOIN public.social_accounts s ON s.id=r.social_account_id
  JOIN postona_g4_x_oauth.connections c ON c.social_account_id=s.id
  JOIN postona_ai.x_refresh_ops_v2 o ON o.id=:'op'
  JOIN vault.decrypted_secrets a ON a.id=s.vault_access_token_secret_id
  JOIN vault.decrypted_secrets f ON f.id=s.vault_refresh_token_secret_id WHERE s.id=:'x'),
  'true',:'label'||': identity mismatch still uncertain with original tokens');
ROLLBACK TO reconnect_case; RELEASE SAVEPOINT reconnect_case;

-- New helper is internal, with precisely the required security and volatility.
SELECT pg_temp.eq((SELECT (p.proowner='kb_postona_rb41_owner'::regrole AND p.provolatile='s'
    AND p.prosecdef AND p.proconfig @> ARRAY['search_path=""'] AND l.lanname='sql')::text
  FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang
  WHERE p.oid='postona_ai.x_refresh_connection_replaced_v2(uuid)'::regprocedure),
  'true','reconnect helper owner, language, stability and search_path');
SELECT pg_temp.eq((SELECT count(*)::text
  FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  WHERE p.oid='postona_ai.x_refresh_connection_replaced_v2(uuid)'::regprocedure AND a.grantee<>p.proowner),
  '0','reconnect helper has no non-owner direct grants');
SELECT pg_temp.eq((SELECT count(*)::text FROM pg_roles r
  WHERE NOT r.rolsuper AND r.rolname<>'kb_postona_rb41_owner'
    AND has_function_privilege(r.oid,'postona_ai.x_refresh_connection_replaced_v2(uuid)','EXECUTE')),
  '0','reconnect helper has no non-owner effective grants');

SAVEPOINT reconnect_case;
\set label lineage_comparison
\set op 00000000-0000-4000-8000-0000000000d4
SET LOCAL ROLE postona_x_refresh_runner;
SELECT code AS begin_code,lease_token AS old_lease FROM postona_ai.x_refresh_begin_v2(:'x',:'op') \gset
SELECT pg_temp.eq(:'begin_code','ok',:'label'||': old refresh began');
RESET ROLE;
SET LOCAL ROLE kb_postona_rb41_owner;
SELECT pg_temp.eq(postona_ai.x_refresh_connection_replaced_v2(:'op')::text,'false','same lineage returns false');
RESET ROLE;
-- The real reconnect tests exercise epoch only (now() is fixed in this fixture transaction).
UPDATE public.social_accounts SET verified_at=clock_timestamp() WHERE id=:'x';
SET LOCAL ROLE kb_postona_rb41_owner;
SELECT pg_temp.eq(postona_ai.x_refresh_connection_replaced_v2(:'op')::text,'true','verified_at alone detects replacement');
RESET ROLE;
UPDATE public.social_accounts SET verified_at=NULL WHERE id=:'x';
SET LOCAL ROLE kb_postona_rb41_owner;
SELECT pg_temp.eq(postona_ai.x_refresh_connection_replaced_v2(:'op')::text,'true','NULL verified_at detects replacement');
RESET ROLE;
ROLLBACK TO reconnect_case; RELEASE SAVEPOINT reconnect_case;
