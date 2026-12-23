-- 018 intact: confirm the ordinary owner-executed approval event path works.
UPDATE public.x_account_refresh_state_v2 SET access_expires_at=now()+interval '2 hours' WHERE social_account_id=:'x';
SET LOCAL ROLE postona_resv_api;
SELECT candidate_id AS approved_id,revision AS approved_rev,content_sha256 AS approved_sha FROM postona_x_resv.submit_approval(:'x',gen_random_uuid(),'synthetic approval',now()+interval '3 hours') \gset
SELECT reservation_id AS approved_reservation FROM postona_x_resv.approve_candidate(:'approved_id',:'approved_rev',:'approved_sha') \gset
SELECT pg_temp.eq((SELECT status FROM postona_x_resv.cancel(:'approved_reservation',1)),'cancelled','018 approved reservation cancels');
RESET ROLE;
SELECT pg_temp.eq((SELECT count(*)::text FROM postona_x_resv.reservation_events WHERE reservation_id=:'approved_reservation' AND status='cancelled'),'1','018 manual cancellation event');
ROLLBACK;
