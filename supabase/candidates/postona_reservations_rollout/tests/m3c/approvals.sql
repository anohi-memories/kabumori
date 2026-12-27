-- M3c local-only probe. Prepend the M2g implementation-v2.7/functional.sql setup prefix
-- ending immediately before "-- In this proof, all fixture rows roll back at the end."
-- Run against the synthetic full-world fixture with 018, 007 and v2 installed, as postgres.
-- This file closes the fixture transaction with ROLLBACK; no external provider calls.
-- 018 intact: confirm the ordinary owner-executed approval event path works.
UPDATE public.x_account_refresh_state_v2 SET access_expires_at=now()+interval '2 hours' WHERE social_account_id=:'x';
SET LOCAL ROLE postona_resv_api;
SELECT candidate_id AS approved_id,revision AS approved_rev,content_sha256 AS approved_sha FROM postona_x_resv.submit_approval(:'x',gen_random_uuid(),'synthetic approval',now()+interval '3 hours') \gset
SELECT reservation_id AS approved_reservation FROM postona_x_resv.approve_candidate(:'approved_id',:'approved_rev',:'approved_sha') \gset
SELECT pg_temp.eq((SELECT revision::text FROM postona_x_resv.reschedule(:'approved_reservation',1,now()+interval '4 hours')),'2','018 reschedule');
SELECT pg_temp.eq((SELECT status FROM postona_x_resv.cancel(:'approved_reservation',2)),'cancelled','018 approved reservation cancels');
RESET ROLE;
SELECT pg_temp.eq((SELECT count(*)::text FROM postona_x_resv.reservation_events WHERE reservation_id=:'approved_reservation' AND status='cancelled'),'1','018 manual cancellation event');
SELECT pg_temp.eq((SELECT count(*)::text FROM postona_x_resv.reservation_events WHERE reservation_id=:'approved_reservation' AND status='planned'),'1','018 change event');
UPDATE postona_x_resv.reservations SET status=status, revision=revision WHERE id=:'approved_reservation';
SELECT pg_temp.eq((SELECT count(*)::text FROM postona_x_resv.reservation_events WHERE reservation_id=:'approved_reservation'),'2','018 same update no duplicates');
SELECT pg_temp.eq((SELECT (p.prosecdef AND p.proowner=(SELECT relowner FROM pg_class WHERE oid='postona_x_resv.reservations'::regclass) AND p.proowner=(SELECT relowner FROM pg_class WHERE oid='postona_x_resv.approval_candidates'::regclass) AND p.proowner=(SELECT relowner FROM pg_class WHERE oid='postona_x_resv.reservation_events'::regclass))::text FROM pg_proc p WHERE p.oid='postona_x_resv.record_reservation_event()'::regprocedure),'true','018 trigger owner matches all three tables');
SELECT pg_temp.eq((SELECT count(*)::text FROM pg_roles WHERE rolname IN ('postona_resv_api','postona_resv_worker') AND (has_function_privilege(rolname,'postona_x_resv.record_reservation_event()','EXECUTE') OR has_table_privilege(rolname,'postona_x_resv.reservation_events','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))),'0','018 API and worker no direct access');
ROLLBACK;
