# H3 fixed trunk and M6 independent verification

Task postona-h3-trunk-and-m6-20261223-10, Issue #330 instruction 7989190024.
Local only; production NO_GO.

## A — PASS

Fixed HEAD daa15e1a04a35b9bf384773cc52190fd4eed39ae, tree
e16706e10cb007ef084596e44094660f8066295b, baseline e9c8451e29e61fa02974428cb41e1b0cdb2cc46a.
Independent clone in a new temporary directory, with only the previously
accepted H3 maintenance and URL test sources overlaid. Eight PG17 worlds
all pass 01–14, full ACL before and after, both rollback comparisons zero.
Generation race, save replay, publish fence, actual reader API, owner
isolation, reader posts, actual ledger-to-send path, maintenance pass.
Maintenance entry seven groups and URL 46/46 pass.
Both AI isolation suites: baseline 19/2, target 21/2; gateway five pass in
both. The two failures have identical unsupported candidate-import
diagnostics (threads_connect_entry.ts). New failures zero. Initial
noncanonical Deno read path caused permission errors; corrected invocation
and retained initial logs. Twelve designated files resolve checkout paths
relative to their own location, no fixed individual checkout source
reference. Executed in the relocated clone. A progress report 7995223050
was posted and read back before B. No trunk integration authorized here.

## B — observation contract and candidate

H2 candidate 3d3904bffddf58dfa77b9186e5f1520f7185f1b2 merged only into
scratch with A (merge 8b3070ee25a84cc69f819ec59536c0e51eef8ffc).
The H2 finish report 7995356489 became available during B, therefore
final trials use exact HEAD 315cdf0310d3d934f25ff564550fada3d1659c0a,
tree 94873520aba0c5ac7b9a086be4f4b686f8b0e6a1.
Both 15 SQL files identical across candidate and final HEAD. SHA256
up f2a19647e1cb71a902b62e4363ccba2afcc0f63728c4aacf27d6a98950a1bb0a,
down bdd33365aa544f8f2953db8c6029939583b1e8f3c26d21e85fb76d5e6200f3e3.
The H3 oracle remains byte-identical to 8ebd8c1d (SHA256
daff24f4f5e6247e2ade48c60e4e9ca230fb616ce8141587431a91f7683665b1).
Only the H2 function/entry signatures, result shapes and DB table fixture
schema were consulted; H2 renewal test source was not used.

The real DB and TS driver collects observations. The aggregate verifier
is the judge of every original scenario; the outer PG runner state
alone is not a product verdict. A subsequent focused rerun replaces
only that scenario's observation; all initial evidence remains.
The 71-vector checker passed with no missing fields or mismatches.
Final observations exercise:
- Exact 14-day expiry threshold, 24-hour issue age and 20-hour retry
  boundary using explicit as-of eligibility. Begin also tested. The
  10-minute immediate-attempt boundary is bracketed at 599/601 seconds,
  because the live wall clock advances before begin. Direct equality is
  not independently frozen. 11-minute continuation actual attested
  release BUSY with entire attempt unchanged and no provider call.
- Double begin and eight two-physical-session races. Verified transaction
  overlap while the first transaction is held, including busy/skip and
  wait, no simultaneous transport permission. For real manual preflight
  with existing claimed row, renewal is refused in both orderings.
- Actual generation claim/save and 08 read during refresh. AI start
  busy leaves no daily start and planned; manual skip leaves planned;
  old guard's preflight release tested with a synthetic legacy lease
  table when absent. After successful refresh prior manual and AI
  reservations each publish once through local synthetic outcomes.
- Real DB adapter and counted mock transport; old credential/expiry
  observed in another connection during transport, both changed after
  commit, epoch unchanged. Delayed response after real sweep refuses;
  actual 190/400/403/429/500/503/error/malformed paths preserve
  credentials; same-op begin replay refuses credential release.
  Lost commit response reconciles without another provider request.
- Reconnect simulated as coherent atomic OAuth history/binding/custody
  replacement without real OAuth; owner change uses existing H3 fixture
  owner writer; service end uses actual RPC and erasure gate.
  Unknown expiry with G4 verified is modeled by a verification timestamp
  newer than recorded custody (reader returns NULL); missing custody
  with disconnected account does not show warning.
- M6 role, private gate and all runtime relevant ACL, table and column
  denial via real restricted role; only six production-relevant RPCs.
  The raw list also contains the two existing PUBLIC synthetic helpers
  fixture_login and fixture_user_with_workspace. Exact signatures and
  their before/after catalog definitions/ACL are unchanged; they belong
  to supabase/tests and are not production RPCs. Unique active index; entry static OFF,
  key, dependency absent, six eligible accounts limit five; fixed host,
  redirect error, no DB transaction open during transport, output of
  metadata only. Redaction scans operation rows, credential reference
  equality and captured mock success/failure output.
- Catalog comparison before/after 15: only the eight named functions
  changed; exact G4 body, ownership, args, settings, ACL preserved.
  Deliberate predecessor drift rejected with zero partial effects;
  original restored, 15 down and both parent baselines zero.
- Existing X regression: all 34 unchanged H3 X SQL scenarios pass,
  plus 76 unchanged TS cases. One source-read permission issue was
  corrected by granting the exact source path for the failed test.
- Supplemental design 54: 8/8 same-argument save retry, busy twice,
  lost started/refreshed responses, lease lost/account changed/invalid
  argument and exhausted time. Synthetic provider call 1 in all.

No product code, candidate SQL, old X tests, isolation rules or oracle
changes. Real provider, real OAuth, production, device/UI, deploy,
push, merge, secrets, .env, external services and TCP listeners NOT_RUN.

## Reproduction and evidence

From a private checkout of the fixed final product, overlay only this
H3 commit's new test code (not its old product sources). The original
M3 runner takes the product candidate directory and --ledger. Run each
group independently: m6_eligibility, m6_functional, m6_transport,
m6_races, m6_catalog, m6_x_regression, m6_save_retry. The focused
m6_unknown, m6_lifecycle, m6_atomic and m6_acl supplement the observation
witnesses. For A use the original strict ACL expectations.
For B use the actual independent 15 catalog and before/after ACL tests;
the old 14 ACL table cannot be used unchanged against the expanded schema.
m6_verify_runs.py consumes raw OBSERVATIONS.json files in order, the 15
catalog RESULT.json, X-OBSERVATIONS.json, and the inspected count of
changed existing X test files. It fails if expected fields/cases are
missing or mismatch. Evidence aggregation must be run even if every
PG harness exits successfully.

The reports and hash index are the bounded repository artifacts.
All raw logs and RESULT.json files live in H3-owned evidence storage.
36 PG runs (A 8, B 28) were stopped and destroyed. Outer harness
states 32 PASS / 4 FAIL; the 4 were fixture cleanup/schema/clock failures,
with all final 11 B evidence runs and all eight A runs passing both
rollback baseline comparisons. The intentional drift rejection is inside
the successful catalog run. Some other initial harness-PASS runs contain
incomplete or unsuitable observations; none count toward 71 until the
aggregate verifier uses the final artifacts. All test expectation
source bytes stayed unchanged. Final aggregate file:
~/Developer/postona-pg17-runs/h3-trunk-and-m6-20261223-10/B-FINAL-RESULT.json
(SHA256 1ce32f057f753542ed27b17775fd23b90df531c1865027305c2605b74ca1aa85).
See M6-TRUNK-INDEPENDENT-RUNS.json for complete evidence index.
