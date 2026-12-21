# M2 independent parallel test draft

Source contract: design v2.1 §4, §5, §7, §10.2, §13.1–13.4. The fixed RPC signatures are called directly by the driver. The real H2 core and the fixture binding were unavailable at authoring time. Do not interpret a successful harness selftest as validation of M2.

## Binding the synthetic fixture

Provide a JSON file with:

| Key | Contract |
| --- | --- |
| user, brand | Synthetic UUID and text brand (defaults specified in runner). |
| reset_sql, seed_sql | Setup-only operations clearing **the disposable test fixture**, seeding valid active account, verified X and Threads connections, settings, consents, and plan. No product functions replaced. |
| worker_login, daily_login, recovery_login | Three distinct physical synthetic LOGIN identities. Worker and daily must be members of the designated NOLOGIN runtime groups. Recovery must be capable of the required independent xid/readback. |
| operations | Map `deletion, stop, consent, off, on, settings, reconnect, cancel, retry_save, four_quota_claims, manual_start, sixth_start` to actual role and SQL. No postgres actor. |
| pair_setup_sql | Map the 91 unordered pairs (13 operations from §4.1, including same-operation pairs) to suitable fixture state. Use `first/second` keys in WRITERS order. Provide a harmless query where no extra setup is needed. |
| writer_codes | Each of 13 writer names maps to independently reviewed acceptable domain outcomes. SQL failures are never accepted by this list. |

The operation SQL templates may refer to `{user}`, `{brand}`, `{provider}`, `{run_id}`, `{reservation_id}`, `{attempt}`, `{slot}`, `{items}`, and (retry only) `{retry_of_xid}`. Values arrive SQL-quoted. The pair setup has user, brand, run_id, reservation_id, attempt, slot. Return JSON with one `code` field from each actor. Wrap an existing cancellation RPC only to translate its known business exceptions (P0001 with the exact cancellation message) into a code, and assert the reservation's actual persisted status. Do not swallow SQLSTATE 40P01 / 55P03 / unexpected errors. Each authenticated operation must execute using the synthetic user's authorized real entry path. Do not use synthetic wrappers that implement the behavior under test.

Pending design bindings: exact personal RPC signatures, retry_of_xid input/provenance, G4 reconnect and deletion preconditions, slot/window and plan fixture, and M2e manual start entry. C12 cannot validate the manual path until M2e exists. C13's initial four quota claims and sixth attempt must exercise authentic start/quota paths for the same user/JST day. The fixture is intentionally not fabricated before these contracts are available. The caller must also verify non-superuser actor identities and fixture independence.

Run using the M3 harness:

```bash
tools/postona-pg17/run.sh "$core_up" --down "$core_down" \
  --prereq-dir "$prereq" --bootstrap-sql "$bootstrap" --prereq-role m2_prereq_owner \
  --expect supabase/candidates/postona_ai_v2/tests/expected-acl.json \
  --catalog-audit supabase/candidates/postona_ai_v2/tests/concurrency/acl.py \
  --concurrency supabase/candidates/postona_ai_v2/tests/concurrency/run.py \
  --concurrency-arg=--fixture --concurrency-arg="$fixture" --cleanup
```

If selecting one case add `--concurrency-arg=--cases --concurrency-arg=C1`. Missing fixture rejects execution. The ACL audit's `contract_complete` and `unresolved` fields must be reviewed independently of `ok`: the exact signatures and additional internal helper grants are not yet specified. Audit compares v2 tables/functions and I1; a prerequisite baseline and rollback comparison are separately required.

The recovery oracle is client-side test code. C6–C8 check the database transaction outcomes and the test-side decision; the eventual actual application recovery path still needs independent testing. C10 runs complete pairs but cannot prove absence of all possible schedules. A lock timeout or deadlock remains a failure and a mutation masked by another guard is not counted as detected.
