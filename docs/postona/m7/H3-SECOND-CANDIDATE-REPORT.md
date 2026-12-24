# H3 second candidate and policy results

B passed on fixed product `784f6f72b67ac2951a6980cb02093e11edfa8384` in
an independent checkout. The 01–15 and G3 rollback comparisons contained
zero bytes of differences. The ACL oracle covered all 91 functions and 13
relations after 15, before/after cases, plus the previous ACL before and
after 15. The shared ledger ACL did not change. The actual generation,
ledger and synthetic publication path, M3b/M4b 3+3, maintenance 7+real DB,
URL46, M6 71 and its supplemental 8 were verified. Common AI isolation
23/23, common AI165, Autopilot370, Threads294 and X76 all passed.

A passed on fixed H4 `cb0529f0d65dcdcc6bd8f415aad3eb91ca6daf76` with the
actual runtime, generation worker, DB and ledger adapters, and generator.
Injected only the connection and transport boundary plus the documented
synthetic generator seam. Twelve rejected configurations returned 503 with
zero connector, connection, claim, send and save calls. The other 28
each saved exactly one result. Four dedicated retry cases sent two
synthetic requests (429 then success); the other 24 sent one.

C contains 62 independent expected ledger cases. Candidate binding and
execution are NOT_RUN pending the follow-up instruction.

## Minimal failure/deviation notes

- First maintenance invocation used the wrong case name. It ran no
  maintenance case. The correct `maintenance_entry` passed.
- `reconnect_soon_beyond_seven` timed out in the first eligibility run
  during the real X credential generation SELECT. Unchanged replay gave
  eligible 28/28 and the final independent observation check had no gaps.
- The first Threads command omitted the existing import config. Explicit
  config resolved the type-only dependency. The first npm invocation
  incorrectly shared one config path. Separate empty configs made the
  cache-only install succeed.
- The initial app exclude syntax was ineffective. All 1124 callbacks
  passed in a clean isolated copy. No real .env files were present; the
  native rig test used its generated dummy .env.local only. Network and
  listeners were blocked. Rerun explicitly excluded three callbacks:
  operator script config/error redaction and both T49 native rig build
  cases. Node reported 1122 passes including one empty test file wrapper
  (1121 callbacks). QA39, tsc and lint all passed.
- 22 PG worlds: 21 outer PASS, 1 wrong-selector FAIL, all cleaned up and
  Unix only. The outer PASS with a missing eligibility observation
  counts only after the successful repeat and final 71-case verifier.

The companion results index lists raw artifacts and SHA256. Runtime inputs
and outputs are held in the assigned H3 evidence directory. No product
files, pinned candidate branches or production systems were changed.
