BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '1s';
SET LOCAL search_path = pg_catalog;

-- The constant inner SELECT is parsed only after a safe heap and column shape are found.
WITH relation AS (
  SELECT c.oid,c.relkind,n.oid AS namespace_oid
  FROM pg_class AS c JOIN pg_namespace AS n ON n.oid=c.relnamespace
  WHERE n.nspname='ai_ledger' AND c.relname='budget_policies'
),
wanted(col, allowed_types) AS (VALUES
        ('policy_key', ARRAY['text'::regtype,'varchar'::regtype]::oid[]),
        ('scope_provider', ARRAY['text'::regtype,'varchar'::regtype]::oid[]),
        ('scope_application', ARRAY['text'::regtype,'varchar'::regtype]::oid[]),
        ('scope_feature', ARRAY['text'::regtype,'varchar'::regtype]::oid[]),
        ('scope_logical_role', ARRAY['text'::regtype,'varchar'::regtype]::oid[]),
        ('scope_subject_kind', ARRAY['text'::regtype,'varchar'::regtype]::oid[]),
        ('scope_model', ARRAY['text'::regtype,'varchar'::regtype]::oid[]),
        ('period', ARRAY['text'::regtype,'varchar'::regtype]::oid[]),
        ('per_user', ARRAY['boolean'::regtype]::oid[]),
        ('per_brand', ARRAY['boolean'::regtype]::oid[]),
        ('enabled', ARRAY['boolean'::regtype]::oid[]),
        ('scope_brand_id', ARRAY['uuid'::regtype]::oid[]),
        ('scope_user_id', ARRAY['uuid'::regtype]::oid[]),
        ('max_estimated_usd', ARRAY['numeric'::regtype,'integer'::regtype,'bigint'::regtype]::oid[]),
        ('max_calls', ARRAY['numeric'::regtype,'integer'::regtype,'bigint'::regtype]::oid[]),
        ('max_usd_per_call', ARRAY['numeric'::regtype,'integer'::regtype,'bigint'::regtype]::oid[]),
        ('note', ARRAY['text'::regtype,'varchar'::regtype]::oid[])
)
SELECT jsonb_build_object('stage','counts','relation','ai_ledger.budget_policies') ||
  CASE WHEN NOT EXISTS (SELECT 1 FROM relation) THEN jsonb_build_object('status','absent')
       WHEN NOT EXISTS (SELECT 1 FROM relation WHERE relkind='r'
                        AND NOT EXISTS (SELECT FROM pg_inherits WHERE inhparent=relation.oid)
                        AND has_schema_privilege(namespace_oid,'USAGE') AND NOT row_security_active(oid))
         OR EXISTS (
           SELECT 1 FROM wanted AS w CROSS JOIN relation AS r
           WHERE NOT EXISTS (
             SELECT 1 FROM pg_attribute AS a
             WHERE a.attrelid=r.oid AND a.attname=w.col AND a.attnum>0 AND NOT a.attisdropped
               AND a.atttypid=ANY(w.allowed_types) AND has_column_privilege(r.oid,a.attnum,'SELECT')
           )
         ) THEN jsonb_build_object('status','unavailable')
       ELSE jsonb_build_object('status','present','counts',(
         SELECT t.payload::jsonb FROM XMLTABLE('/table/row' PASSING query_to_xml(
           $counts$WITH flags AS (
             SELECT policy_key, per_user, note,
                    (scope_provider='openai' AND scope_application='postona'
                     AND scope_feature='autopilot_generation' AND scope_logical_role='postona.autopilot.generate'
                     AND scope_subject_kind='user' AND scope_model IS NULL
                     AND scope_brand_id IS NULL AND scope_user_id IS NULL AND NOT per_brand
                     AND period='day' AND enabled
                     AND max_estimated_usd>0 AND max_calls>0 AND max_usd_per_call>0) AS target
             FROM ONLY ai_ledger.budget_policies
           )
           SELECT jsonb_build_object(
               'all_policy',count(*) FILTER (WHERE target AND policy_key='postona.autopilot.all.day' AND NOT per_user),
               'user_policy',count(*) FILTER (WHERE target AND policy_key='postona.autopilot.user.day' AND per_user),
               'nonstandard_notes',count(*) FILTER (
                 WHERE note IS NOT NULL AND note COLLATE "C" NOT IN ('','TEST_CAP','DAILY_BRAKE','NORMAL_CAP','PAUSED')
               )
             ) AS payload FROM flags$counts$, false, false, ''
         ) COLUMNS payload text PATH 'payload') AS t
       ))
  END AS result;
ROLLBACK;
