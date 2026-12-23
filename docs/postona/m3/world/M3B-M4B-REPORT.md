# H3 M3b / M4b formal independent verification (2026-12-23 JST)

Task `postona-h3-m3b-m4b-formal-20261223-05`, Issue #330 comment 7983552297. NO_GO. Design 31 v1.0 overrides 29, 26 and 26a. All four specified design digests matched before execution.

## Inputs and reproduction

Merge order in independent local clone:

- ebeb1f469438862119f10f6446c75d8f460880d9
- fd103e172a67995512bf19e6896327b3ba6457da
- fe8e922e21f09dadbb5c02237c3a722b3c2d4242
- 1fff5b6f725bac9047973b7af0ff5d73fe986615
- 9d91ee33bb8a74d95c44d83d8836f9c25f13bdb3

Merged commit f8a57f2bf7e1434ef2745097c02234cde85318e3, tree 7dca9ceac5c4ffca78ef9d71d905141520ee1adf. Only H3 test-side files changed. H4 reader tests were not used as an oracle. Install genuine pinned G3 rollout, X entitlement, G4 reader, and 01–12 using `m3_runner.py --product /tmp/own-copy/supabase/candidates <case>`. Use each generation case in its own DB. For ACL run `--audit --expect <H3 checkout>/supabase/candidates/postona_ai_v2/tests/expected-acl-m3b-m4b.json`. For exact negative mutation use `mutate.py` and its manifest with a separate copy. Never create more than four clusters, or start in JST 23:50–00:09.

`lane_probe.ts` is staged at the root of the temporary product clone and run with `deno run --cached-only --no-config --no-lock --node-modules-dir=none --no-prompt <path>` with no permissions. `reader_api` stages `api_probe.ts` as a separate root file and uses actual SQL 12 and real API/db adapters, fixture Auth verifier, cached modules, synthetic identities, socket-only network/read/write permission. The socket driver requires directory stat and write access to the exact socket. No TCP, .env, actual Auth or network.

## Results

- M3b 18 distinct DB cases pass as design or known-issue observations: 15 prepared + 3 additional. Includes claim response replay, uniqueness, ten-minute lease/sweep, same-body replay, different body conflict, independent consent/STOP skip, refresh BUSY, all skips, fairness, actual generation claims erase, Threads identity/STOP fence, lost start/credential/complete. Five-minute cutoff measured +0.894447 seconds before and -0.500719 after; early no claim, late X skip and Threads claim. Actual L1 lock timeout BUSY, zero writes and successful retry. During save, actual Threads account row lock/revalidation with authorized synthetic account writer yields BUSY/claimed and zero runs for both p_final=false and true; design 31 §2.1 known issue reproduced, no synthetic event result injected.
- Readers 7 cases (overview states/owner/posts/limits/reservation state mappings/read-only/API) pass. All seven priority states, full keys, stop flags, xToday, exact hash ref, all reservation states and skip, hidden generation/manual posts, no duplicate after stale claim item, exact range/100/newest and narrow-range no missing, reciprocal other-brand denial and anonymous execute denied, read-only transaction with conflicting row locks and invariant snapshot. Design 31 §2.2 unknown failure remains SEND_REFUSED. Reader API seven operations with real DB, actual persisted 2 posts, other-brand reads known 503, other-owner pause 403, missing/expired/anonymous JWT rejected, old consent version 409 without DB call.
- 10 TypeScript cases pass against actual product lanes with injected fake dependencies: start/credential/complete response loss, STOP after draft, save lost, identical BUSY retry with 2s delay, physical 5s connect cutoff and late release, ignored abort generation with independent tick lanes, ignored abort before/after Threads publication. Initial test wrongly expected total generation within 8s; the design gives 45s for the lane. Corrected read of design and used wall-bound oracle (without relaxing zero-send/independent lane conditions). Deno check passes. Real TS refresh transport/actual edge HTTP not exercised here; mock lane tests bind product code, database behavior covered separately.
- Five requested negative variants plus N41 publish fence all detected by exact assertion. Initial N48 failed at expected witness and left a synthetic refresh lease; added finally to release actual lease, reran positive and negative. Final N48 both schema rollback diffs zero.
- ACL strict check is **not fully passing**. Inherited 06 §5 declares lock_timeout=3s; `due_runs_v2(int)` has STABLE SECURITY DEFINER and empty search_path but no function-local lock_timeout. One exact mismatch, no missing/grant mismatch. No product edit. A separate diagnostic expectation relaxed only that one config to isolate access checks: all ACL before/after PASS, no public/runtime table grants, direct function grants or owner reachability issues; both rollback diffs zero. The checked-in contract retains strict requirement. Recommend H2 confirm intended read-only exception or add function-local 3s in next approved revision. This is a consistency finding separate from three known 31 findings, not a demonstrated cross-user access problem.
- 45 RESULT.json runs: 30 PASS (including repeat runs), 7 mutation detections (6 distinct), 7 initial fixture/driver retries, 1 strict config mismatch. 43 runs completed both baseline comparisons with zero differences. Two intentionally stopped prior to comparison (strict ACL, initial N48); both destroyed. Every run's exact result and cleanup in M3B-M4B-RUNS.json. AST/JSON, TypeScript check and git diff --check pass.

Known fixture corrections: claim JSON object binding, direct duplicate slot fixture (avoids ON CONFLICT requiring unique constraint before mutation witness), real Threads identity JSON, revoke_reason alongside revoked_at, check anon ACL under catalog observer, Threads L9 lock instead of X's initial non-waiting gate, authorized world-owned account fixture writer, Deno socket-specific permissions, and N48 lease finally. Corrections do not alter expected design behavior.

## Remaining / limits

Strict config mismatch, three predeclared 31 defects, no real Auth/Vault/Storage/SNS/OAuth/AI/API/HTTP/TCP/Cron. Product SQL, main, PR, push, other worktrees, production and Issue body untouched. Previous accepted M3a/M3c 118 results are referenced, not replayed wholesale in this task. Future M5/network work excluded. All 45 owned PG17 clusters stopped and removed; verified no data/socket paths remain.
