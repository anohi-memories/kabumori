# M2 negative controls

`manifest.json` pins the intended fault and failing independent test. H2's exact SQL did not exist when this draft was written. Bind each SQL case to a single unique source replacement only after inspecting the actual core HEAD. Keep originals unchanged.

```json
{
  "file": "exact-up-file.sql",
  "before": "unique exact original SQL fragment",
  "after": "one deliberately broken replacement",
  "expected_error": "independent assertion witness"
}
```

`run.py N1 --up ... --down ... --prereq-dir ... --bootstrap-sql ... --prereq-role ... --fixture ... --spec ...` runs the positive control first, then a separate disposable cluster with the single mutated copy. It requires a contract-level failure in the specified case or audit, with the specified witness. A syntax/fixture/apply failure or unrelated case does not count as detection. N2 may require a specifically orchestrated interleaving to expose the inverted lock order. N3 and N7 may be masked by independent serialization/uniqueness and must be reported as surviving mutants if so.

N4 targets the client recovery branch in §7. The product SQL's absence of a visible row cannot decide whether a client sends another request. `python3 test_recovery.py` demonstrates that the test-side oracle rejects the prescribed bad decision. It does not establish an actual product mutation or app recovery integration.
