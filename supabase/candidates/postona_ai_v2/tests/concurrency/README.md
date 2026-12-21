# M2 independent parallel test candidate — v2.3

Design §13.6 supersedes earlier sections. `fixture.py` binds the actual IR12 owner, independent LOGINs, pre-existing enrollment and reservation APIs, and the real credential generation hashes. Product v2 RPCs are not replaced. `run.py` uses the exact v2.3 personal RPC signatures and retry RPC, minute-aligned slots, a synthetic plan inserted by the setup superuser, and actual G5 consent/setting RPCs. Synthetic sends count only accepted credential responses. Each scenario uses fresh user/session/reservation identities; no previous user or other workspace is reset.

```bash
tools/postona-pg17/run.sh "$core_up" --down "$core_down" \
  --world-manifest supabase/candidates/postona_ai_v2/world/W-IR12.tsv \
  --expect supabase/candidates/postona_ai_v2/tests/expected-acl.json \
  --catalog-audit supabase/candidates/postona_ai_v2/tests/concurrency/acl.py \
  --concurrency supabase/candidates/postona_ai_v2/tests/concurrency/run.py --cleanup
```

Use `--concurrency-arg=--cases --concurrency-arg=C1` for individual cases. M2e is opt-in with `--concurrency-arg=--m2e` and the separate `expected-acl-m2e.json` overlay. Run C12 alone (`--concurrency-arg=--cases --concurrency-arg=C12`) in a fresh M2e world, because `claim_due` scans all users. It exercises the real `claim_due` via the worker group. C12 is explicitly NOT_RUN until M2e. N7 is retired by §13.6.8; N10 tests the replacement constraint. Its outcome and exact manual reservation status must agree. The pending upper-limit failure disposition is subject to the design authority's approval.

Pre-core evidence: `world_fixture_selftest.py` checks fake enrollment/identity, an actual G3 list entry, X/Threads verified predicates and 64-digit generation, reconnect generation change, and the G5 owned deletion completion precondition. IR12 does not contain G4's full provider cleanup. C10 now includes all 91 pairs, using the actual service_role begin_service_deletion for the 13 deletion pairs. Actual deletion completion remains NOT_RUN. No actual revocation or provider cleanup is modeled as successful. A future disposable/full-world test must supply approved cleanup and use the actual finish entry.

C6–C8 test the observed DB transaction status and client recovery oracle, with a real `generate_save_retry_v2` rejection in C8. Actual application recovery must also be tested. C10's schedules are bounded and no-deadlock results cannot prove all possible interleavings. No product-case PASS is asserted until H2 runs. The 24 approved v2 routines and external direct EXECUTE additions are checked against §13.5.9/§13.6.4. Unexpected helper routines or errors make contract_complete false. Full prerequisite deltas remain a separate review.

## v2.3 additional cases

The real M2 credential source must refuse with CREDENTIAL_SOURCE_NOT_READY and NULL token. The runner temporarily replaces only that routine using credential_source_double.sql (TEST DOUBLE ONLY), checks owner/ACL preservation, and restores the exact catalog definition and ACL in finally. No real credentials. The source double is test-only and not included in the candidate SQL.

Use a separate harness invocation per case for independent evidence, especially C10, quota_slots, manual_claim_exclusion and C12. Extra case names: legacy_ai_slot, manual_claim_exclusion, service_gate, quota_slots, credential_once, partial_provider_save, manual_row_guard, late_completion, expired_planned, save_isolation, credential_commit_lost. reconnect now holds the L9 update in one physical connection and observes the blocked credential read before committing. Fixture-only updates of v2 rows use SET ROLE postona_ai_g3_owner. The legacy X001 AI opt-in table is missing from W-IR12; its original minimal fixture schema is temporarily installed for the legacy slot test and then dropped. No changes to W-IR12 manifest.

The current product suite is NOT_RUN until H2 supplies a complete 01–06 and contract_complete=true. The W-IR12 selftest independently checks legacy slot creation, owner-change and deletion fixtures, rejects an incomplete catalog, and exercises the source double replacement/restoration using an entirely synthetic routine, rolled back afterward.
