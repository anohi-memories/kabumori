BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '1s';
SET LOCAL search_path = pg_catalog;

-- Never evaluate application views, policies or functions. Only ordinary heaps.
WITH wanted(ns,tab,col,typ) AS (VALUES
    ('auth', 'users', 'id', 'uuid'::regtype),
    ('public', 'brand_memberships', 'user_id', 'uuid'::regtype),
    ('public', 'brand_memberships', 'brand_id', 'text'::regtype),
    ('public', 'brand_memberships', 'role', 'text'::regtype),
    ('public', 'brands', 'id', 'text'::regtype),
    ('public', 'brands', 'code_profile_key', 'text'::regtype),
    ('public', 'common_accounts', 'user_id', 'uuid'::regtype),
    ('public', 'common_accounts', 'status', 'text'::regtype),
    ('public', 'admin_users', 'user_id', 'uuid'::regtype),
    ('public', 'service_entitlements', 'user_id', 'uuid'::regtype),
    ('public', 'service_entitlements', 'service_key', 'text'::regtype)
), checked AS (
  SELECT c.oid,coalesce(c.relkind='r' AND NOT c.relispartition
      AND NOT EXISTS (SELECT FROM pg_inherits WHERE inhparent=c.oid)
      AND has_schema_privilege(n.oid,'USAGE') AND NOT row_security_active(c.oid)
      AND a.atttypid=w.typ AND a.attgenerated='' AND has_column_privilege(c.oid,a.attnum,'SELECT'), false) AS readable
  FROM wanted w LEFT JOIN pg_namespace n ON n.nspname=w.ns
    LEFT JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=w.tab
    LEFT JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname=w.col AND a.attnum>0 AND NOT a.attisdropped
)
SELECT jsonb_build_object('stage','counts','relation','public.x_backfill_estimate') ||
 CASE WHEN NOT EXISTS (SELECT FROM checked WHERE oid IS NOT NULL) THEN jsonb_build_object('status','absent')
      WHEN EXISTS (SELECT FROM checked WHERE NOT readable) THEN jsonb_build_object('status','unavailable')
      ELSE jsonb_build_object('status','present','counts',(
        SELECT t.payload::jsonb FROM XMLTABLE('/table/row' PASSING query_to_xml(
          $counts$-- Mirrors the X arm of the migration's plan. Never call RPCs or the view.
          WITH candidates AS (
            SELECT u.id
            FROM ONLY auth.users u
            JOIN ONLY public.brand_memberships m ON m.user_id=u.id AND m.role COLLATE "C"='owner'
            JOIN ONLY public.brands b ON b.id=m.brand_id
            LEFT JOIN ONLY public.common_accounts c ON c.user_id=u.id
            WHERE b.code_profile_key COLLATE "C"='social_mobile_user_v1'
              AND b.id COLLATE "C"='u_'||substr(md5(u.id::text),1,24)
              AND NOT EXISTS (SELECT FROM ONLY public.brand_memberships a
                              WHERE a.brand_id=b.id AND a.user_id<>m.user_id)
              AND NOT EXISTS (SELECT FROM ONLY public.admin_users n WHERE n.user_id=u.id)
              AND coalesce(c.status COLLATE "C",'active')='active'
              AND NOT EXISTS (SELECT FROM ONLY public.service_entitlements e
                              WHERE e.user_id=u.id AND e.service_key COLLATE "C"='x_autopost')
          )
          SELECT jsonb_build_object('would_create',count(DISTINCT id)) AS payload FROM candidates$counts$,false,false,''
        ) COLUMNS payload text PATH 'payload') t
      ))
 END AS result;
ROLLBACK;
