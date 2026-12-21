import type { PgQueryClient } from "../../functions/_shared/postona_reservations/postgres_db.ts";
import type { A09IssuanceRecoveryTransport } from "./personal-daily-a09-issuance-recovery.NON_APPLY.ts";
import {
  type BoundA09XClaim,
  runBoundA09XClaimJob,
} from "./personal-daily-a09-worker.NON_APPLY.ts";

const key = { scheduleBindingId: "11111111-1111-4111-8111-111111111111" };
const otherId = "99999999-9999-4999-8999-999999999999";
const row = {
  runId: "22222222-2222-4222-8222-222222222222",
  occurrenceId: "33333333-3333-4333-8333-333333333333",
  consentId: "44444444-4444-4444-8444-444444444444",
  scheduledAt: "2026-12-12T01:00:00.000Z",
  settingsVersion: "7",
  revocationVersion: "3",
  budgetSlot: 2,
};
const origin = {
  systemIdentifier: "987654321",
  postmasterStartedAtUs: "6543000",
  ownerId: "55555555-5555-4555-8555-555555555555",
  workspaceId: "fixture_workspace",
  accountId: "fixture_account",
  providerUserId: "fixture_x",
  connectionGeneration: "b".repeat(64),
  receiptId: "66666666-6666-4666-8666-666666666666",
};
const writer = {
  clusterSha256: "a".repeat(64),
  databaseOid: 11,
  backendPid: 10,
  claimXid: "1234",
  writerLogin: "fixture_claim",
  writerConnectionId: "10:100000001",
  issuanceRecoveryOrigin: origin,
};
const readerLogin = "postona_x_issuance_recovery_reader";
const peer = {
  admitted: true,
  direct_login: true,
  login: readerLogin,
  database_oid: writer.databaseOid,
  pid: 20,
  connection_id: "20:100000002",
  system_identifier: origin.systemIdentifier,
  started_us: origin.postmasterStartedAtUs,
  local_primary: true,
  isolation: "repeatable read",
  read_only: true,
  rls_enabled: true,
  reader_xid: null,
  claim_status: "committed",
  claim_visible: true,
};
const g5 = {
  ...key,
  runId: row.runId,
  occurrenceId: row.occurrenceId,
  consentId: row.consentId,
  claimXid: writer.claimXid,
  ownerId: origin.ownerId,
  workspaceId: origin.workspaceId,
  accountId: origin.accountId,
  providerUserId: origin.providerUserId,
  connectionGeneration: origin.connectionGeneration,
  receiptId: origin.receiptId,
  receiptXid: "1201",
  generationRunId: "77777777-7777-4777-8777-777777777777",
  generationOccurrenceId: "88888888-8888-4888-8888-888888888888",
  approvalId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  lifecycleVersion: "4",
};
const g3 = {
  ...g5,
  writerPid: writer.backendPid,
  writerLogin: writer.writerLogin,
};
const begin = "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY";

function same(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Unexpected test result: ${JSON.stringify(actual)}`);
  }
}

function wire(
  first: unknown = g5,
  second: unknown = g3,
  observation: unknown = peer,
) {
  return [[
    true,
    JSON.stringify(observation),
    first === null ? null : JSON.stringify(first),
    second === null ? null : JSON.stringify(second),
  ]];
}

type Claim = Awaited<ReturnType<BoundA09XClaim["claimOnce"]>>;
const inserted = {
  kind: "inserted_pending_commit",
  key,
  row,
  writer,
  commit: { kind: "reply_unknown" },
} satisfies Claim;

function capture(options: {
  rows?: readonly (readonly unknown[])[] | Error;
  claim?: Claim;
  ready?: unknown;
  fail?: "borrow" | "begin" | "rollback" | "discard";
  onBorrow?: () => void;
} = {}) {
  const queries: Parameters<PgQueryClient["queryArray"]>[0][] = [];
  const steps: string[] = [];
  const transport: A09IssuanceRecoveryTransport = {
    mode: "offline-issuance-recovery",
    clusterSha256: writer.clusterSha256,
    async borrow() {
      steps.push("borrow");
      options.onBorrow?.();
      if (options.fail === "borrow") throw new Error("borrow failed");
      return {
        readyForQuery:
          (options.ready === undefined ? "I" : options.ready) as string,
        async discard() {
          steps.push("discard");
          if (options.fail === "discard") throw new Error("discard failed");
        },
        client: {
          async queryArray(query) {
            queries.push(query);
            if (query.text === begin) {
              steps.push("begin");
              if (options.fail === "begin") throw new Error("BEGIN failed");
              return { rows: [] };
            }
            if (query.text === "ROLLBACK") {
              steps.push("rollback");
              if (options.fail === "rollback") {
                throw new Error("ROLLBACK failed");
              }
              return { rows: [] };
            }
            if (
              !query.text.startsWith("\nWITH peer AS MATERIALIZED (") ||
              /\b(?:INSERT|UPDATE|DELETE|MERGE|COMMIT|CALL|GRANT|CREATE|ALTER|DROP|SET)\b/u
                .test(query.text)
            ) {
              steps.push("unexpected SQL");
              throw new Error(
                "recovery sent a statement outside the read contract",
              );
            }
            steps.push("read");
            if (options.rows instanceof Error) throw options.rows;
            return { rows: options.rows?.map((row) => [...row]) ?? wire() };
          },
        },
      };
    },
  };
  const binding = {
    mode: "simulated",
    clusterSha256: writer.clusterSha256,
    claimLogin: writer.writerLogin,
    independentReaderLogin: readerLogin,
    databaseOid: writer.databaseOid,
    issuanceRecovery: transport,
    async claimOnce(request) {
      steps.push("claim");
      same(request, key);
      return options.claim ?? inserted;
    },
    stage09ClaimXid: {
      mode: "offline-claim-xid",
      async readOnce() {
        steps.push("stage09 fallback");
        throw new Error("older reader used after a pair read");
      },
    },
    async readCommittedOnce() {
      steps.push("legacy fallback");
      throw new Error("legacy reader used after a pair read");
    },
  } satisfies BoundA09XClaim;
  return { binding, queries, steps };
}

const readOnce = ["claim", "borrow", "begin", "read", "rollback", "discard"];

function once(trace: ReturnType<typeof capture>) {
  same(trace.steps, readOnce);
  same(trace.queries.length, 3);
  same(trace.queries[0].text, begin);
  same(trace.queries[2].text, "ROLLBACK");
}

Deno.test("G5 and G3 run in one guarded statement for the original schedule and claim XID", async () => {
  const trace = capture();
  same(await runBoundA09XClaimJob(key, trace.binding), {
    kind: "recovered_existing",
    runId: row.runId,
    occurrenceId: row.occurrenceId,
  });
  once(trace);
  const statement = trace.queries[1];
  same(statement.args, [
    key.scheduleBindingId,
    writer.claimXid,
    readerLogin,
    writer.databaseOid,
    writer.backendPid,
    writer.writerConnectionId,
    origin.systemIdentifier,
    origin.postmasterStartedAtUs,
  ]);
  for (
    const fragment of [
      "pg_catalog.pg_xact_status($2::xid8)",
      "pg_catalog.pg_visible_in_snapshot($2::xid8, pg_catalog.pg_current_snapshot())",
      "pid <> $5::integer AND connection_id <> $6::text",
      "system_identifier = $7::text AND started_us = $8::text AND local_primary",
      "isolation = 'repeatable read' AND read_only AND rls_enabled AND reader_xid IS NULL",
      "CASE WHEN admitted THEN private.postona_x_issued_run_recovery_v1($1::uuid,$2::xid8)",
      "CASE WHEN admitted THEN private.postona_x_issued_run_evidence_read_v1($1::uuid,$2::xid8)",
    ]
  ) {
    same(statement.text.split(fragment).length, 2);
  }
});

Deno.test("missing, mismatched or stale proofs stay unknown with no fallback", async () => {
  for (
    const result of [
      [],
      wire(null),
      wire(g5, null),
      wire({ ...g5, claimXid: "1233" }),
      wire(g5, { ...g3, scheduleBindingId: otherId }),
      wire(g5, { ...g3, runId: otherId }),
      wire(g5, { ...g3, ownerId: otherId }),
      wire(g5, { ...g3, accountId: "other_account" }),
      wire(g5, { ...g3, receiptId: otherId }),
      wire(g5, { ...g3, receiptXid: "1200" }),
      wire(g5, { ...g3, connectionGeneration: "f".repeat(64) }),
      wire(g5, { ...g3, writerPid: 99 }),
      wire({ ...g5, claimXid: "1233" }, { ...g3, claimXid: "1233" }),
      wire({ ...g5, ownerId: otherId }, { ...g3, ownerId: otherId }),
    ]
  ) {
    const trace = capture({ rows: result });
    same(await runBoundA09XClaimJob(key, trace.binding), { kind: "unknown" });
    once(trace);
  }
});

Deno.test("reader identity, server generation, commit status and visibility remain binding", async () => {
  for (
    const changes of [
      { login: writer.writerLogin },
      { pid: writer.backendPid },
      { connection_id: writer.writerConnectionId },
      { direct_login: false },
      { reader_xid: writer.claimXid },
      { database_oid: 13 },
      { system_identifier: "789" },
      { started_us: "1234" },
      { local_primary: false },
      { claim_status: "aborted" },
      { claim_status: null },
      { claim_visible: false },
      { read_only: false },
      { isolation: "read committed" },
      { rls_enabled: false },
    ]
  ) {
    const trace = capture({ rows: wire(g5, g3, { ...peer, ...changes }) });
    same(await runBoundA09XClaimJob(key, trace.binding), { kind: "unknown" });
    once(trace);
  }
});

Deno.test("unbound and ordinary existing claims leave only the original claim call", async () => {
  const unbound = capture();
  same(
    await runBoundA09XClaimJob(key, {
      ...unbound.binding,
      issuanceRecovery: null,
    }),
    { kind: "unknown" },
  );
  same(unbound.steps, ["claim"]);
  const existing = capture({ claim: { kind: "existing", key, row } });
  same(await runBoundA09XClaimJob(key, existing.binding), {
    kind: "existing",
    runId: row.runId,
    occurrenceId: row.occurrenceId,
  });
  same(existing.steps, ["claim"]);
});

for (
  const [label, step, failureOptions] of [
    ["borrow failure", ["claim", "borrow"], { fail: "borrow" }],
    ["readyForQuery T", ["claim", "borrow", "discard"], { ready: "T" }],
    ["readyForQuery E", ["claim", "borrow", "discard"], { ready: "E" }],
    ["readyForQuery false", ["claim", "borrow", "discard"], { ready: false }],
    ["BEGIN rejection", ["claim", "borrow", "begin", "discard"], {
      fail: "begin",
    }],
    ["READ rejection", readOnce, {
      rows: new Error("candidate not installed"),
    }],
    ["admission result false", readOnce, { rows: [[false, null, null, null]] }],
    ["ROLLBACK rejection", readOnce, { fail: "rollback" }],
    ["discard rejection", readOnce, { fail: "discard" }],
  ] as const
) {
  Deno.test(`issuance recovery ${label} stays unknown without retry or write`, async () => {
    const trace = capture({ ...failureOptions });
    same(await runBoundA09XClaimJob(key, trace.binding), { kind: "unknown" });
    same(trace.steps, step);
  });
}

Deno.test("wrong transport mode, cluster or designated reader do not borrow", async () => {
  for (const mismatch of ["mode", "cluster", "login"] as const) {
    const trace = capture();
    const transport = trace.binding.issuanceRecovery;
    const binding = {
      ...trace.binding,
      independentReaderLogin: mismatch === "login"
        ? "not_the_recovery_reader"
        : readerLogin,
      issuanceRecovery: {
        ...transport,
        mode: (mismatch === "mode"
          ? "network"
          : transport.mode) as A09IssuanceRecoveryTransport["mode"],
        clusterSha256: mismatch === "cluster"
          ? "c".repeat(64)
          : transport.clusterSha256,
      },
    };
    same(await runBoundA09XClaimJob(key, binding), { kind: "unknown" });
    same(trace.steps, ["claim"]);
  }
  const trace = capture();
  same(
    await runBoundA09XClaimJob(key, {
      ...trace.binding,
      independentReaderLogin: writer.writerLogin,
    }),
    { kind: "refused" },
  );
  same(trace.steps, []);
});

Deno.test("invalid original transaction and scope evidence do not open the reader", async () => {
  for (
    const changes of [
      { claimXid: "2" },
      { claimXid: "01234" },
      { claimXid: "18446744073709551616" },
      { claimXid: 1234 },
      { writerLogin: readerLogin },
      { clusterSha256: "c".repeat(64) },
      { databaseOid: writer.databaseOid + 1 },
      { backendPid: 2147483648 },
      { writerConnectionId: "99:100000001" },
      { issuanceRecoveryOrigin: undefined },
      {
        issuanceRecoveryOrigin: {
          ...origin,
          systemIdentifier: "18446744073709551616",
        },
      },
      {
        issuanceRecoveryOrigin: {
          ...origin,
          postmasterStartedAtUs: "9223372036854775808",
        },
      },
      { issuanceRecoveryOrigin: { ...origin, workspaceId: "" } },
      { issuanceRecoveryOrigin: { ...origin, ownerId: [origin.ownerId] } },
      { issuanceRecoveryOrigin: { ...origin, receiptId: false } },
      { issuanceRecoveryOrigin: { ...origin, connectionGeneration: "bad" } },
    ]
  ) {
    const trace = capture({
      claim: {
        ...inserted,
        writer: { ...writer, ...changes } as ClaimWriterInput,
      },
    });
    same(await runBoundA09XClaimJob(key, trace.binding), { kind: "unknown" });
    same(trace.steps, ["claim"]);
  }
});

type ClaimWriterInput = Extract<
  Claim,
  { kind: "inserted_pending_commit" }
>["writer"];

Deno.test("an inconsistent writer ACK neither acknowledges nor opens recovery", async () => {
  for (
    const changes of [
      { backendPid: writer.backendPid + 1 },
      { connectionId: "11:100000001" },
      { topLevelXid: "0001234" },
      { commandTag: "ROLLBACK" },
      { readyForQuery: "T" },
    ]
  ) {
    const trace = capture({
      claim: {
        ...inserted,
        commit: {
          kind: "acknowledged",
          ack: {
            backendPid: writer.backendPid,
            connectionId: writer.writerConnectionId,
            topLevelXid: writer.claimXid,
            commandTag: "COMMIT",
            readyForQuery: "I",
            ...changes,
          },
        },
      },
    });
    same(await runBoundA09XClaimJob(key, trace.binding), { kind: "unknown" });
    same(trace.steps, ["claim"]);
  }
});

Deno.test("G3 mismatches in binding and unexpected proof keys remain unknown", async () => {
  for (
    const result of [
      wire(g5, { ...g3, occurrenceId: otherId }),
      wire(g5, { ...g3, consentId: otherId }),
      wire(g5, { ...g3, workspaceId: "other_workspace" }),
      wire(g5, { ...g3, approvalId: otherId }),
      wire(g5, { ...g3, lifecycleVersion: "5" }),
      wire(g5, { ...g3, writerLogin: readerLogin }),
      wire(g5, { ...g3, writerPid: "10" }),
      wire(g5, { ...g3, claimXid: "01234" }),
      wire(g5, { ...g3, extra: true }),
      wire({ ...g5, extra: true }),
      wire({ ...g5, receiptXid: writer.claimXid }, {
        ...g3,
        receiptXid: writer.claimXid,
      }),
      wire({ ...g5, receiptXid: "2" }, { ...g3, receiptXid: "2" }),
      wire({ ...g5, lifecycleVersion: "9223372036854775808" }, {
        ...g3,
        lifecycleVersion: "9223372036854775808",
      }),
    ]
  ) {
    const trace = capture({ rows: result });
    same(await runBoundA09XClaimJob(key, trace.binding), { kind: "unknown" });
    once(trace);
  }
});

Deno.test("an awaited driver cannot substitute the captured transport or claim evidence", async () => {
  const mutableOrigin = { ...origin };
  const mutableWriter = { ...writer, issuanceRecoveryOrigin: mutableOrigin };
  const trace = capture({
    claim: { ...inserted, writer: mutableWriter },
    onBorrow() {
      mutableWriter.backendPid = 83;
      mutableOrigin.workspaceId = "replacement";
    },
  });
  const mutableBinding = { ...trace.binding };
  const original = trace.binding.claimOnce;
  mutableBinding.claimOnce = async (request) => {
    await Promise.resolve();
    mutableBinding.issuanceRecovery = {
      ...trace.binding.issuanceRecovery,
      async borrow() {
        trace.steps.push("substitute");
        throw new Error("transport substituted after await");
      },
    };
    return original(request);
  };
  same(await runBoundA09XClaimJob(key, mutableBinding), {
    kind: "recovered_existing",
    runId: row.runId,
    occurrenceId: row.occurrenceId,
  });
  once(trace);
  same(trace.queries[1].args?.slice(4, 8), [
    writer.backendPid,
    writer.writerConnectionId,
    origin.systemIdentifier,
    origin.postmasterStartedAtUs,
  ]);
});

Deno.test("system_identifier accepts the positive int8 upper bound as exact text", async () => {
  const upper = "9223372036854775807";
  const trace = capture({
    claim: {
      ...inserted,
      writer: {
        ...writer,
        issuanceRecoveryOrigin: { ...origin, systemIdentifier: upper },
      },
    },
    rows: wire(g5, g3, { ...peer, system_identifier: upper }),
  });
  same(await runBoundA09XClaimJob(key, trace.binding), {
    kind: "recovered_existing",
    runId: row.runId,
    occurrenceId: row.occurrenceId,
  });
  once(trace);
  same(trace.queries[1].args?.[6], upper);
});

Deno.test("out-of-range or noncanonical system_identifier never borrows", async () => {
  for (
    const value of [
      "9223372036854775808",
      "18446744073709551615",
      "0",
      "-1",
      "+1",
      "01",
      " 1",
      "1 ",
      "1e3",
      1,
    ]
  ) {
    const trace = capture({
      claim: {
        ...inserted,
        writer: {
          ...writer,
          issuanceRecoveryOrigin: {
            ...origin,
            systemIdentifier: value as string,
          },
        },
      },
    });
    same(await runBoundA09XClaimJob(key, trace.binding), { kind: "unknown" });
    same(trace.steps, ["claim"]);
    same(trace.queries, []);
  }
});

Deno.test("explicit null disables recovery while omission preserves the Stage09 path", async () => {
  for (const disabled of [false, true]) {
    const trace = capture();
    const { issuanceRecovery: _candidateTransport, ...legacyBinding } =
      trace.binding;
    const binding: BoundA09XClaim = {
      ...legacyBinding,
      ...(disabled ? { issuanceRecovery: null } : {}),
      stage09ClaimXid: {
        mode: "offline-claim-xid",
        async readOnce(lookup) {
          trace.steps.push("stage09 read");
          same(lookup, {
            scheduleBindingId: key.scheduleBindingId,
            expectedClaimXid: writer.claimXid,
          });
          return {
            proof: { runId: row.runId, claimXid: writer.claimXid },
            reader: {
              readerLogin,
              readerConnectionId: peer.connection_id,
              readerTopXid: null,
              readerPid: peer.pid,
              clusterSha256: writer.clusterSha256,
              databaseOid: writer.databaseOid,
              observedXid: writer.claimXid,
              isolation: peer.isolation,
              readOnly: peer.read_only,
              txStatus: peer.claim_status,
              visibleInSnapshot: peer.claim_visible,
            },
          };
        },
      },
    };
    const result = await runBoundA09XClaimJob(key, binding);
    if (disabled) {
      same(result, { kind: "unknown" });
      same(trace.steps, ["claim"]);
    } else {
      same(result, {
        kind: "recovered_existing",
        runId: row.runId,
        occurrenceId: row.occurrenceId,
      });
      same(trace.steps, ["claim", "stage09 read"]);
    }
    same(trace.queries, []);
  }
});
