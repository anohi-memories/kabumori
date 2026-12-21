-- psql -v expectations='<JSON>' -f audit.sql
-- Returns exactly one JSON object. run.py validates input and requires ok=true.
-- Catalogs are examined in one read-only snapshot; all non-system user objects.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
WITH RECURSIVE
  config AS (SELECT :'expectations'::jsonb AS doc),
  user_schemas AS (
    SELECT oid, nspname, nspowner FROM pg_namespace
    WHERE nspname NOT IN ('pg_catalog', 'information_schema') AND nspname !~ '^pg_'
  ),
  funcs AS (
    SELECT p.*, format('%I.%I(%s)', s.nspname, p.proname, pg_get_function_identity_arguments(p.oid)) AS object_name
    FROM pg_proc p JOIN user_schemas s ON p.pronamespace = s.oid
  ),
  tables AS (
    SELECT c.*, format('%I.%I', s.nspname, c.relname) AS object_name
    FROM pg_class c JOIN user_schemas s ON c.relnamespace = s.oid
    WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
  ),
  roles AS (SELECT * FROM pg_roles WHERE rolname !~ '^pg_'),
  runtime_roots AS (
    SELECT oid, rolname FROM roles, config
    WHERE (rolcanlogin AND rolname <> 'postgres')
      OR rolname IN ('anon', 'authenticated', 'service_role', 'authenticator')
      OR rolname IN (SELECT jsonb_array_elements_text(doc->'runtime_roles'))
  ),
  owners AS (
    SELECT oid, rolname, rolcanlogin FROM roles, config
    WHERE rolname <> 'postgres' AND (
      oid IN (SELECT c.relowner FROM pg_class c JOIN user_schemas s ON c.relnamespace = s.oid UNION SELECT proowner FROM funcs UNION SELECT nspowner FROM user_schemas WHERE nspname <> 'public')
      OR rolname IN (SELECT jsonb_array_elements_text(doc->'owner_roles'))
    )
  ),
  membership(start_oid, role_oid) AS (
    SELECT oid, oid FROM runtime_roots
    UNION
    SELECT m.start_oid, a.roleid FROM membership m JOIN pg_auth_members a ON a.member = m.role_oid
  ),
  runtime AS (
    SELECT DISTINCT p.oid, p.rolname FROM membership m JOIN pg_roles p ON p.oid = m.role_oid
  ),
  owner_issues AS (
    SELECT format('owner may login: %s', rolname) AS issue FROM owners WHERE rolcanlogin
    UNION ALL
    SELECT format('runtime member of owner: %s -> %s', r.rolname, o.rolname)
      FROM membership m JOIN runtime_roots r ON r.oid = m.start_oid JOIN owners o ON o.oid = m.role_oid
    UNION ALL
    SELECT format('runtime reaches superuser: %s -> %s', r.rolname, p.rolname)
      FROM membership m JOIN runtime_roots r ON r.oid = m.start_oid JOIN pg_roles p ON p.oid = m.role_oid WHERE p.rolsuper
    UNION ALL
    SELECT format('unknown configured role: %s', name)
      FROM config, LATERAL jsonb_array_elements_text((doc->'runtime_roles') || (doc->'owner_roles')) name
      WHERE name NOT IN (SELECT rolname FROM roles)
  ),
  path_issues AS (
    SELECT format('SECURITY DEFINER search_path: %s', object_name) AS issue
      FROM funcs WHERE prosecdef AND NOT coalesce(proconfig @> ARRAY['search_path=""'], false)
  ),
  -- Explicit user/system column ACLs can grant access beyond a table ACL.
  -- Until a column contract is specified, reject them for runtime and PUBLIC.
  column_issues AS (
    SELECT format('unexpected column ACL: %s.%I -> %s %s', t.object_name, a.attname,
                  CASE WHEN e.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(e.grantee) END, e.privilege_type) AS issue
    FROM tables t JOIN pg_attribute a ON a.attrelid=t.oid
      CROSS JOIN LATERAL aclexplode(a.attacl) e
    WHERE e.grantee=0 OR e.grantee IN (SELECT oid FROM runtime)
  ),
  -- Positive privileges, including grant options. Omitted entries mean denied.
  table_privileges AS (
    SELECT r.rolname::text AS role_name, 'table' AS kind, t.object_name, p.privilege
      FROM runtime r CROSS JOIN tables t
      CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) base(priv)
      CROSS JOIN LATERAL unnest(ARRAY[base.priv, base.priv || ' WITH GRANT OPTION']) p(privilege)
      WHERE has_table_privilege(r.oid, t.oid, p.privilege)
    UNION ALL
    SELECT 'PUBLIC', 'table', t.object_name, a.privilege_type
      FROM tables t, LATERAL aclexplode(coalesce(t.relacl, acldefault('r', t.relowner))) a WHERE a.grantee = 0
  ),
  function_privileges AS (
    SELECT r.rolname::text AS role_name, 'function' AS kind, f.object_name, p.privilege
      FROM runtime r CROSS JOIN funcs f CROSS JOIN unnest(ARRAY['EXECUTE','EXECUTE WITH GRANT OPTION']) p(privilege)
      WHERE has_function_privilege(r.oid, f.oid, p.privilege)
    UNION ALL
    SELECT 'PUBLIC', 'function', f.object_name, a.privilege_type
      FROM funcs f, LATERAL aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) a WHERE a.grantee = 0
  ),
  actual AS (
    SELECT jsonb_build_array(role_name, kind, object_name, privilege) AS entry FROM table_privileges
    UNION
    SELECT jsonb_build_array(role_name, kind, object_name, privilege) FROM function_privileges
  ),
  expected AS (SELECT jsonb_array_elements(doc->'grants') AS entry FROM config),
  unexpected AS (SELECT entry FROM actual EXCEPT SELECT entry FROM expected),
  missing AS (SELECT entry FROM expected EXCEPT SELECT entry FROM actual),
  issues AS (SELECT issue FROM owner_issues UNION ALL SELECT issue FROM path_issues UNION ALL SELECT issue FROM column_issues)
SELECT jsonb_build_object(
  'ok', NOT EXISTS (SELECT 1 FROM issues) AND NOT EXISTS (SELECT 1 FROM unexpected) AND NOT EXISTS (SELECT 1 FROM missing),
  'runtime_roles', coalesce((SELECT jsonb_agg(rolname ORDER BY rolname) FROM runtime), '[]'),
  'owner_roles', coalesce((SELECT jsonb_agg(rolname ORDER BY rolname) FROM owners), '[]'),
  'issues', coalesce((SELECT jsonb_agg(issue ORDER BY issue) FROM issues), '[]'),
  'actual', coalesce((SELECT jsonb_agg(entry ORDER BY entry) FROM actual), '[]'),
  'missing', coalesce((SELECT jsonb_agg(entry ORDER BY entry) FROM missing), '[]'),
  'unexpected', coalesce((SELECT jsonb_agg(entry ORDER BY entry) FROM unexpected), '[]')
);
COMMIT;
