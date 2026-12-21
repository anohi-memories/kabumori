# M2-tests independent verification matrix

Design: `06-M2-db-contract-v2-detailed-design.md` v2.1, §13 supersedes earlier sections. Design SHA256 `5296de8952f469afeafa9ad5ae8fdb02d4e7abe0fd1ba8147a6bcf6b2902e737`.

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
| C10 | §10.2 §4.1 §13.1 | 91 unordered pairs across all 13 rows, physical connections, concurrent launch, no deadlock/timeout |
| C11 | §10.2 | Stop X, Threads starts and sends once, X zero |
| C12 | §13.4 | Four same-day claims, manual vs AI race, one ok, one PLAN_X_DAILY_LIMIT, active quota five (M2e pending) |
| C13 | §13.4 | Unknown outcome retains fifth slot, sixth refused |
| reconnect | §5.6 | Changed credential generation rejects credential, zero sends |

## ACL expectations

| Design | Independent expectation |
| --- | --- |
| §2 §13.1 | Four NOLOGIN NOINHERIT owners, exact ownership; runtime membership must not reach owners |
| §5 | Fourteen named routine contracts, owner/EXECUTE matrix, SECURITY DEFINER with empty search_path and 3s lock_timeout |
| §10.3 | No PUBLIC or runtime table read/write, no extra function EXECUTE, no grant options |
| §13.1 | I1 only g5/g3/stop among v2 owners; authenticated/PUBLIC and g4 excluded |
| §13.2 | G3 owns quota and internal quota function |

Four named personal RPC argument lists are unspecified. Internal helpers and their cross-owner grants require an independently approved inventory. Existing reservation-column ACL, schema/sequence ACL, RLS and full prerequisite-role regression require additional comparison. The v2-scoped audit is not the full global M3 matrix.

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

The fifth legacy-fixture stage (audit) was deliberately run with the old M3 expectations to distinguish the prior initialization failure from catalog divergence. This is not an approval of production ACLs. The prerequisite chain beyond the first fixture remains unverified.

H2's latest observed HEAD `d701f3f9419669a413a21fef7d8fca13cfca2a4c` records prerequisite incompatibility in OPEN-QUESTIONS.md and contains no core 01–06 SQL. The new `roles-only-bootstrap.sql`, `--prereq-file` (or directory), `--prereq-role`, pre-v2 baseline and explicit scoped audit are the handoff for that blocker. Recovery oracle unit tests 5/5 PASS. Syntax/JSON parse PASS. M2 integration acceptance remains pending.
