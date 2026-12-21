import type { PgQueryClient } from "../../functions/_shared/postona_reservations/postgres_db.ts";
import {
  type BoundA09XClaim,
  runBoundA09XClaimJob,
} from "./personal-daily-a09-worker.NON_APPLY.ts";
import type { A09Stage09ProjectionTransport } from "./personal-daily-a09-stage09-read.NON_APPLY.ts";

const key = { scheduleBindingId: "11111111-1111-4111-8111-111111111111" };
const row = {
  runId: "22222222-2222-4222-8222-222222222222",
  occurrenceId: "33333333-3333-4333-8333-333333333333",
  consentId: "44444444-4444-4444-8444-444444444444",
  scheduledAt: "2026-12-12T01:00:00.000Z",
  settingsVersion: "7",
  revocationVersion: "3",
  budgetSlot: 2,
};
const writer = {
  clusterSha256: "a".repeat(64),
  databaseOid: 11,
  backendPid: 10,
  claimXid: "1234",
  writerLogin: "fixture_claim",
  writerConnectionId: "10:100000001",
};
const wire = {
  outcome: "existing",
  run: row.runId,
  occurrence: row.occurrenceId,
  consent: row.consentId,
  scheduledAt: "2026-12-12T01:00:00.000001Z",
  settingsVersion: "7",
  revocationVersion: "3",
  budgetSlot: 2,
};
const begin = "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY";

function same(value: unknown, expected: unknown) {
  if (JSON.stringify(value) !== JSON.stringify(expected)) {
    throw new Error(`Unexpected test value: ${JSON.stringify(value)}`);
  }
}

function capture(
  reply: unknown[][] | Error,
  readyForQuery = "I",
  failRollback = false,
) {
  const sent: Parameters<PgQueryClient["queryArray"]>[0][] = [];
  const count = { claim: 0, borrow: 0, discard: 0, fallback: 0 };
  const transport: A09Stage09ProjectionTransport = {
    mode: "offline-projection",
    systemIdentifier: "987654321",
    clusterSha256: writer.clusterSha256,
    async borrow() {
      count.borrow++;
      return {
        readyForQuery,
        async discard() {
          count.discard++;
        },
        client: {
          async queryArray(query) {
            sent.push(query);
            if (query.text === "ROLLBACK" && failRollback) {
              throw new Error("discard transaction");
            }
            if (query.text === begin || query.text === "ROLLBACK") {
              return { rows: [] };
            }
            if (reply instanceof Error) throw reply;
            return { rows: reply };
          },
        },
      };
    },
  };
  const binding: BoundA09XClaim = {
    mode: "simulated",
    claimLogin: writer.writerLogin,
    independentReaderLogin: "fixture_reader",
    databaseOid: writer.databaseOid,
    clusterSha256: writer.clusterSha256,
    stage09Projection: transport,
    async claimOnce() {
      count.claim++;
      return {
        kind: "inserted_pending_commit",
        key,
        row,
        writer,
        commit: { kind: "reply_unknown" },
      };
    },
    async readCommittedOnce() {
      count.fallback++;
      throw new Error("projection mode must not fall back to another reader");
    },
  };
  return { binding, sent, count, transport };
}

Deno.test("worker sends one guarded stage 09 read with the fixed UUID ABI and stays unknown", async () => {
  const c = capture([[true, JSON.stringify(wire)]]);
  same(await runBoundA09XClaimJob(key, c.binding), {
    kind: "unknown",
    stage09: "persisted_claim_xid_unavailable",
  });
  same(c.count, { claim: 1, borrow: 1, discard: 1, fallback: 0 });
  same(c.sent.length, 3);
  same(c.sent[0].text, begin);
  same(c.sent[2].text, "ROLLBACK");
  const read = c.sent[1];
  same(read.args, [
    key.scheduleBindingId,
    writer.claimXid,
    "fixture_reader",
    11,
    10,
    writer.writerConnectionId,
    c.transport.systemIdentifier,
  ]);
  for (
    const fragment of [
      "SESSION_USER::text = $3::text AND CURRENT_USER = SESSION_USER",
      "d.oid = $4::oid",
      "pg_catalog.pg_backend_pid() <> $5::integer",
      "backend_start) * 1000000)::bigint)::text) <> $6::text",
      "s.system_identifier::text = $7::text",
      "current_setting('transaction_read_only') = 'on'",
      "current_setting('transaction_isolation') = 'repeatable read'",
      "pg_current_xact_id_if_assigned() IS NULL",
      "pg_xact_status($2::xid8) = 'committed'",
      "pg_visible_in_snapshot($2::xid8, pg_catalog.pg_current_snapshot())",
      "CASE WHEN admitted\n  THEN private.postona_x_claim_committed_read_v1($1::uuid)::text",
    ]
  ) same(read.text.includes(fragment), true);
  same(
    read.text.match(/private\.postona_x_claim_committed_read_v1\(/g)?.length,
    1,
  );
});

Deno.test("default-closed, active lease, and ineligible reader have no alternate read", async () => {
  const unbound = capture([]);
  same(
    await runBoundA09XClaimJob(key, {
      ...unbound.binding,
      stage09Projection: null,
    }),
    {
      kind: "unknown",
      stage09: "transport_unbound",
    },
  );
  same(unbound.count, { claim: 1, borrow: 0, discard: 0, fallback: 0 });
  const busy = capture([], "T");
  same(await runBoundA09XClaimJob(key, busy.binding), {
    kind: "unknown",
    stage09: "reader_refused",
  });
  same(busy.sent, []);
  same(busy.count, { claim: 1, borrow: 1, discard: 1, fallback: 0 });
  const denied = capture([[false, null]]);
  same(await runBoundA09XClaimJob(key, denied.binding), {
    kind: "unknown",
    stage09: "reader_refused",
  });
  same(denied.count, { claim: 1, borrow: 1, discard: 1, fallback: 0 });
});

Deno.test("missing rows, unexpected fields and transport failure never become claim recovery", async () => {
  for (
    const [reply, stage09] of [
      [[[true, null]], "no_row"],
      [
        [[true, JSON.stringify({ ...wire, writerXid: writer.claimXid })]],
        "invalid_projection",
      ],
      [new Error("synthetic query failure"), "read_failed"],
    ] as const
  ) {
    const c = capture(
      reply instanceof Error ? reply : reply.map((values) => [...values]),
    );
    same(await runBoundA09XClaimJob(key, c.binding), {
      kind: "unknown",
      stage09,
    });
    same(c.count, { claim: 1, borrow: 1, discard: 1, fallback: 0 });
    same(c.sent.length, 3);
    same(c.sent[2].text, "ROLLBACK");
  }
  const c = capture([[true, JSON.stringify(wire)]], "I", true);
  same(await runBoundA09XClaimJob(key, c.binding), {
    kind: "unknown",
    stage09: "read_failed",
  });
  same(c.count, { claim: 1, borrow: 1, discard: 1, fallback: 0 });
});
