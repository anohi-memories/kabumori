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

`run.py N1 --up ... --down ... --world-manifest ... --spec ...` runs a positive control on W-IR12, then a separate disposable cluster with one mutated copy. An unrelated failure, missing fixture, or SQL compilation failure does not count as detection. N7 is NOT_RUN until M2e (`--m2e`). N2 may require a specifically orchestrated interleaving. N3 and N7 might be masked by a different guard and must be reported accurately. A partial C10 is not a full positive control.

N4 targets the client recovery branch in §7, and C8 also tests the explicit server retry refusing an in-progress transaction. `python3 test_recovery.py` demonstrates the test-side oracle rejects the bad client decision; actual product mutation remains pending.
