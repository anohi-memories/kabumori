-- M3c local-only probe. Prepend the M2g implementation-v2.7/functional.sql setup prefix
-- ending immediately before "-- In this proof, all fixture rows roll back at the end."
-- Run against the synthetic full-world fixture with 018, 007 and v2 installed, as postgres.
-- This file closes the fixture transaction with ROLLBACK; no external provider calls.
UPDATE public.x_account_refresh_state_v2 SET access_expires_at=now()+interval '2 hours' WHERE social_account_id=:'x';
SAVEPOINT ai_failure;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.eq(postona_ai.start_v2('00000000-0000-4000-8000-000000000083','00000000-0000-4000-8000-0000000000b1')->>'code','ok','AI start for failure');
SELECT pg_temp.eq((SELECT code FROM postona_ai.x_credential_for_ai_start_v2('00000000-0000-4000-8000-000000000084','00000000-0000-4000-8000-0000000000b1')),'ok','AI credential before failure');
SELECT pg_temp.eq(postona_ai.complete_v2('00000000-0000-4000-8000-000000000084','00000000-0000-4000-8000-0000000000b1','failed',NULL,'TEST_FAILURE')->>'code','ok','AI failed completion');
RESET ROLE;
SELECT pg_temp.eq((SELECT count(*)::text FROM postona_x_resv.reservation_events WHERE reservation_id='00000000-0000-4000-8000-000000000084'),'0','AI failed events zero');
ROLLBACK TO ai_failure;
SET LOCAL ROLE postona_resv_worker;
SELECT pg_temp.eq(postona_ai.start_v2('00000000-0000-4000-8000-000000000083','00000000-0000-4000-8000-0000000000b1')->>'code','ok','AI start for sweep');
SELECT pg_temp.eq(postona_ai.sweep_v2(clock_timestamp()+interval '3 minutes')->>'processed','1','AI expired lease sweep');
RESET ROLE;
SELECT pg_temp.eq((SELECT status FROM postona_x_resv.reservations WHERE id='00000000-0000-4000-8000-000000000084'),'uncertain','AI swept state');
SELECT pg_temp.eq((SELECT count(*)::text FROM postona_x_resv.reservation_events WHERE reservation_id='00000000-0000-4000-8000-000000000084'),'0','AI swept events zero');
ROLLBACK;
