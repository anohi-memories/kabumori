# H3 service end independent oracle

Task `postona-h3-fourth-candidate-service-end-20261224-14`.
Prepared from designs 60, 62, 65, 67 and 69 before inspecting the H1/H2/H5
tests or implementation. The JSON beside this file freezes the expected
observations. Failed or unbound observations must not change this file.

## SQL 17 binding

Use separate synthetic Postona-only, both-services, Kabumori-ended, and
other-owner accounts. Check actual auth identity, lifecycle, old/new
lease, all owned and other-owned rows, marks, and qualifying evidence.
The provider operations must have synthetic transports. Acquire with
and without an owning lifecycle in different real transactions. For
concurrency capture both backend PIDs, observe held locks or the already
committed lifecycle transition, and inspect rows after both calls.
A repeated request identifier and a second owner must be verified by
durable effect counts. Run existing lifecycle tests independently.

For response integration pass production account-delete handler output
into the app parser as received. Fake Auth/provider/DB boundary only for
cases requiring controlled replies; use the real RPC for the Threads
count and the old lease in the disposable world. Compare X with Threads
separately. With unavailable Threads data, test parser and presentation
as distinct observations. Assert full rollback and new ACL boundaries.

## SQL 18 plan only

Bind these cases when authorized to the real apply and down paths in a
new isolated PG17 world. Compare complete audit rows before/after and
check rollback on guard refusal. Seed matching parent accounts and
Threads attempts with synthetic state/time/errors, use actual cleanup
and disconnect paths, and inspect evidence fields and retention. Use
time bracketing if the clock does not support the exact border. Replay
the operations and verify idempotency, then replay 01–18 and down.
Keep the SQL 17 oracle and fixtures for before/after comparison.

Unsafe real systems and test-only mock effects are excluded from the
oracle. SQL 18, image cleanup and shared-ledger pseudonymization are
separate gates.
