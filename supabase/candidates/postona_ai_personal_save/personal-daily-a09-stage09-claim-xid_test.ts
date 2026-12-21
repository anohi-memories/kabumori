import type { A09Stage09ClaimXidReader } from "./personal-daily-a09-stage09-claim-xid.NON_APPLY.ts";
import {
  type BoundA09XClaim,
  runBoundA09XClaimJob,
} from "./personal-daily-a09-worker.NON_APPLY.ts";

type Lookup = Parameters<A09Stage09ClaimXidReader["readOnce"]>[0];
type Read = NonNullable<
  Awaited<ReturnType<A09Stage09ClaimXidReader["readOnce"]>>
>;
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
const writer = {
  clusterSha256: "a".repeat(64),
  databaseOid: 11,
  backendPid: 10,
  claimXid: "1234",
  writerLogin: "fixture_claim",
  writerConnectionId: "10:100000001",
};
const reader: Read["reader"] = {
  readerLogin: "fixture_reader",
  readerConnectionId: "20:100000002",
  readerTopXid: null,
  readerPid: 20,
  clusterSha256: writer.clusterSha256,
  databaseOid: writer.databaseOid,
  observedXid: writer.claimXid,
  isolation: "repeatable read",
  readOnly: true,
  txStatus: "committed",
  visibleInSnapshot: true,
};
type LedgerRow = Readonly<{
  scheduleBindingId: string;
  runId: string;
  claimXid: string;
  committed: boolean;
  visible: boolean;
}>;
const committed: LedgerRow = Object.freeze({
  ...key,
  runId: row.runId,
  claimXid: writer.claimXid,
  committed: true,
  visible: true,
});

// Contract test double for the proposed ledger read. Output comes from the
// matched row, never from the lookup parameters or commit-status observation.
function selectFromLedger(ledger: readonly LedgerRow[], lookup: Lookup) {
  const matches = ledger.filter((record) =>
    record.scheduleBindingId === lookup.scheduleBindingId &&
    record.claimXid === lookup.expectedClaimXid && record.committed &&
    record.visible
  );
  if (matches.length !== 1) return null;
  const { runId, claimXid } = matches[0];
  return { runId, claimXid };
}

function same(value: unknown, expected: unknown) {
  if (JSON.stringify(value) !== JSON.stringify(expected)) {
    throw new Error(`Unexpected test value: ${JSON.stringify(value)}`);
  }
}

function capture(
  ledger: readonly LedgerRow[],
  reply: (value: Read) => Read = (value) => value,
) {
  const lookups: Lookup[] = [];
  const hits: unknown[] = [];
  const count = { claim: 0, fallback: 0, effects: 0 };
  const forbidden = () => {
    count.effects++;
    throw new Error(
      "readback cannot issue, consume, generate or start delivery",
    );
  };
  const binding = {
    mode: "simulated",
    claimLogin: writer.writerLogin,
    independentReaderLogin: reader.readerLogin,
    databaseOid: writer.databaseOid,
    clusterSha256: writer.clusterSha256,
    stage09Projection: {
      mode: "offline-projection",
      systemIdentifier: "987654321",
      clusterSha256: writer.clusterSha256,
      async borrow() {
        count.fallback++;
        throw new Error("new reader may not fall back to v1");
      },
    },
    stage09ClaimXid: {
      mode: "offline-claim-xid",
      async readOnce(lookup) {
        lookups.push(lookup);
        const proof = selectFromLedger(ledger, lookup);
        hits.push(proof);
        return reply({ reader, proof });
      },
    },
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
      throw new Error("new reader may not fall back to the old test reader");
    },
    issue: forbidden,
    consume: forbidden,
    generate: forbidden,
    send: forbidden,
  } satisfies BoundA09XClaim & Record<string, unknown>;
  return { binding, lookups, hits, count };
}

function once(c: ReturnType<typeof capture>) {
  same(c.lookups, [{ ...key, expectedClaimXid: writer.claimXid }]);
  same(c.count, { claim: 1, fallback: 0, effects: 0 });
}

Deno.test("new recovery reads the original schedule and claim XID once and returns stored IDs", async () => {
  const c = capture([committed]);
  same(await runBoundA09XClaimJob(key, c.binding), {
    kind: "recovered_existing",
    runId: row.runId,
    occurrenceId: row.occurrenceId,
  });
  same(c.hits, [{ runId: row.runId, claimXid: writer.claimXid }]);
  once(c);
});

Deno.test("old XID, other schedule, missing, invisible and ambiguous ledger evidence stay unknown", async () => {
  for (
    const ledger of [
      [{ ...committed, claimXid: "1233" }],
      [{ ...committed, scheduleBindingId: otherId }],
      [{ ...committed, committed: false }],
      [{ ...committed, visible: false }],
      [],
      [committed, committed],
    ]
  ) {
    const c = capture(ledger);
    same(await runBoundA09XClaimJob(key, c.binding), { kind: "unknown" });
    same(c.hits, [null]);
    once(c);
  }
});

Deno.test("worker independently rejects different run, wrong stored XID and noncanonical XID text", async () => {
  for (
    const proof of [
      { runId: otherId, claimXid: writer.claimXid },
      { runId: row.runId, claimXid: "1233" },
      { runId: row.runId, claimXid: "01234" },
      { runId: row.runId, claimXid: 1234 },
      { runId: row.runId, claimXid: writer.claimXid, approved: true },
    ]
  ) {
    const c = capture([committed], (value) => ({ ...value, proof }));
    same(await runBoundA09XClaimJob(key, c.binding), { kind: "unknown" });
    once(c);
  }
});

Deno.test("shared reader login, physical connection, assigned XID or write mode do not recover", async () => {
  for (
    const identity of [
      { readerLogin: writer.writerLogin },
      { readerConnectionId: writer.writerConnectionId },
      { readerPid: writer.backendPid },
      { readerTopXid: writer.claimXid },
      { readOnly: false },
      { isolation: "read committed" },
    ]
  ) {
    const c = capture([committed], (value) => ({
      ...value,
      reader: { ...reader, ...identity },
    }));
    same(await runBoundA09XClaimJob(key, c.binding), { kind: "unknown" });
    once(c);
  }
});

Deno.test("unbound new reader stays closed and an existing run never enters recovery", async () => {
  const c = capture([committed]);
  same(
    await runBoundA09XClaimJob(key, { ...c.binding, stage09ClaimXid: null }),
    { kind: "unknown" },
  );
  const existing = capture([committed]);
  same(
    await runBoundA09XClaimJob(key, {
      ...existing.binding,
      async claimOnce() {
        return { kind: "existing", key, row };
      },
    }),
    { kind: "existing", runId: row.runId, occurrenceId: row.occurrenceId },
  );
  for (const result of [c, existing]) {
    same(result.lookups, []);
    same(result.count.fallback + result.count.effects, 0);
  }
});
