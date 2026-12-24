# H3 generation ledger independent validation

The design 60 oracle remained byte-identical. Both pinned candidates
passed all 62 cases and the existing 111 SQL assertions and 13 integration
scenarios, real path and full 01–16 rollback comparisons. Before/after ACL
covered 91 then 92 functions and the same 13 relations. The only added
routine was the scoped recovery RPC. Both versions matched all columns of
two aged Kabumori and two aged manual reservations across recovery, plus
their bucket and usage-event snapshots. All raw records and reproduction
commands are in the assigned run directory.

## Findings and test limitations

- H2 has the same eight common-AI isolation failures as its exact parent.
  Its existing combined runtime test also expects zero maintenance errors
  when its fake DB leaves the recovery RPC unmapped. The actual maintenance
  handler resolves one expired and one sent fixture, then zero on retry,
  using only the daily login for recovery. Third candidate common AI
  165/165, isolation 23/23 and supplemental maintenance/wiring 57/57.
- A late measured result after recovery returns LEDGER_UNAVAILABLE in the
  observed race. The finalized upper-bound charge and bucket totals stay
  unchanged, with one usage event. The oracle asserts ledger preservation.
- Two syntactically invalid per-user policy fixtures hit the shared table
  constraint before reserve (named user and system subject). The two
  observable variants use a persisted wrong shape with per_user false.
  Exact row missing, disabled, or mismatched all refuse before dispatch.
- First old-row guard wrapper proved refusal but its attempt to remove the
  append-only synthetic record failed. The repeat uses separate worlds.
  First legacy integration assertions passed; down correctly refused its
  intentionally retained lost-mark hold. The repeat ages exactly that
  synthetic sent_at, runs actual recovery and compares both baselines.
- First result collector confused a policy key with an existing SQL test
  label and Deno duplicated failure names in detail and summary. Corrected
  the collector only. Product source and expected outcomes were unchanged.
- The 15-minute case uses transaction time to seed 900 seconds. The
  bracket's elapsed-clock age is retained in the raw result.
