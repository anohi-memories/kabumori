BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '1s';
SET LOCAL search_path = pg_catalog;

-- Counts, JST months (YYYYMM) and JST dates (YYYYMMDD) only; 0 means "no such row".
-- Rule (docs/postona/m9/ai-ledger-retention-design.md): an attempt is due 13 calendar months after the latest of
-- the start of the month following billing_month, its finalisation and its usage record. A request is due when
-- its last attempt is. An open attempt has no due date yet, so its month alone gives the earliest possible date.
-- The call store's own completion time is not read; it can only move a real due date later, never earlier.
-- The constant inner SELECT is parsed only after safe heaps and column shapes are found.
WITH wanted(rel, col, allowed_types) AS (VALUES
        ('reservations', 'id', ARRAY['uuid'::regtype]::oid[]),
        ('reservations', 'request_id', ARRAY['text'::regtype,'varchar'::regtype]::oid[]),
        ('reservations', 'billing_month', ARRAY['date'::regtype]::oid[]),
        ('reservations', 'finalized_at', ARRAY['timestamptz'::regtype]::oid[]),
        ('usage_events', 'reservation_id', ARRAY['uuid'::regtype]::oid[]),
        ('usage_events', 'created_at', ARRAY['timestamptz'::regtype]::oid[])
),
relation AS (
  SELECT c.oid,c.relname,c.relkind,n.oid AS namespace_oid
  FROM pg_class AS c JOIN pg_namespace AS n ON n.oid=c.relnamespace
  WHERE n.nspname='ai_ledger' AND c.relname IN ('reservations','usage_events')
)
SELECT jsonb_build_object('stage','counts','relation','ai_ledger.retention_start') ||
  CASE WHEN NOT EXISTS (SELECT 1 FROM relation) THEN jsonb_build_object('status','absent')
       WHEN (SELECT count(*) FROM relation WHERE relkind='r'
               AND NOT EXISTS (SELECT FROM pg_inherits WHERE inhparent=relation.oid)
               AND has_schema_privilege(namespace_oid,'USAGE') AND NOT row_security_active(oid)) <> 2
         OR EXISTS (
           SELECT 1 FROM wanted AS w
           WHERE NOT EXISTS (
             SELECT 1 FROM relation AS r JOIN pg_attribute AS a ON a.attrelid=r.oid
             WHERE r.relname=w.rel AND a.attname=w.col AND a.attnum>0 AND NOT a.attisdropped
               AND a.atttypid=ANY(w.allowed_types) AND has_column_privilege(r.oid,a.attnum,'SELECT')
           )
         ) THEN jsonb_build_object('status','unavailable')
       ELSE jsonb_build_object('status','present','counts',(
         SELECT t.payload::jsonb FROM XMLTABLE('/table/row' PASSING query_to_xml(
           $counts$WITH attempt AS (
               SELECT r.request_id,r.billing_month,(r.finalized_at IS NULL) AS is_open,
                 greatest(r.billing_month + interval '1 month',
                   r.finalized_at AT TIME ZONE 'Asia/Tokyo',
                   (SELECT max(u.created_at) FROM ONLY ai_ledger.usage_events AS u WHERE u.reservation_id=r.id)
                     AT TIME ZONE 'Asia/Tokyo') AS starts
               FROM ONLY ai_ledger.reservations AS r
             ), request AS (
               SELECT bool_or(is_open) AS is_open,max(starts + interval '13 months') AS due
               FROM attempt GROUP BY request_id
             ), months AS (
               SELECT to_char(billing_month,'YYYYMM') AS month,count(*) AS n FROM attempt GROUP BY 1
             ), total AS (
               SELECT count(*) AS requests,count(*) FILTER (WHERE is_open) AS open_requests,
                 min(due) FILTER (WHERE NOT is_open) AS due_final,min(due) AS due_any
               FROM request
             )
             SELECT jsonb_build_object(
               'attempts',(SELECT count(*) FROM attempt),
               'open_attempts',(SELECT count(*) FROM attempt WHERE is_open),
               'requests',requests,
               'open_requests',open_requests,
               'first_month',coalesce((SELECT min(month)::bigint FROM months),0),
               'first_due_final',coalesce(to_char(due_final,'YYYYMMDD')::bigint,0),
               'first_due_any',coalesce(to_char(due_any,'YYYYMMDD')::bigint,0),
               'purge_ready_by',coalesce(to_char(due_any - interval '90 days','YYYYMMDD')::bigint,0),
               'by_month',coalesce((SELECT jsonb_object_agg(month,n) FROM months),'{}'::jsonb)
             ) AS payload FROM total$counts$, false, false, ''
         ) COLUMNS payload text PATH 'payload') AS t
       ))
  END AS result;
ROLLBACK;
