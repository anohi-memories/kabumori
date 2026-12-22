# POSTONA M3 — disposable PG17 acceptance harness

This harness runs trusted, synthetic SQL in a newly initialized Homebrew PostgreSQL 17 cluster. It is a local test tool, not a production migration runner. `bootstrap.sql` contains synthetic Supabase prerequisites only: the Auth tables/claim functions and plain-text Vault stand-in do not certify actual GoTrue, PostgREST, or Vault behavior.

## Run

Prerequisites: installed `/opt/homebrew/opt/postgresql@17/bin`, macOS `/usr/bin/python3` (3.9+), Bash. No downloads or npm packages. The PostgreSQL subprocess environment is explicitly constructed. All connections use a new private Unix socket directory `/tmp/pgh-*`, and `listen_addresses=''` disables TCP. Cluster data lives under `~/Developer/postona-pg17-runs/run-*/data`; logs, baseline dumps and `RESULT.json` remain in the run directory.

```bash
tools/postona-pg17/run.sh path/to/up --down path/to/down --tests path/to/tests --cleanup
```

- SQL directories are nonrecursive. `up` and tests run in lexical filename order; `down` runs in reverse lexical order (number files to match the corresponding up files). The whole existing `supabase/migrations` directory is rejected. Select a trusted migration subset for M2 and later.
- `--down` defaults to a sibling `down/` if present. Without down SQL the run cannot certify rollback and returns FAIL at that gate. `--tests` is optional; omitted tests are recorded as SKIPPED. Use `--expect path/to/expected.json` to override `tests/expected.json` (or `up/expected.json` if no tests directory).
- `--concurrency path/to/script.py` executes a trusted Python test with three positional arguments: socket directory, port, log directory. Use the helper in `concurrency/session.py` with separate physical connections and specific role identities. Arguments and DB environment are isolated from the ambient PG environment.
- M2: `--prereq-dir` applies the explicitly selected prerequisite files **before** the baseline, so down only unwinds the v2 delta. `--catalog-audit` explicitly selects a trusted scoped auditor (socket, port, logs, expectation path); its stdout must be JSON with `ok: true`, and nonzero exit or any other result fails the run. The original global auditor remains the default. Scoped audit coverage and omitted scope must be documented by the caller.
- For legacy fixtures which create their own auth/vault schemas, use `--bootstrap-sql tools/postona-pg17/roles-only-bootstrap.sql --prereq-role m2_prereq_owner`. Every prerequisite file then runs under the same synthetic NOLOGIN, NOSUPERUSER role, with the setup connection using SET ROLE. Repeat `--prereq-file path/to/existing.sql` in the required order instead of `--prereq-dir` to refer to existing SQL without copying it. The default bootstrap and up/down identities remain unchanged. The selected prerequisite chain must be checked independently for any additional setup requirements.
- M2 v2.2 uses `--world-manifest supabase/candidates/postona_ai_v2/world/W-IR12.tsv` instead of bootstrap/prereq flags. It stages ordered SQL with SHA256 and pinned Git blob checks, initializes the exact IR12 owner identity, executes the one designated superuser step, records the catalog hash, and takes the baseline. The v2 up/down and SQL tests run via a physical WORLD_OWNER login. Use `--world-only --world-manifest ... --cleanup` for a no-v2 round trip, and `--world-reference supabase/candidates/postona_x_reservations/install_rollback_run.sh --cleanup` in a separate new cluster for the original install_all catalog fingerprint.
- `--mutation-spec path/to/spec.json` copies exactly one up file into the owned run's `mutation/` directory after checking a unique literal before/after context. The original is untouched. RESULT records both SHA-256 values. A failed SQL apply is not evidence that a business contract test detected the mutant.
- Repeat `--concurrency-arg=VALUE` for additional arguments such as a fixture path and case selection. Run the additional prerequisite and mutation isolation selftest with `python3 tools/postona-pg17/selftest/prerequisite.py`.
- `--cleanup` authorizes deletion of this invocation's cluster after confirmed stop. Without it, successful and failed runs keep the stopped data directory for inspection. The first failed stage stops the sequence immediately; down is not run after a failed audit or test. Cleanup never removes the evidence directory or any prior run. Use the recorded `data_directory` for investigation. For disposal of a preserved run, explicitly verify its own `pg_ctl status`, then remove only its own data directory and empty socket directory.
- The tool creates SQL fixtures as a local setup superuser. The migration/test scripts are trusted inputs, not untrusted code sandboxed by the harness. Do not pass scripts containing real credentials, external connections, shell commands, or product-wide migrations. The acceptance fixture uses synthetic values exclusively.

Exit codes: `0` full sequence PASS, `1` failed stage or cleanup failure, `2` invalid input/precondition. Each action appends a stage with timestamps/status to `RESULT.json`; failure details and SQL output are under `logs/`. An abruptly terminated OS process may leave a run marked RUNNING; do not treat it as PASS.

## Catalog expectations

Use JSON with three fields. The checked-in selftest file is a complete example including the bootstrap's expected Auth EXECUTE permissions.

```json
{
  "runtime_roles": ["my_worker"],
  "owner_roles": ["my_owner"],
  "grants": [
    ["my_worker", "function", "private.example(p_id uuid)", "EXECUTE"],
    ["my_worker", "table", "private.example_rows", "SELECT"]
  ]
}
```

The example above is abbreviated; include the bootstrap entries and all intended positives. Everything omitted is expected to be false. The audit examines all non-system schemas, table/view relations, and routines. Function identity strings use `pg_get_function_identity_arguments`, so named arguments and quoted identifiers must match the catalog format. `audit.json` includes the complete positive matrix plus missing/unexpected permissions. Do not generate expectations by blindly accepting the actual matrix.

Runtime roots are all non-setup LOGINs, the four API roles, and explicitly named runtime roles. The role graph follows every `pg_auth_members` edge (even NOINHERIT and SET FALSE), and checks reached roles as well as roots. Owners derive from object ownership and explicit `owner_roles`; ownership by a runtime LOGIN or a direct/indirect owner membership is rejected. The initial `postgres` setup superuser is excluded from runtime/owner expectations and runtime access to a superuser is rejected. This implements revision 1's separation, without merging the product's owners.

Every user SECURITY DEFINER routine must have an empty configured `search_path`. All effective table and routine privilege types (including grant options and PG17 MAINTAIN) are compared for the runtime/reached roles; explicit PUBLIC table/routine grants are compared too. Explicit column ACLs to runtime/PUBLIC, including system columns, are rejected pending a separate column contract. The audit runs before and after tests. It is a catalog and ACL check, not a proof of function-body authorization, row-level policies or every possible database privilege (schema/sequence/default ACL authorization requires separate expectations/tests). The schema dump and roles-only dump retain schema ACLs/default privileges/role memberships for rollback comparison. Role password values are excluded from the role dump; no real credentials belong in this harness.

## Concurrency

`Session.send()` and `receive()` separate dispatch from response. `wait_for_lock(observer, waiter, blocker)` checks the actual blocking PID and wait type via `pg_stat_activity` and `pg_blocking_pids`, with a bounded timeout. `commit_without_response()` simulates application-layer loss by discarding the COMMIT result; it does not claim to reproduce a TCP disconnect or server crash. Keep the transaction's xid8 and synthetic run ID before COMMIT and use an independent connection to observe `pg_xact_status`. The sample checks both committed visibility and aborted rollback, with no repeat of a write based on missing visibility.

## Selftest

```bash
/usr/bin/python3 tools/postona-pg17/selftest/run.py
```

The normal case creates two tables, one SECURITY DEFINER function, one NOLOGIN owner and two LOGINs, checks the ACL matrix, exercises two runtime connections plus an observer, rolls back the schema, verifies a zero diff, and destroys the owned cluster. Four negative fixtures must fail specifically at audit (unset search_path, owner membership, extra EXECUTE) or diff (missing table removal). Every case opts into `--cleanup` and asserts the cleanup recorded in RESULT. No packages are installed.

## Old B 13-stage purposes and replacement evidence

| Previous B purpose | M3 evidence |
| --- | --- |
| Fix the environment and verify separation | New initdb; `logs/isolation.txt` checks PG17, data path, private socket and TCP disabled |
| Fix baseline, prerequisites and emptiness | Synthetic bootstrap; `baseline-schema.sql`, `baseline-roles.sql`, database names |
| Observe committed setup before next stage | Each file is applied with ON_ERROR_STOP; subsequent audit uses a new physical connection and reads committed catalogs |
| Verify owner DDL and runtime authorization boundaries | `audit.json` (owner graph, SECURITY DEFINER search_path, complete privilege matrix) |
| Verify transaction visibility and result uncertainty | SQL tests can use separate connections; `concurrency/selftest.py` tests lock wait, released lock, separate login/connection and xid status |
| Reverse rollback and verify no leftover objects/roles | Reverse-ordered down, `after-down-*`, empty `baseline.diff` |
| Record results and dispose | Per-stage `RESULT.json`, SQL logs, confirmed pg_ctl stop, data/socket removal only with `--cleanup` |

The PostgreSQL 17 semantics used here are documented in [Role Membership](https://www.postgresql.org/docs/17/role-membership.html), [System Information Functions](https://www.postgresql.org/docs/17/functions-info.html), and [pg_dump](https://www.postgresql.org/docs/17/app-pgdump.html). The M2 migration and actual production validation require their own scope and review.
