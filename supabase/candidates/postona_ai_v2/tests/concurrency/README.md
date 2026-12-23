# M2 independent parallel test candidate — v2.3.1

Design §13.6 supersedes earlier sections. `fixture.py` binds the actual IR12 owner, independent LOGINs, pre-existing enrollment and reservation APIs, and the real credential generation hashes. Product v2 RPCs are not replaced. `run.py` uses the exact v2.3.1 personal RPC signatures and retry RPC, minute-aligned slots, a synthetic plan inserted by the setup superuser, and actual G5 consent/setting RPCs. Synthetic sends count only accepted credential responses. Each scenario uses fresh user/session/reservation identities; no previous user or other workspace is reset.

```bash
tools/postona-pg17/run.sh "$core_up" --down "$core_down" \
  --world-manifest supabase/candidates/postona_ai_v2/world/W-IR12.tsv \
  --expect supabase/candidates/postona_ai_v2/tests/expected-acl.json \
  --catalog-audit supabase/candidates/postona_ai_v2/tests/concurrency/acl.py \
  --concurrency supabase/candidates/postona_ai_v2/tests/concurrency/run.py --cleanup
```

Use `--concurrency-arg=--cases --concurrency-arg=C1` for individual cases. M2e is opt-in with `--concurrency-arg=--m2e` and the separate `expected-acl-m2e.json` overlay. Run C12 alone (`--concurrency-arg=--cases --concurrency-arg=C12`) in a fresh M2e world, because `claim_due` scans all users. The current v2.4 test exercises `pre_publish_check` after the real worker claim. C12 requires completed M2e. N7 is retired by §13.6.8; N10 tests the replacement constraint. The approved v2.4 loser disposition is failed / PLAN_X_DAILY_LIMIT.

Pre-core evidence: `world_fixture_selftest.py` checks fake enrollment/identity, an actual G3 list entry, X/Threads verified predicates and 64-digit generation, reconnect generation change, and the G5 owned deletion completion precondition. IR12 does not contain G4's full provider cleanup. C10 now includes all 91 pairs, using the actual service_role begin_service_deletion for the 13 deletion pairs. Actual deletion completion remains NOT_RUN. No actual revocation or provider cleanup is modeled as successful. A future disposable/full-world test must supply approved cleanup and use the actual finish entry.

C6–C8 test the observed DB transaction status and client recovery oracle, with a real `generate_save_retry_v2` rejection in C8. Actual application recovery must also be tested. C10's schedules are bounded and no-deadlock results cannot prove all possible interleavings. The v2.3.1 section and MATRIX.md record the completed run. The 24 approved v2 routines and external direct EXECUTE additions are checked against §13.5.9/§13.6.4. Unexpected helper routines or errors make contract_complete false. Full prerequisite deltas remain a separate review.

## v2.3.1 additional cases

The real M2 credential source must refuse with CREDENTIAL_SOURCE_NOT_READY and NULL token. The runner temporarily replaces only that routine using credential_source_double.sql (TEST DOUBLE ONLY), checks owner/ACL preservation, and restores the exact catalog definition and ACL in finally. No real credentials. The source double is test-only and not included in the candidate SQL.

Use a separate harness invocation per case for independent evidence, especially C10, quota_slots, manual_claim_exclusion and C12. Extra case names: legacy_ai_slot, manual_claim_exclusion, service_gate, quota_slots, credential_once, partial_provider_save, manual_row_guard, late_completion, expired_planned, save_isolation, credential_commit_lost. reconnect now holds the L9 update in one physical connection and observes the blocked credential read before committing. Fixture-only updates of v2 rows use SET ROLE postona_ai_g3_owner. The legacy X001 AI opt-in table is missing from W-IR12; its original minimal fixture schema is temporarily installed for the legacy slot test and then dropped. No changes to W-IR12 manifest.

The product suite was executed at the fixed H2 commit; results are in MATRIX.md. The W-IR12 selftest independently checks legacy slot creation, owner-change and deletion fixtures, rejects an incomplete catalog, and exercises the source double replacement/restoration using an entirely synthetic routine, rolled back afterward.

## v2.3.1 corrections

The ACL oracle normalizes catalog OIDs before comparing grants. Quota fixture receipts span JST today/tomorrow; only fixture reservation timestamps are adjusted using a tightly scoped disposable-superuser transaction with session_replication_role reset. G3 gains no additional privileges. Runs reject starts within ten minutes of JST midnight.

Each run records only its own synthetic user IDs. After successful cases, v2 reservation rows for those users are removed before down; other v2 table rows are removed by the unchanged down SQL. The standalone down_refuses_live case requires --concurrency-arg=--down-guard and the exact 04_g3_down.sql path. It tests the rollback refusal with live rows before cleanup. ledger_reservation_unique tests the independent reservation primary key; lock_order observes the L5 wait and probes L7 NOWAIT before allowing the start to commit. N2 tests the lock inversion directly, alongside the separate C10 all-pairs no-deadlock test. late_completion covers both expired lease with no sweep and an already swept unknown state.

The exact completed core is 3cfb98a4f667ad11f483bca191bfb51be8dad785. Use it in a detached worktree; no changes to its source. See MATRIX.md for run paths and outcome.

## M2e v2.4 (§13.8) independent cases

This section supersedes the earlier claim_due-based M2e description. The real scheduled worker claim is only fixture preparation, and the test asserts it uses zero quota. All manual quota allocation is tested at `pre_publish_check` (or real `post_now_preflight` for immediate posts). The independent ACL overlay adds `x_quota_full_v2(uuid)` (STABLE boolean SECURITY DEFINER), and only WORLD_OWNER EXECUTE on it and `x_quota_claim_v2`. It does not allow WORLD_OWNER EXECUTE on `stop_lock_v2`.

Run each manual M2e case in a fresh cluster, because `claim_due` scans all users. For example:

```bash
tools/postona-pg17/run.sh "$m2e_up" --down "$m2e_down" \
  --world-manifest supabase/candidates/postona_ai_v2/world/W-IR12.tsv \
  --expect supabase/candidates/postona_ai_v2/tests/expected-acl-m2e.json \
  --catalog-audit supabase/candidates/postona_ai_v2/tests/concurrency/acl.py \
  --concurrency supabase/candidates/postona_ai_v2/tests/concurrency/run.py \
  --concurrency-arg=--m2e --concurrency-arg=--cases --concurrency-arg=C12 --cleanup
```

New case names: `manual_manual_race`, `manual_full`, `manual_retry_day`, `manual_retry_full_day`, `manual_release_and_failure`, `manual_ai_row_refusal`, `manual_stop_threads`, `failed_save_exclusion`, `instant_full_race`. C12 and manual_manual_race execute both commit orders and assert the loser and winner persist exactly. The day-change test stages yesterday by changing only its synthetic quota row; it reclaims via the real worker route and verifies date, slot, timestamp, one row and cap. No actual provider call. The test-only credential source double is unchanged.

`m2e_fixture_selftest.py` runs on W-IR12 without candidate SQL solely to check existing API identity, the actual claim/precheck and immediate begin/preflight, request replay, and simulated result recording. The missing M2e catalog must be rejected. The M2e product tests, N13–N16 mutations and complete regressions require the approved H2 completion HEAD.

## M2f (v2.5)
Use `--m2f` on the existing driver for W-IR12 with M2 01–07 and
`expected-acl-m2f-ir12.json`. It preserves the former assertions while
using the corrected Threads synthetic flag. For W-G4 install the pinned
`world/W-G4.tsv` followed by M2 01–08, use
`expected-acl-m2f-g4.json` and `m2f_cases.py --cases <case>`.
Run each case in its own disposable PG17 Unix-socket cluster using the
existing harness. The source is never doubled in W-G4. The selftest
`m2f_fixture_selftest.py` uses the world-only mode and the real G4/G3
verdicts. Reconnect and refresh commit are synthetic row-state
transactions; disconnect uses the existing RPC. The source timeout and
outer L9 timeout are checked for each provider, including ledger/row/quota
readback if an exception escapes. See MATRIX for the current failure.

## M2g (v2.8)
For W-IR12 01–07, W-G4-M2g 01–08 or W-G4R 01–09, select the
corresponding `expected-acl-m2g-{ir12,g4,g4r}.json` as the harness
expectation and pass it with `--expect-contract` to the case driver.
Use the existing drivers for the first two worlds; use
`m2g_cases.py --cases <case>` for W-G4R. Run independently with
a fresh PG17 Unix socket; never begin DB tests between JST 23:50 and 00:09.
W-G4R includes the real pinned refresh migrations. Reconnect/disconnect
exercise actual G4 SQL with synthetic transport results. The test actor
runner is an isolated LOGIN member of the new NOLOGIN runner role.
Each case checks deadlock counters before and after; commit and sweep
are serialized or skipped according to the actual locking contract.
