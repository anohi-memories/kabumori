# H3 independent ledger recovery and budget tests (design 60 §4)

The 62 cases in `supabase/candidates/postona_ai_v2/tests/m3/m7_ledger_contract.py`
come from design 60 v1.0
`903a39cdd6d3c8fe0a634bbbd6703e211b028f1c62c9f68258ac03eda0f9d5c5`.
The H2 implementation was not inspected. The new SQL, runtime and product
tests have not been run. Do not bind the new SQL until the follow-up task
pins the H2 candidate.

## Binding and recording

- Use a new disposable PG17 world on its Unix socket with the approved
  common ledger and 01–15 prerequisites. Snapshot catalog, owner/grants,
  function definition and ledger rows before 16. Exercise the genuine
  apply and down guards under the world owner and operational calls with
  the actual daily role. Use synthetic funds, identities and transports.
- For both positive and negative policy cases, snapshot policy and bucket
  state, and observe the genuine reserve and mark-sent calls. Only the
  provider port is mocked. If SQL constraints disallow a malformed policy
  fixture, capture the constraint and the corresponding exact-row-absent
  behavior separately. An insertion error is never a successful runtime
  rejection observation. Avoid mutating the candidate schema to force a
  policy shape.
- Capture the durable reservation, bucket totals, usage event, and claim
  state before, between, and after each recovery and settling call. Read
  both used and reserved counters when proving manual/autopilot isolation.
  Preserve historical accepted call identity when the claim is missing.
  For the 15-minute boundary, use the function's time basis if it can be
  fixed by an existing seam. Otherwise bracket the boundary, record the
  effective age and report exact equality as unobserved.
- Select two actual backend PIDs and a third read-only observer when
  required. Witness live transaction overlap and blocking/skip using
  session state before releasing the held lock. Run both orders with
  overlapping buckets. Reconcile after commit and retry any deferred
  operation within the disposable test. Record deadlocks, skipped
  reservations, endpoints, and duplicate provider/usage counts.
- Check role/table effective privileges and role membership, then attempt
  the same call under each restricted role. Do not use the owner as a
  proxy for the runner. Check rollback snapshots to byte equality.
- Preserve the established 14 assertions. Adjust only the fixture
  feature/role and the two required synthetic budget rows. Count source
  tests and demonstrate that assertions were retained.

The manifest emits the action/expectation pairs with `--manifest`.
The verifier consumes a case-keyed JSON object with the observed fields
using `--observations PATH`. It rejects missing cases, unexpected cases,
missing fields and value/type mismatches. Extra raw fields may accompany
the asserted observations. Store original DB and provider-port evidence
outside the checkout. The default emits `NOT_RUN`.

## Status

Preparation complete. Expected cases documented and syntax checked. H2
binding, runtime observation and migration applicability are pending.
