# M2 independent parallel test candidate — v2.2

Design §13.5 supersedes v2.1. `fixture.py` binds the actual IR12 owner, independent LOGINs, pre-existing enrollment and reservation APIs, and the real credential generation hashes. Product v2 RPCs are not replaced. `run.py` uses the exact v2.2 personal RPC signatures and retry RPC, minute-aligned slots, a synthetic plan inserted by the setup superuser, and actual G5 consent/setting RPCs. Synthetic sends count only accepted credential responses. Each scenario uses fresh user/session/reservation identities; no previous user or other workspace is reset.

```bash
tools/postona-pg17/run.sh "$core_up" --down "$core_down" \
  --world-manifest supabase/candidates/postona_ai_v2/world/W-IR12.tsv \
  --expect supabase/candidates/postona_ai_v2/tests/expected-acl.json \
  --catalog-audit supabase/candidates/postona_ai_v2/tests/concurrency/acl.py \
  --concurrency supabase/candidates/postona_ai_v2/tests/concurrency/run.py --cleanup
```

Use `--concurrency-arg=--cases --concurrency-arg=C1` for individual cases. M2e is opt-in with `--concurrency-arg=--m2e` and the separate `expected-acl-m2e.json` overlay. Run C12 alone (`--concurrency-arg=--cases --concurrency-arg=C12`) in a fresh M2e world, because `claim_due` scans all users. It exercises the real `claim_due` via the worker group. C12 is explicitly NOT_RUN until M2e; N7 likewise. Its outcome and exact manual reservation status must agree. The pending upper-limit failure disposition is subject to the design authority's approval.

Pre-core evidence: `world_fixture_selftest.py` checks fake enrollment/identity, an actual G3 list entry, X/Threads verified predicates and 64-digit generation, reconnect generation change, and the G5 owned deletion completion precondition. IR12 does not contain G4's full provider cleanup. C10's 13 pairs involving deletion remain NOT_RUN; the other 78 pairs have a test candidate. No actual revocation or provider cleanup is modeled as successful. A future disposable/full-world test must supply approved cleanup and use the actual finish entry.

C6–C8 test the observed DB transaction status and client recovery oracle, with a real `generate_save_retry_v2` rejection in C8. Actual application recovery must also be tested. C10's schedules are bounded and no-deadlock results cannot prove all possible interleavings. No product-case PASS is asserted until H2 runs. Additional internal helper/ACL design review and full prerequisite deltas remain required; inspect `contract_complete` and `unresolved` in the audit output.
