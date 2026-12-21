# M2 negative controls

`manifest.json` pins the intended fault and failing independent test. Once the exact H2 SQL exists, bind each SQL case to one unique source replacement in a separate owned run. Example spec:

```json
{
  "file": "exact-up-file.sql",
  "before": "unique exact original SQL fragment",
  "after": "one deliberately broken replacement",
  "expected_error": "independent assertion witness"
}
```

`run.py N1 --up ... --down ... --world-manifest ... --spec ...` runs a positive control on W-IR12, then a separate disposable cluster with one mutated copy. An unrelated failure, missing fixture, or SQL compilation failure does not count as detection. N7 is retired (NOT_RUN); §13.6.2 replaces it with N10, which exercises the direct quota helper without L2. C12 waits for M2e. N8–N12 bind the specified precise source mutations after H2 finishes. N2 may require a specifically orchestrated interleaving. N3 and N7 might be masked by a different guard and must be reported accurately. The C10 positive control must cover all 91 begin-deletion-inclusive pairs. N8 can be detected by the surviving row guard rejecting the wrongly selected v2 row; the concrete witness must show that the manual claim did not cleanly exclude it.

N4 targets the client recovery branch in §7, and C8 also tests the explicit server retry refusing an in-progress transaction. `python3 test_recovery.py` demonstrates the test-side oracle rejects the bad client decision; actual product mutation remains pending.
