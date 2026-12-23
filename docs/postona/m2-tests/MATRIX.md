# M2-tests independent verification matrix

Design: `06-M2-db-contract-v2-detailed-design.md` v2.2, §13.5 supersedes earlier sections. SHA256 `d3fd6175495a24ce2f0f7cd77a8e23835c836ac911e9723595a140e4fb70c015`.

Base: `58a3cc7f63ed9837a3d9ad2658163e60a819fc6d`. First merge: `2169e0ad62d1705d9b4d1ed775a7b9cc2e9ce43f` (M3).

## Concurrency draft

All cases below are code/test drafts; actual H2 candidate execution is **NOT RUN**. See the fixture binding contract in `tests/concurrency/README.md`.

| Case | Design | Assertion in concurrency/run.py |
| --- | --- | --- |
| C1 | §10.2 §5.2 | Stop wins, wait for lock, STOPPED, no ledger/send |
| C2 | §10.2 §5.6 | Committed start then stop: STOPPED_AFTER_START, zero sends |
| C3 | §10.2 §5.6 | Credential received before stop, one permissible synthetic send, new start refused |
| C4 | §10.2 §5.4 | Two physical starts, one ok, one ALREADY_STARTED, one ledger and send |
| C5 | §10.2 §5.7 | Cancel first → RESERVATION_NOT_PLANNED; start first → cancel refusal, reservation remains claimed |
| C6 | §10.2 §7 | Discard COMMIT response, different login sees committed xid, preserve original IDs and body, one receipt |
| C7 | §10.2 §7 | First disconnect aborts, one retry using original request with retry_of_xid. Separate two-abort scenario blocks third save |
| C8 | §10.2 §7 | In-progress xid and invisible receipt → wait, retry count zero |
| C9 | §10.2 §5.8 §7 | Lost start COMMIT response, no sends, sweep uncertain/unknown, restart refused |
| C10 | §10.2 §4.1 §13.1 | 91 pairs inventoried; 78 non-deletion pairs bound, 13 deletion pairs NOT_RUN pending genuine provider cleanup |
| C11 | §10.2 | Stop X, Threads starts and sends once, X zero |
| C12 | §13.4 | Four same-day claims, manual vs AI race, one ok, one PLAN_X_DAILY_LIMIT, active quota five (M2e pending) |
| C13 | §13.4 | Unknown outcome retains fifth slot, sixth refused |
| reconnect | §5.6 | Changed credential generation rejects credential, zero sends |

## ACL expectations

| Design | Independent expectation |
| --- | --- |
| §2 §13.1 | Four NOLOGIN NOINHERIT owners, exact ownership; runtime membership must not reach owners |
| §5 | Fifteen named routine contracts, owner/EXECUTE matrix, SECURITY DEFINER with empty search_path and 3s lock_timeout |
| §10.3 | No PUBLIC or runtime table read/write, no extra function EXECUTE, no grant options |
| §13.1 | I1 only g5/g3/stop among v2 owners; authenticated/PUBLIC and g4 excluded |
| §13.2 | G3 owns quota and internal quota function |

All five personal RPC signatures and the retry RPC are fixed by §13.5.4–5. Internal helpers and their cross-owner grants require an independently approved inventory. Existing reservation-column ACL, schema/sequence ACL, RLS and full prerequisite-role regression require additional comparison. The v2-scoped audit is not the full global M3 matrix.

## Negative controls

| ID | Design | Target | Expected | Actual |
| --- | --- | --- | --- | --- |
| N1 | §10.4 | remove L2 check | C1 red | NOT RUN |
| N2 | §10.4 | L7 before L5 | C10 red | NOT RUN |
| N3 | §10.4 | remove starts PK | C4 red | NOT RUN |
| N4 | §10.4 §7 | retry on invisible row | C8 red | test-side oracle mutation detected; product NOT RUN |
| N5 | §10.3–4 | extra EXECUTE | ACL red | M3 synthetic mutation detected; M2 NOT RUN |
| N6 | §5.6 §10.4 | omit generation comparison | reconnect red | NOT RUN |
| N7 | §13.4 | omit exclusive L2 verification | C12 red | NOT RUN / M2e pending |

Exact SQL mutation bindings require an H2 implementation HEAD; the runner stages the one replacement only in the owned disposable run.

## Local harness evidence

| Check | RESULT.json under ~/Developer/postona-pg17-runs/ |
| --- | --- |
| M3 normal, separate connections, down diff zero | run-7322fsu2/RESULT.json |
| unset search_path, expected audit FAIL | run-lw5nss29/RESULT.json |
| owner membership, expected audit FAIL | run-9_2939gf/RESULT.json |
| extra EXECUTE, expected audit FAIL | run-o1rjhjda/RESULT.json |
| missing rollback table, expected diff FAIL | run-g6sx6w23/RESULT.json |
| alternate bootstrap/non-superuser prereq, baseline after prereq, custom auditor, diff zero | run-tbtdxq52/RESULT.json |
| exact-context mutation staging and expected audit FAIL, original unchanged | run-jc10irsx/RESULT.json |
| Existing social_mobile_account_deletion_fixture.sql, unchanged, as non-superuser | run-kkczz39s/RESULT.json (prereq PASS; global M3 expectation audit FAIL as expected because legacy fixture has different Auth and public ACLs) |
| M2 scoped auditor against unrelated M3 fixture | run-5e8pzj0x/RESULT.json (expected audit FAIL with explicit missing roles, tables, RPCs and I1) |

Every run used a newly isolated UNIX-only PG17 cluster, with cleanup confirmed. No production or shared database connection. No push/PR/deploy.

The fifth legacy-fixture stage (audit) was deliberately run with the old M3 expectations to distinguish the prior initialization failure from catalog divergence. This is not an approval of production ACLs. At that stage the prerequisite chain beyond the first fixture remained unverified; the v2.2 continuation below supersedes this finding.

At the previous C3, H2's observed HEAD `d701f3f9419669a413a21fef7d8fca13cfca2a4c` records prerequisite incompatibility in OPEN-QUESTIONS.md and contains no core 01–06 SQL. The new `roles-only-bootstrap.sql`, `--prereq-file` (or directory), `--prereq-role`, pre-v2 baseline and explicit scoped audit are the handoff for that blocker. Recovery oracle unit tests 5/5 PASS. Syntax/JSON parse PASS. M2 integration acceptance remains pending.

## v2.2 continuation

- §13.5.1–2: W-IR12 38 steps, 37 real WORLD_OWNER LOGIN calls + one SUPERUSER grant. Fixed pin blob and SHA256 checks. Up/down use WORLD_OWNER with baseline after world installation.
- §13.5.3: credential function EXECUTE for g5/g4; fixture probes the actual X and Threads generation (64 hex) and owner reconnect change.
- §13.5.4–6: explicit personal RPC signatures, retry xid8 entry, plans_v2 owner, synthetic plan INSERT as superuser and minute slot. C8 also expects RETRY_NOT_ABORTED from the server.
- §13.5.7: separate M2e ACL overlay and manual claim_due adapter; C12/N7 NOT_RUN until M2e.
- §13.5.8: do not fake a deletion completion; C10's 13 deletion pairs NOT_RUN where actual cleanup is unavailable.

Reference result: `run-lp5rcj7k/RESULT.json` (unmodified IR12 full suite PASS). Manifest round trip: `run-9bfcvenw/RESULT.json` (PASS, baseline.diff zero). Both catalog() hash = `e5f26a238af3f941f1d5dc6e0466aeaa`. Final fixture selftest: `run-7az7xwn2/RESULT.json` (PASS through the normal run.sh, baseline.diff zero, actual G5 finish returned not_ready / PROVIDER_RESULTS_UNSETTLED). Prior fixture runs: run-ka2178yn and run-hr_s47xk (PASS). All evidence resides under ~/Developer/postona-pg17-runs/.

H2 core full suite and actual SQL mutation results remain NOT_RUN; M2a HEAD `db95fb85` appeared during continuation (01, 02, 06 only); 03–05 were not yet present.

Final M3 selftest results (all cleanup verified):

- normal PASS: run-1p17cjp5
- expected audit FAIL (search_path, membership, extra grant): run-r0ni_7ze, run-pjcwmlb2, run-eaydwp0a
- expected diff FAIL: run-wv7n_wwq
- alternate bootstrap and prereq PASS: run-yy7kq_5g
- staged mutation expected audit FAIL: run-o3the1ex
- recovery oracle 5/5 PASS; AST/JSON/bash and git diff --check PASS.

## v2.3 continuation (2026-12-22)

Design v2.3 SHA256 `5037adf74a182732aef681e34f0ceeb36d3ebfe87279b640414265ae60de8217`. This section supersedes the v2.2 notes above. No H2 source or W-IR12 manifest changed.

| Test / contract | Design | Independent witness | Execution |
| --- | --- | --- | --- |
| ACL / helper inventory | §13.5.9, §13.6.4 | 24 named routines, owner/EXECUTE, INVOKER exception, L9 VOLATILE/boolean, no G5/G4 social_accounts UPDATE, external direct grants exact | Incomplete W-IR12 rejected; full M2 NOT_RUN |
| reconnect | §13.5.9, §13.6.3 | Observe worker blocked by WORLD_OWNER L9 update, commit, read new generation, not_sent, quota released | NOT_RUN |
| legacy_ai_slot | §13.5.10 | existing create_batch ai_flexible; body and ai_run_id null; v2 start refuses | IR12 fixture creation PASS; v2 NOT_RUN |
| manual_claim_exclusion (N8) | §13.5.10 | real X/Threads claim_due returns zero target rows, full row equality | NOT_RUN |
| service_gate (N11) | §13.6.1, §13.6.8 | saved/start before or after changed owner/deletion; SERVICE_NOT_ACTIVE, pre-issue not_sent, no quota, save refused during deletion | Fixture PASS; v2 NOT_RUN |
| quota_slots (N10) | §13.6.2 | direct G3 helper without L2, 4+2 concurrent max5, sixth refusal, repeat idempotent, rollback permits peer | NOT_RUN |
| credential_once (N12) | §13.6.3 | one issue only, issued_at recorded, second refuses, unknown retains quota | NOT_RUN |
| C2/C3, credential_commit_lost | §13.6.3 | stop before credential -> not_sent + release; after issue or unknown -> retain; lost commit -> zero sends | NOT_RUN |
| partial_provider_save | §13.6.5 | X reconnect after consent; Threads only saved, X skipped with reason | NOT_RUN |
| manual_row_guard (N9) | §13.6.6 | legacy X finish and Threads record/release_unsent blocked; full row/ledger unchanged; both cancellations permitted | NOT_RUN |
| late_completion | §13.6.7 | late report CONFLICT, first ID/time preserved, reservation unchanged | NOT_RUN |
| expired_planned | §13.6.7 | X expired; Threads failed/AI_SLOT_EXPIRED after 7h | NOT_RUN |
| save_isolation | §13.6.7 | RR/SERIALIZABLE refusal, no receipt | NOT_RUN |
| C10 | §13.6.8 | now all 91 combinations, including 13 actual begin_service_deletion pairs; deletion completion NOT_RUN | NOT_RUN |
| C12/N7 | §13.6.8 | C12 only after M2e; N7 retired, replaced by N10 | NOT_RUN |

New negative controls N8–N12 are defined in tests/negative/manifest.json and wired to the corresponding case. Their exact one-context SQL patches and failure witness require a completed H2 candidate and are NOT_RUN. N4 remains an independently tested client-side oracle.

### New evidence

- run-6c1kvvqt/RESULT.json: W-IR12 all 38 steps PASS; original G5 deletion entry, legacy AI slot, synthetic owner change PASS.
- run-d59se8nx/RESULT.json: same fixture plus incomplete catalog rejection and TEST DOUBLE ONLY replacement/restore of stand-in routine PASS, isolated rollback.
- Both hashes e5f26a238af3f941f1d5dc6e0466aeaa, baseline.diff 0 bytes, cleanup all true. Logs: logs/world-fixture-test.log in each owned run directory.
- H2 candidate last seen c51e10326f421dfc75e0036ba42cb0e6b48865b6 (01,02,03,04,06; 05 missing). v2.3 full ACL, C cases and mutants not run.

## v2.3.1 formal independent verification (2026-12-22)

Design SHA256 `9251305a7a27b793160d7d76af7c805735bb0cd700ade67b64c21e715945e2b9`. Product HEAD `3cfb98a4f667ad11f483bca191bfb51be8dad785` in detached clean worktree. This section supersedes all prior NOT_RUN conclusions for the executed cases.

Corrections: normalize ACL OIDs; today's and tomorrow's JST slots and fixture-only scoped clock updates with `SET LOCAL session_replication_role=replica` immediately reset; remove only v2 reservations created by the test identities before down; separate live-row rollback refusal; late completion before/after sweep; JST midnight refusal; direct duplicate reservation ID ledger test; N12 removes both issuance checks. N2 tests the inversion by observing the worker blocked at L5, then probing L7 without waiting (normal free, mutant locked). C10 separately passes 91/91 combinations including 13 deletion-begin pairs. N4 tests server retry while original xid is in progress and the separate client recovery oracle.

### Positive runs (all PASS, ACL contract_complete=true before/after, baseline.diff 0)

All paths are under `/Users/yuya/Developer/postona-pg17-runs/<run>/RESULT.json`.

| Case | Run |
| --- | --- |
| C1 | run-1kxzzmk6 |
| C10 | run-b9yy85a3 |
| C11 | run-wdjowfha |
| C13 | run-8odpcjyk |
| C2 | run-xwp5ts9a |
| C3 | run-vaednqp4 |
| C4 | run-kho7tjh2 |
| C5 | run-_yju1exa |
| C6 | run-kvxshtzf |
| C7 | run-7n4zgcvt |
| C8 | run-446ohawl |
| C9 | run-ssk31l_n |
| credential_commit_lost | run-arupl1nv |
| credential_once | run-gscd7e97 |
| down_refuses_live | run-r0ze3lr1 |
| expired_planned | run-aylyqoty |
| functional | run-2x9mf2id |
| late_completion | run-d3c2agvq |
| ledger_reservation_unique | run-p8fz7isc |
| legacy_ai_slot | run-mz12jojw |
| manual_claim_exclusion | run-7pb0yrxe |
| manual_row_guard | run-ctxmys2q |
| partial_provider_save | run-0czjdyj8 |
| quota_slots | run-xd5hjqn8 |
| reconnect | run-xy38f0oo |
| save_isolation | run-12km1m3k |
| service_gate | run-13dgx0am |

Functional: all five H2 SQL files; logs/test-001.log through test-005.log. down_refuses_live confirms exact POSTONA_AI_V2_ROLLBACK_LIVE_ROWS followed by cleanup and successful down. C10 logs/C10-pairs.json gives 91 PASS pairs.

### Mutation runs (positive controls PASS, mutated controls contract FAIL)

| Case | Positive run | Mutant run | Detection |
| --- | --- | --- | --- |
| N1-retry | run-6nkau8b_ | run-uyjzwzbb | DETECTED |
| N1 | run-cnwp07cy | run-8imjgti3 | WITNESS_MISMATCH |
| N10 | run-y0j1nhvb | run-b4o3r6iv | DETECTED |
| N11 | run-3orzsksw | run-4se105j_ | DETECTED |
| N12 | run-k2wfqsfc | run-u3gvifak | DETECTED |
| N2 | run-be0k571p | run-wrg3wp_1 | DETECTED |
| N3 | run-lrmtlzrg | run-wou7mlfn | DETECTED |
| N4-retry | run-ky59u3v1 | run-ld6xs45x | DETECTED |
| N4 | run-mftq53s0 | run-5mi_osfw | WITNESS_MISMATCH |
| N5 | run-zvbxwvp2 | run-a7yabq0_ | DETECTED |
| N6 | run-zo91vy9c | run-rip3yuis | DETECTED |
| N8 | run-xxlubmr0 | run-6powg19m | DETECTED |
| N9 | run-i_67v99m | run-y2azxw2l | DETECTED |

N1/N4 first attempts did fail but the expected witness was too narrowly specified. N1 reported start `ok` in place of `STOPPED`; the revised witness matches that violation. N4 blocked at I1 trying to retry the open original transaction; revised test converts the specific lock timeout to an explicit failed RETRY_NOT_ABORTED assertion. Both were rerun successfully, no H2 source changes. N2's deterministic lock-order assertion is the failure witness rather than an actual deadlock. N7 retired by §13.6.8; C12/M2e and G5 deletion completion NOT_RUN.

All 53 new disposable clusters stopped/destroyed, including failed mutants. Positive controls and all normal cases have zero-byte baseline.diff. Recovery oracle 5/5 PASS.

## M2e v2.4 independent test preparation (2026-12-22)

Design SHA256 `98349e21f10e3ccc1455548dd6eabf68d37e1d7ee78c2694cf8bacbf9440bf3f`, §13.8 supersedes §13.5.7. M2-core H3 accepted at `f7cb9cb57e8df17314a230b81ad2c5b9b81acca5`.

| Case / contract | Section | Witness | Status |
| --- | --- | --- | --- |
| M2e ACL | §13.8.7 | 25 functions, quota_full returns boolean STABLE, only WORLD_OWNER EXECUTE on quota_claim/quota_full; stop_lock absent for WORLD_OWNER | overlay exercised on incomplete W-IR12; actual NOT_RUN |
| C12 | §13.8.2,3,8 | actual claim no quota; scheduled precheck vs AI start at four used slots, both physical commit orders, 5 total, loser failed/PLAN_X_DAILY_LIMIT | NOT_RUN |
| manual_manual_race | §13.8.8 | scheduled vs instant preflight, both orders; one success, one persisted loser, correct origin | NOT_RUN |
| manual_full | §13.8.3,5 | x_quota_full false/true; full scheduled failed, instant throws before row/batch/audit; same clientRequestId replay remains in_progress | NOT_RUN |
| instant_full_race | §13.8.5 | instant begin at four, other route fills fifth, instant preflight refused and row failed | NOT_RUN |
| manual_retry_day | §13.8.4 | two OK one slot, discarded OK+COMMIT, release/reclaim, synthetic yesterday -> today slot 5 and updated claimed_at, yesterday zero | NOT_RUN |
| manual_retry_full_day | §13.8.4 | prior-day row cannot exceed a full current day; retains original previous-day quota | NOT_RUN |
| manual_release_and_failure | §13.8.3 | pre-OK invalid consent, short lease RELEASED, release_unsent use zero; post-OK failed_before_send/uncertain retain one | NOT_RUN |
| manual_ai_row_refusal | §13.8.3 | AI claimed row precheck LEASE_LOST, full row/ledger/quota unchanged | NOT_RUN |
| manual_stop_threads | §13.8.2,8 | AI X stop leaves scheduled precheck usable; Threads credential issue leaves X quota count unchanged | NOT_RUN |
| failed_save_exclusion | §13.8.6 | five actual pre-OK failed manual rows; both AI runs save | NOT_RUN |
| regression | §13.8.7–8 | C1–C13, prior additional cases, legacy regressions, ACL, all SQL up/down | NOT_RUN |
| N13 | §13.8.8 | omit manual quota allocation; C12 red | NOT_RUN / exact SQL binding pending |
| N14 | §13.8.8 | omit manual quota move; manual_retry_day red | NOT_RUN / exact SQL binding pending |
| N15 | §13.8.8 | omit AI row rejection; manual_ai_row_refusal red | NOT_RUN / exact SQL binding pending |
| N16 | §13.8.8 | omit instant new-request quota check; manual_full red | NOT_RUN / exact SQL binding pending |

Preparation validation: `run-eq2tw5yt/RESULT.json` under `/Users/yuya/Developer/postona-pg17-runs/`. W-IR12 38 steps, missing M2e ACL rejected, scheduled and instant fixture APIs, claim/precheck/preflight, replay and synthetic result recording PASS; baseline.diff 0. This test does not install M2e.

H2 last observed HEAD `3cfb98a4f667ad11f483bca191bfb51be8dad785` is the accepted pre-M2e candidate. No approved completed M2e HEAD yet. N7 remains retired, N13–N16 have design specs but exact mutation context must be bound against the completed source.

## M2e v2.4 formal independent execution (2026-12-22)

Task: postona-h3-m2e-final-run-20261222-01 (Issue #330, instruction 7937147141).
Pinned H2: `b6efb9940d51643f486427bffcf9ceeb40ae1c09` (detached clean checkout).
H3 prepared tests: `8ce89d3a25fc5b0705ebfa7ca898cdd9db497036`; N13–N16 exact-context specs: `e1a7514a60ec0bc9a231bad86178c61f24f66e62`.
Design SHA256 `98349e21f10e3ccc1455548dd6eabf68d37e1d7ee78c2694cf8bacbf9440bf3f`.

**PASS: 45 positive cluster runs (six functional SQL files together, 37 concurrency cases, seven existing regression suites), 15/15 detected mutations.** All 60 disposable PG17 clusters cleaned up. All 45 positive runs: complete M2e ACL before/after tests, W-IR12 fingerprint e5f26a238af3f941f1d5dc6e0466aeaa, zero-byte baseline.diff. C10 91/91 pairs including 13 deletion pairs. C12 both orders. N4 recovery oracle 5/5. No production work.

Independent runner reused the successful corresponding positive case as the control for each mutant (the functional run for N5). Each negative failed at its expected stage with the expected assertion or ACL witness; original and mutated SQL SHA256 checked. Existing tests and H2 SQL were kept byte-identical; regression wrappers only changed the include path to the fixed H2 checkout.

Every result path below is relative to `/Users/yuya/Developer/postona-pg17-runs/`.

| Positive case | RESULT.json | Status |
| --- | --- | --- |
| functional | run-pbc7766o/RESULT.json | PASS |
| C1 | run-ag9myp1f/RESULT.json | PASS |
| C2 | run-2wobrqok/RESULT.json | PASS |
| C3 | run-xfe0w7me/RESULT.json | PASS |
| C4 | run-1vh04ku8/RESULT.json | PASS |
| C5 | run-nvqvxqr6/RESULT.json | PASS |
| C6 | run-9b_94bhm/RESULT.json | PASS |
| C7 | run-60xfk9hv/RESULT.json | PASS |
| C8 | run-kkeit7dm/RESULT.json | PASS |
| C9 | run-4xsfxb21/RESULT.json | PASS |
| C10 | run-qi11wkq2/RESULT.json | PASS |
| C11 | run-rw5hxq1e/RESULT.json | PASS |
| C12 | run-9oodmmjy/RESULT.json | PASS |
| C13 | run-1i1cxyaa/RESULT.json | PASS |
| credential_commit_lost | run-fs_z_zch/RESULT.json | PASS |
| credential_once | run-1je4xyvc/RESULT.json | PASS |
| down_refuses_live | run-6kgz4_wy/RESULT.json | PASS |
| expired_planned | run-g91ejn_3/RESULT.json | PASS |
| failed_save_exclusion | run-g2gtncdc/RESULT.json | PASS |
| instant_full_race | run-rmwfwc2e/RESULT.json | PASS |
| late_completion | run-vq5ivz31/RESULT.json | PASS |
| ledger_reservation_unique | run-l8vryz00/RESULT.json | PASS |
| legacy_ai_slot | run-4j3ooxjr/RESULT.json | PASS |
| lock_order | run-u691qklb/RESULT.json | PASS |
| manual_ai_row_refusal | run-v8xam3ze/RESULT.json | PASS |
| manual_claim_exclusion | run-io0yut6e/RESULT.json | PASS |
| manual_full | run-maka76s3/RESULT.json | PASS |
| manual_manual_race | run-4mrk8ck5/RESULT.json | PASS |
| manual_release_and_failure | run-9ayrhks9/RESULT.json | PASS |
| manual_retry_day | run-bctcoyua/RESULT.json | PASS |
| manual_retry_full_day | run-rv3b2t7i/RESULT.json | PASS |
| manual_row_guard | run-jnifzrhx/RESULT.json | PASS |
| manual_stop_threads | run-c_0ddp8z/RESULT.json | PASS |
| partial_provider_save | run-bk30d0d2/RESULT.json | PASS |
| quota_slots | run-qcio876x/RESULT.json | PASS |
| reconnect | run-1ycbi00m/RESULT.json | PASS |
| save_isolation | run-_c3e2hje/RESULT.json | PASS |
| service_gate | run-tfc_chi5/RESULT.json | PASS |
| threads-behavior | run-oazli5gl/RESULT.json | PASS |
| threads-cancel | run-4aumku2f/RESULT.json | PASS |
| threads-live-rows | run-4ut138gn/RESULT.json | PASS |
| x-behavior | run-raute81h/RESULT.json | PASS |
| x-cancel | run-i5k5e_hb/RESULT.json | PASS |
| x-live-rows | run-v0x9od_0/RESULT.json | PASS |
| x-read | run-y70t0f54/RESULT.json | PASS |

| Mutant | Positive control | RESULT.json | Expected failure / witness |
| --- | --- | --- | --- |
| N1 | run-ag9myp1f | run-0fzruvy2/RESULT.json | start: expected 'STOPPED', got 'ok' |
| N2 | run-u691qklb | run-chcaiek3/RESULT.json | L7 locked before L5: expected 'free', got 'locked' |
| N3 | run-l8vryz00 | run-mt6lc_t8/RESULT.json | reservation primary key rejects duplicate: expected 'unique_violation', got 'unexpected_insert' |
| N4 | run-kkeit7dm | run-dn8vgssc/RESULT.json | server retry while in progress: expected 'RETRY_NOT_ABORTED', got 'UNSAFE_RETRY_LOCK_WAIT' |
| N5 | run-pbc7766o | run-zk61whmi/RESULT.json | unexpected authenticated EXECUTE on lock_context_v2 |
| N6 | run-1ycbi00m | run-7pr7ban5/RESULT.json | credential after L9 wait: expected 'CREDENTIAL_GENERATION_CHANGED', got 'ok' |
| N8 | run-io0yut6e | run-nv0k6h8p/RESULT.json | threads manual claim excludes v2: expected '0', got 'POSTONA_AI_V2_ROW_PROTECTED' |
| N9 | run-jnifzrhx | run-tzg5_0rd/RESULT.json | threads legacy mutation refused: expected 'POSTONA_AI_V2_ROW_PROTECTED', got 'unexpected_success' |
| N10 | run-qcio876x | run-0xaam4oo/RESULT.json | atomic five-slot cap: expected '5', got '6' |
| N11 | run-tfc_chi5 | run-kqg22sn6/RESULT.json | start service gate: expected 'SERVICE_NOT_ACTIVE', got 'ok' |
| N12 | run-1je4xyvc | run-psshxr1u/RESULT.json | second credential refused: expected 'CREDENTIAL_ALREADY_ISSUED', got 'ok' |
| N13 | run-9oodmmjy | run-if0oglvm/RESULT.json | manual vs AI start: expected 'PLAN_X_DAILY_LIMIT', got 'ok' |
| N14 | run-bctcoyua | run-5vjck3yt/RESULT.json | quota moved to today: expected '2026-12-22', got '2026-12-21' |
| N15 | run-v8xam3ze | run-716a19up/RESULT.json | manual rejects v2 AI row: expected 'LEASE_LOST', got 'POSTONA_AI_V2_ROW_PROTECTED' |
| N16 | run-maka76s3 | run-apw_cr1f/RESULT.json | full instant refusal: expected 'POSTONA_RESV_X_DAILY_LIMIT', got 'unexpected_success' |

N7 retired under the accepted design. M2f, completed service deletion, real environment and TCP-required HTTP integration remain outside this task (NOT_RUN). No real AI, SNS, OAuth, shared database, deploy, push, PR or main merge.

## M2f v2.5 independent execution (2026-12-22)

Task postona-h3-m2f-independent-tests-20261222-01, Issue #330 instruction 7945512391.
Design SHA256 `cca40839f146fa03b87db5cf0dc35a2cdc147d32eaeae6536a890e5b82f63dbf` §13.9.
Pinned H2 `65074ef4122b0c6612c50e0f75aa238b7cc94d36` (H2 REPORT 7945961342).
H3 base `b66f18df0de3eeddd59815ca821f7c3896b50d45`.

**CHANGES_REQUIRED**. W-IR12 45/45 positive and 15/15 mutation detections. W-G4 H2 functional 237 assertions PASS; 13/15 independent cases PASS, 2 FAIL (both providers: outer L9 lock timeout). N17–N24 8/8 detected, including rerun with final fixture. Positive runs have complete ACL and zero-byte baseline.diff. All 121 clusters destroyed.

### Independent world and permissions
W-G4 63 prerequisite steps from survey pin 16fff0cf: steps 1–62 retained, except a nullable access_expires_at column added to the synthetic refresh state. Authority table/ACL extracted from pinned 20261006160200 for revoked testing. G4 001/002/003/007, G3 013/014, RLS and provider CHECK are installed before M2. No real credentials/transport. Refresh/reconnect are synthetic committed-state writers using the actual row locking order, disconnect uses the actual RPC. W-IR12 fixture changes Threads publish_enabled to false only for --m2f; previous defaults retained for v2.4. Separate ACL contracts (30/31 functions); owner private schema/routine/relation/column privileges and direct social_accounts SELECT must be absent. N17/N24 prove these checks.

### Finding (P1)
The source itself catches lock_not_available and returns CREDENTIAL_BUSY without credentials, but 05_g4 calls social_account_share_lock_v2 (03_g5) first; its FOR SHARE lock timeout escapes both outer credential RPCs. Reproduce: save/start a synthetic reservation, hold the exact social_accounts row FOR UPDATE in a separate owner transaction, invoke credential RPC via worker, observe pg_blocking_pids and wait past three seconds. Expected fixed CREDENTIAL_BUSY, not_sent, failed, credential_issued_at NULL, X quota released. Actual SQL lock timeout with relation/statement context; no credential delivered, but ledger remains started, reservation claimed, active X quota 1 (Threads 0). run-q09c5csc and run-g5y_3okk reproduce, with m2f-timeout-state.json and M2-CONCURRENCY.json. Earlier X witnesses run-fze094_1 and run-clegv688. Preserve regression test; H2 needs to resolve the outer lock failure contract, no H2 edits made.

### Coverage and execution notes
- Both-provider settings/consent/save/start/credential/complete and single issuance, existing X profile personal/007 allow/manual 003 VERIFIED, owner/provider mismatch, G4 refusal mapping, X publish switch/revoked authority, expiry and NULL behavior, reference alias/purpose/ownership/sharing, format/length boundaries, Vault exception masking and all six orders of reconnect/disconnect/refresh races verified. Final synthetic token/ref/error marker scan clean in passing cases.
- N6/N11/N12 use separate m2f-ir12 specs (changed source context only, identical fault contracts); old specs retained. N19 triggers exact forbidden social_accounts SELECT, not an infrastructure failure. All mutation source/changed SHA verified. Positive controls execute independently.
- Two fixture setup attempts failed the real G5 session fence; full synthetic JSON claims fixed the fixture. Supplemental H2 G4 functional first attempt incorrectly used WORLD_OWNER for the SQL script which expects setup postgres with internal SET/RESET ROLE; retry as designed passed 237 assertions, unchanged SQL.
- N7 retired. M2g, full M3 refresh/rotation, real OAuth/SNS, managed Vault and TCP-required HTTP integration NOT_RUN (outside approved scope). No product changes, no push.

### All RESULT.json paths
Common prefix: `/Users/yuya/Developer/postona-pg17-runs/`. Earlier attempts kept. Expected negative harness-selftest failures are numbered 2–5.

| Case | RESULT.json | Result |
| --- | --- | --- |
| g4-both_providers | run-s_3k_5cm/RESULT.json | PASS |
| g4-disconnect_race | run-4gciqzin/RESULT.json | PASS |
| g4-expiry_refusals | run-b_lvy8sz/RESULT.json | PASS |
| g4-final-both_providers | run-fs10cr4q/RESULT.json | PASS |
| g4-final-disconnect_race | run-s0caaugp/RESULT.json | PASS |
| g4-final-expiry_refusals | run-4x2jqbnj/RESULT.json | PASS |
| g4-final-manual_compat | run-dxa10rbl/RESULT.json | PASS |
| g4-final-owner_refusal | run-m_b1hb3i/RESULT.json | PASS |
| g4-final-publish_refusals | run-0uuohnx_/RESULT.json | PASS |
| g4-final-reconnect_race | run-jd5bd8vv/RESULT.json | PASS |
| g4-final-refresh_race | run-pdz2l480/RESULT.json | PASS |
| g4-final-source_lock_timeout | run-q09c5csc/RESULT.json | FAIL |
| g4-final-source_lock_timeout_threads | run-g5y_3okk/RESULT.json | FAIL |
| g4-final-vault_exception | run-ng323ul4/RESULT.json | PASS |
| g4-final-vault_name | run-zemmorlb/RESULT.json | PASS |
| g4-final-vault_shape_and_token | run-6a5hzwet/RESULT.json | PASS |
| g4-final-vault_shared | run-u9r7gh01/RESULT.json | PASS |
| g4-final-verdict_refusals | run-pycy5onm/RESULT.json | PASS |
| g4-functional | run-8mjomnte/RESULT.json | FAIL |
| g4-functional-retry | run-exbkpy_n/RESULT.json | PASS |
| g4-manual_compat | run-2t5teyfo/RESULT.json | PASS |
| g4-owner_refusal | run-871wutp1/RESULT.json | PASS |
| g4-publish_refusals | run-c7wbf8an/RESULT.json | PASS |
| g4-reconnect_race | run-l3d0ydza/RESULT.json | PASS |
| g4-refresh_race | run-39avnorx/RESULT.json | PASS |
| g4-source_lock_timeout | run-fze094_1/RESULT.json | FAIL |
| g4-vault_exception | run-oz0yr6wf/RESULT.json | PASS |
| g4-vault_name | run-l475igda/RESULT.json | PASS |
| g4-vault_shape_and_token | run-mxcm2gt3/RESULT.json | PASS |
| g4-vault_shared | run-x585fkp6/RESULT.json | PASS |
| g4-verdict_refusals | run-z43oku_i/RESULT.json | PASS |
| ir12-C1 | run-f3pwyeb1/RESULT.json | PASS |
| ir12-C10 | run-q2l654ge/RESULT.json | PASS |
| ir12-C11 | run-iavkv499/RESULT.json | PASS |
| ir12-C12 | run-9vfibx4z/RESULT.json | PASS |
| ir12-C13 | run-h727kdzp/RESULT.json | PASS |
| ir12-C2 | run-dfdh6bq4/RESULT.json | PASS |
| ir12-C3 | run-7fccpatz/RESULT.json | PASS |
| ir12-C4 | run-ovsxrfqy/RESULT.json | PASS |
| ir12-C5 | run-ao0q4rv9/RESULT.json | PASS |
| ir12-C6 | run-y77tpir5/RESULT.json | PASS |
| ir12-C7 | run-vao6tz2f/RESULT.json | PASS |
| ir12-C8 | run-eekrg_2e/RESULT.json | PASS |
| ir12-C9 | run-6tjngzy1/RESULT.json | PASS |
| ir12-credential_commit_lost | run-2ucdmey6/RESULT.json | PASS |
| ir12-credential_once | run-q5qtpwix/RESULT.json | PASS |
| ir12-down_refuses_live | run-u1mp2p7b/RESULT.json | PASS |
| ir12-expired_planned | run-aq5tp6oh/RESULT.json | PASS |
| ir12-failed_save_exclusion | run-cuefw7mg/RESULT.json | PASS |
| ir12-functional | run-myc3vnvw/RESULT.json | PASS |
| ir12-instant_full_race | run-qsfjdxmt/RESULT.json | PASS |
| ir12-late_completion | run-4qc2vk_j/RESULT.json | PASS |
| ir12-ledger_reservation_unique | run-wgcbzwmx/RESULT.json | PASS |
| ir12-legacy_ai_slot | run-vweo8pyh/RESULT.json | PASS |
| ir12-lock_order | run-5m7ffjy3/RESULT.json | PASS |
| ir12-manual_ai_row_refusal | run-5p03cd3i/RESULT.json | PASS |
| ir12-manual_claim_exclusion | run-bo70uk6_/RESULT.json | PASS |
| ir12-manual_full | run-efbu4pvn/RESULT.json | PASS |
| ir12-manual_manual_race | run-b7nstgpm/RESULT.json | PASS |
| ir12-manual_release_and_failure | run-3_nkdggk/RESULT.json | PASS |
| ir12-manual_retry_day | run-yvffaefs/RESULT.json | PASS |
| ir12-manual_retry_full_day | run-adtxjuk8/RESULT.json | PASS |
| ir12-manual_row_guard | run-03angj6f/RESULT.json | PASS |
| ir12-manual_stop_threads | run-ghmfyok2/RESULT.json | PASS |
| ir12-partial_provider_save | run-5nydq1p_/RESULT.json | PASS |
| ir12-quota_slots | run-uu4frk88/RESULT.json | PASS |
| ir12-reconnect | run-ysebqifx/RESULT.json | PASS |
| ir12-save_isolation | run-n216vb06/RESULT.json | PASS |
| ir12-service_gate | run-3998zszf/RESULT.json | PASS |
| ir12-threads-behavior | run-yozglbwr/RESULT.json | PASS |
| ir12-threads-cancel | run-2qcutl8q/RESULT.json | PASS |
| ir12-threads-live-rows | run-gljwo8lc/RESULT.json | PASS |
| ir12-x-behavior | run-thd9_v32/RESULT.json | PASS |
| ir12-x-cancel | run-x1hwdp5y/RESULT.json | PASS |
| ir12-x-live-rows | run-k8vynifo/RESULT.json | PASS |
| ir12-x-read | run-uzyfxbp5/RESULT.json | PASS |
| N1 | run-30yyusap/RESULT.json | DETECTED |
| N10 | run-1wtu4fh2/RESULT.json | DETECTED |
| N11 | run-dtnmfb8a/RESULT.json | DETECTED |
| N12 | run-rq6s2z3x/RESULT.json | DETECTED |
| N13 | run-7bh0uh_2/RESULT.json | DETECTED |
| N14 | run-emjpg7h_/RESULT.json | DETECTED |
| N15 | run-tcbhmvml/RESULT.json | DETECTED |
| N16 | run-mpi1upo7/RESULT.json | DETECTED |
| N17 | run-ducs_skc/RESULT.json | DETECTED |
| N18 | run-nk8vfomy/RESULT.json | DETECTED |
| N19 | run-k1g34f8s/RESULT.json | DETECTED |
| N2 | run-sdk0uwmy/RESULT.json | DETECTED |
| N20 | run-6t37z47j/RESULT.json | DETECTED |
| N21 | run-7292rtqv/RESULT.json | DETECTED |
| N22 | run-3ryoi96d/RESULT.json | DETECTED |
| N23 | run-o91tgdsa/RESULT.json | DETECTED |
| N24 | run-4js0v0cr/RESULT.json | DETECTED |
| N3 | run-73qw8x0y/RESULT.json | DETECTED |
| N4 | run-fo54otcd/RESULT.json | DETECTED |
| N5 | run-pn6dczw2/RESULT.json | DETECTED |
| N6 | run-jiginecy/RESULT.json | DETECTED |
| N8 | run-5fd2uwxz/RESULT.json | DETECTED |
| N9 | run-e65ewwlp/RESULT.json | DETECTED |
| final-N17 | run-rf4zw1sb/RESULT.json | DETECTED |
| final-N18 | run-puev3c55/RESULT.json | DETECTED |
| final-N19 | run-odm2avgg/RESULT.json | DETECTED |
| final-N20 | run-z9dd0m7b/RESULT.json | DETECTED |
| final-N21 | run-ic99gciv/RESULT.json | DETECTED |
| final-N22 | run-vwc4p3_h/RESULT.json | DETECTED |
| final-N23 | run-rw1l3_f0/RESULT.json | DETECTED |
| final-N24 | run-2nb_1058/RESULT.json | DETECTED |
| world-fixture-initial-auth | run-_wqdcp4_/RESULT.json | FAIL |
| world-fixture-retry-auth | run-5leqp4xr/RESULT.json | FAIL |
| world-fixture-pass | run-ia_359l2/RESULT.json | PASS |
| world-fixture-writers | run-57s7t_55/RESULT.json | PASS |
| preflight-ir12-C12 | run-edk2kbb8/RESULT.json | PASS |
| preflight-g4-compat | run-rvdk04uk/RESULT.json | PASS |
| preflight-g4-providers | run-e3ea0u4b/RESULT.json | PASS |
| g4-timeout-readback | run-clegv688/RESULT.json | FAIL |
| harness-selftest-1 | run-913d5rrv/RESULT.json | PASS |
| harness-selftest-2 | run-e8p33s7h/RESULT.json | FAIL |
| harness-selftest-3 | run-x_c5gcfd/RESULT.json | FAIL |
| harness-selftest-4 | run-hrwcoxkw/RESULT.json | FAIL |
| harness-selftest-5 | run-44g3f5t5/RESULT.json | FAIL |
| world-fixture-final-whitespace | run-fiuggwtr/RESULT.json | PASS |

## M2f formal rerun, v2.6 lock contract (2026-12-23 JST)

Task postona-h3-m2f-formal-rerun-20261222-02, Issue #330 instructions 7947073016 / 7954162981.
Fixed H2 `ba7ebfb5114ff16d7b709723a5594fe4315738fa` (H2 REPORT 7950961754).
Design v2.7 SHA256 `8566e08e6bb232ef8a3ed7e7281ec3e35152b913d2535c2d88ba192814633603`; §13.9.6 identical to v2.6 backup SHA256 `455aacc4cc6000a505705e5925ab910f0ee35fd1c9e671c3b393e20ef29addc2`.
H3 scope: previous fca55c61; new tests/spec commit dbd640596706e24106790ef45d0dfb6549cac59f.

**PASS**: W-IR12 all 60 (45 positive, 15 detected mutations); W-G4 all 15 prior cases plus four new L1/L7 retry cases, N17–N25 9/9 detected. 64 positive and 24 negative cluster runs, plus H2 W-G4 functional 237 assertions, recovery oracle 5/5. All 65 positive runs have complete ACL before/after and zero-byte rollback difference.

- Prior P1: source_lock_timeout and source_lock_timeout_threads now return CREDENTIAL_BUSY, null credential, not_sent/failed, no issuance, no active X quota; no second issuance. N25 removes only X inner exception wrapper; precisely reproduces the previous escaped L9 error and started/claimed/quota=1. Existing N6/N11/N12 M2f specs remain unchanged; all 24 exact contexts verified.
- New begin_l1_timeout_x/threads and begin_l7_timeout_x/threads use actual separate blocked connections on scope=all controls row (L1) or reservation row (L7). Invoker temp probe maps only 55P03 to LOCK_TIMEOUT; full ledger/reservation/quota snapshots unchanged after rollback. Same attempt returns the correct synthetic token once; subsequent call returns CREDENTIAL_ALREADY_ISSUED with all credential fields null. Lease and existing lock ordering retained. C10 91/91 pairs including 13 deletion pairs.
- All 37 W-IR12 parallel cases initially refused by the existing JST day-boundary guard, before fixture execution. Waited until 00:10 JST and reran all of them plus 14 deferred negatives, all met expectations. No date guard or product SQL changed. All 126 clusters stopped and data/socket destroyed. The initial batch count assertion was corrected before any cluster was created.
- N7 retired; real deadlock, M2g/M3, real worker/managed Vault/GoTrue/provider/TCP integration not exercised (outside scope). No production, push or merge.

All paths relative to `/Users/yuya/Developer/postona-pg17-runs/`.

| Case | RESULT.json | Status |
| --- | --- | --- |
| g4-begin_l1_timeout_threads | run-hipxg_9n/RESULT.json | PASS |
| g4-begin_l1_timeout_x | run-qz_ymmw4/RESULT.json | PASS |
| g4-begin_l7_timeout_threads | run-6m1u7ba3/RESULT.json | PASS |
| g4-begin_l7_timeout_x | run-xm3x9278/RESULT.json | PASS |
| g4-both_providers | run-llgheujh/RESULT.json | PASS |
| g4-disconnect_race | run-dqn2fe1q/RESULT.json | PASS |
| g4-expiry_refusals | run-blks8man/RESULT.json | PASS |
| g4-manual_compat | run-gt7rcwvb/RESULT.json | PASS |
| g4-owner_refusal | run-_d_vjjv_/RESULT.json | PASS |
| g4-publish_refusals | run-5fhpff_i/RESULT.json | PASS |
| g4-reconnect_race | run-7dgzz981/RESULT.json | PASS |
| g4-refresh_race | run-9t4xfz7e/RESULT.json | PASS |
| g4-source_lock_timeout | run-xs8wux79/RESULT.json | PASS |
| g4-source_lock_timeout_threads | run-25mf_8ja/RESULT.json | PASS |
| g4-vault_exception | run-3nur_18c/RESULT.json | PASS |
| g4-vault_name | run-e6n3mh57/RESULT.json | PASS |
| g4-vault_shape_and_token | run-jbctdykj/RESULT.json | PASS |
| g4-vault_shared | run-q3zn68dq/RESULT.json | PASS |
| g4-verdict_refusals | run-af_nhn_4/RESULT.json | PASS |
| ir12-C1 | run-aqlih2wb/RESULT.json | PASS |
| ir12-C10 | run-gtnen1lu/RESULT.json | PASS |
| ir12-C11 | run-12jors_q/RESULT.json | PASS |
| ir12-C12 | run-w45sq9l8/RESULT.json | PASS |
| ir12-C13 | run-96raghvl/RESULT.json | PASS |
| ir12-C2 | run-vw0451ke/RESULT.json | PASS |
| ir12-C3 | run-chp70b0j/RESULT.json | PASS |
| ir12-C4 | run-i2qa19jv/RESULT.json | PASS |
| ir12-C5 | run-isqgb6u5/RESULT.json | PASS |
| ir12-C6 | run-m3lyv702/RESULT.json | PASS |
| ir12-C7 | run-0iaxcfgi/RESULT.json | PASS |
| ir12-C8 | run-3grqdaoi/RESULT.json | PASS |
| ir12-C9 | run-yknuxl4n/RESULT.json | PASS |
| ir12-credential_commit_lost | run-_n81et95/RESULT.json | PASS |
| ir12-credential_once | run-48rblo5k/RESULT.json | PASS |
| ir12-down_refuses_live | run-fsu_euj6/RESULT.json | PASS |
| ir12-expired_planned | run-bl7w9myy/RESULT.json | PASS |
| ir12-failed_save_exclusion | run-12e0r8of/RESULT.json | PASS |
| ir12-functional | run-6qf_bo8x/RESULT.json | PASS |
| ir12-instant_full_race | run-3y4h7w6c/RESULT.json | PASS |
| ir12-late_completion | run-wjiypu1f/RESULT.json | PASS |
| ir12-ledger_reservation_unique | run-ggyhu_m2/RESULT.json | PASS |
| ir12-legacy_ai_slot | run-_3ishjpu/RESULT.json | PASS |
| ir12-lock_order | run-rdi9825v/RESULT.json | PASS |
| ir12-manual_ai_row_refusal | run-k5741c5x/RESULT.json | PASS |
| ir12-manual_claim_exclusion | run-2nd7szo5/RESULT.json | PASS |
| ir12-manual_full | run-5k30gvv_/RESULT.json | PASS |
| ir12-manual_manual_race | run-_m2p1vd4/RESULT.json | PASS |
| ir12-manual_release_and_failure | run-v658nq9y/RESULT.json | PASS |
| ir12-manual_retry_day | run-z_ffotkp/RESULT.json | PASS |
| ir12-manual_retry_full_day | run-m0dcizmi/RESULT.json | PASS |
| ir12-manual_row_guard | run-m19zzyxf/RESULT.json | PASS |
| ir12-manual_stop_threads | run-2k2hs7gx/RESULT.json | PASS |
| ir12-partial_provider_save | run-zavhrh7p/RESULT.json | PASS |
| ir12-quota_slots | run-ez7mak5s/RESULT.json | PASS |
| ir12-reconnect | run-prr3ma_7/RESULT.json | PASS |
| ir12-save_isolation | run-_0flptqo/RESULT.json | PASS |
| ir12-service_gate | run-aoavni47/RESULT.json | PASS |
| ir12-threads-behavior | run-9ilctkxn/RESULT.json | PASS |
| ir12-threads-cancel | run-owyrys34/RESULT.json | PASS |
| ir12-threads-live-rows | run-fu88dwnq/RESULT.json | PASS |
| ir12-x-behavior | run-nawvbdv6/RESULT.json | PASS |
| ir12-x-cancel | run-hqj5hfat/RESULT.json | PASS |
| ir12-x-live-rows | run-4j1g84c4/RESULT.json | PASS |
| ir12-x-read | run-vrod6u1h/RESULT.json | PASS |
| N1 | run-4r2d2zeb/RESULT.json | DETECTED |
| N10 | run-0psw_ole/RESULT.json | DETECTED |
| N11 | run-nihjzy8h/RESULT.json | DETECTED |
| N12 | run-8nssjtqo/RESULT.json | DETECTED |
| N13 | run-uyi34_q7/RESULT.json | DETECTED |
| N14 | run-igmdwwve/RESULT.json | DETECTED |
| N15 | run-d53bhwdk/RESULT.json | DETECTED |
| N16 | run-1me9sgb6/RESULT.json | DETECTED |
| N17 | run-qi8_nzbw/RESULT.json | DETECTED |
| N18 | run-v9g3fgmi/RESULT.json | DETECTED |
| N19 | run-xmy9d3hw/RESULT.json | DETECTED |
| N2 | run-p81sk3ob/RESULT.json | DETECTED |
| N20 | run-vqpmd99j/RESULT.json | DETECTED |
| N21 | run-8r1ag_xs/RESULT.json | DETECTED |
| N22 | run-7nt5dlb1/RESULT.json | DETECTED |
| N23 | run-6zbnbkc8/RESULT.json | DETECTED |
| N24 | run-psypsqxa/RESULT.json | DETECTED |
| N25 | run-ihzpt823/RESULT.json | DETECTED |
| N3 | run-ka0a6rug/RESULT.json | DETECTED |
| N4 | run-twm7k1r4/RESULT.json | DETECTED |
| N5 | run-rg2g7o9b/RESULT.json | DETECTED |
| N6 | run-wf49lc7u/RESULT.json | DETECTED |
| N8 | run-603n9ygg/RESULT.json | DETECTED |
| N9 | run-6awdf_jd/RESULT.json | DETECTED |
| initial-ir12-C1 | run-wf10dkxq/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-C10 | run-d1fqc_wz/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-C11 | run-6smugke8/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-C12 | run-zayv2fyw/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-C13 | run-iaekhb6r/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-C2 | run-_oskli60/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-C3 | run-pfjjh8ks/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-C4 | run-93ksh4sm/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-C5 | run-rstl2zju/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-C6 | run-ep4otk13/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-C7 | run-aixo1gar/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-C8 | run-_hm2vdpp/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-C9 | run-5q_rblot/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-credential_commit_lost | run-_hh8dipc/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-credential_once | run-r368w367/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-down_refuses_live | run-dosz4kb0/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-expired_planned | run-u_cgnzfo/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-failed_save_exclusion | run-_lawgycf/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-instant_full_race | run-ov20r5x5/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-late_completion | run-tbgdbdcb/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-ledger_reservation_unique | run-bohn8xun/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-legacy_ai_slot | run-76svn8ha/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-lock_order | run-fkq50u89/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-manual_ai_row_refusal | run-awrabsxk/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-manual_claim_exclusion | run-uls_4ftg/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-manual_full | run-5lnb1vxo/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-manual_manual_race | run-s2vav5t8/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-manual_release_and_failure | run-nhw_ase1/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-manual_retry_day | run-33ii_3vj/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-manual_retry_full_day | run-5yekt2jv/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-manual_row_guard | run-2aorlodg/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-manual_stop_threads | run-s33ybyj3/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-partial_provider_save | run-34ztkn8p/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-quota_slots | run-wf1bzznl/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-reconnect | run-dlw9qnuk/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-save_isolation | run-x6tkw_2i/RESULT.json | GUARD_REJECTED (retried PASS) |
| initial-ir12-service_gate | run-qj8a6i3a/RESULT.json | GUARD_REJECTED (retried PASS) |
| g4-functional-H2 | run-n9_483o2/RESULT.json | PASS (237 assertions) |

## M2g independent verification (2026-12-23 JST)

Task postona-h3-m2g-independent-tests-20261223-01, Issue #330 instruction 7956632059.
Design v2.8 SHA256 `17402778a7f2b58edafe3372bd859d10bced4e8d64f37fc1abc41bcbbdca5e31`, §13.10.9 then §13.10.8.
Initial exploratory pin `b109be0df9342d772875f365a870ab4484623d5a`; final H4 REPORT 7976908854 fixed HEAD `83884eae740e335c0ef4ea7d0af2ca5d270c05f8`. All formal product tests use the latter. H4 verified source head c64a80ca has the same supabase tree as final.

**PASS:** W-IR12 45/45 positive and 15/15 detected mutants, W-G4 19/19, W-G4R 34/34, N17–N36 20/20 (N17–25 nine; N26–36 eleven). In total 98 positive / 35 detected negative runs. Additional pinned H4 functional W-G4 237 assertions and W-G4R 150 assertions, Deno 11/11 mock transport, recovery oracle 5/5, harness selftest 5/5 expected. All 146 disposable clusters stopped and data/socket removed; every formal positive has complete ACL before/after and zero-byte rollback diff.

### Coverage
- W-G4R manifest 72 steps uses actual refresh core 20260925140000, rollout authority 20260926032054, v2 refresh 20260925150000 and their pinned prerequisites. Original 63-step W-G4 stays intact; W-G4-M2g adds only last_refreshed_at default now to the existing stand-in. All worlds use synthetic Auth/Vault. No product edits.
- M2g separate ACL contracts for 01–07/01–08/01–09, including new gate/expiry, STOP answer and runner-only refresh functions, both owner-only RLS tables, no increase in controls_v2 SELECT. pg_read_all_data is pre-existing built-in, all product role memberships to it forbidden. New replacement helper owner-only; refresh token output is checked by boolean, never printed.
- Begin vs begin (same/different id), start, claim_due, post_now_begin and save in both orders. Begin-first gate blocks writes or skips; gate-first refresh waits and refuses live claims, or proceeds after save. Real G4 reconnect (begin/consume/complete) and disconnect RPC racing each of four gates in both orders. Reconnect/start and reconnect/save acquire existing lifecycle L1 before L9: observed blocking, committed writer before deadline, then rejected stale X credential or skipped X save while Threads may succeed. Initial tests incorrectly assumed immediate L9 exit for these two; both initially timed out at common_accounts. The revised test reflects the existing L1 order and asserts actual no stale issuance/save. No product or old assertion change.
- Commit vs reconnect, disconnect, publish flag update, AI STOP both orders. No stale overwrite; publish/STOP does not discard returned credential. Legacy real begin/commit vs new begin both orders; original legacy commit serializes and advances once. sweep vs late commit both orders. Actual deadlock counter unchanged (0→0 in every W-G4R case), including when errors could be absorbed.
- Real local G4 reconnect after active refresh then old commit, invalid_grant, unknown, 400 other, stale sweep; disconnect then invalid_grant. All six protect new state: idle, no error, credential booleans match replacement, generation stable, G4 allow/gate ready or remains unconnected. Same connection invalid_grant and changed platform ID retain failure state. N35 and N36 remove separate replacement guards to prove detection. N29 epoch-only change, N32 account error clear, N33 missing STOP row, N34 unexpected EXECUTE, N26–31 guards verified.
- Earlier exact-context N22 changes to use the new NULL-aware expiration condition in 08: versioned m2g/N22.json, original retained; N6/N11/N12 reuse prior M2f-specific contexts. N32 bound to the final v2.8 release guard; all 35 unique context matches and mutant SHA verified. N7 retired.
- Pinned H4 SQL functional supplementary scripts run under postgres setup with internal SET ROLE, 237/150 assertions. H4 transport test cached-only/no network permission. No real API or product changes. M3 real worker/node, full old Phase D, actual Vault/GoTrue/OAuth, rollout, service deletion/refresh-ledger cleanup, begin response loss and scheduling fairness remain the separately designed scope.

### All RESULT.json paths
Common prefix: `/Users/yuya/Developer/postona-pg17-runs/`. Preflight ACL initial failure concerned the existing PG built-in, not a product grant; the corrected audit passed. Initial attempts retained. Harness-selftest 2–5 expected FAIL; DETECTED is expected failing mutant.

| Case | RESULT.json | Status |
| --- | --- | --- |
| g4-begin_l1_timeout_threads | run-29odm8v8/RESULT.json | PASS |
| g4-begin_l1_timeout_x | run-y8xwyn6z/RESULT.json | PASS |
| g4-begin_l7_timeout_threads | run-5ec45jck/RESULT.json | PASS |
| g4-begin_l7_timeout_x | run-f16pj9uo/RESULT.json | PASS |
| g4-both_providers | run-6lxinx3a/RESULT.json | PASS |
| g4-disconnect_race | run-veem3cyw/RESULT.json | PASS |
| g4-expiry_refusals | run-usqziagx/RESULT.json | PASS |
| g4-manual_compat | run-9mwv3aau/RESULT.json | PASS |
| g4-owner_refusal | run-s0cf5y9l/RESULT.json | PASS |
| g4-publish_refusals | run-ad0rc0r1/RESULT.json | PASS |
| g4-reconnect_race | run-ufbv4zqy/RESULT.json | PASS |
| g4-refresh_race | run-71xu_hvm/RESULT.json | PASS |
| g4-source_lock_timeout | run-dxwvqywj/RESULT.json | PASS |
| g4-source_lock_timeout_threads | run-ibadm9jq/RESULT.json | PASS |
| g4-vault_exception | run-38f6nhnf/RESULT.json | PASS |
| g4-vault_name | run-qadbnjp2/RESULT.json | PASS |
| g4-vault_shape_and_token | run-2omfduak/RESULT.json | PASS |
| g4-vault_shared | run-aepv9x5f/RESULT.json | PASS |
| g4-verdict_refusals | run-y7nj_sgq/RESULT.json | PASS |
| g4r-begin_begin | run-hbd31fyu/RESULT.json | PASS |
| g4r-begin_claim | run-0lpg4w_t/RESULT.json | PASS |
| g4r-begin_instant | run-wlyiyr7n/RESULT.json | PASS |
| g4r-begin_save | run-cvs6bwul/RESULT.json | PASS |
| g4r-begin_start | run-4a7hhzqp/RESULT.json | PASS |
| g4r-commit_disconnect | run-9b75fn4r/RESULT.json | PASS |
| g4r-commit_publish | run-mx7rzxso/RESULT.json | PASS |
| g4r-commit_reconnect | run-vxb28kgl/RESULT.json | PASS |
| g4r-commit_stop | run-5pb8bmze/RESULT.json | PASS |
| g4r-disconnect_claim | run-020chd1g/RESULT.json | PASS |
| g4r-disconnect_instant | run-daypwfxg/RESULT.json | PASS |
| g4r-disconnect_release | run-p93s1mcf/RESULT.json | PASS |
| g4r-disconnect_save | run-dvav6kj5/RESULT.json | PASS |
| g4r-disconnect_start | run-i6zb8ozw/RESULT.json | PASS |
| g4r-epoch_only | run-87jql4nc/RESULT.json | PASS |
| g4r-expiry | run-vrbn_6kh/RESULT.json | PASS |
| g4r-legacy_begin | run-5d_n496s/RESULT.json | PASS |
| g4r-legacy_commit | run-twgi5w3k/RESULT.json | PASS |
| g4r-op_reuse | run-prdmhuoa/RESULT.json | PASS |
| g4r-reconnect_claim | run-x8wsit5i/RESULT.json | PASS |
| g4r-reconnect_commit | run-kn4gnzz1/RESULT.json | PASS |
| g4r-reconnect_instant | run-j35_b0ix/RESULT.json | PASS |
| g4r-reconnect_invalid_grant | run-ik13nbx3/RESULT.json | PASS |
| g4r-reconnect_not_rotated | run-itobo4ck/RESULT.json | PASS |
| g4r-reconnect_save | run-4ax27iqk/RESULT.json | PASS |
| g4r-reconnect_start | run-ob0gdvd9/RESULT.json | PASS |
| g4r-reconnect_sweep | run-wt9p3c7b/RESULT.json | PASS |
| g4r-reconnect_uncertain | run-98k5klf1/RESULT.json | PASS |
| g4r-release_error | run-vc7j0t6c/RESULT.json | PASS |
| g4r-same_identity_changed | run-dp48g171/RESULT.json | PASS |
| g4r-same_invalid_grant | run-ytu3mouz/RESULT.json | PASS |
| g4r-stop_candidates | run-n45nldtg/RESULT.json | PASS |
| g4r-stop_missing | run-mw29zez6/RESULT.json | PASS |
| g4r-sweep_commit | run-axk51gc6/RESULT.json | PASS |
| ir12-C1 | run-a4jev56o/RESULT.json | PASS |
| ir12-C10 | run-u_n5vcee/RESULT.json | PASS |
| ir12-C11 | run-ufvfzjlz/RESULT.json | PASS |
| ir12-C12 | run-tcfqx8k1/RESULT.json | PASS |
| ir12-C13 | run-a1x4fypz/RESULT.json | PASS |
| ir12-C2 | run-66l5w9mg/RESULT.json | PASS |
| ir12-C3 | run-rwb38i8k/RESULT.json | PASS |
| ir12-C4 | run-8swz8dkx/RESULT.json | PASS |
| ir12-C5 | run-vmkobf17/RESULT.json | PASS |
| ir12-C6 | run-302_8wzj/RESULT.json | PASS |
| ir12-C7 | run-hcl8qdp7/RESULT.json | PASS |
| ir12-C8 | run-rki2exce/RESULT.json | PASS |
| ir12-C9 | run-h3f6uhy1/RESULT.json | PASS |
| ir12-credential_commit_lost | run-aq9ujyfw/RESULT.json | PASS |
| ir12-credential_once | run-7kpfw43d/RESULT.json | PASS |
| ir12-down_refuses_live | run-1wktdrj3/RESULT.json | PASS |
| ir12-expired_planned | run-35_pm4kr/RESULT.json | PASS |
| ir12-failed_save_exclusion | run-pffzbno_/RESULT.json | PASS |
| ir12-functional | run-k2046tfl/RESULT.json | PASS |
| ir12-instant_full_race | run-ddb_3efr/RESULT.json | PASS |
| ir12-late_completion | run-fgwam4m2/RESULT.json | PASS |
| ir12-ledger_reservation_unique | run-q8pfxnta/RESULT.json | PASS |
| ir12-legacy_ai_slot | run-mio4ah29/RESULT.json | PASS |
| ir12-lock_order | run-94zmn_xx/RESULT.json | PASS |
| ir12-manual_ai_row_refusal | run-k86cgd1t/RESULT.json | PASS |
| ir12-manual_claim_exclusion | run-cxw55mz4/RESULT.json | PASS |
| ir12-manual_full | run-5_gryu_9/RESULT.json | PASS |
| ir12-manual_manual_race | run-p2f9311c/RESULT.json | PASS |
| ir12-manual_release_and_failure | run-goqt1px3/RESULT.json | PASS |
| ir12-manual_retry_day | run-jhp_zbgg/RESULT.json | PASS |
| ir12-manual_retry_full_day | run-wc3ckw50/RESULT.json | PASS |
| ir12-manual_row_guard | run-jq4mheez/RESULT.json | PASS |
| ir12-manual_stop_threads | run-3x4cmc68/RESULT.json | PASS |
| ir12-partial_provider_save | run-2w2y495p/RESULT.json | PASS |
| ir12-quota_slots | run-ojrx5_es/RESULT.json | PASS |
| ir12-reconnect | run-uujat7ji/RESULT.json | PASS |
| ir12-save_isolation | run-h21odhaw/RESULT.json | PASS |
| ir12-service_gate | run-om9pt3h1/RESULT.json | PASS |
| ir12-threads-behavior | run-n3ogv4br/RESULT.json | PASS |
| ir12-threads-cancel | run-vz7ftm7p/RESULT.json | PASS |
| ir12-threads-live-rows | run-j5ytt9h5/RESULT.json | PASS |
| ir12-x-behavior | run-fn72d9dc/RESULT.json | PASS |
| ir12-x-cancel | run-b3riom9c/RESULT.json | PASS |
| ir12-x-live-rows | run-bpbkv8jk/RESULT.json | PASS |
| ir12-x-read | run-7uakp9rn/RESULT.json | PASS |
| N1 | run-4barxxn_/RESULT.json | DETECTED |
| N10 | run-mx97zs90/RESULT.json | DETECTED |
| N11 | run-sn3bc1sj/RESULT.json | DETECTED |
| N12 | run-o83ub49r/RESULT.json | DETECTED |
| N13 | run-5nepzzi8/RESULT.json | DETECTED |
| N14 | run-zbfh5xc0/RESULT.json | DETECTED |
| N15 | run-tj9k76w8/RESULT.json | DETECTED |
| N16 | run-tnsaddu1/RESULT.json | DETECTED |
| N17 | run-pzlt4xik/RESULT.json | DETECTED |
| N18 | run-ql30yikx/RESULT.json | DETECTED |
| N19 | run-fswm8y1p/RESULT.json | DETECTED |
| N2 | run-nfga95kf/RESULT.json | DETECTED |
| N20 | run-icizh88s/RESULT.json | DETECTED |
| N21 | run-bd1t56_4/RESULT.json | DETECTED |
| N22 | run-dhhqm93g/RESULT.json | DETECTED |
| N23 | run-z0cwteet/RESULT.json | DETECTED |
| N24 | run-ac4s4833/RESULT.json | DETECTED |
| N25 | run-0doak9nd/RESULT.json | DETECTED |
| N26 | run-e8il1_eb/RESULT.json | DETECTED |
| N27 | run-0lgbetzq/RESULT.json | DETECTED |
| N28 | run-8jpac3_t/RESULT.json | DETECTED |
| N29 | run-saky_4el/RESULT.json | DETECTED |
| N3 | run-2axie6ob/RESULT.json | DETECTED |
| N30 | run-ethzbre5/RESULT.json | DETECTED |
| N31 | run-h4i50adc/RESULT.json | DETECTED |
| N32 | run-8_9y6_e8/RESULT.json | DETECTED |
| N33 | run-edx1e0uv/RESULT.json | DETECTED |
| N34 | run-v6cc0k1c/RESULT.json | DETECTED |
| N35 | run-98e5tcpi/RESULT.json | DETECTED |
| N36 | run-tloa6rb2/RESULT.json | DETECTED |
| N4 | run-k_n4401d/RESULT.json | DETECTED |
| N5 | run-jj512qqp/RESULT.json | DETECTED |
| N6 | run-irsz540f/RESULT.json | DETECTED |
| N8 | run-snk83e1j/RESULT.json | DETECTED |
| N9 | run-zwzx7ng9/RESULT.json | DETECTED |
| initial-g4r-disconnect_start | run-hmpvrymd/RESULT.json | PASS |
| initial-g4r-reconnect_save | run-qojz1sdb/RESULT.json | FAIL |
| initial-g4r-reconnect_start | run-dlrkgpdw/RESULT.json | FAIL |
| g4-H4-functional | run-dbr5wxk8/RESULT.json | PASS (237 assertions) |
| g4r-H4-functional | run-2zk14r5m/RESULT.json | PASS (150 assertions) |
| world-only | run-erhmp2s6/RESULT.json | PASS |
| preflight-acl | run-qnozattv/RESULT.json | FAIL |
| preflight-begin | run-iu04a3i3/RESULT.json | PASS |
| harness-selftest-1 | run-m853rr58/RESULT.json | PASS |
| harness-selftest-2 | run-hhg99ftb/RESULT.json | FAIL |
| harness-selftest-3 | run-819bp9py/RESULT.json | FAIL |
| harness-selftest-4 | run-az9bk3ek/RESULT.json | FAIL |
| harness-selftest-5 | run-j3s0h9s6/RESULT.json | FAIL |
