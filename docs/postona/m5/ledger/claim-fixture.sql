-- Appended to the existing synthetic M4 fixture (one person per session).
SELECT to_char(clock_timestamp() AT TIME ZONE 'Asia/Tokyo' + interval '2 minutes','HH24:MI') AS due_time \gset
SELECT jsonb_build_object('theme','synthetic theme','tone','plain','frequency',jsonb_build_object('perDay',1),
 'posting_window',jsonb_build_object('start',:'due_time','end',:'due_time')) AS new_settings \gset
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(postona_ai.update_settings_with_consent_v2(:'b','x',:'new_settings',1,repeat('a',64))->>'code','ok','new X consent');
SELECT pg_temp.eq(postona_ai.update_settings_with_consent_v2(:'b','threads',:'new_settings',1,repeat('a',64))->>'code','ok','new Threads consent');
SELECT pg_temp.eq(postona_ai.set_enabled_v2(:'b','x',true)->>'code','ok','X enabled');
SELECT pg_temp.eq(postona_ai.set_enabled_v2(:'b','threads',true)->>'code','ok','Threads enabled');
RESET ROLE;
-- The existing committed user's open claim prevents any duplicate claim.
SET LOCAL ROLE postona_ai_daily_runner;
SELECT postona_ai.generation_claim_v2(1) AS answer \gset
SELECT pg_temp.eq(jsonb_array_length(:'answer'::jsonb->'claims')::text,'1','real claim');
SELECT pg_temp.eq(jsonb_array_length(:'answer'::jsonb->'claims'->0->'items')::text,'2','real combined claim');
RESET ROLE;
SELECT pg_temp.eq(count(*)::text,'1','claim belongs to seeded person') FROM postona_ai.generation_claims_v2 WHERE user_id=:'u';
COMMIT;
