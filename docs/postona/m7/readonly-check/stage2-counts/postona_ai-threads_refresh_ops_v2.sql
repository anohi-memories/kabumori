BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '1s';
SET LOCAL search_path = pg_catalog;

-- The constant inner SELECT is parsed only after a safe heap and column shape are found.
WITH relation AS (
  SELECT c.oid,c.relkind,n.oid AS namespace_oid
  FROM pg_class AS c JOIN pg_namespace AS n ON n.oid=c.relnamespace
  WHERE n.nspname='postona_ai' AND c.relname='threads_refresh_ops_v2'
),
wanted(col, allowed_types) AS (VALUES
        ('outcome', ARRAY['text'::regtype,'varchar'::regtype]::oid[]),
        ('lease_expires_at', ARRAY['timestamptz'::regtype]::oid[])
)
SELECT jsonb_build_object('stage','counts','relation','postona_ai.threads_refresh_ops_v2') ||
  CASE WHEN NOT EXISTS (SELECT 1 FROM relation) THEN jsonb_build_object('status','absent')
       WHEN NOT EXISTS (SELECT 1 FROM relation WHERE relkind='r' AND has_schema_privilege(namespace_oid,'USAGE') AND NOT row_security_active(oid))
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
           $counts$SELECT jsonb_build_object('live_leases',count(*) FILTER (WHERE outcome='started' AND lease_expires_at>statement_timestamp())) AS payload
             FROM ONLY postona_ai.threads_refresh_ops_v2$counts$, false, false, ''
         ) COLUMNS payload text PATH 'payload') AS t
       ))
  END AS result;
ROLLBACK;
