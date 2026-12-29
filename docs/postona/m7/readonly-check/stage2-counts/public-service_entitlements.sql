BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '1s';
SET LOCAL search_path = pg_catalog;

-- Never evaluate application views, policies or functions. Only ordinary heaps.
WITH wanted(ns,tab,col,typ) AS (VALUES
    ('public', 'service_entitlements', 'service_key', 'text'::regtype),
    ('public', 'service_entitlements', 'status', 'text'::regtype),
    ('public', 'service_entitlements', 'source', 'text'::regtype)
), checked AS (
  SELECT c.oid,coalesce(c.relkind='r' AND NOT c.relispartition
      AND NOT EXISTS (SELECT FROM pg_inherits WHERE inhparent=c.oid)
      AND has_schema_privilege(n.oid,'USAGE') AND NOT row_security_active(c.oid)
      AND a.atttypid=w.typ AND a.attgenerated='' AND has_column_privilege(c.oid,a.attnum,'SELECT'), false) AS readable
  FROM wanted w LEFT JOIN pg_namespace n ON n.nspname=w.ns
    LEFT JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=w.tab
    LEFT JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname=w.col AND a.attnum>0 AND NOT a.attisdropped
)
SELECT jsonb_build_object('stage','counts','relation','public.service_entitlements') ||
 CASE WHEN NOT EXISTS (SELECT FROM checked WHERE oid IS NOT NULL) THEN jsonb_build_object('status','absent')
      WHEN EXISTS (SELECT FROM checked WHERE NOT readable) THEN jsonb_build_object('status','unavailable')
      ELSE jsonb_build_object('status','present','counts',(
        SELECT t.payload::jsonb FROM XMLTABLE('/table/row' PASSING query_to_xml(
          $counts$WITH chosen AS (
            SELECT status COLLATE "C" AS status,source COLLATE "C" AS source
            FROM ONLY public.service_entitlements WHERE service_key COLLATE "C"='x_autopost'
          ) SELECT jsonb_build_object(
            'total', count(*),
            'provisioning_self_service', count(*) FILTER (WHERE status='provisioning' AND source='self_service'),
            'provisioning_legacy_backfill', count(*) FILTER (WHERE status='provisioning' AND source='legacy_backfill'),
            'provisioning_operator', count(*) FILTER (WHERE status='provisioning' AND source='operator'),
            'active_self_service', count(*) FILTER (WHERE status='active' AND source='self_service'),
            'active_legacy_backfill', count(*) FILTER (WHERE status='active' AND source='legacy_backfill'),
            'active_operator', count(*) FILTER (WHERE status='active' AND source='operator'),
            'suspended_self_service', count(*) FILTER (WHERE status='suspended' AND source='self_service'),
            'suspended_legacy_backfill', count(*) FILTER (WHERE status='suspended' AND source='legacy_backfill'),
            'suspended_operator', count(*) FILTER (WHERE status='suspended' AND source='operator'),
            'deleting_self_service', count(*) FILTER (WHERE status='deleting' AND source='self_service'),
            'deleting_legacy_backfill', count(*) FILTER (WHERE status='deleting' AND source='legacy_backfill'),
            'deleting_operator', count(*) FILTER (WHERE status='deleting' AND source='operator'),
            'ended_self_service', count(*) FILTER (WHERE status='ended' AND source='self_service'),
            'ended_legacy_backfill', count(*) FILTER (WHERE status='ended' AND source='legacy_backfill'),
            'ended_operator', count(*) FILTER (WHERE status='ended' AND source='operator'),
            'unclassified', count(*) FILTER (WHERE (status IN ('provisioning','active','suspended','deleting','ended') AND source IN ('self_service','legacy_backfill','operator')) IS NOT TRUE)
          ) AS payload FROM chosen$counts$,false,false,''
        ) COLUMNS payload text PATH 'payload') t
      ))
 END AS result;
ROLLBACK;
