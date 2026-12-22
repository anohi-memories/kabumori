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
