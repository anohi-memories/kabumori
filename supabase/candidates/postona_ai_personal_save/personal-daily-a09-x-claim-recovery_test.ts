import {
  type BoundA09XClaim,
  runBoundA09XClaimJob,
} from "./personal-daily-a09-worker.NON_APPLY.ts";

type Observation = Awaited<ReturnType<BoundA09XClaim["claimOnce"]>>;
type Read = NonNullable<
  Awaited<ReturnType<NonNullable<BoundA09XClaim["readCommittedOnce"]>>>
>;
const key = { scheduleBindingId: "11111111-1111-4111-8111-111111111111" };
const differentId = "99999999-9999-4999-8999-999999999999";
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
  writerConnectionId: "fixture-write-lease",
};
const observed = {
  kind: "inserted_pending_commit",
  key,
  row,
  writer,
  commit: { kind: "reply_unknown" },
} as const;
const read = {
  key,
  row,
  clusterSha256: writer.clusterSha256,
  databaseOid: writer.databaseOid,
  readerPid: 20,
  readerLogin: "fixture_reader",
  readerConnectionId: "fixture-read-lease",
  observedXid: writer.claimXid,
  persistedClaimXid: writer.claimXid,
  isolation: "repeatable read",
  readOnly: true,
  txStatus: "committed",
  visibleInSnapshot: true,
} satisfies Read;

function assertEqual(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Unexpected result: ${JSON.stringify(actual)}`);
  }
}

function fixture(
  claim: () => Observation = () => observed,
  independentRead: () => Read | null = () => read,
) {
  const calls = { claim: 0, read: 0, forbidden: 0 };
  const forbidden = () => {
    calls.forbidden++;
    throw new Error(
      "A claim classification invoked a generation or dispatch capability",
    );
  };
  const binding = {
    mode: "simulated",
    claimLogin: writer.writerLogin,
    independentReaderLogin: read.readerLogin,
    clusterSha256: writer.clusterSha256,
    databaseOid: writer.databaseOid,
    async claimOnce(request: typeof key) {
      calls.claim++;
      assertEqual(request, key);
      return claim();
    },
    async readCommittedOnce(request: typeof key, pin: typeof writer) {
      calls.read++;
      assertEqual(request, key);
      assertEqual(pin, writer);
      return independentRead();
    },
    generate: forbidden,
    consume: forbidden,
    issue: forbidden,
    start: forbidden,
    send: forbidden,
  } satisfies BoundA09XClaim & Record<string, unknown>;
  return { calls, binding };
}

Deno.test("ordinary existing run returns from claim without borrowing the independent reader", async () => {
  const { binding, calls } = fixture(() => ({ kind: "existing", key, row }));
  assertEqual(await runBoundA09XClaimJob(key, binding), {
    kind: "existing",
    runId: row.runId,
    occurrenceId: row.occurrenceId,
  });
  assertEqual(calls, { claim: 1, read: 0, forbidden: 0 });
});

Deno.test("typed reply loss reads the original request and claim XID once, as existing only", async () => {
  const { binding, calls } = fixture();
  assertEqual(await runBoundA09XClaimJob(key, binding), {
    kind: "recovered_existing",
    runId: row.runId,
    occurrenceId: row.occurrenceId,
  });
  assertEqual(calls, { claim: 1, read: 1, forbidden: 0 });
});

Deno.test("absent, wrong, or failed readback remains unknown with one read at most", async () => {
  for (
    const response of [
      null,
      { ...read, key: { scheduleBindingId: differentId } },
      { ...read, row: { ...row, runId: differentId } },
      { ...read, row: { ...row, settingsVersion: "9" } },
      { ...read, observedXid: "1233" },
      { ...read, persistedClaimXid: "1233" },
      { ...read, databaseOid: 99 },
      { ...read, readerLogin: writer.writerLogin },
      { ...read, readerConnectionId: writer.writerConnectionId },
      { ...read, readerPid: writer.backendPid },
      { ...read, readOnly: false },
      { ...read, isolation: "read committed" },
      { ...read, txStatus: "in progress" },
      { ...read, visibleInSnapshot: false },
    ]
  ) {
    const { binding, calls } = fixture(undefined, () => response);
    assertEqual(await runBoundA09XClaimJob(key, binding), { kind: "unknown" });
    assertEqual(calls, { claim: 1, read: 1, forbidden: 0 });
  }
  const failed = fixture(undefined, () => {
    throw new Error("synthetic read failure");
  });
  assertEqual(await runBoundA09XClaimJob(key, failed.binding), {
    kind: "unknown",
  });
  assertEqual(failed.calls, { claim: 1, read: 1, forbidden: 0 });
});

Deno.test("missing binding or independent port and unauthenticated writer proof keep the path closed", async () => {
  assertEqual(await runBoundA09XClaimJob(key), { kind: "refused" });
  const unbound = fixture();
  assertEqual(
    await runBoundA09XClaimJob(key, {
      ...unbound.binding,
      readCommittedOnce: undefined,
    }),
    { kind: "unknown" },
  );
  assertEqual(unbound.calls, { claim: 1, read: 0, forbidden: 0 });
  for (
    const response of [
      { ...observed, key: { scheduleBindingId: differentId } },
      { ...observed, writer: { ...writer, claimXid: "" } },
      { ...observed, writer: { ...writer, writerLogin: read.readerLogin } },
    ]
  ) {
    const { binding, calls } = fixture(() => response);
    assertEqual(await runBoundA09XClaimJob(key, binding), { kind: "unknown" });
    assertEqual(calls, { claim: 1, read: 0, forbidden: 0 });
  }
});

Deno.test("business refusal and a generic claim exception do not trigger recovery", async () => {
  const refused = fixture(() => ({ kind: "refused" }));
  assertEqual(await runBoundA09XClaimJob(key, refused.binding), {
    kind: "refused",
  });
  assertEqual(refused.calls, { claim: 1, read: 0, forbidden: 0 });
  const failed = fixture(() => {
    throw new Error("synthetic claim failure");
  });
  assertEqual(await runBoundA09XClaimJob(key, failed.binding), {
    kind: "unknown",
  });
  assertEqual(failed.calls, { claim: 1, read: 0, forbidden: 0 });
});

Deno.test("positive same-writer ACK remains distinct from existing and recovered runs", async () => {
  const ack = {
    commandTag: "COMMIT",
    readyForQuery: "I",
    topLevelXid: writer.claimXid,
    backendPid: writer.backendPid,
    connectionId: writer.writerConnectionId,
  };
  for (
    const [evidence, kind] of [
      [ack, "new_claim_acknowledged"],
      [{ ...ack, commandTag: "ROLLBACK" }, "unknown"],
      [{ ...ack, connectionId: read.readerConnectionId }, "unknown"],
    ] as const
  ) {
    const { binding, calls } = fixture(() => ({
      ...observed,
      commit: { kind: "acknowledged", ack: evidence },
    }));
    const result = await runBoundA09XClaimJob(key, binding);
    assertEqual(
      result,
      kind === "unknown" ? { kind } : {
        kind,
        runId: row.runId,
        occurrenceId: row.occurrenceId,
      },
    );
    assertEqual(calls, { claim: 1, read: 0, forbidden: 0 });
  }
});
