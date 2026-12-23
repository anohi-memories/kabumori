# M3b runtime candidate

Design 29 v1.0 §1 supersedes 26 §3. The Edge entry is disabled. No live provider, scheduler or runtime login is wired. The SQL candidate 11 requires 01–10 (including M3a). H3 owns the integrated world and independent acceptance tests.

Local unit tests (cached dependencies only):

    deno test --cached-only --no-lock --no-config --node-modules-dir=none supabase/functions/_shared/postona_autopilot/*_test.ts

Local integration uses the existing pinned W-G4R manifest and test fixtures, a new disposable PostgreSQL 17 cluster and Unix socket restricted to that cluster. The Deno driver needs read access to the socket directory for stat and write access to the one socket to connect. It receives no TCP network authority. No real credentials are used. The runner produces RESULT.json, test logs, and a baseline schema/role comparison. It stops and destroys only its own cluster. Run outside JST 23:50–00:09 with fewer than four active disposable clusters.

    /usr/bin/python3 -B supabase/functions/_shared/postona_autopilot/run_local.py

The 409 reason-code expectations are updated. A save uses the same bodies on BUSY, with two-second intervals, a 25-second maximum retry window and a final attempt. A provider-local skip retains the body digest and its reason, allowing conflict detection without storing the skipped text. The test suite includes real wall-clock deadline tests for adapters that ignore the abort signal.
