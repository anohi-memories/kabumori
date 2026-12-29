BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '1s';
SET LOCAL search_path = pg_catalog;

-- PG17 / approved local profile, never invoke the catalogued functions.
-- Pin on pg_proc.prosrc in UTF-8. No observed digest or principal leaves the DB.
WITH expected(label,sig,holder,pin,grantee,lang,vol,answer,definer,short_lock) AS (VALUES
  ('before23_claim_due', 'postona_threads_resv.claim_due(text,integer,integer)', 'operator', '9041f1c1d02d35a3a20e40d97c976cfdf86c22c17cbb99ed1e2c16bcc34e7fff', 'postona_resv_worker', 'plpgsql', 'v', 'TABLE(reservation_id uuid, lease_token uuid, provider text, social_account_id text, body text)', true, false),
  ('before23_send_credential_read_v2', 'postona_ai.send_credential_read_v2(uuid,text,text)', 'operator', '86cdd78f62c5d30d80a7b6487e7df2a3522119b4b92067dda6f39ee942bd272e', 'postona_ai_g4_owner', 'plpgsql', 'v', 'TABLE(code text, access_token text, refresh_generation bigint)', true, true),
  ('before23_threads_access_gate_v2', 'postona_ai.threads_access_gate_v2(text)', 'operator', '3918356ef614ca70fbd66c7d77a5f85febb0d6b0c3f1fe22c2d0a44abc0bb5ff', 'postona_ai_g3_owner', 'plpgsql', 'v', 'text', true, true),
  ('before23_threads_publish_credential_verdict', 'postona_g4_credential.threads_publish_credential_verdict(uuid,text)', 'operator', '3e4f98dae12bdb9d7e370c3376a0b115b5137569d50d91237421404a9fe907bd', '-', 'plpgsql', 's', 'TABLE(verified boolean, credential_generation text, code text)', true, false),
  ('before24_cleanup_threads_provider_footprint', 'public.cleanup_threads_provider_footprint(uuid)', 'operator', 'a30b662f0e3d7ce669a1094c6d726d168fd0d417564ec0293c2d6b983dace29a', 'service_role', 'plpgsql', 'v', 'jsonb', true, true),
  ('before24_postona_ai_service_end_erase', 'public.postona_ai_service_end_erase(uuid)', 'operator', 'a465d6df1d508c02cf04f5258b35b100ac88f87ba36c3080fc64c9a6f46588e4', 'service_role', 'plpgsql', 'v', 'jsonb', true, true),
  ('before24_withdraw_kabumori_service', 'public.withdraw_kabumori_service(uuid)', 'operator', 'f0ae098a82575af8dd21a6be75a04d8409d84e92cc01b2905062f14ca285572c', 'service_role', 'plpgsql', 'v', 'jsonb', true, false),
  ('before24_common_account_ai_ledger_erase', 'public.common_account_ai_ledger_erase(uuid,uuid,uuid)', 'operator', 'f02b13c555922cbca1fff7c67dbb1c7639a7ba7670f299d158dbe8b89bdc994d', 'service_role', 'plpgsql', 'v', 'jsonb', true, true),
  ('before25_due_runs_v2', 'postona_ai.due_runs_v2(integer)', 'postona_ai_g3_owner', 'b3db446cd9fdd925e544cb679145b2d4cd279d74b5c31b49e73c8aff070b9767', 'postona_resv_worker', 'sql', 's', 'TABLE(run_id uuid, provider text)', true, true),
  ('before25_start_v2', 'postona_ai.start_v2(uuid,uuid)', 'postona_ai_g3_owner', '36becff3caf97d61ba33c8d841c995227810cc379aa7524c172b0db666d14fe0', 'postona_resv_worker', 'plpgsql', 'v', 'jsonb', true, true),
  ('before26_threads_disconnect_gate_open', 'public.threads_disconnect_gate_open()', 'operator', 'e0805d296115dbaf664eef9d28a3821c87bb304accd055432088cc96edc89a02', '-', 'sql', 'i', 'boolean', false, false),
  ('before26_disconnect_threads_account', 'public.disconnect_threads_account(text,text)', 'operator', '7acd9a98b662d43e58854ae8017748d0a4bd7c66ea07a8f7575ea1d1e88bfea7', 'authenticated', 'plpgsql', 'v', 'jsonb', true, true),
  ('after23_threads_manual_credential_v2', 'postona_ai.threads_manual_credential_v2(uuid,uuid,text)', 'operator', '5c04ef35d34b1cacfbc7be395984078a8e23218a9e64f785e6f93b4f8b0e03dc', 'postona_resv_worker', 'plpgsql', 'v', 'TABLE(social_account_id text, threads_user_id text, access_token text, generation text)', true, true),
  ('after24_lock_cleanup_owner_v2', 'postona_ai.lock_cleanup_owner_v2(uuid,uuid,uuid,uuid,uuid,text)', 'operator', '225cdc9cc32e1451029987761602a2085484888e50f799d31afe4b354ef5f700', '-', 'plpgsql', 'v', 'timestamp with time zone', false, false),
  ('after24_cleanup_threads_provider_footprint', 'public.cleanup_threads_provider_footprint(uuid,uuid,uuid,uuid,uuid)', 'operator', '1ffd8f36381d02abcef6b65eeaff4b3838aadbd43eb50070f8c7c5472119b9e8', 'service_role', 'plpgsql', 'v', 'jsonb', true, true),
  ('after24_postona_ai_service_end_erase', 'public.postona_ai_service_end_erase(uuid,uuid,uuid,uuid,uuid)', 'operator', 'cf0f86c7151b3e433266c72716c3ba688d15b072aafe252fce8bf7dba3e32fe0', 'service_role', 'plpgsql', 'v', 'jsonb', true, true),
  ('after24_withdraw_owned_kabumori_service', 'public.withdraw_owned_kabumori_service(uuid,uuid,uuid)', 'operator', '68de7dcd4dca39af7f97e497f87940f1847c46f0deb2aecef66a026cabda367a', 'service_role', 'plpgsql', 'v', 'jsonb', true, true),
  ('after24_cleanup_threads_provider_footprint_retired', 'public.cleanup_threads_provider_footprint(uuid)', 'operator', 'a30b662f0e3d7ce669a1094c6d726d168fd0d417564ec0293c2d6b983dace29a', '-', 'plpgsql', 'v', 'jsonb', true, true),
  ('after24_postona_ai_service_end_erase_retired', 'public.postona_ai_service_end_erase(uuid)', 'operator', 'a465d6df1d508c02cf04f5258b35b100ac88f87ba36c3080fc64c9a6f46588e4', '-', 'plpgsql', 'v', 'jsonb', true, true),
  ('after25_reservation_matches_v2', 'postona_ai.reservation_matches_v2(uuid,text,uuid,uuid)', 'postona_ai_g5_owner', 'd6223b271e64853fbc021e42131fb8aab069fd6b2626b6f0f7845567e6d6cd43', 'postona_ai_g3_owner', 'sql', 's', 'boolean', true, true),
  ('after25_due_provider_runs_v2', 'postona_ai.due_provider_runs_v2(text[],integer)', 'postona_ai_g3_owner', 'fc9f10ccf5a902415038ec7f35546ac1794f3930175416494444b38f503b8fba', 'postona_resv_worker', 'plpgsql', 's', 'TABLE(run_id uuid, provider text)', true, true),
  ('after26_disconnect_locked', 'postona_meta.disconnect_locked(public.social_accounts)', 'operator', '4ea6aec62075c29df95008c4d137790bd771aa77866ed56b833a31449dafd41b', '-', 'plpgsql', 'v', 'jsonb', false, false),
  ('after26_generation', 'postona_meta.generation(public.social_accounts)', 'operator', '315b80513c2665b2f8bc41c58d4fd06aeb56d4e16351c1d73d3b082bf92d8125', '-', 'sql', 's', 'text', false, false),
  ('after26_lock_subject', 'postona_meta.lock_subject(text)', 'operator', '14100a4c10e8bd187d78274576444c9b7dddf3adf0b50c65ecdb7bf8b760df58', '-', 'plpgsql', 'v', 'public.social_accounts', false, false),
  ('after26_lookup', 'postona_meta.lookup(uuid)', 'operator', 'f482a75f0d768aeb0c109b5e7b4f4719c7e873ce9b1ac6a19ffba9cbea4f200d', 'postona_meta_callback', 'sql', 's', 'text', true, false),
  ('after26_receive', 'postona_meta.receive(text,text,text,bigint)', 'operator', 'f5bf7bb33520beec4ca03d35870263b8403d8c0b4ec012063bbb5acdaa27d738', 'postona_meta_callback', 'plpgsql', 'v', 'text', true, true),
  ('after26_resume', 'postona_meta.resume(uuid)', 'operator', '9d471fb5a3f9bd4263c8e908c0f6f13fed79edf8529020c090c615f11f849a9e', 'postona_meta_callback', 'plpgsql', 'v', 'text', true, true),
  ('after26_threads_send_unresolved_v26', 'postona_ai.threads_send_unresolved_v26(text)', 'postona_ai_g3_owner', 'f1fcf7b6ba13d870c428560deb1312cb44f11374cec7111078b16d4ef7d76d29', 'operator', 'sql', 'v', 'boolean', true, true),
  ('after26_disconnect_threads_account', 'public.disconnect_threads_account(text,text)', 'operator', '98a1e104b013740e9ce2cbc87ac14c3abf97fa9d5247e3c371f80b72d30937c2', 'authenticated', 'plpgsql', 'v', 'jsonb', true, true),
  ('before23_fence', 'postona_threads_resv.fence(uuid,text)', 'operator', 'e1dee391a714dd0cfd77aebfe0c576deb95da2c29dd927e1de5f1f46c83410a8', '-', 'plpgsql', 's', 'text', true, false),
  ('before23_g5_bound_state', 'postona_threads_resv.g5_bound_state(postona_threads_resv.reservations)', 'operator', '4d86d013f00492ea69989ee32e5b2fcd3678e5af723b18ecf82895bd18f56f0a', '-', 'plpgsql', 's', 'text', true, false),
  ('before23_refresh_in_progress', 'postona_threads_resv.refresh_in_progress(text)', 'operator', '8542bd1f04cb0fb5501bdbb652cee9f2cacc14d0d2b3280076efca5fa1b874da', '-', 'plpgsql', 's', 'boolean', true, false),
  ('before23_threads_credential_generation', 'postona_threads_resv.threads_credential_generation(text)', 'operator', '8a945dcb991449829e823d9cd01a5a60472dfdfe4a56e6d1b03b844d69ec5f36', 'postona_ai_g4_owner', 'plpgsql', 's', 'text', true, false),
  ('estimate_account_lifecycle_backfill', 'private.account_lifecycle_backfill(boolean)', 'operator', '1f4fa27f65bba39dee438fe5a4fc7f3a985bac1c65a3cd0027b5f126013645d2', '-', 'plpgsql', 'v', 'jsonb', true, false),
  ('before24_account_lifecycle_lock', 'private.account_lifecycle_lock(uuid,boolean,boolean)', 'operator', 'fc6e8c2f083a832c3819903c7dd002deef082f2eacd689c7a0162c56350d7597', '-', 'plpgsql', 'v', 'public.common_accounts', true, false),
  ('estimate_social_mobile_account_deletion_workspace', 'public.social_mobile_account_deletion_workspace(uuid)', 'operator', '728ce02a90e19dd4a6d6a9e72ef4142f5a0d23b4183d44ee6f10208c0eba2385', '-', 'sql', 'i', 'text', false, false),
  ('before23_threads_account_credential_expires_at', 'public.threads_account_credential_expires_at(text)', 'operator', 'cd2aba7f5ad0c63ce1e987852795a2cb67e3a0cd46851935f919e1a5f03d963a', '-', 'sql', 's', 'timestamp with time zone', true, false),
  ('before26_threads_manual_publish_session_id', 'public.threads_manual_publish_session_id()', 'operator', 'de25250d875a34a445ac9735ab7ecf9bc2deb251837a1ba848d8a7115e323855', '-', 'plpgsql', 's', 'uuid', false, false),
  ('after27_resume', 'postona_meta.resume(uuid)', 'operator', 'd81f30e6d2f3fdcd21af82d3e75f5c8b13abcf97e114c1fa445052118b5c9a6f', 'postona_meta_callback', 'plpgsql', 'v', 'text', true, true),
  ('after27_pending_summary', 'postona_meta.pending_summary()', 'operator', 'b38b350eeece64430f76454775864b8753275f17c6dc2f4a2e4194eb26098fde', 'postona_meta_maintenance', 'sql', 's', 'TABLE(pending bigint, oldest timestamp with time zone)', true, false),
  -- Three counters since the H2 fix in candidate 9.
  ('after27_retry_pending', 'postona_meta.retry_pending(integer)', 'operator', '3a7a1db401532de142ac7ec895bd3271bb46b179eef41f54d8d97d7b76f4d321', 'postona_meta_maintenance', 'plpgsql', 'v', 'TABLE(completed integer, pending integer, failed integer)', true, true),
  ('after27_purge', 'postona_meta.purge(integer)', 'operator', '4c677f93ca82307c886307a425ab8a463c34197ef7330c27c3e1f7c2e8aa206f', 'postona_meta_maintenance', 'plpgsql', 'v', 'integer', true, true)
), identity AS (
  SELECT oid, current_user=session_user AND NOT rolsuper AND rolcanlogin AND rolcreaterole AS direct
    FROM pg_roles WHERE rolname=current_user
), routine AS (
  SELECT p.*,n.nspname, l.lanname,
         format('%I.%I(%s)',n.nspname,p.proname,replace(oidvectortypes(p.proargtypes),', ',',')) AS sig
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
    WHERE p.prokind='f' AND n.nspname IN ('private','public','postona_ai','postona_meta','postona_g4_credential','postona_threads_resv')
), pairs AS (
  SELECT e.*,p.oid,p.proowner,p.proacl,p.prosrc,p.pronamespace,p.proconfig,p.prosecdef,p.provolatile,
         p.lanname,p.prosqlbody,p.proleakproof,p.proisstrict,p.proparallel,p.prosupport,
         CASE WHEN e.holder='operator' THEN i.oid ELSE o.oid END AS expected_owner,
         CASE WHEN e.grantee='operator' THEN i.oid ELSE g.oid END AS expected_exec
  FROM expected e CROSS JOIN identity i LEFT JOIN routine p USING(sig)
    LEFT JOIN pg_roles o ON o.rolname=e.holder LEFT JOIN pg_roles g ON g.rolname=e.grantee
), flags AS (
  SELECT label,oid IS NOT NULL AS found,
    (proowner=expected_owner AND NOT (SELECT rolsuper FROM pg_roles WHERE oid=proowner)) IS TRUE AS own_ok,
    (encode(sha256(convert_to(prosrc,'UTF8')),'hex')=pin
      AND prosqlbody IS NULL AND lanname=lang AND provolatile=vol AND prosecdef=definer
      AND NOT proleakproof AND NOT proisstrict AND proparallel='u' AND prosupport=0
      AND pg_get_function_result(oid)=answer
      AND proconfig=ARRAY['search_path=""']||CASE WHEN short_lock THEN ARRAY['lock_timeout=3s'] ELSE ARRAY[]::text[] END
    ) IS TRUE AS source_ok,
    (oid IS NOT NULL AND (grantee='-' OR (expected_exec IS NOT NULL
      AND has_function_privilege(expected_exec,oid,'EXECUTE') AND has_schema_privilege(expected_exec,pronamespace,'USAGE')))
      AND (label<>'before23_threads_credential_generation' OR
          (SELECT has_function_privilege(x.oid,pairs.oid,'EXECUTE') FROM pg_roles x
             WHERE x.rolname='postona_ai_g5_owner') IS TRUE)
      AND NOT EXISTS (SELECT FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a
        WHERE a.grantee<>proowner AND (a.is_grantable OR
           (a.grantee IS DISTINCT FROM expected_exec AND NOT
             (label='before23_threads_credential_generation' AND EXISTS (
               SELECT FROM pg_roles x WHERE x.oid=a.grantee AND x.rolname='postona_ai_g5_owner')))))
      AND NOT EXISTS (SELECT FROM pg_roles z
        WHERE z.rolname IN ('anon','authenticated','authenticator','service_role','postona_resv_worker',
          'postona_resv_api','postona_ai_daily_runner','postona_meta_callback','postona_meta_maintenance')
          AND has_function_privilege(z.oid,pairs.oid,'EXECUTE') IS DISTINCT FROM (z.oid IS NOT DISTINCT FROM expected_exec))
    ) AS acl_ok
  FROM pairs
), metadata AS (
 SELECT
   (SELECT direct FROM identity) AS direct_owner,
   EXISTS (SELECT FROM pg_namespace n JOIN pg_class c ON c.relnamespace=n.oid CROSS JOIN identity i
     WHERE n.nspname='postona_threads_resv' AND c.relname='reservations' AND c.relkind='r' AND c.relowner=i.oid) AS threads_owner,
   EXISTS (SELECT FROM pg_namespace n JOIN pg_class c ON c.relnamespace=n.oid
     JOIN pg_attribute a ON a.attrelid=c.oid WHERE n.nspname='postona_threads_resv' AND c.relname='reservations'
       AND a.attname='issued_for_lease' AND NOT a.attisdropped AND a.atttypid='uuid'::regtype AND NOT a.attnotnull) AS issued_column,
   EXISTS (SELECT FROM pg_roles WHERE rolname='postona_resv_worker' AND NOT (rolsuper OR rolbypassrls OR rolcanlogin OR rolcreaterole)) AS worker_ok,
   EXISTS (SELECT FROM pg_roles WHERE rolname='postona_meta_callback' AND NOT
     (rolcanlogin OR rolinherit OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)
     AND has_schema_privilege(oid,(SELECT oid FROM pg_namespace WHERE nspname='postona_meta'),'USAGE')) AS callback_ok,
   -- A wrong type must not be mistaken for an uninstalled column.
   EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname='postona_meta' AND c.relname='receipts' AND c.relkind='r'
       AND NOT EXISTS (SELECT FROM pg_attribute a WHERE a.attrelid=c.oid
           AND a.attname='completed_at' AND a.attnum>0 AND NOT a.attisdropped)
       AND NOT EXISTS (SELECT FROM pg_roles WHERE rolname='postona_meta_maintenance')
       AND NOT EXISTS (SELECT FROM pg_proc p WHERE p.pronamespace=n.oid
           AND p.proname IN ('pending_summary','retry_pending','purge'))
   ) AS prior27_clean,
   EXISTS (SELECT FROM pg_roles w JOIN pg_namespace n ON n.nspname='postona_meta'
     JOIN pg_class t ON t.relnamespace=n.oid AND t.relname='receipts'
     WHERE w.rolname='postona_meta_maintenance'
       AND NOT (w.rolcanlogin OR w.rolinherit OR w.rolsuper OR w.rolcreaterole OR w.rolcreatedb
                OR w.rolreplication OR w.rolbypassrls)
       AND has_schema_privilege(w.oid,n.oid,'USAGE') AND NOT has_schema_privilege(w.oid,n.oid,'CREATE')
       AND NOT has_table_privilege(w.oid,t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       AND NOT has_any_column_privilege(w.oid,t.oid,'SELECT,INSERT,UPDATE,REFERENCES')
       AND NOT EXISTS (SELECT FROM pg_auth_members a WHERE a.member=w.oid OR
           (a.roleid=w.oid AND (a.member<>(SELECT oid FROM identity) OR a.inherit_option OR a.set_option)))
   ) AS maintenance_ok,
   EXISTS (SELECT FROM pg_namespace n JOIN pg_class c ON c.relnamespace=n.oid
     JOIN pg_attribute a ON a.attrelid=c.oid WHERE n.nspname='postona_meta' AND c.relname='receipts'
       AND a.attname='completed_at' AND a.attnum>0 AND NOT a.attisdropped
       AND a.atttypid='timestamptz'::regtype AND NOT a.attnotnull AND NOT a.atthasdef AND a.attgenerated=''
   ) AS completion_column,
   EXISTS (SELECT FROM flags WHERE label='before26_threads_disconnect_gate_open' AND found AND own_ok AND source_ok AND acl_ok) AS disconnect_closed,
   EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN identity i
     WHERE n.nspname='postona_meta' AND c.relname='receipts' AND c.relkind='r' AND c.relrowsecurity
       AND c.relowner=i.oid AND n.nspowner=i.oid AND NOT EXISTS (
         SELECT FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner)
       AND NOT EXISTS(SELECT FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND a.attacl IS NOT NULL
          AND EXISTS (SELECT FROM aclexplode(a.attacl) x WHERE x.grantee<>c.relowner))) AS receipt_guard,
   (SELECT count(*)=3 AND bool_and(NOT has_column_privilege(w.oid,t.oid,t.col,'UPDATE')) FROM (
       SELECT c.oid,CASE WHEN c.relname='runs_v2' THEN 'reservation_id' ELSE 'ai_run_id' END AS col
       FROM pg_namespace n JOIN pg_class c ON n.oid=c.relnamespace
       WHERE (n.nspname,c.relname) IN (('postona_ai','runs_v2'),('postona_x_resv','reservations'),('postona_threads_resv','reservations'))
     ) t JOIN pg_roles w ON w.rolname='postona_resv_worker') AS binding_frozen
)
SELECT jsonb_build_object('stage','checks','relation','candidate8',
   'functions',(SELECT jsonb_object_agg(label,jsonb_build_object(
     'status',CASE WHEN found THEN 'present' ELSE 'absent' END,
     'owner_matches',own_ok,'body_matches',source_ok,'acl_matches',acl_ok)) FROM flags),
   'guards',(SELECT to_jsonb(metadata) FROM metadata)) AS result;
ROLLBACK;
