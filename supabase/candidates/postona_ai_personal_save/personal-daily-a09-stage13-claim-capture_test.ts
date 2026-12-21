import type { PgQueryClient } from "../../functions/_shared/postona_reservations/postgres_db.ts";
import {
  type A09Stage13CaptureTransport,
  bindA09Stage13ClaimCapture,
  captureA09Stage13Claim,
} from "./personal-daily-a09-stage13-claim-capture.NON_APPLY.ts";
import { runBoundA09XClaimJob } from "./personal-daily-a09-worker.NON_APPLY.ts";

const key = { scheduleBindingId: "11111111-1111-4111-8111-111111111111" };
const target = {
  login: "fixture_claim",
  databaseOid: 11,
  systemIdentifier: "987654321",
  postmasterStartedAtUs: "6543000",
};
const writer = [
  target.login,
  target.databaseOid,
  target.systemIdentifier,
  target.postmasterStartedAtUs,
  10,
  "10:100000001",
  "1234",
];
const row = [
  "existing",
  "22222222-2222-4222-8222-222222222222",
  "33333333-3333-4333-8333-333333333333",
  "2026-12-12T01:00:00.000Z",
  "44444444-4444-4444-8444-444444444444",
  "7",
  "3",
  2,
];
const begin = "BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE";

function same(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error("unexpected test result");
  }
}

function capture(
  probe: unknown[][] = [writer],
  claim: unknown[][] = [[...writer, ...row]],
  failRollback = false,
  scope?: unknown[][],
) {
  const sent: Parameters<PgQueryClient["queryArray"]>[0][] = [];
  const count = { borrow: 0, discard: 0, read: 0 };
  const transport: A09Stage13CaptureTransport = {
    mode: scope ? "offline-stage13-scope" : "offline-stage13-capture",
    target,
    async borrow() {
      count.borrow++;
      return {
        readyForQuery: "I",
        async discard() {
          count.discard++;
        },
        client: {
          async queryArray(query) {
            sent.push(query);
            if (failRollback && query.text === "ROLLBACK") {
              throw new Error("fixture cleanup failed");
            }
            if (query.text === begin || query.text === "ROLLBACK") {
              return { rows: [] };
            }
            return {
              rows: query.text.includes("postona_x_pending_claim_g3_scope_v1")
                ? scope ?? []
                : query.text.includes("FROM same_writer")
                ? claim
                : probe,
            };
          },
        },
      };
    },
  };
  const job = () =>
    runBoundA09XClaimJob(key, {
      mode: "simulated",
      clusterSha256: "a".repeat(64),
      databaseOid: target.databaseOid,
      claimLogin: target.login,
      independentReaderLogin: "postona_x_issuance_recovery_reader",
      claimOnce: bindA09Stage13ClaimCapture(transport),
      issuanceRecovery: {
        mode: "offline-issuance-recovery",
        clusterSha256: "a".repeat(64),
        async borrow() {
          count.read++;
          throw new Error("must not borrow a recovery reader");
        },
      },
    });
  return { transport, sent, count, job };
}

Deno.test("same lease captures only server pins and the fixed stage 13 result", async () => {
  const fixture = capture();
  const result = await captureA09Stage13Claim(key, fixture.transport);
  same(result?.observed, {
    ...target,
    backendPid: 10,
    connectionId: "10:100000001",
    topXid: "1234",
  });
  same(result?.requestedKey, key);
  same(result?.row.runId, row[1]);
  same(result?.row.consentId, row[4]);
  same(fixture.sent.length, 4);
  same(fixture.sent[0].text, begin);
  same(fixture.sent[1].args, writer.slice(0, 4));
  same(fixture.sent[2].args, [...writer, key.scheduleBindingId]);
  same(fixture.sent[3].text, "ROLLBACK");
  for (
    const anchor of [
      "NOT pg_catalog.pg_is_in_recovery()",
      "pg_catalog.pg_postmaster_start_time()",
      "pg_catalog.pg_control_system()",
      "pg_catalog.pg_current_xact_id_if_assigned() = $7::xid8",
      "CROSS JOIN LATERAL private.postona_ai_personal_daily_claim_v1(w.requested_schedule)",
    ]
  ) same(fixture.sent[2].text.includes(anchor), true);
  same(fixture.count, { borrow: 1, discard: 1, read: 0 });
});

const sharedScope = {
  runId: row[1],
  occurrenceId: row[2],
  consentId: row[4],
  claimXid: writer[6],
  ownerId: "55555555-5555-4555-8555-555555555555",
  workspaceId: "fixture_workspace",
  accountId: "fixture_account",
  providerUserId: "fixture_x",
  connectionGeneration: "b".repeat(64),
  receiptId: "66666666-6666-4666-8666-666666666666",
  receiptXid: "1201",
  approvalId: "77777777-7777-4777-8777-777777777777",
};
const g3Scope = { scheduleBindingId: key.scheduleBindingId, ...sharedScope };
const pending = [[...writer, "inserted_pending_commit", ...row.slice(1)]];
const scopeRows = (
  g3: unknown = g3Scope,
  g5: unknown = sharedScope,
  peer = writer,
) => [[...peer, JSON.stringify(g3), JSON.stringify(g5)]];

Deno.test("same lease reads and matches both owner scopes after a new claim before rollback", async () => {
  const c = capture([writer], pending, false, scopeRows());
  const result = await captureA09Stage13Claim(key, c.transport);
  same(
    Object.keys(result?.pendingScope ?? {}).sort(),
    Object.keys(g3Scope).sort(),
  );
  for (const [field, value] of Object.entries(g3Scope)) {
    same(
      Object.entries(result?.pendingScope ?? {}).find(([k]) => k === field)
        ?.[1],
      value,
    );
  }
  same(c.sent.length, 5);
  same(c.sent[3].args, [...writer, key.scheduleBindingId, row[1]]);
  for (
    const anchor of [
      "pg_current_xact_id_if_assigned() = $7::xid8",
      "postona_x_pending_claim_g3_scope_v1($8::uuid,$9::uuid,w.top_xid::xid8)",
      "postona_x_pending_claim_g5_scope_v1($9::uuid,w.top_xid::xid8)",
    ]
  ) same(c.sent[3].text.includes(anchor), true);
  same(c.sent[4].text, "ROLLBACK");
  same(c.count, { borrow: 1, discard: 1, read: 0 });
  const worker = capture([writer], pending, false, scopeRows());
  same(await worker.job(), { kind: "unknown" });
  same(worker.count, { borrow: 1, discard: 1, read: 0 });
  same(worker.sent.map(({ text }) => text).includes("COMMIT"), false);
});

Deno.test("old run, wrong transaction, mismatched owner scope and missing proof are unknown", async () => {
  for (
    const rows of [
      scopeRows({ ...g3Scope, runId: "99999999-9999-4999-8999-999999999999" }),
      scopeRows({ ...g3Scope, claimXid: "1233" }, {
        ...sharedScope,
        claimXid: "1233",
      }),
      scopeRows(g3Scope, sharedScope, [...writer.slice(0, 6), "1235"]),
      scopeRows(g3Scope, { ...sharedScope, accountId: "other_account" }),
      scopeRows({ ...g3Scope, ownerId: undefined }, sharedScope),
      scopeRows(g3Scope, null),
      [],
    ]
  ) {
    const c = capture([writer], pending, false, rows);
    same(await c.job(), { kind: "unknown" });
    same(c.count, { borrow: 1, discard: 1, read: 0 });
    same(c.sent.length, 5);
    same(c.sent[4].text, "ROLLBACK");
  }
  const existing = capture([writer], [[...writer, ...row]], false, scopeRows());
  same(await existing.job(), {
    kind: "existing",
    runId: row[1],
    occurrenceId: row[2],
  });
  same(existing.sent.length, 4);
  same(existing.count, { borrow: 1, discard: 1, read: 0 });
});

Deno.test("Worker accepts an existing run but closes a new claim with missing owner scope", async () => {
  const existing = capture();
  same(await existing.job(), {
    kind: "existing",
    runId: row[1],
    occurrenceId: row[2],
  });
  const pending = capture([writer], [[
    ...writer,
    "inserted_pending_commit",
    ...row.slice(1),
  ]]);
  same(await pending.job(), { kind: "unknown" });
  same(
    pending.sent.map((query) =>
      query.text.includes("FROM same_writer")
        ? "CLAIM"
        : query.text.includes("FROM peer")
        ? "PROBE"
        : query.text
    ),
    [begin, "PROBE", "CLAIM", "ROLLBACK"],
  );
  for (const fixture of [existing, pending]) {
    same(fixture.count, { borrow: 1, discard: 1, read: 0 });
  }
});

Deno.test("unobserved writer or identity changes never yield recovery evidence", async () => {
  const unobserved = capture([
    writer.map((value, index) => index === 2 ? null : value),
  ]);
  same(await unobserved.job(), { kind: "refused" });
  same(
    unobserved.sent.some((query) => query.text.includes("FROM same_writer")),
    false,
  );
  for (
    const [field, changed] of [
      [0, "worker_other"],
      [1, 12],
      [2, "987655321"],
      [3, "6543010"],
      [4, 11],
      [5, "10:100000002"],
      [6, "1235"],
    ] as const
  ) {
    const drift = writer.map((value, index) =>
      index === field ? changed : value
    );
    const fixture = capture([writer], [[...drift, ...row]]);
    same(await fixture.job(), { kind: "unknown" });
    same(fixture.count, { borrow: 1, discard: 1, read: 0 });
  }
  const broken = capture([writer], [[...writer, ...row]], true);
  same(await broken.job(), { kind: "unknown" });
  same(broken.count, { borrow: 1, discard: 1, read: 0 });
});
