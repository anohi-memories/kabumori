BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '1s';
SET LOCAL search_path = pg_catalog;

-- Internal joins use only lock identifiers. Never project an identifier, a role or a statement.
-- For granted locks PostgreSQL has no acquisition timestamp: report holder transaction age.
WITH scope(ns,tab) AS (VALUES
 ('public','common_accounts'), ('public','service_entitlements'), ('public','admin_users'),
 ('public','profiles'), ('public','brand_memberships'), ('public','brands'),
 ('public','social_accounts'), ('public','social_account_oauth_states'),
 ('public','social_account_manual_publish_permissions'), ('public','social_mobile_account_deletions'),
 ('private','account_lifecycle_operations'), ('private','account_lifecycle_release_gates'),
 ('ai_ledger','reservations'), ('ai_ledger','billing_observations'), ('ai_ledger','usage_events'),
 ('ai_ledger','budget_policies'), ('ai_ledger','budget_buckets'),
 ('postona_x_resv','reservations'), ('postona_threads_resv','reservations'), ('postona_ai','runs_v2')
), targets AS (
  SELECT c.oid FROM scope s JOIN pg_namespace n ON n.nspname=s.ns
    JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=s.tab AND c.relkind='r'
), live AS (
  SELECT pid,xact_start,query_start,state,statement_timestamp() AS sample
    FROM pg_stat_activity WHERE datid=(SELECT oid FROM pg_database WHERE datname=current_database())
    AND pid<>pg_backend_pid()
), observed AS (
  SELECT l.pid,l.granted,l.mode,
     floor(greatest(0,extract(epoch FROM (statement_timestamp()-l.waitstart))))::bigint AS wait_seconds,
     floor(greatest(0,extract(epoch FROM (a.sample-a.xact_start))))::bigint AS tx_seconds,
     CASE WHEN a.state='active' THEN floor(greatest(0,extract(epoch FROM (a.sample-a.query_start))))::bigint ELSE 0 END AS busy_seconds,
     a.xact_start IS NULL AS no_age
  FROM pg_locks l JOIN targets t ON t.oid=l.relation LEFT JOIN live a ON a.pid=l.pid
  WHERE l.database=(SELECT oid FROM pg_database WHERE datname=current_database())
    AND l.pid IS DISTINCT FROM pg_backend_pid()
), transactions AS (
  SELECT pid,max(tx_seconds) AS age,max(busy_seconds) AS busy
  FROM observed WHERE NOT no_age GROUP BY pid
)
SELECT jsonb_build_object('stage','counts','relation','shared.waits') ||
  CASE WHEN NOT EXISTS (SELECT FROM targets) THEN jsonb_build_object('status','absent')
       WHEN NOT pg_has_role(current_user,'pg_read_all_stats','USAGE') THEN jsonb_build_object('status','unavailable')
       ELSE jsonb_build_object('status','present','counts',jsonb_build_object(
         'covered_tables',(SELECT count(*) FROM targets),
         'long_transactions',(SELECT count(*) FROM transactions WHERE age>=60),
         'active_over_60s',(SELECT count(*) FROM transactions WHERE busy>=60),
         'max_transaction_seconds',(SELECT coalesce(max(age),0) FROM transactions),
         'max_active_seconds',(SELECT coalesce(max(busy),0) FROM transactions),
         'held',count(*) FILTER (WHERE granted),
         'exclusive',count(*) FILTER (WHERE granted AND mode='AccessExclusiveLock'),
         'waiting',count(*) FILTER (WHERE NOT granted),
         'max_wait_seconds',coalesce(max(wait_seconds) FILTER (WHERE NOT granted),0),
         'age_unknown',count(*) FILTER (WHERE no_age)
       )) END AS result
FROM observed;
ROLLBACK;
