BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '1s';
SET LOCAL search_path = pg_catalog;

-- Never evaluate application views, policies or functions. Only ordinary heaps.
WITH wanted(ns,tab,col,typ) AS (VALUES
    ('postona_x_resv', 'reservations', 'id', 'uuid'::regtype),
    ('postona_x_resv', 'reservations', 'user_id', 'uuid'::regtype),
    ('postona_x_resv', 'reservations', 'ai_run_id', 'uuid'::regtype),
    ('postona_threads_resv', 'reservations', 'id', 'uuid'::regtype),
    ('postona_threads_resv', 'reservations', 'user_id', 'uuid'::regtype),
    ('postona_threads_resv', 'reservations', 'ai_run_id', 'uuid'::regtype),
    ('postona_ai', 'runs_v2', 'id', 'uuid'::regtype),
    ('postona_ai', 'runs_v2', 'user_id', 'uuid'::regtype),
    ('postona_ai', 'runs_v2', 'reservation_id', 'uuid'::regtype),
    ('postona_ai', 'runs_v2', 'provider', 'text'::regtype)
), checked AS (
  SELECT c.oid,coalesce(c.relkind='r' AND NOT c.relispartition
      AND NOT EXISTS (SELECT FROM pg_inherits WHERE inhparent=c.oid)
      AND has_schema_privilege(n.oid,'USAGE') AND NOT row_security_active(c.oid)
      AND a.atttypid=w.typ AND a.attgenerated='' AND has_column_privilege(c.oid,a.attnum,'SELECT'), false) AS readable
  FROM wanted w LEFT JOIN pg_namespace n ON n.nspname=w.ns
    LEFT JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=w.tab
    LEFT JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname=w.col AND a.attnum>0 AND NOT a.attisdropped
)
SELECT jsonb_build_object('stage','counts','relation','postona_ai.queue_binding') ||
 CASE WHEN NOT EXISTS (SELECT FROM checked WHERE oid IS NOT NULL) THEN jsonb_build_object('status','absent')
      WHEN EXISTS (SELECT FROM checked WHERE NOT readable) THEN jsonb_build_object('status','unavailable')
      ELSE jsonb_build_object('status','present','counts',(
        SELECT t.payload::jsonb FROM XMLTABLE('/table/row' PASSING query_to_xml(
          $counts$SELECT jsonb_build_object(
            'x_mismatch', (SELECT count(*) FROM ONLY postona_x_resv.reservations r
              WHERE r.ai_run_id IS NOT NULL AND NOT EXISTS (
                SELECT FROM ONLY postona_ai.runs_v2 j WHERE j.id=r.ai_run_id AND j.provider COLLATE "C"='x'
                  AND j.reservation_id=r.id AND j.user_id=r.user_id)),
            'threads_mismatch', (SELECT count(*) FROM ONLY postona_threads_resv.reservations r
              WHERE r.ai_run_id IS NOT NULL AND NOT EXISTS (
                SELECT FROM ONLY postona_ai.runs_v2 j WHERE j.id=r.ai_run_id AND j.provider COLLATE "C"='threads'
                  AND j.reservation_id=r.id AND j.user_id=r.user_id))
          ) AS payload$counts$,false,false,''
        ) COLUMNS payload text PATH 'payload') t
      ))
 END AS result;
ROLLBACK;
