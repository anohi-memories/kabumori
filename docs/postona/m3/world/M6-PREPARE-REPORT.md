# H3 M6 preparation, 2026-12-23 JST

Task postona-h3-m6-prepare-20261223-09, Issue #330 comment 7988429808.
Production NO_GO. Independent local tests only.

## Inputs
- H3 relative-path commit 3b0fe4ecabe609612ca1f8ee0a0bbc8bbd2a5666
  reported in comment 7988688504.
- Fixed H1 547a3f9c3314843d30ec9120666aea0e9b99e4ad,
  H2 82a3f7f237920aa9fe6e23afcaba88f9c80e382e,
  H4 c48e3f80ce3d2e867e429ab3acbc53a4853621f7,
  H5 ddd890ba8f24bd433f518d88e07fe181516b9c4b.
- Maintenance H2 24a20928e64f639c5426e293ed5d0beb8e0a3157;
  URL H4 18307e24774432c20c6ae25a3fad4f0f976b6174.
- Private merge cacdbe404d1a72c616303ed89c845ce4f7d9814d,
  tree 991c123f55c13bd592d0d7f6571921f0edd74e8f, conflicts zero.
  Only H3 tests added to scratch afterwards.
- Design 42 SHA256 0e7401b601b95ceaf1a6d81b9c3f976d5e7b5f7298795211fac8320456322156;
  47 SHA256 5c599853b7dbcec8011736366cf8577b7693a3170943fea1272bf2e4a7961089.
  Both verified, 47 §1 supersedes 42 §2.4.

## Executed results
- Maintenance using real handler, DB adapter and Unix-only PG17.
  The first invocation removed 205 expired evidence rows in three batches,
  swept a stale generation and stale send (processed=207, errors=0).
  The expired row explicitly locked in a second session survived, and
  the unexpired row survived. The next invocation after COMMIT removed
  exactly the locked row (1,0); a third removed nothing (0,0).
  Live generation claim and live Threads reservation/daily start were
  identical, expired X send became uncertain and the start unknown.
  Worker/daily sweep ACLs and no runtime table access verified.
  Trace included only the three maintenance RPCs, no shared ledger recovery.
- Direct handler with no network or DB permissions: seven test groups
  passed. Disabled shipped entry, authentication, method, missing
  settings/dependencies and no DB factory before gates. Each of purge,
  generation and send failures reported an error and remaining operations
  executed; normal counts, invalid count and maximum 20 batches tested.
  Response has exactly processed/errors, with no injected private marker.
- URL generation validation (real generator, fake request/response):
  independent 46-case table 46/46, including new TLDs, mixed Japanese/ASCII
  links, numbers, old false positives, normalization and schemes/IP paths.
  First scratch attempt failed before the synthetic request because the
  test key was shorter than the provider's minimum. Corrected fixture
  only, all final cases each used one synthetic request.
- Before 15, captured actual G4 and eight allowed replacement function
  definitions/metadata. G4 body MD5 fb93a0ad84c44c6781521eec4618fff4.
  Both PG runs strict ACL before/after, 01–14 down and both catalog
  baselines zero-byte diff. Stopped, data and sockets absent, TCP empty.
- Deno check of two independent probes, Python AST and diff check PASS.
  Raw results and SHA256 inventory in M6-PREPARE-RUNS.json.

## Preparation only / NOT_RUN
M6-THREADS-DRIVER.md and m6_threads_contract.py define 71 independent
renewal scenarios, including eligibility, precise time boundaries,
two-session races, no changes to G4, separate access gate, generation
continuity, manual and AI deferred send, previous reservations, lifecycle
races, loss/late results, provider responses, reconnectSoon, ACL/down,
X regression. The oracle self-test detected all 280 missing observation
fields. This is verification of the expected-result checker only.
15 and the Threads refresh entry were absent from the fixed product,
so binding the real driver and all 71 implementation cases remain
NOT_RUN. H2 renewal SQL/tests were not read. Existing 01–14 ran normally.
H1 final trunk-candidate report for task postona-h1-trunk-gate-20261223-09
was absent from #733 at the final pre-commit check. Its full ACL, path,
M3b/M4b representative tests remain NOT_RUN by instruction.

No product changes, external data, real AI/SNS/OAuth, TCP listener, secrets,
.env, production, merge into trunk/main, PR or push. All fixtures synthetic,
one H3-owned PG17 at a time. Raw evidence outside repository; this commit
contains test source, driver specification, bounded report and hash list.
