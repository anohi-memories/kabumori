BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '1s';
SET LOCAL search_path = pg_catalog;

-- The constant inner SELECT is parsed only after a safe heap and column shape are found.
WITH relation AS (
  SELECT c.oid,c.relkind,n.oid AS namespace_oid
  FROM pg_class AS c JOIN pg_namespace AS n ON n.oid=c.relnamespace
  WHERE n.nspname='ai_ledger' AND c.relname='billing_observations'
),
wanted(col, allowed_types) AS (VALUES
        ('note', ARRAY['text'::regtype,'varchar'::regtype]::oid[])
)
SELECT jsonb_build_object('stage','counts','relation','ai_ledger.billing_observations') ||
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
           $counts$SELECT jsonb_build_object(
               'nonstandard_notes',count(*) FILTER (
                 WHERE note IS NOT NULL AND note COLLATE "C" NOT IN ('','CONSOLE','COST_API','INVOICE','CORRECTION')
               )
             ) AS payload FROM ONLY ai_ledger.billing_observations$counts$, false, false, ''
         ) COLUMNS payload text PATH 'payload') AS t
       ))
  END AS result;
ROLLBACK;
