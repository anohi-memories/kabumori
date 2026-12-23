# POSTONA AI DB v2 candidate — NON-APPLY

Local H2 M2-core, M2e and M2f source candidates for design v2.6 §13.9. M2e adds the shared X daily cap. M2f fixes the private ACL, Threads readiness and RLS compatibility and adds a guarded credential source candidate in 08. No shared or production use is authorized.

Use the committed H3 worktree with either world:

```sh
./run-harness.sh /Users/yuya/Developer/postona-m2-tests W-IR12
./run-harness.sh /Users/yuya/Developer/postona-m2-tests W-G4
```

W-IR12 applies 01–07 and runs the existing six functional suites. W-G4 applies 01–08 with the existing G4/G3 verdicts, synthetic credentials and dedicated functional tests. Both run in a new PG17 cluster, Unix socket only, with ACL audit and exact up/down schema/role/database comparison. See `docs/postona/m2f/IMPLEMENTATION.md` and `docs/postona/m2f/TEST-RESULTS.json`.

The v2.6 W-G4 suite additionally exercises real isolated L9 and L7 lock contention for both providers. See `docs/postona/m2f/L9-TIMEOUT-FIX.md` and `L9-TEST-RESULTS.json`.

Independent H3 concurrency and mutation tests are a separate review stage.
