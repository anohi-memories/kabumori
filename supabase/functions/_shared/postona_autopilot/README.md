# M3b runtime candidate

Design 29 v1.0 §1 supersedes 26 §3. The Edge entry is disabled. No live provider, scheduler or runtime login is wired. The SQL candidate 11 requires 01–10 (including M3a). H3 owns the integrated world and independent acceptance tests.

Local unit tests (cached dependencies only):

    deno test --cached-only --no-lock --no-config --node-modules-dir=none supabase/functions/_shared/postona_autopilot/*_test.ts

Local integration uses the existing pinned W-G4R manifest and test fixtures, a new disposable PostgreSQL 17 cluster and Unix socket restricted to that cluster. The Deno driver needs read access to the socket directory for stat and write access to the one socket to connect. It receives no TCP network authority. No real credentials are used. The runner produces RESULT.json, test logs, and a baseline schema/role comparison. It stops and destroys only its own cluster. Run outside JST 23:50–00:09 with fewer than four active disposable clusters.

    /usr/bin/python3 -B supabase/functions/_shared/postona_autopilot/run_local.py

The 409 reason-code expectations are updated. A save uses the same bodies on BUSY, with two-second intervals, a 25-second maximum retry window and a final attempt. A provider-local skip retains the body digest and its reason, allowing conflict detection without storing the skipped text. The test suite includes real wall-clock deadline tests for adapters that ignore the abort signal.

## M5 source candidates (design 31 v1.0)

- Final save handles a single late credential-change refusal by excluding only
  its returned provider. A second busy/change leaves the original claim claimed.
- X sender follows the classification in `postona_reservations/x_publisher.ts`.
  Threads follows accepted G4 source `59b5e2453bcc733ddfb218be40fb583bb7668694`
  (PR #381; Issue #319 comment 6289771039). Its transport helpers are byte-identical
  at the M5 base and that source (SHA256
  `7affc7de69afd19488bd65fcba952073c98a00823807a3a5d178634f17ec1b7d`).
  No newer revision of the send port was found in the local Git refs or the current
  G4 successor issue. Only the transport helpers are reused; G4 credential wiring
  is unaffected. The send lane supplies the DB publish check between stages.
- The three new entries use independent handlers, POST and a constant-time digest
  comparison of `x-postona-autopilot-worker-secret` with the server-side
  `POSTONA_AUTOPILOT_WORKER_SECRET` (name only). Both static gates are false.
  The shipped entries have no live connectors or transport factories. Enabled
  test handlers accept injected mock dependencies, including TextGenerator.
  Real factory construction requires both gates and an explicitly supplied
  transport; there is no ambient network fallback.
- Full local integration exercises late L9 credential change via a synthetic
  trigger inside a rolled back transaction in the disposable DB. No production
  or shared mutation, real provider credential, Cron, login provisioning or
  deployment is part of M5.

## M5 review fixes (design 35 §2.1–2.3)

- Enabled handlers with missing adapters refuse before DB construction. Test doubles
  are passed explicitly from offline tests; product entrypoints never import them.
- A valid Threads publication receipt survives readback failure or timeout. Only a
  contradictory provider identity, or absence of a valid publication receipt,
  remains uncertain. Public write is never retried.
- `due_runs_v2` uses a three-second lock timeout; its grants and query are unchanged.

## Provider queue (SQL 25, offline candidate)

Install SQL 25 before the new reader. Pass only providers with enabled senders.
The due_provider_runs_v2(text[],int) function checks the run binding and filters
providers before ranking each user's rows and applying the global limit.
A missing function stops the lane. Never retry with the old combined reader.
Start independent maintenance before enabling a single sender. Drain senders
before stopping maintenance or reverting SQL 25.

## Daily maintenance (design 39 §3, candidate only)

The fourth Edge entry uses its own statically false maintenance gate and the existing
worker-secret check. Explicitly inject `createDbSession(...).maintenance` for local tests.
It can operate with the generation and send gates off, without AI or SNS adapters.
`processed` totals acknowledged evidence deletions, expired generation claims, and
send-ledger rows reconciled (the existing sweep count). A failed step is counted in
`errors` while independent steps still run. Purge is in batches of 100, at most 20;
a full final batch or a deadline adds an error because more work may remain. A short
batch means no more immediately removable rows under the existing SKIP LOCKED RPC;
locked expired evidence must be revisited on a later run. No SQL or grants are added.
