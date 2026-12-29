BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '1s';
SET LOCAL search_path = pg_catalog;

-- Never evaluate application views, policies or functions. Only ordinary heaps.
WITH wanted(ns,tab,col,typ) AS (VALUES
    ('postona_meta', 'receipts', 'action', 'text'::regtype),
    ('postona_meta', 'receipts', 'state', 'text'::regtype),
    ('postona_meta', 'receipts', 'recorded_at', 'timestamptz'::regtype),
    ('postona_meta', 'receipts', 'completed_at', 'timestamptz'::regtype)
), checked AS (
  SELECT c.oid,coalesce(c.relkind='r' AND NOT c.relispartition
      AND NOT EXISTS (SELECT FROM pg_inherits WHERE inhparent=c.oid)
      AND has_schema_privilege(n.oid,'USAGE') AND NOT row_security_active(c.oid)
      AND a.atttypid=w.typ AND a.attgenerated='' AND has_column_privilege(c.oid,a.attnum,'SELECT'), false) AS readable
  FROM wanted w LEFT JOIN pg_namespace n ON n.nspname=w.ns
    LEFT JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=w.tab
    LEFT JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname=w.col AND a.attnum>0 AND NOT a.attisdropped
)
SELECT jsonb_build_object('stage','counts','relation','postona_meta.retention') ||
 CASE WHEN NOT EXISTS (SELECT FROM checked WHERE oid IS NOT NULL) THEN jsonb_build_object('status','absent')
      WHEN EXISTS (SELECT FROM checked WHERE NOT readable) THEN jsonb_build_object('status','unavailable')
      ELSE jsonb_build_object('status','present','counts',(
        SELECT t.payload::jsonb FROM XMLTABLE('/table/row' PASSING query_to_xml(
          $counts$WITH events AS (
            SELECT action COLLATE "C" AS kind,state COLLATE "C" AS phase,recorded_at,completed_at,
                   statement_timestamp() - interval '2160 hours' AS cutoff
              FROM ONLY postona_meta.receipts
          ) SELECT jsonb_build_object(
            'stop_due', count(*) FILTER (WHERE kind='stop' AND recorded_at<=cutoff),
            'erase_due', count(*) FILTER (WHERE kind='erase' AND phase='completed' AND completed_at<=cutoff),
            'unresolved', count(*) FILTER (WHERE kind='erase' AND phase='received'),
            'invalid_completion', count(*) FILTER (WHERE
                ((kind='erase' AND phase='completed') IS DISTINCT FROM (completed_at IS NOT NULL))
                OR (completed_at IS NOT NULL AND NOT isfinite(completed_at)))
          ) AS payload FROM events$counts$,false,false,''
        ) COLUMNS payload text PATH 'payload') t
      ))
 END AS result;
ROLLBACK;
