# M6 independent trial specification (design 42 §§2–3, correction 47 §1)

The fixed 01–14 product did not contain 15 or the Threads renewal entry.
All actual renewal cases are **NOT_RUN**. The executable contract in
`supabase/candidates/postona_ai_v2/tests/m3/m6_threads_contract.py` generates
the case manifest and rejects incomplete or incorrect observation JSON.
Its self-test does not exercise implementation. The future adapter must
bind the actions to the declared interfaces when the implementation arrives.

## Fixture and collection

* Run on a new private PG17 Unix socket, with both 01–14 baselines, exact 15
  up/down and the prerequisite ledger SQL. Record actual SQL hashes. Use
  synthetic owners, credentials, clock values, slots and fake provider replies.
* Use actual enrolment, OAuth fixture, consent and reservation APIs from the
  M3 harness. Time changes are scoped to exact synthetic rows. Seed account
  flags and every other condition valid unless the vector overrides them.
  `expires_in`, `recorded_age`, `attempt_age`, `immediate_age` are seconds
  relative to the same fixture instant. At inclusive boundaries use a
  transaction-fixed DB time where supported. If the routine uses wall time,
  collect bracketing observations and repeat at ±epsilon; do not claim exact
  equality if the observation cannot establish it.
* For eligibility, run only begin (no network). Count operation rows before
  and after, inspect live uniqueness, and hash both current credential
  references and decrypted synthetic value without printing either. A
  deferred send-side attempt must not advance the last-attempt clock.
* For a successful renewal, pause the injected transport after its single
  request. Inspect other physical sessions to confirm no DB transaction
  remains open. Check token/expiry in a transaction before and after finish,
  preserve oauth_state_id, and actually publish prior planned manual and AI
  reservations via fake transports once each. Wrong owner, reconnect and
  service deletion cases change identity/lifecycle through the genuine
  operation while transport is paused. Check discard and state, not just
  the return code.
* For 190, 400, 403, 429, 500, 503, throw and malformed reply, capture
  normalized outcome classes (invalid, rejected, unknown) from persisted
  state; the manifest labels are semantic classes, not assumed database
  enum strings. Fake response data must not appear in operation rows,
  return JSON, captured logs or failure messages. No retry for a claimed
  operation. Check fresh 190 same epoch vs prior epoch independently.
* For commit response loss, use the real finish transaction followed by
  discarded acknowledgement; assert the caller reconciles by read-back and
  never sends a second renewal request. For late success hold the response,
  move the exact synthetic lease to expired as approved fixture adjustment,
  run real sweep, then deliver same op's late reply.
* For overview, fetch with the real authenticated synthetic viewer, inspect
  both X and Threads; assert literal boolean, connected flag and no dates,
  reasons, token or reference. Test after invalidation and after reconnect.
* For generation during renewal, run actual generation claim, save and
  08 reader. Compare pre/post connection verdict, then check generation
  artifacts. For AI start, assert CREDENTIAL_BUSY and no daily starts; for
  manual claim_due, assert unchanged planned; after finish the same
  reservation is sent once. For preflight fixture, explicitly witness
  RELEASED and restored planned with the old refresh-in-progress guard
  still active. An aged unfinished immediate post permits begin and its
  continuation must return BUSY with no additional records.

## Two-session scheduling

For each of manual claim_due, preflight, AI start, immediate permission,
test both ordering of account row locks using independent physical sessions.
Obtain PID and transaction identity. Hold the first transaction, observe
second operation's lock wait or SKIP LOCKED refusal while it is still held,
release, then collect both durable outcomes and transport counters. Use
bounded waits and never infer race behavior from two sequential calls.
For preflight, seed the pre-existing claimed reservation: even if renewal
locks first, its post-lock fresh read sees the existing claim and refuses.
The send may resume after release. In the explicit busy-preflight branch
fixture, check RELEASED recovery separately. Use the real old preflight
guard as a separate case. For expired yet claimed reservations, renewal
cannot proceed until real send sweep; for manual immediate 10 min boundary
check both sides, including 11 minutes. Count zero overlapping transport
permits and zero side effects from refused path. A second begin after a
completed deferral (no provider request) should be eligible immediately.

## HTTP entry

Call the shipped default-disabled handler directly without starting a
listener. Use an explicit synthetic enabled gate only for the missing-key,
wrong-key, missing-deps, and bounded-batch tests. Use fake HTTP transport
and the real local DB adapter for valid requests. Six eligible fixture
accounts must result in at most five requests and no more than five
processed accounts, with an exact counts-only response. Check the lane
alone, not a live server. The gate-scope probes may use the owner
observation connection for the internal function, but the runner itself
must be denied direct internal-gate execution.

## Catalog and down

Before 15, run `m6_pre15_catalog` for G4 plus the eight listed functions.
Capture definition/body hashes, owner, signature, security, volatility,
settings, ACL and return type. In 15 only the 8 listed functions may be
replaced, preserving the protected properties; two readers may change result
shape. G4 body and definition must match, and every pinned predecessor
must reject a deliberately altered body without partial migration effects.
Enumerate whole application schema routine/relation/column effective
privileges including PUBLIC and inherited roles. New role NOLOGIN, no
table access, no other runtime roles granted extension entrypoints, private
gate not exposed. Attempt actual denied reads/writes and unrelated RPCs
with the runner. Assert active unique index behavior via two connections.
Check 60 s lease and row schema contains no credential value, reference
or raw provider response. Verify erase refuses during a live renewal and
after terminal renewal removes all user-scoped refresh rows. Down must
restore both catalog snapshots with no diff and the pinned G4 MD5.

## Invocation

`python3 -B m6_threads_contract.py --manifest` emits the scenarios.
`--verify <observation.json>` requires all scenario names and each expected
field, with strict types. Store raw observed evidence separately. The trace
values must be collected from real implementation; no expected values may
be copied into the actual trace. Run complete existing X tests unmodified.
The final verdict requires real SQL/handler execution of each scenario,
not the self-test. Missing 15, missing interface or unavailable transport
must remain NOT_RUN, with the reason recorded.

## Bound driver (task 10)

The initial manifest was kept byte-for-byte. The driver is now
`m6_threads_driver.py` plus `m6_threads_probe.ts` and the unchanged X
method wrapper. Use the 15-aware M3 runner for catalog drift/up/down;
use `m6_verify_runs.py` for the complete 71-case verdict. The exact
fixed candidate, per-group invocation, limitations and raw evidence
are in M6-TRUNK-INDEPENDENT-REPORT.md and M6-TRUNK-INDEPENDENT-RUNS.json.
The earlier NOT_RUN wording describes the prior task 09.
