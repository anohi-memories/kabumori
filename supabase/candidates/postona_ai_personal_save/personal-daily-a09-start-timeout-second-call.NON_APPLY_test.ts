// No native adapter or scheduler. Exercise the fixed start Worker twice with
// independent synthetic leases and the same reservation.
import { runBoundA09MockJob } from "./personal-daily-a09-worker.NON_APPLY.ts";
import type { IsolatedPg17MockStart } from "./personal-daily-pg17-mock-start.NON_APPLY.ts";

const reservationId = "00000000-0000-4000-8000-000000000001";
const attemptId = "00000000-0000-4000-8000-000000000002";
const requests = [
  "00000000-0000-4000-8000-000000000003",
  "00000000-0000-4000-8000-000000000004",
] as const;
const BEGIN = "BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE";
const PROBE = "SELECT pg_catalog.pg_backend_pid(), " +
  "pg_catalog.pg_current_xact_id()::text, pg_catalog.inet_server_addr(), " +
  "ctl.system_identifier::text FROM pg_catalog.pg_control_system() AS ctl";
const START =
  "SELECT private.postona_ai_pg17_x_start_v1($1::uuid, $2::uuid)::text, " +
  "pg_catalog.pg_backend_pid(), pg_catalog.pg_current_xact_id_if_assigned()::text";

function same(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
    );
  }
}

Deno.test("same reservation after a start COMMIT timeout never dispatches on the fixed refusal ABI", async () => {
  const calls: string[] = [];
  const committed: { reservationId: string; attemptId: string }[] = [];
  let mockSends = 0;

  async function invoke(index: 0 | 1) {
    const pid = 10 + index;
    const xid = String(200 + index);
    const requestId = requests[index];
    let staged = false;
    const port: IsolatedPg17MockStart = {
      mode: "simulated",
      async borrow() {
        calls.push("borrow");
        return {
          socketDirectory: "/private/tmp/postona-pg17-native.GWd7BltG/A/socket",
          port: 56471,
          readyForQuery: "I",
          client: {
            async queryArray(query) {
              if (query.text === BEGIN || query.text === "ROLLBACK") {
                calls.push(query.text);
                return { rows: [] };
              }
              if (query.text === PROBE) {
                calls.push("probe");
                return { rows: [[pid, xid, null, "7715567018853104910"]] };
              }
              calls.push(
                query.text === START ? "start query" : "unexpected query",
              );
              same(query.text, START);
              same(query.args, [reservationId, requestId]);
              // This is the fixed NULL-for-refusal wire value supplied by the
              // fixture. It does not implement or validate the SQL dedup rule.
              staged = index === 0;
              if (!staged) {
                same(committed, [{ reservationId, attemptId }]);
                calls.push("synthetic NULL");
              }
              return { rows: [[staged ? attemptId : null, pid, xid]] };
            },
          },
          async commitWithAck(command) {
            calls.push(command);
            same(staged, true);
            committed.push({ reservationId, attemptId });
            calls.push("synthetic COMMIT completed, response lost");
            throw new Error("synthetic COMMIT response timeout");
          },
          async release() {
            calls.push("release");
          },
          async discard() {
            calls.push("discard");
          },
        };
      },
      async mockX() {
        calls.push("mock transport");
        mockSends++;
      },
    };
    return await runBoundA09MockJob({ reservationId, requestId }, {
      port,
      close() {
        calls.push("close");
      },
    });
  }

  same(await invoke(0), "unknown");
  same(committed, [{ reservationId, attemptId }]);
  same(calls, [
    "borrow",
    BEGIN,
    "probe",
    "start query",
    "COMMIT",
    "synthetic COMMIT completed, response lost",
    "discard",
    "close",
  ]);
  const firstEnd = calls.length;

  same(await invoke(1), "refused");
  same(calls.slice(firstEnd), [
    "borrow",
    BEGIN,
    "probe",
    "start query",
    "synthetic NULL",
    "ROLLBACK",
    "discard",
    "close",
  ]);
  same(committed, [{ reservationId, attemptId }]);
  same(mockSends, 0);
  console.log(JSON.stringify({
    first: "unknown",
    second: "refused",
    secondStartQueries: 1,
    secondCommitAttempts: 0,
    additionalCommittedStartsInFixture: 0,
    mockSends,
    b432ScheduledSelection: "NOT_CONNECTED",
    quotaDebitInDatabase: "NOT_RUN",
  }));
});
