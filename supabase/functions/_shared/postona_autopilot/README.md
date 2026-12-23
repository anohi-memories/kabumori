# M3b runtime candidate

Design 26 v1.0 §3. The Edge entry is disabled. No live provider, scheduler or runtime login is wired. The SQL candidate 11 assumes 01–09; no dependency on 10 being present. H3 owns the integrated world and independent acceptance tests.

Local unit tests (cached dependencies only):

    deno test --cached-only --no-lock --no-config --node-modules-dir=none supabase/functions/_shared/postona_autopilot/*_test.ts

Local integration uses the existing pinned W-G4R manifest and test fixtures, a new disposable PostgreSQL 17 cluster and Unix socket restricted to that cluster. The Deno driver needs read access to the socket directory for stat and write access to the one socket to connect. It receives no TCP network authority. No real credentials are used. The runner produces RESULT.json, test logs, and a baseline schema/role comparison. It stops and destroys only its own cluster. Run outside JST 23:50–00:09 with fewer than four active disposable clusters.

    /usr/bin/python3 -B supabase/functions/_shared/postona_autopilot/run_local.py

The legacy single_post tests still expect HTTP 503 for SERVICE_BUSY in two cases; design §3.4 explicitly requires 409. The new tests assert the two changed codes and the unchanged daily limit. Existing test files belong outside H2's listed files. H3/owner must reconcile the two expectations during integration.
