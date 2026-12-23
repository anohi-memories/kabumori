# M3a / M3c formal independent verification

task_id: postona-h3-m3ac-formal-20261223-04 (Sol 極高)

Design hashes verified: 29 bd8610a505fc77a8814243ba4d697ee0858422a79f5c99559813288cc753683e, 26 3e6289edb552e3cde562d4dde43024c2e39fb6c9e1a4eb000edd6c9ec5254f3a, 26a f1dbd103623396ae5eec52380d086adfa2ceb9f3f4727ab5c05ba07dd0c30749.

| Input | exact |
| --- | --- |
| base | e9c8451e29e61fa02974428cb41e1b0cdb2cc46a |
| H4 M3a | 982f0a336af496d21275ad87adc24ff510c07c68 |
| H1 M3c | a2b79b610326c1b62a2e612ac54f932134f05447 |
| isolated merged commit | 17aaa207586697d0457c64c5921eff0da058d93b |
| merged tree | 59e88361c50ce5a0557596ce93e385b062e889c4 |

Independent local clone in /tmp/h3-m3ac-formal/product, clean, merge conflicts 0. The fixed product files are identical to the input tree. See FORMAL-INPUT-SHA256.txt. Product SQL changes by H3: 0. Candidate branch H3 only.

## Result

**PASS for M3a/M3c independent formal verification; M3b not evaluated. Production NO_GO.**

| Tests | result |
| --- | --- |
| W-FULL-M3 formal | 24 distinct independent cases PASS, five clean clusters |
| W-IR12 | function suite 6/6 in one cluster, 37 parallel cases, 7 original reservation suites PASS (45 clusters) |
| W-G4R | 34 parallel cases, 150 functional/reconnect assertions PASS (35 clean clusters) |
| Formal new mutations | 6/6 detected: N37/38/39/42/43/44 |
| Existing mutations | 26/26 detected: N1–16 (N7 retired), N26–36 |
| Formal ACL | full world and both regression worlds before/after PASS, complete contract |
| Rollback | all 85 positive clusters diff=0; all 6 new mutants reached both rollback boundaries with diff=0 |
| Initial fixture-role retry | 1 W-G4R functional invocation connected as lifecycle owner rather than postgres; corrected invocation PASS, same unchanged test content apart from connection directive |
| Total | 118 clusters: 85 PASS, 32 expected negative detections, 1 corrected fixture failure; all stop/data/socket cleanup verified |

The full world verifies genuine Stage3B and X entitlement/stop SQL, G3 official rollout 17, v2 01–10. W-IR12 intentionally uses core 01–07 for the legacy contract; W-G4R uses pinned real G4 with 01–10. These regressions preserve historical worlds, while full world uses H1's 007/018. Formal full world G3 pins updated to H1; only 007/018 bytes differ and manifest hashes match. v2 actual inputs include H4 fixes. No production or live transport; PG17.11 isolated Unix socket, no TCP.

## Changed expectations and why

1. functional/05_refusals_quota_sweep.sql: suspended start, deleting start now CONSENT_REVOKED (§26 2.1 checks current active service period). Save's SERVICE_NOT_ACTIVE unchanged.
2. concurrency/run.py C10 consent race: SERVICE_NOT_ACTIVE is now permitted when service period no longer active. All other result codes and pairwise 91 assertions retained.
3. v23_cases.service_gate: deletion/ended start now CONSENT_REVOKED; owner change remains SERVICE_NOT_ACTIVE; after-start credential refusal unchanged.
4. v23_cases.cleanup_test_data: when evidence table exists, sweep using existing worker RPC at synthetic time (+121s) before exact test-user reservation DELETE; advance only that synthetic user's evidence age and purge via genuine RPC. No post-assertion expectation weakened, old unavailable table worlds skip this branch.
5. New ACL expectations independently derived from 26/26a (service_instance only G5 execute; cleanup helpers individually owner + WORLD_OWNER; new evidence table WORLD_OWNER, no runtime rights; evidence purge worker only). Compared with fixed H4 expectation additions, identical. Public erase EXECUTE service_role only, definer owned by lifecycle owner, search_path/lock_timeout exact, no PUBLIC/grant option.
6. M3 negative contexts N39/N44 match formal source formatting, mutation meaning and expected witness unchanged. No former test expectation removed.

## Specific findings

- Prior prototype's expired_count now passes with X0/Threads1. Proper erase with X/Threads each uncertain also returns 1/1. No product change needed.
- Cross-provider evidence UUID collision produces POSTONA_UNCONFIRMED_EVIDENCE_CONFLICT in the actual trigger, keeps the old evidence and reservation, and rolls back an earlier write in the same subtransaction. Repeated exactly matching historical reservation archives one row only. Tests validate exact eight columns, subject hashed via existing deletion subject function, no raw identity/provider/account/body details, ACL, retention, 90-day purge and refusal of down with retained evidence.
- X ordinary disconnect holds existing reservation and creates no premature evidence; after deletion records archive. Threads actual local disconnect cascade yields evidence, rollback restores both sides, including temporary local gate. Manual/AI real reservation paths for both providers verified by formal 007, actual service end and Auth FK model, unknown 2/2 counts.
- Concurrency: independent connections, actual pg_blocking_pids, claimed delete refusal and BUSY/retry; one real deadlock observed (delta=1), cleanup returns BUSY, worker completes and retry succeeds. No send duplication; lost start/credential results do not reissue, complete idempotently retried. 5 erase refusals checked (authorization, in-flight, remaining reservations, live orphan refresh, residual), exact no-write snapshots.
- Both former X018 and U8/Threads obstacles resolved without H3 changing any product SQL. 018 restricted owner definer, manual approval event + genuine AI success; U8 still ON as invariant (publish_enabled=false) and manual Threads reservation succeeds.

## M3b prepared only

Design 29 §1 supersedes previous all-or-nothing save contract. runtime.py now expects p_bodies array, valid provider survives stale consent or STOP on the other, skipped hash without body, unchanged replay and CONFLICT on altered skipped or saved body, all-skipped failed first reason, claimed BUSY retry without rows, p_final partial success, early refresh claim wait. Existing lane/loss oracle notes preserved. H2 corrected product not inspected and not executed. Remaining wire bindings and additional §1.3 late-window, §1.4 5s connect/late close, abort-ignored timeout and lane fake transport tests need formal M3b task. N40/N41 not run (11 absent), generation_claim erase on real M3b not run. M4b outside scope. Real Auth/Vault, provider/AI/Edge, network/Cron remain excluded.

## Reproducibility

Use m3_runner.py --product /tmp/own-copy/supabase/candidates --audit followed by selected cases. The official G3 manifest digest, per-step bytes and v2 input files are logged. Existing reusable harness with W-IR12 + 01–07 and W-G4R + 01–10 uses new expected-acl-m3ac-ir12/g4r. For legacy G4R functional combine 79-assertion file and reconnect into the original marker to make 150 assertions, prepend the fixture-local postgres connection (the harness otherwise defaults to lifecycle owner). Batch scripts under /tmp/h3-m3ac-formal/ are independent local helpers; complete all 118 RESULTS in FORMAL-RUNS.json. All negative evidence is in RESULT logs. Old accepted H3 branches remain at their fixed commits; no production changes, external calls, push, PR, main, or other worktrees changed.
