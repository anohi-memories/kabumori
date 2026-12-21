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
