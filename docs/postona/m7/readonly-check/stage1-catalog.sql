BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '1s';
SET LOCAL search_path = pg_catalog;

WITH catalog_relations AS (
  SELECT c.*, n.nspname, n.oid AS namespace_oid
  FROM pg_class AS c JOIN pg_namespace AS n ON n.oid=c.relnamespace
),
-- Compare against the actual role used for installation. Never invoke application
-- code or return the definition, the actual body fingerprint or any login name here.
operator_role AS (
  SELECT oid, current_user=session_user AND NOT rolsuper AS direct_login
  FROM pg_roles WHERE rolname=current_user
),
owners(name, id) AS (
  SELECT 'operator', oid FROM operator_role
  UNION ALL SELECT 'g4', oid FROM pg_roles WHERE rolname='postona_ai_g4_owner'
  UNION ALL SELECT 'g3', oid FROM pg_roles WHERE rolname='postona_ai_g3_owner'
),
-- Pins are the body checks from 20 and 21, followed by the candidate definitions.
-- The first six signatures in 19 have only an owner precondition.
requirements(step, sig, owner_kind, pin, security_mode, check_path) AS (VALUES
    ('19', 'public.ai_calls_forget_user(jsonb)', 'operator', NULL, NULL, false),
    ('19', 'public.ai_calls_forget_system_brand(jsonb)', 'operator', NULL, NULL, false),
    ('19', 'public.ai_ledger_erase_user(jsonb)', 'operator', NULL, NULL, false),
    ('19', 'public.ai_ledger_user_footprint(jsonb)', 'operator', NULL, NULL, false),
    ('19', 'private.account_lifecycle_owned_operation(uuid,uuid,uuid)', 'operator', NULL, NULL, false),
    ('19', 'public.social_mobile_account_deletion_workspace(uuid)', 'operator', NULL, NULL, false),
    ('20', 'postona_x_resv.caller()', 'operator', '2c67ef746834a127721df59a5f9fce77', 'd', true),
    ('20', 'postona_x_resv.single_post_fence(uuid,text)', 'operator', '0207f0116d4a26ce109b87355a0c544d', 'd', true),
    ('20', 'postona_x_resv.x_credential_generation(text)', 'operator', 'f4afeda6fbb4277c4ec5d3800387fc17', 'd', true),
    ('20', 'postona_ai.send_credential_read_v2(uuid,text,text)', 'operator', '86762a1bf4d8a9cbbc7c49b20f55b385', 'd', true),
    ('20', 'postona_x_resv.row_publishable(postona_x_resv.reservations)', 'operator', '8ae093568fdaf130f94ebdeca2ac00bf', 'd', true),
    ('20', 'public.postona_x_connect_profile_v1()', 'operator', 'be205910898f0d332b6494db014f31a8', NULL, true),
    ('20', 'public.postona_x_refresh_precheck_v1(text)', 'operator', 'd1dc5883450182ad32e2746d4516e951', 'd', true),
    ('21', 'postona_ai.x_quota_claim_v2(uuid,uuid,text)', 'g3', 'cfe52b495b7d07ec0fb23c383b5b0501', 'd', false),
    ('21', 'postona_x_resv.pre_publish_check(uuid,uuid)', 'operator', '533b12012e9d95088c894fb429c57bd0', 'd', false),
    ('21', 'postona_x_resv.finish(uuid,uuid,text,text,text)', 'operator', '46dd3d8590fec52c2900528c938dcd69', 'd', false),
    ('21', 'postona_x_resv.release_claim(uuid,uuid,text)', 'operator', '15720aac9bb4bba6a3efba0cf87695c9', 'd', false),
    ('installed_19', 'public.common_account_ai_ledger_remaining(uuid)', 'operator', 'ed0d782f744990726e1144783317f7e5', 'd', true),
    ('installed_19', 'public.common_account_ai_ledger_erase(uuid,uuid,uuid)', 'operator', '4f01e72da272e13ec562e9396ea799c5', 'd', true),
    ('installed_20', 'postona_ai.x_credential_for_manual_now_v2(uuid,uuid)', 'g4', '63d60396510c90becf7721a5d1759e4a', 'd', true),
    ('installed_20', 'postona_ai.x_credential_for_manual_scheduled_v2(uuid,uuid)', 'g4', '09aa60e84c494ed0b8dc89d4ff0608b8', 'd', true),
    ('installed_21', 'postona_ai.x_manual_quota_release_v2()', 'g3', '82ec247a93f1a3560ecac88596347f24', 'd', true),
    ('installed_22', 'ai_ledger.check_note_word()', 'operator', '400594a5c61a1eca71cb2b983a0767f9', 'i', true),
    ('installed_guard', 'public.social_accounts_identity_guard()', 'operator', 'b428c72efac2529ec50743b7fc99b763', 'i', true)
),
procedures AS (
  SELECT p.*, n.nspname,
    n.nspname||'.'||p.proname||'('||replace(oidvectortypes(p.proargtypes),', ',',')||')' AS signature
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname IN ('public','private','postona_ai','postona_x_resv','postona_g4_x_oauth','ai_ledger')
    AND p.prokind='f'
),
-- X schema candidates: compare the exact signature and stored source, never call a worker.
-- The three installed steps follow the install records of the reservation manifest.
x_expected(step, sig, pin) AS (VALUES
    ('015', 'postona_x_resv.pre_publish_check_bound(uuid,uuid)', '1220c208d2b268e15ae67a1e6474f58c'),
    ('017', 'postona_x_resv.connection_generation_of(postona_x_resv.reservations)', '85a744364a315797f7be6bc4bc01dfb0'),
    ('017', 'postona_x_resv.list_reservations(text)', '11072a3f672194978d0726ef9b1aee07'),
    ('017', 'postona_x_resv.get_reservation(uuid)', '92cb23ba829777aaab61f0e80e466a46'),
    ('018', 'postona_x_resv.approval_generation_active(uuid,text,bigint)', 'd07b35b652b5c425d928a5a17d31be27'),
    ('018', 'postona_x_resv.approval_workspace_live(uuid,text)', '89ed4ed50d254eb2f601cb7115e8d056'),
    ('018', 'postona_x_resv.approval_credential_generation(text)', '703dee179defa4c09dc9ab16d34c6cce'),
    ('018', 'postona_x_resv.notify(uuid,text,text,text,uuid,uuid,integer,text,timestamp with time zone)', 'e5aa09164781a24f0111430fe03b5f7e'),
    ('018', 'postona_x_resv.drain_reservation_events(uuid,integer)', '041354bc2113223518e3b57e9b38ece5'),
    ('018', 'postona_x_resv.sync_reservation_notifications(uuid)', '485ff63274f8194cc0abbc2a3bd25f84'),
    ('018', 'postona_x_resv.approval_owned(uuid,text)', '47766827f58c54aec5cfadb74f34fe1e'),
    ('018', 'postona_x_resv.approval_check_input(text,timestamp with time zone)', '016c59d48e1801e8e1d1279568e524f3'),
    ('018', 'postona_x_resv.lock_own_candidate(uuid,uuid)', '8fb24b533cd3bca254bfab97d9e2e0df'),
    ('018', 'postona_x_resv.approval_row(uuid)', '02ac0857d32fb5b1da984caf4ff9b05b'),
    ('018', 'postona_x_resv.submit_approval(text,uuid,text,timestamp with time zone)', 'f2b16c18fe9294972da945e36fccf1b5'),
    ('018', 'postona_x_resv.revise_approval(uuid,integer,text,timestamp with time zone)', '07fe066d6e3303046d315326541e0c5f'),
    ('018', 'postona_x_resv.approve_candidate(uuid,integer,text)', '8a752ec7f4def4468f116dc21f5a1a0e'),
    ('018', 'postona_x_resv.reject_candidate(uuid,integer)', 'bfd6070a8a4651fa635233d5dad3118f'),
    ('018', 'postona_x_resv.list_approvals(text)', '320042691c53669d0c1d3ffb2bc6c53e'),
    ('018', 'postona_x_resv.get_approval(uuid)', 'e45edbfe2a73df997207aeea3d851d0c'),
    ('018', 'postona_x_resv.list_notifications(integer,bigint)', 'a6ca31ffc4a568fa6a0caa1aa53b014a'),
    ('018', 'postona_x_resv.mark_notification_read(uuid)', 'eff978db73997d1edc516684aa78249d'),
    ('018', 'postona_x_resv.record_reservation_event()', 'cc63672b5f5ab12d102544a414de023a')
),
x_checks AS (
  SELECT e.step, e.sig, jsonb_build_object(
    'status',CASE WHEN p.oid IS NULL THEN 'absent' ELSE 'present' END,
    'owner_matches',coalesce(p.proowner=o.oid AND p.proowner=n.nspowner,false),
    'body_matches',coalesce(md5(p.prosrc)=e.pin,false)
  ) AS detail
  FROM x_expected e CROSS JOIN operator_role o
  LEFT JOIN procedures p ON p.signature=e.sig
  LEFT JOIN pg_namespace n ON n.oid=p.pronamespace
),
-- 016 needs a separate approval. Existence only, outside the three-step decision.
x_deferred(sig) AS (VALUES
    ('postona_x_resv.worker_url(text)'),
    ('postona_x_resv.tick_delivery_worker()'),
    ('postona_x_resv.consume_worker_tick(text)'),
    ('postona_x_resv.worker_tick_health(interval)')
),
dependencies AS (
  SELECT d.step,d.sig,jsonb_strip_nulls(jsonb_build_object(
    'status',CASE WHEN p.oid IS NULL THEN 'absent' ELSE 'present' END,
    'owner_matches',coalesce(p.proowner=o.id,false),
    'manual_execute_matches',CASE WHEN d.step='installed_20' THEN
      p.oid IS NOT NULL AND (SELECT count(*)=5 AND bool_and(has_function_privilege(r.oid,p.oid,'EXECUTE')=
          (r.rolname=CASE WHEN d.sig LIKE '%manual_now_v2(%' THEN 'postona_resv_api' ELSE 'postona_resv_worker' END))
        FROM pg_roles r WHERE r.rolname IN ('postona_resv_api','postona_resv_worker','anon','authenticated','service_role'))
      END,
    'service_only',CASE WHEN d.step='installed_19' THEN
      p.oid IS NOT NULL AND NOT EXISTS (
        SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        WHERE a.grantee<>p.proowner AND (a.grantee IS DISTINCT FROM (SELECT oid FROM pg_roles WHERE rolname='service_role')
          OR a.privilege_type<>'EXECUTE' OR a.is_grantable)
      ) AND (SELECT count(*)=3 AND bool_and(has_function_privilege(r.oid,p.oid,'EXECUTE')=(r.rolname='service_role'))
        FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role')) END,
    'trigger_return',CASE WHEN d.step IN ('installed_guard','installed_21','installed_22') THEN p.prorettype='trigger'::regtype END,
    'body_matches',CASE WHEN d.pin IS NOT NULL THEN coalesce(md5(p.prosrc)=d.pin,false) END,
    'security_matches',CASE WHEN d.security_mode IS NOT NULL THEN coalesce(p.prosecdef=(d.security_mode='d'),false) END,
    'empty_path',CASE WHEN d.check_path THEN coalesce(p.proconfig @> ARRAY['search_path=""'],false) END,
    'owner_only',CASE WHEN d.step IN ('installed_guard','installed_22','installed_21') THEN
      p.oid IS NOT NULL AND NOT EXISTS (
        SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner
      ) AND NOT EXISTS (SELECT FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role')
                         AND has_function_privilege(r.oid,p.oid,'EXECUTE')) END
  )) AS detail
  FROM requirements d LEFT JOIN owners o ON o.name=d.owner_kind
  LEFT JOIN procedures p ON p.signature=d.sig
),
-- Mirror the pinned 006 personal-profile decision using catalogs only.
profile_inputs(ns, fn, pin, restricted) AS (VALUES
    ('public', 'begin_social_mobile_x_oauth_connection', '6a8b35ee440846d9f0a1be275d0a5a07', false),
    ('public', 'complete_social_mobile_x_oauth_connection', '5a3eb3092920acae7875c8341cf5d772', false),
    ('public', 'consume_social_mobile_x_oauth_state', '391e389ede2f220cd4b9ee5875a8f765', false),
    ('postona_g4_x_oauth', 'require_owner_epoch', 'f29631045cfe8d8fa808eec17d5cd588', true),
    ('private', 'postona_personal_worker_verdict', NULL, true)
),
profile AS (
  SELECT count(*)=5 AND count(DISTINCT f.fn)=5 AND count(DISTINCT p.proowner)=1
    AND bool_and(NOT r.rolsuper AND (f.pin IS NULL OR md5(p.prosrc)=f.pin)
      AND (NOT f.restricted OR (p.proacl IS NOT NULL AND NOT EXISTS (
          SELECT FROM aclexplode(p.proacl) a WHERE a.grantee<>p.proowner))))
    AND NOT EXISTS (SELECT FROM procedures WHERE nspname='private'
                    AND proname='account_lifecycle_brand_owner_epoch')
    AND EXISTS (SELECT FROM dependencies WHERE sig='public.postona_x_connect_profile_v1()'
                AND detail @> '{"body_matches":true,"empty_path":true,"owner_matches":true}')
    AS personal
  FROM profile_inputs f JOIN procedures p ON p.nspname=f.ns AND p.proname=f.fn
  JOIN pg_roles r ON r.oid=p.proowner
),
tables_needed(name,owner_kind) AS (VALUES
    ('public.social_accounts','operator'), ('postona_x_resv.reservations','operator'),
    ('postona_x_resv.single_post_bindings','operator'), ('postona_ai.x_daily_quota_v2','g3'),
    ('ai_ledger.budget_policies','operator'), ('ai_ledger.billing_observations','operator')
),
table_checks AS (
  SELECT w.name, jsonb_build_object(
    'status',CASE WHEN c.oid IS NULL THEN 'absent' WHEN c.relkind='r' THEN 'present' ELSE 'unavailable' END,
    'owner_matches',coalesce(c.relowner=o.id,false),'rls',c.relrowsecurity
  ) AS detail
  FROM tables_needed w LEFT JOIN catalog_relations c ON c.nspname=split_part(w.name,'.',1) AND c.relname=split_part(w.name,'.',2)
  LEFT JOIN owners o ON o.name=w.owner_kind
),
role_checks AS (
  SELECT w.name, r.oid IS NOT NULL AND NOT (r.rolsuper OR r.rolcanlogin OR r.rolbypassrls)
    AND CASE WHEN w.name IN ('postona_resv_api','postona_resv_worker') THEN NOT r.rolcreaterole
             ELSE NOT r.rolinherit AND NOT EXISTS (
               SELECT FROM pg_auth_members am WHERE am.roleid=r.oid AND (am.set_option OR am.inherit_option)) END AS ok
  FROM (VALUES ('postona_ai_g3_owner'),('postona_ai_g4_owner'),('postona_resv_api'),('postona_resv_worker')) w(name)
  LEFT JOIN pg_roles r ON r.rolname=w.name
),
trigger_specs(name,relation,sig,bits,col) AS (VALUES
    ('social_accounts_identity_guard', 'public.social_accounts', 'public.social_accounts_identity_guard()', 19, NULL),
    ('postona_ai_v2_manual_quota_release', 'postona_x_resv.reservations', 'postona_ai.x_manual_quota_release_v2()', 17, 'status'),
    ('budget_policies_note_word', 'ai_ledger.budget_policies', 'ai_ledger.check_note_word()', 23, 'note'),
    ('billing_observations_note_word', 'ai_ledger.billing_observations', 'ai_ledger.check_note_word()', 23, 'note')
),
trigger_checks AS (
  SELECT s.name, CASE WHEN c.oid IS NULL OR t.oid IS NULL THEN 'absent'
    WHEN t.tgenabled='O' AND t.tgtype=s.bits AND NOT t.tgisinternal AND t.tgfoid=p.oid
      AND t.tgattr::text=coalesce(a.attnum::text,'') AND (s.col IS NULL OR a.attnum IS NOT NULL)
      AND (t.tgqual IS NOT NULL)=(s.bits=17) THEN 'present'
    ELSE 'unavailable' END AS state
  FROM trigger_specs s LEFT JOIN catalog_relations c
    ON c.nspname=split_part(s.relation,'.',1) AND c.relname=split_part(s.relation,'.',2)
  LEFT JOIN pg_trigger t ON t.tgrelid=c.oid AND t.tgname=s.name
  LEFT JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname=s.col AND NOT a.attisdropped
  LEFT JOIN procedures p ON p.signature=s.sig
),
readiness AS (
  SELECT jsonb_build_object(
    'x_reservations',jsonb_build_object(
      'install_order',jsonb_build_array('015','017','018'),
      'functions',(SELECT jsonb_object_agg(sig, detail || jsonb_build_object('step',step)) FROM x_checks),
      'matches',(SELECT jsonb_object_agg(step,ok) FROM (
        SELECT step,bool_and(detail @> '{"owner_matches":true,"body_matches":true}') AS ok
        FROM x_checks GROUP BY step
      ) AS results),
      'deferred_016',(SELECT jsonb_object_agg(d.sig,CASE WHEN p.oid IS NULL THEN 'absent' ELSE 'present' END)
                       FROM x_deferred d LEFT JOIN procedures p ON p.signature=d.sig)
    ),
    'direct_non_superuser',(SELECT direct_login FROM operator_role),
    'schemas',(SELECT jsonb_object_agg(w.name,coalesce(n.nspowner=o.oid,false))
      FROM (VALUES ('ai_ledger'),('ai_calls'),('private')) w(name) CROSS JOIN operator_role o
      LEFT JOIN pg_namespace n ON n.nspname=w.name),
    'relations',(SELECT jsonb_object_agg(name,detail) FROM table_checks),
    'functions',(SELECT jsonb_object_agg(sig, detail || jsonb_build_object('step',step)) FROM dependencies),
    'roles',(SELECT jsonb_object_agg(name,ok) FROM role_checks),
    'api_worker_separate',coalesce((SELECT NOT pg_has_role(a.oid,b.oid,'MEMBER') AND NOT pg_has_role(b.oid,a.oid,'MEMBER')
      FROM pg_roles a, pg_roles b WHERE a.rolname='postona_resv_api' AND b.rolname='postona_resv_worker'),false),
    -- For each boundary inspect that step's entries separately. This combined
    -- indicator applies only once the SQL 20 predecessors are expected.
    'predecessors_20_21',(SELECT count(*)=11 AND bool_and(detail @> '{"body_matches":true,"owner_matches":true}'
        AND coalesce((detail->>'empty_path')::boolean,true)
        AND coalesce((detail->>'security_matches')::boolean,true))
      FROM dependencies WHERE step IN ('20','21')),
    'manual_policy_count',(SELECT count(*) FROM pg_policy WHERE polrelid IN (
        SELECT oid FROM catalog_relations WHERE nspname='postona_x_resv' AND relname IN ('reservations','single_post_bindings'))
      AND polname IN ('m8_claim_read','m8_claim_lock','m8_binding_read')),
    'manual_entry_count',(SELECT count(*) FROM procedures WHERE nspname='postona_ai'
      AND proname IN ('x_credential_for_manual_now_v2','x_credential_for_manual_scheduled_v2')),
    'schema_guards',(SELECT jsonb_build_object(
        'identity_owner', (SELECT relowner=o.oid FROM catalog_relations WHERE nspname='public' AND relname='social_accounts'),
        'reservations_owner', (SELECT relowner=o.oid FROM catalog_relations WHERE nspname='postona_x_resv' AND relname='reservations'),
        'manual_rls', (SELECT count(*)=2 AND bool_and(relrowsecurity) FROM catalog_relations
            WHERE nspname='postona_x_resv' AND relname IN ('reservations','single_post_bindings') AND relkind='r'),
        'budget_owner', (SELECT count(*)=2 AND bool_and(relowner=o.oid) FROM catalog_relations
            WHERE nspname='ai_ledger' AND relname IN ('budget_policies','billing_observations') AND relkind='r')
      ) FROM operator_role o),
    'note_execute_blocked',coalesce((SELECT count(*)=3 AND bool_and(NOT has_function_privilege(r.oid,p.oid,'EXECUTE'))
       FROM procedures p CROSS JOIN pg_roles r WHERE p.signature='ai_ledger.check_note_word()'
         AND r.rolname IN ('anon','authenticated','service_role')),false),
    'missing_shared_roles',(SELECT count(*) FROM (VALUES ('anon'),('authenticated'),('service_role')) w(name)
       WHERE NOT EXISTS (SELECT FROM pg_roles r WHERE r.rolname=w.name)),
    'personal_profile',coalesce((SELECT personal FROM profile),false),
    'profile_callable',coalesce((SELECT has_schema_privilege(pronamespace,'USAGE')
       AND has_function_privilege(oid,'EXECUTE') FROM procedures
      WHERE signature='public.postona_x_connect_profile_v1()'),false),
    'triggers',(SELECT jsonb_object_agg(name,state) FROM trigger_checks)
  ) AS detail
),
world_owner AS (
  SELECT relowner FROM catalog_relations WHERE nspname='postona_x_resv' AND relname='reservations'
),
target(name) AS (
  VALUES ('brands'), ('brand_settings'), ('social_accounts'), ('social_account_oauth_states'),
         ('daily_content_plans'), ('published_content_fingerprints'), ('scheduled_posts'),
         ('posting_windows'), ('publish_claims'), ('post_execution_logs')
),
target_rel AS (
  SELECT t.name, c.*
  FROM target AS t
  LEFT JOIN catalog_relations AS c ON c.nspname='public' AND c.relname=t.name
),
definitions AS (
  SELECT r.name, CASE
    WHEN r.oid IS NULL THEN jsonb_build_object('status', 'absent')
    WHEN r.relkind NOT IN ('r','p') THEN jsonb_build_object('status', 'unavailable', 'kind', r.relkind)
    ELSE jsonb_build_object(
      'status', 'present', 'schema', 'public', 'name', r.name, 'kind', r.relkind,
      'owner', pg_get_userbyid(r.relowner), 'persistence', r.relpersistence,
      'access_method', (SELECT a.amname FROM pg_am AS a WHERE a.oid = r.relam),
      'options', r.reloptions,
      'rls_enabled', r.relrowsecurity, 'rls_forced', r.relforcerowsecurity,
      'replica_identity', r.relreplident,
      'partition_key', CASE WHEN r.relkind='p' THEN pg_get_partkeydef(r.oid) END,
      'partition_bound', pg_get_expr(r.relpartbound, r.oid),
      'parents', COALESCE((SELECT jsonb_agg(i.inhparent::regclass::text ORDER BY i.inhseqno) FROM pg_inherits AS i WHERE i.inhrelid=r.oid),'[]'),
      'columns', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'name', a.attname, 'type', format_type(a.atttypid, a.atttypmod),
          'nullable', NOT a.attnotnull, 'default_expression', pg_get_expr(d.adbin, d.adrelid),
          'identity', a.attidentity, 'generated', a.attgenerated,
          'collation', CASE WHEN a.attcollation <> ty.typcollation THEN
            (SELECT format('%I.%I', nn.nspname, co.collname) FROM pg_collation AS co
              JOIN pg_namespace AS nn ON nn.oid=co.collnamespace WHERE co.oid=a.attcollation) END,
          'acl', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
              'grantor', pg_get_userbyid(g.grantor),
              'grantee', CASE WHEN g.grantee=0 THEN NULL ELSE pg_get_userbyid(g.grantee) END,
              'privilege', g.privilege_type, 'grantable', g.is_grantable)
              ORDER BY g.grantee, g.grantor, g.privilege_type)
            FROM aclexplode(a.attacl) AS g
          ), '[]'),
          'sequences', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
              'schema', sn.nspname, 'name', sc.relname, 'dependency', sd.deptype,
              'owner', pg_get_userbyid(sc.relowner), 'acl_uses_default', sc.relacl IS NULL,
              'acl', COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                  'grantor', pg_get_userbyid(g.grantor),
                  'grantee', CASE WHEN g.grantee=0 THEN NULL ELSE pg_get_userbyid(g.grantee) END,
                  'privilege', g.privilege_type, 'grantable', g.is_grantable
                ) ORDER BY g.grantee, g.grantor, g.privilege_type)
                FROM aclexplode(COALESCE(sc.relacl,acldefault('s',sc.relowner))) AS g
              ),'[]'),
              'type', format_type(s.seqtypid,NULL), 'start', s.seqstart, 'increment', s.seqincrement,
              'min', s.seqmin, 'max', s.seqmax, 'cache', s.seqcache, 'cycle', s.seqcycle
            ) ORDER BY sn.nspname, sc.relname)
            FROM pg_depend AS sd
            JOIN pg_class AS sc ON sc.oid=sd.objid AND sc.relkind='S'
            JOIN pg_namespace AS sn ON sn.oid=sc.relnamespace
            JOIN pg_sequence AS s ON s.seqrelid=sc.oid
            WHERE sd.classid='pg_class'::regclass AND sd.refclassid='pg_class'::regclass
              AND sd.refobjid=r.oid AND sd.refobjsubid=a.attnum AND sd.deptype IN ('a','i')
          ),'[]')
        ) ORDER BY a.attnum)
        FROM pg_attribute AS a
        JOIN pg_type AS ty ON ty.oid=a.atttypid
        LEFT JOIN pg_attrdef AS d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
        WHERE a.attrelid = r.oid AND a.attnum > 0 AND NOT a.attisdropped
      ), '[]'),
      'constraints', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'name', c.conname, 'kind', c.contype, 'definition', pg_get_constraintdef(c.oid),
          'validated', c.convalidated, 'local', c.conislocal, 'inherit_count', c.coninhcount
        ) ORDER BY c.conname)
        FROM pg_constraint AS c WHERE c.conrelid = r.oid
      ), '[]'),
      'indexes', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'name', x.relname, 'definition', pg_get_indexdef(i.indexrelid),
          'constraint', (SELECT c.conname FROM pg_constraint AS c WHERE c.conindid=i.indexrelid
                          AND c.conrelid=r.oid AND c.contype IN ('p','u','x')),
          'valid', i.indisvalid, 'ready', i.indisready,
          'clustered', i.indisclustered, 'replica_identity', i.indisreplident
        ) ORDER BY x.relname)
        FROM pg_index AS i JOIN pg_class AS x ON x.oid=i.indexrelid WHERE i.indrelid = r.oid
      ), '[]'),
      'policies', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'name', p.polname, 'command', p.polcmd, 'permissive', p.polpermissive,
          'roles', (SELECT jsonb_agg(CASE WHEN role_oid=0 THEN NULL ELSE pg_get_userbyid(role_oid) END
                                    ORDER BY role_oid) FROM unnest(p.polroles) AS u(role_oid)),
          'using', pg_get_expr(p.polqual,p.polrelid), 'with_check', pg_get_expr(p.polwithcheck,p.polrelid)
        ) ORDER BY p.polname)
        FROM pg_policy AS p WHERE p.polrelid=r.oid
      ), '[]'),
      'triggers', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'name', t.tgname, 'enabled', t.tgenabled, 'definition', pg_get_triggerdef(t.oid)
        ) ORDER BY t.tgname)
        FROM pg_trigger AS t WHERE t.tgrelid=r.oid AND NOT t.tgisinternal
      ), '[]'),
      'acl', (
        SELECT jsonb_agg(jsonb_build_object(
          'grantor', pg_get_userbyid(g.grantor),
          'grantee', CASE WHEN g.grantee=0 THEN NULL ELSE pg_get_userbyid(g.grantee) END,
          'privilege', g.privilege_type, 'grantable', g.is_grantable
        ) ORDER BY g.grantee, g.grantor, g.privilege_type)
        FROM aclexplode(COALESCE(r.relacl, acldefault('r', r.relowner))) AS g
      ),
      'acl_uses_default', r.relacl IS NULL
    ) END AS details
  FROM target_rel AS r
),
wanted_relation(name) AS (VALUES
  ('auth.users'),('auth.identities'),('auth.sessions'),('storage.objects'),('storage.buckets'),
  ('vault.secrets'),('vault.decrypted_secrets'),('cron.job'),('supabase_migrations.schema_migrations'),
  ('public.brand_memberships'),('public.profiles'),('public.common_accounts'),('public.service_entitlements'),
  ('public.x_account_refresh_state_v2'),('public.x_account_refresh_rollout'),('public.social_mobile_account_deletions'),
  ('private.account_lifecycle_operations'),('private.account_lifecycle_release_gates'),
  ('postona_x_resv.reservations'),('postona_threads_resv.reservations'),
  ('postona_ai.generation_claims_v2'),('postona_ai.threads_refresh_ops_v2'),('postona_ai.unconfirmed_posts_v2'),
  ('postona_x_resv.single_post_bindings'),('postona_ai.x_daily_quota_v2'),
  ('ai_ledger.billing_observations'),('ai_ledger.budget_buckets'),('ai_ledger.reservations'),('ai_ledger.budget_policies'),('ai_ledger.usage_events'),('ai_calls.consumer_calls')
),
relation_details AS (
  SELECT w.name, jsonb_build_object(
    'status', CASE WHEN c.oid IS NULL THEN 'absent' ELSE 'present' END,
    'owner_superuser', o.rolsuper, 'owner_can_login', o.rolcanlogin,
    'same_owner_as_x_reservations', c.relowner=(SELECT relowner FROM world_owner),
    'rls_enabled', c.relrowsecurity, 'rls_forced', c.relforcerowsecurity,
    'service_can_select', CASE WHEN c.relkind IN ('r','p','v','m','f') THEN has_table_privilege(s.oid,c.oid,'SELECT') END,
    'user_can_select', CASE WHEN c.relkind IN ('r','p','v','m','f') THEN has_table_privilege(a.oid,c.oid,'SELECT') END,
    'definition_md5', CASE WHEN c.oid IS NOT NULL THEN md5(COALESCE((
      SELECT jsonb_agg(jsonb_build_array(at.attname, format_type(at.atttypid,at.atttypmod),
                       at.attnotnull, at.attidentity, at.attgenerated, pg_get_expr(d.adbin,d.adrelid))
                       ORDER BY at.attnum)::text
      FROM pg_attribute AS at LEFT JOIN pg_attrdef AS d
        ON d.adrelid=at.attrelid AND d.adnum=at.attnum
      WHERE at.attrelid=c.oid AND at.attnum>0 AND NOT at.attisdropped
    ),'[]')) END
  ) AS details
  FROM wanted_relation AS w LEFT JOIN catalog_relations AS c
    ON c.nspname=split_part(w.name,'.',1) AND c.relname=split_part(w.name,'.',2)
  LEFT JOIN pg_roles AS o ON o.oid=c.relowner
  LEFT JOIN pg_roles AS s ON s.rolname='service_role'
  LEFT JOIN pg_roles AS a ON a.rolname='authenticated'
),
wanted_function(sig) AS (VALUES
  ('auth.uid()'),('vault.create_secret(text,text,text,uuid)'),('vault.update_secret(uuid,text,text,text,uuid)'),
  ('private.account_lifecycle_cleanup_authorized(uuid)'),('private.postona_personal_session()'),
  ('private.postona_personal_worker_verdict(uuid,text,text,bigint)'),
  ('public.claim_service_deletion(uuid,text,uuid,uuid,uuid,integer)'),
  ('public.finish_owned_service_deletion(uuid,text,uuid,uuid)'),('public.social_mobile_account_deletion_scope(uuid)'),
  ('public.social_mobile_account_deletion_stop_x(uuid,uuid)'),('public.social_mobile_account_deletion_x_unconfirmed_ack(uuid,text)'),
  ('public.cleanup_threads_provider_footprint(uuid)'),('public.threads_provider_connection_state(uuid)'),
  ('public.threads_cleanup_authorized(uuid)'),('public.postona_ai_service_end_erase(uuid)'),
  ('public.postona_ai_unconfirmed_threads_v2(uuid)'),('public.ai_ledger_reserve(jsonb)'),('public.ai_ledger_erase_user(jsonb)'),
  ('public.ai_calls_claim(jsonb)'),('public.ai_calls_recovery_candidates(jsonb)'),('public.postona_x_refresh_precheck_v1(text)'),
  ('postona_g4_credential.threads_publish_credential_verdict(uuid,text)'),
  ('postona_g4_credential.x_publish_credential_verdict(uuid,text)'),
  ('postona_x_resv.g4_x_account_verified(uuid,text)'),('postona_x_resv.x_credential_generation(text)'),
  ('postona_threads_resv.g4_threads_account_verified(uuid,text)'),('postona_threads_resv.threads_credential_generation(text)'),
  ('public.threads_account_credential_expires_at(text)'),
  ('postona_x_resv.row_publishable(postona_x_resv.reservations)'),('postona_x_resv.pin_claim_credential()'),
  ('postona_ai.g4_send_credential_source_v2(uuid,text,text)'),('postona_ai.start_v2(uuid,uuid)'),
  ('postona_threads_resv.claim_due(text,integer,integer)'),('postona_threads_resv.preflight(uuid,uuid)'),
  ('public.threads_manual_publish_authorize(uuid,text,boolean)'),
  ('postona_ai.ai_overview_v2(text)'),('postona_ai.m4b_connection_v2(uuid,text,text)'),
  ('postona_ai.service_end_remains_v2(uuid)'),('postona_ai.threads_refresh_begin_v2(text,uuid)'),
  ('postona_ai.generation_ai_ledger_internal_v2(text,uuid,integer,uuid,timestamp with time zone,text,numeric,jsonb)'),
  ('postona_ai.generation_ledger_recover_v2(integer)')
),
function_details AS (
  SELECT w.sig, jsonb_build_object(
    'status', CASE WHEN p.oid IS NULL THEN 'absent' ELSE 'present' END,
    'owner_superuser', o.rolsuper, 'owner_can_login', o.rolcanlogin,
    'same_owner_as_x_reservations', p.proowner=(SELECT relowner FROM world_owner),
    'owner_is_g3', o.rolname='postona_ai_g3_owner', 'definer', p.prosecdef, 'volatility', p.provolatile,
    'empty_path', p.proconfig @> ARRAY['search_path=""'], 'short_lock_timeout', p.proconfig @> ARRAY['lock_timeout=3s'],
    'body_md5', md5(p.prosrc), 'body_sha256', encode(sha256(convert_to(p.prosrc,'UTF8')),'hex'),
    'execute', (SELECT jsonb_object_agg(r.rolname,has_function_privilege(r.oid,p.oid,'EXECUTE'))
                FROM pg_roles AS r WHERE r.rolname IN ('anon','authenticated','service_role','authenticator',
                  'postona_resv_worker','postona_ai_daily_runner','postona_x_refresh_runner','postona_threads_refresh_runner'))
  ) AS details
  FROM wanted_function AS w
  LEFT JOIN LATERAL (
    SELECT p.* FROM pg_proc AS p JOIN pg_namespace AS n ON n.oid=p.pronamespace
    WHERE n.nspname=split_part(w.sig,'.',1)
      AND p.proname=split_part(split_part(w.sig,'.',2),'(',1)
      AND replace(format('%I.%I(%s)',n.nspname,p.proname,oidvectortypes(p.proargtypes)),', ',',')=w.sig
  ) AS p ON true
  LEFT JOIN pg_roles AS o ON o.oid=p.proowner
),
wanted_role(name) AS (VALUES ('anon'),('authenticated'),('service_role'),('authenticator'),
  ('postona_resv_api'),('postona_resv_worker'),('postona_ai_daily_runner'),('postona_x_refresh_runner'),
  ('postona_threads_refresh_runner'),('postona_ai_g3_owner'),('postona_ai_g4_owner'),
  ('postona_ai_g5_owner'),('postona_ai_stop_owner')
),
role_details AS (
  SELECT w.name, jsonb_build_object(
    'status', CASE WHEN r.oid IS NULL THEN 'absent' ELSE 'present' END,
    'login', r.rolcanlogin, 'superuser', r.rolsuper, 'inherit', r.rolinherit,
    'bypass_rls', r.rolbypassrls, 'create_role', r.rolcreaterole, 'create_db', r.rolcreatedb,
    'memberships', (SELECT jsonb_build_object(
        'known_roles', COALESCE(jsonb_agg(jsonb_build_object('member', linked.name,
          'set', m.set_option, 'inherit', m.inherit_option, 'admin', m.admin_option)
          ORDER BY linked.name, m.set_option, m.inherit_option, m.admin_option) FILTER (WHERE linked.name IS NOT NULL),'[]'),
        'other_login_count', count(*) FILTER (WHERE linked.name IS NULL AND member.rolcanlogin)
      ) FROM pg_auth_members AS m JOIN pg_roles AS member ON member.oid=m.member
        LEFT JOIN wanted_role AS linked ON linked.name=member.rolname WHERE m.roleid=r.oid)
  ) AS details
  FROM wanted_role AS w LEFT JOIN pg_roles AS r ON r.rolname=w.name
),
migration_relation AS (
  SELECT oid,namespace_oid,relkind FROM catalog_relations
  WHERE nspname='supabase_migrations' AND relname='schema_migrations'
),
migration AS (
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM migration_relation) THEN jsonb_build_object('status','absent','versions','[]'::jsonb)
    WHEN NOT EXISTS (
      SELECT 1 FROM migration_relation AS m JOIN pg_attribute AS a ON a.attrelid=m.oid
      WHERE m.relkind='r' AND has_schema_privilege(m.namespace_oid,'USAGE') AND a.attname='version' AND a.attnum>0 AND NOT a.attisdropped
        AND a.atttypid IN ('text'::regtype,'varchar'::regtype)
        AND has_column_privilege(m.oid,a.attnum,'SELECT') AND NOT row_security_active(m.oid)
    ) THEN jsonb_build_object('status','unavailable','versions','[]'::jsonb)
    ELSE jsonb_build_object('status','present','versions', (
      SELECT t.payload::jsonb FROM XMLTABLE('/table/row' PASSING query_to_xml(
        $migration$SELECT COALESCE(jsonb_agg(version::text ORDER BY version::text),'[]'::jsonb) AS payload
          FROM ONLY supabase_migrations.schema_migrations WHERE version::text ~ '^[0-9]{14}$'$migration$,
        false, false, ''
      ) COLUMNS payload text PATH 'payload') AS t
    ))
  END AS detail
)
SELECT jsonb_build_object(
  'stage','catalog', 'preflight',(SELECT detail FROM readiness), 'server_version_num',current_setting('server_version_num')::integer,
  'extensions', (SELECT COALESCE(jsonb_object_agg(e.extname,jsonb_build_object('schema', n.nspname,'version',e.extversion)), '{}')
                 FROM pg_extension AS e JOIN pg_namespace AS n ON n.oid=e.extnamespace
                 WHERE e.extname IN ('pgcrypto','supabase_vault','pg_cron')),
  'base_tables', (SELECT jsonb_object_agg(name,details) FROM definitions),
  'other_relations', (SELECT jsonb_object_agg(name,details) FROM relation_details),
  'functions', (SELECT jsonb_object_agg(sig,details) FROM function_details),
  'roles', (SELECT jsonb_object_agg(name,details) FROM role_details),
  'migration_history', (SELECT detail FROM migration),
  'same_ai_schema_owner', (SELECT count(*)=2 AND count(DISTINCT nspowner)=1 FROM pg_namespace WHERE nspname IN ('ai_ledger','ai_calls'))
) AS result;
ROLLBACK;
