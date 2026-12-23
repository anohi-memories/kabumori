-- Appended to the existing synthetic M4 fixture in the same transaction.
SET LOCAL ROLE authenticated;
SELECT postona_ai.ai_overview_v2(:'b') AS initial \gset
SELECT pg_temp.eq((p->>'accountHandle'),expected,'actual name '||(p->>'provider'))
 FROM jsonb_array_elements(:'initial'::jsonb->'providers') p
 JOIN (VALUES('x','synthetic_x'),('threads','synthetic_threads')) e(provider,expected) ON p->>'provider'=e.provider;
SELECT pg_temp.eq(jsonb_array_length(:'initial'::jsonb->'providers')::text,'2','two provider entries');
RESET ROLE;
SAVEPOINT pending;
SET LOCAL ROLE kb_postona_rb41_owner;
UPDATE public.social_accounts SET handle='pending' WHERE id IN (:'x',:'t');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT postona_ai.ai_overview_v2(:'b') AS response \gset
SELECT pg_temp.eq((p->'accountHandle')::text,'null','pending hidden '||(p->>'provider'))
 FROM jsonb_array_elements(:'response'::jsonb->'providers') p;
SELECT pg_temp.eq(jsonb_array_length(:'response'::jsonb->'providers')::text,'2','two pending entries');
SELECT pg_temp.eq(p->>'state',initial->>'state','state unchanged '||(p->>'provider'))
 FROM jsonb_array_elements(:'response'::jsonb->'providers') p
 JOIN jsonb_array_elements(:'initial'::jsonb->'providers') initial ON p->>'provider'=initial->>'provider';
RESET ROLE;
SELECT pg_temp.eq(count(*)::text,'2','stored placeholders unchanged') FROM public.social_accounts WHERE id IN (:'x',:'t') AND handle='pending';
ROLLBACK TO pending; RELEASE pending;
SAVEPOINT disconnected;
SET LOCAL ROLE kb_postona_rb41_owner;
UPDATE public.social_accounts SET handle='pending',connection_status='authorization_pending' WHERE id IN (:'x',:'t');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT postona_ai.ai_overview_v2(:'b') AS disconnected \gset
SELECT pg_temp.eq((p->'accountHandle')::text,'null','disconnected placeholder hidden '||(p->>'provider'))
 FROM jsonb_array_elements(:'disconnected'::jsonb->'providers') p;
SELECT pg_temp.eq(jsonb_array_length(:'disconnected'::jsonb->'providers')::text,'2','two disconnected entries');
RESET ROLE;
ROLLBACK TO disconnected; RELEASE disconnected;
ROLLBACK;
