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

N4 targets the client recovery branch in §7, and C8 also tests the explicit server retry refusing an in-progress transaction. `python3 test_recovery.py` demonstrates the test-side oracle rejects the bad client decision; the v2.3.1 pinned SQL mutation is recorded separately below.

## v2.3.1 pinned negative cases

N1–N6/N8–N12 JSON specs now bind exact unique context in the H2 fixed commit 3cfb98a4f667ad11f483bca191bfb51be8dad785. N12 changes both issuance guards in one file; N3 exercises direct duplicate reservation ledger insertion with a distinct run ID. N2 checks L5/L7 inversion directly by the physical wait and NOWAIT probe, rather than relying on a probabilistic deadlock. N4 adds the approved explicit retry RPC test: removal of aborted-xid proof enters I1 while the original save is open, and the bounded lock-timeout becomes an explicit failed RETRY_NOT_ABORTED assertion. The client recovery oracle mutation test is separate.

## M2e v2.4 (§13.8)

N13–N16 are design-bound in manifest.json and require `--m2e` (M2e ACL overlay). After H2 reports a committed completion HEAD, inspect that fixed SQL and make exact-context specs for the approved single semantic mutation. The original candidate must stay unchanged; the harness stages the mutated SQL only under an owned run. Do not blindly reuse core specs if v2.4 alters their context: check each unique byte fragment against the pinned completed source. Each positive must PASS, and only the designated contract assertion on the mutant counts as detection.

- N13: C12 (manual precheck vs AI start), expected one winner and five slots.
- N14: manual_retry_day, correct date/slot migration with the same reservation ID.
- N15: manual_ai_row_refusal, LEASE_LOST and unchanged reservation/ledger/quota; a trigger rejection is still not the specified verdict.
- N16: manual_full, new request refusal and unchanged reservations/batches/audit, while replay remains valid.

## M2f
Use `run.py --m2f ir12` for existing mutations on 01–07; bind N6, N11, N12
to `m2f-ir12/N*.json` (the previous spec files remain for v2.4).
Use `--m2f g4` with W-G4 and 01–08 for N17–N24. Each spec removes a
design guard; the runner requires a passing positive control and
a matching behavioral/ACL witness. N19 checks the exact table permission
denial introduced by the direct SELECT fault.

## M2g
Use `--m2g ir12` for 01–07, `--m2g g4` for 01–08, and
`--m2g g4r` for 01–09 with the corresponding manifest/ACL.
N22 in `m2g/N22.json` is the new expiry guard context; use the prior
`m2f-ir12` N6/N11/N12 contexts. N26–N36 require W-G4R. N35/N36
target the v2.8 replacement checks. See MATRIX for independent positives
and exact witnesses.
