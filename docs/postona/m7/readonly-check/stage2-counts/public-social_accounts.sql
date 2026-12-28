BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '1s';
SET LOCAL search_path = pg_catalog;

-- The constant inner SELECT is parsed only after a safe heap and column shape are found.
WITH relation AS (
  SELECT c.oid,c.relkind,n.oid AS namespace_oid
  FROM pg_class AS c JOIN pg_namespace AS n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname='social_accounts'
),
wanted(col, allowed_types) AS (VALUES
        ('platform', ARRAY['text'::regtype,'varchar'::regtype]::oid[]),
        ('connection_status', ARRAY['text'::regtype,'varchar'::regtype]::oid[]),
        ('platform_user_id', ARRAY['text'::regtype,'varchar'::regtype]::oid[])
)
SELECT jsonb_build_object('stage','counts','relation','public.social_accounts') ||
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
           $counts$WITH subjects AS (
             SELECT platform COLLATE "C" AS provider,
                    connection_status COLLATE "C" = 'identity_verified' AS verified,
                    platform_user_id COLLATE "C" AS subject,
                    coalesce(platform_user_id,'') !~ '[^[:space:]　]' AS blank,
                    platform_user_id IS NULL OR btrim(platform_user_id) = '' AS x_missing
             FROM ONLY public.social_accounts
           ), repeats AS (
             SELECT provider, subject, count(*) AS n
             FROM subjects WHERE NOT blank GROUP BY provider, subject HAVING count(*) > 1
           )
           SELECT jsonb_build_object(
             'x_missing_all', count(*) FILTER (WHERE provider='x' AND x_missing),
             'x_verified_blank', count(*) FILTER (WHERE provider='x' AND verified AND blank),
             'threads_verified_blank', count(*) FILTER (WHERE provider='threads' AND verified AND blank),
             'other_verified_blank', count(*) FILTER (WHERE provider IS DISTINCT FROM 'x'
                                                       AND provider IS DISTINCT FROM 'threads' AND verified AND blank),
             'duplicate_groups', (SELECT count(*) FROM repeats),
             'duplicate_rows', (SELECT coalesce(sum(n),0) FROM repeats),
             'x_duplicate_groups', (SELECT count(*) FROM repeats WHERE provider='x'),
             'threads_duplicate_groups', (SELECT count(*) FROM repeats WHERE provider='threads')
           ) AS payload FROM subjects$counts$, false, false, ''
         ) COLUMNS payload text PATH 'payload') AS t
       ))
  END AS result;
ROLLBACK;
