import {
  blockOrdinaryCompletion,
  getReconciledHistory,
  listReconciledHistory,
  readJournalReceipt,
  reconcile,
} from "./reconciliation.ts";
import type {
  Capture,
  Connection,
  Evidence,
  HistoricalPair,
  HistoryReader,
  JournalRow,
  Origin,
  ReconciliationPorts,
} from "./reconciliation.ts";
import type { Terminal } from "../a09-x-single-terminal/transition.ts";

function equal(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `expected ${JSON.stringify(expected)} got ${JSON.stringify(actual)}`,
    );
  }
}

const id = (i: number) => `0000000${i}-1111-4111-8111-111111111111`;
const origin: Origin = Object.freeze({
  attemptId: id(1),
  permitId: id(2),
  reservationId: id(3),
  startXid: "9007199254741003",
  ownerId: id(0),
  workspaceId: "fixture-workspace",
  accountId: "fixture-x",
  xUserId: "400",
  runId: id(4),
  occurrenceId: id(5),
  consentId: id(6),
  credentialGeneration: "a".repeat(64),
  stopInstanceId: id(7),
  startEpoch: "9",
  saveXid: "9007199254741001",
  saveLifecycleVersion: "4",
  contentSha256: "b".repeat(64),
  intentSha256: "c".repeat(64),
  startedAtUs: "1000000",
  closesBeforeUs: "1000010",
});
const oldStart = connection("start", 11);
const writer = connection("writer-g3", 12);
const g4Reader = connection("read-g4", 13);
const recoveryReader = connection("read-g3", 14);
const unknown = Object.freeze({ state: "dispatch_unknown" } as const);
const unsent = Object.freeze(
  { state: "started_not_dispatched_terminal" } as const,
);
const capture: Capture = Object.freeze({
  origin,
  evidenceId: id(8),
  captureId: id(9),
  captureXid: "9007199254741004",
  receiptSha256: "d".repeat(64),
  httpStatus: 201,
  providerPostId: "812345",
  responseReceivedUs: "1000009",
});
const otherPost: Capture = {
  ...capture,
  evidenceId: id(9),
  providerPostId: "999123",
  receiptSha256: "e".repeat(64),
};
const ordinary = Object.freeze(
  {
    state: "published",
    providerPostId: capture.providerPostId,
    captureId: capture.captureId,
    captureXid: capture.captureXid,
  } as const,
);

function connection(login: string, backendPid: number): Connection {
  return {
    login,
    physicalId: `fixture-connection-${backendPid}`,
    backendPid,
    databaseKey: "A/fixture/epoch-1",
  };
}

function observation(c: Capture, session = g4Reader): Evidence {
  const snapshot = {
    readOnly: true,
    isolation: "repeatable_read",
    snapshotId: "original-capture-snapshot",
    session,
  } as const;
  return {
    before: snapshot,
    projectedFrom: snapshot,
    after: snapshot,
    commit: { xid: c.captureXid, committed: true, visible: true },
    capture: c,
  };
}

function fixture(config: {
  capture?: Capture;
  terminal?: Terminal | null;
  lostAck?: boolean;
  stopped?: boolean;
  recovery?:
    | "wrong_login"
    | "wrong_connection"
    | "old_snapshot"
    | "no_row"
    | "prior_write"
    | "other_commit"
    | "wrong_disposition"
    | "wrong_save_xid"
    | "wrong_response_us"
    | "wrong_http_status";
  ackProof?: "wrong_xid" | "wrong_connection";
} = {}) {
  const seed = config.capture ?? capture;
  const fixtureOrigin = seed.origin;
  let historical: HistoricalPair = Object.freeze({
    scope: "A_synthetic_non_withdrawn_x_daily",
    origin: fixtureOrigin,
    originalWriter: oldStart,
    terminal: config.terminal === undefined ? unknown : config.terminal,
  });
  const journal: JournalRow[] = [];
  const receiptRows = () => journal.map((row) => readJournalReceipt(row)!);
  const events: string[] = [];
  const readerXids: string[] = [];
  let writerXid = 9007199254741004n;
  let observed = observation(seed);
  let last = Promise.resolve();
  const serialized = <T>(work: () => T): Promise<T> => {
    const next = last.then(work);
    last = next.then(() => undefined, () => undefined);
    return next;
  };
  const phase = config.stopped ? "stopped" : "open";
  const ports: ReconciliationPorts = {
    scope: "A_synthetic_non_withdrawn_x_daily",
    writerSession: writer,
    g4ReaderLogin: g4Reader.login,
    g3ReaderLogin: recoveryReader.login,
    g4Read(attemptId) {
      equal([...arguments], [fixtureOrigin.attemptId]);
      equal(attemptId, fixtureOrigin.attemptId);
      events.push("g4-historical-read");
      return Promise.resolve(observed);
    },
    commonTransaction(attemptId, permitId, work) {
      equal([attemptId, permitId], [
        fixtureOrigin.attemptId,
        fixtureOrigin.permitId,
      ]);
      return serialized(() => {
        events.push(`common-original-pair:${phase}`);
        const staged: JournalRow[] = [];
        const topLevelXid = (++writerXid).toString();
        const result = work({
          session: writer,
          topLevelXid,
          historical,
          receipts: receiptRows(),
          append(row) {
            equal(row.write_xid, topLevelXid);
            staged.push(structuredClone(row));
          },
        });
        if (staged.length) {
          equal(staged.length, 1);
          journal.push(...staged);
          events.push("g3-append");
        }
        if (!config.lostAck) return { kind: "committed", resolution: result };
        return {
          kind: "commit_unknown",
          transaction: {
            session: config.ackProof === "wrong_connection" ? oldStart : writer,
            topLevelXid: config.ackProof === "wrong_xid"
              ? (writerXid + 1n).toString()
              : topLevelXid,
          },
        };
      });
    },
    g3Readback(attemptId, evidenceId, receiptSha256, writeXid) {
      events.push("g3-independent-readback");
      readerXids.push(writeXid);
      if (config.recovery === "no_row" || config.recovery === "old_snapshot") {
        return Promise.resolve(null);
      }
      const saved = journal.find((r) =>
        r.attempt_id === attemptId && r.evidence_id === evidenceId &&
        r.evidence_sha256 === receiptSha256 && r.write_xid === writeXid
      );
      if (!saved) return Promise.resolve(null);
      const session = config.recovery === "wrong_login"
        ? { ...recoveryReader, login: "unexpected" }
        : config.recovery === "wrong_connection"
        ? { ...recoveryReader, physicalId: writer.physicalId }
        : recoveryReader;
      const snapshot = {
        session,
        isolation: "repeatable_read",
        readOnly: true,
        snapshotId: "g3-recovery-snapshot",
      } as const;
      const otherXid = "9007199254741006";
      const row = config.recovery === "prior_write"
        ? { ...saved, write_xid: "9007199254741002" }
        : config.recovery === "wrong_save_xid"
        ? { ...saved, save_xid: "9007199254741002" }
        : config.recovery === "wrong_response_us"
        ? { ...saved, response_received_us: "1000008" }
        : config.recovery === "wrong_http_status"
        ? { ...saved, http_status: 200 }
        : config.recovery === "wrong_disposition"
        ? { ...saved, disposition: "quarantined" as const }
        : saved;
      return Promise.resolve({
        before: snapshot,
        projectedFrom: snapshot,
        after: snapshot,
        row,
        commit: {
          xid: config.recovery === "other_commit" ? otherXid : row.write_xid,
          committed: true,
          visible: true,
        } as const,
      });
    },
  };

  const view = () => ({
    originalRow: {
      reservationId: fixtureOrigin.reservationId,
      status: historical.terminal?.state === "published"
        ? "published" as const
        : "uncertain" as const,
    },
    historical,
    receipts: receiptRows(),
  });
  const history: HistoryReader = {
    scope: fixtureOrigin,
    list: () => Promise.resolve([view()]),
    get: (reservationId) =>
      Promise.resolve(
        reservationId === fixtureOrigin.reservationId ? view() : null,
      ),
  };
  return {
    ports,
    history,
    events,
    get rows() {
      return receiptRows();
    },
    journal,
    readerXids,
    pair: () => historical,
    setEvidence: (next: Evidence) => {
      observed = next;
    },
    reconcile: (evidenceId = seed.evidenceId) =>
      reconcile(fixtureOrigin.attemptId, evidenceId, ports),
    ordinaryFinish: () =>
      serialized(() => {
        events.push("ordinary-original-pair");
        if (blockOrdinaryCompletion(historical, receiptRows())) return "kept";
        historical = Object.freeze({ ...historical, terminal: ordinary });
        events.push("ordinary-finish");
        return "recorded";
      }),
  };
}

async function assertHistory(test: ReturnType<typeof fixture>, status: string) {
  const detail = await getReconciledHistory(test.history, origin.reservationId);
  equal(detail, { reservationId: origin.reservationId, status });
  equal(await listReconciledHistory(test.history), [detail]);
}

Deno.test("G4 historical proof after stop appends once, keeping the original unknown and reservation ID", async () => {
  const test = fixture({ stopped: true });
  const original = test.pair();
  await assertHistory(test, "uncertain");
  equal(await test.reconcile(), "accepted");
  equal(await test.reconcile(), "already_recorded");
  equal(test.pair() === original, true);
  equal(test.rows.length, 1);
  equal(test.rows[0].decision, "accepted");
  await assertHistory(test, "synthetic_published");
  equal(await getReconciledHistory(test.history, id(8)), null);
  equal(test.events, [
    "g4-historical-read",
    "common-original-pair:stopped",
    "g3-append",
    "g4-historical-read",
    "common-original-pair:stopped",
  ]);
});

Deno.test("unsent and conflicting post evidence are quarantined without overwriting", async () => {
  const neverSent = fixture({ terminal: unsent });
  equal(await neverSent.reconcile(), "quarantined");
  equal(await neverSent.reconcile(), "quarantined");
  equal(neverSent.rows.length, 1);
  equal(neverSent.pair().terminal, unsent);
  await assertHistory(neverSent, "uncertain");

  const test = fixture();
  equal(await test.reconcile(), "accepted");
  test.setEvidence(observation(otherPost));
  equal(await test.reconcile(otherPost.evidenceId), "quarantined");
  equal(await test.reconcile(otherPost.evidenceId), "quarantined");
  equal(test.rows.map((x) => x.decision), ["accepted", "quarantined"]);
  equal(test.rows[0].capture.providerPostId, capture.providerPostId);
  await assertHistory(test, "synthetic_published");
});

Deno.test("candidate ordinary completion and reconciliation serialize on the same historical pair", async () => {
  const finishFirst = fixture({ terminal: null });
  finishFirst.setEvidence(observation(otherPost));
  equal(
    await Promise.all([
      finishFirst.ordinaryFinish(),
      finishFirst.reconcile(otherPost.evidenceId),
    ]),
    ["recorded", "quarantined"],
  );
  equal(finishFirst.events, [
    "g4-historical-read",
    "ordinary-original-pair",
    "ordinary-finish",
    "common-original-pair:open",
    "g3-append",
  ]);
  equal(finishFirst.pair().terminal, ordinary);
  await assertHistory(finishFirst, "published");

  const lateFirst = fixture();
  // The asynchronous read must finish before the reconciliation enters the shared lock.
  const late = lateFirst.reconcile();
  await Promise.resolve();
  equal(await Promise.all([late, lateFirst.ordinaryFinish()]), [
    "accepted",
    "kept",
  ]);
  equal(lateFirst.events.slice(-3), [
    "common-original-pair:open",
    "g3-append",
    "ordinary-original-pair",
  ]);
  equal(lateFirst.pair().terminal, unknown);
  await assertHistory(lateFirst, "synthetic_published");
});

Deno.test("unknown ACK uses one independent G3 read and never invokes either writer again", async () => {
  for (
    const recovery of [
      undefined,
      "wrong_login",
      "wrong_connection",
      "old_snapshot",
      "no_row",
      "prior_write",
      "other_commit",
      "wrong_disposition",
      "wrong_save_xid",
      "wrong_response_us",
      "wrong_http_status",
    ] as const
  ) {
    const test = fixture({ lostAck: true, recovery });
    equal(
      await test.reconcile(),
      recovery === undefined ? "accepted" : "unknown",
    );
    equal(test.rows.length, 1);
    equal(test.readerXids, ["9007199254741005"]);
    equal(test.events, [
      "g4-historical-read",
      "common-original-pair:open",
      "g3-append",
      "g3-independent-readback",
    ]);
  }
});

Deno.test("P3(d) new quarantined lost COMMIT ACK accepts only the exact independent write", async () => {
  const fetchBefore = globalThis.fetch;
  let transportCalls = 0;
  globalThis.fetch = () => {
    transportCalls++;
    throw new Error("reconciliation must not invoke transport");
  };
  try {
    for (
      const recovery of [
        undefined,
        "prior_write",
        "other_commit",
        "no_row",
        "wrong_connection",
        "wrong_login",
      ] as const
    ) {
      const test = fixture({
        terminal: unsent,
        stopped: true,
        lostAck: true,
        recovery,
      });
      const original = test.pair();
      await assertHistory(test, "uncertain");
      const result = await test.reconcile();
      equal(result, recovery === undefined ? "quarantined" : "unknown");
      equal(test.pair() === original, true);
      equal(test.rows.map((row) => row.decision), ["quarantined"]);
      const writeXid = test.journal[0].write_xid;
      equal(test.readerXids, [writeXid]);
      equal(test.events, [
        "g4-historical-read",
        "common-original-pair:stopped",
        "g3-append",
        "g3-independent-readback",
      ]);
      equal(transportCalls, 0);
      await assertHistory(test, "uncertain");

      if (recovery === undefined) {
        // The next explicit reconciliation sees the actual earlier quarantine.
        // An ambiguous reply here has no new append to read back.
        test.events.length = 0;
        equal(await test.reconcile(), "unknown");
        equal(test.journal.map((row) => row.write_xid), [writeXid]);
        equal(test.readerXids, [writeXid]);
        equal(test.events, [
          "g4-historical-read",
          "common-original-pair:stopped",
        ]);
        equal(transportCalls, 0);
        await assertHistory(test, "uncertain");
      }
    }
  } finally {
    globalThis.fetch = fetchBefore;
  }
});

Deno.test("unmatched proof, wrong reader, missing start or changed deadline follow fail-closed boundary", async () => {
  const test = fixture();
  const mismatched = {
    ...capture,
    origin: { ...origin, contentSha256: "f".repeat(64) },
  };
  const wrongSnapshot = observation(capture);
  for (
    const evidence of [
      observation(mismatched),
      observation(capture, { ...g4Reader, physicalId: writer.physicalId }),
      observation(capture, { ...g4Reader, login: "unadopted-reader" }),
      observation({ ...capture, responseReceivedUs: origin.closesBeforeUs }),
      {
        ...wrongSnapshot,
        after: { ...wrongSnapshot.after, snapshotId: "another-snapshot" },
      },
      {
        ...wrongSnapshot,
        projectedFrom: {
          ...wrongSnapshot.projectedFrom,
          snapshotId: "different-query-snapshot",
        },
      },
    ]
  ) {
    test.setEvidence(evidence);
    equal(await test.reconcile(), "unknown");
    equal(test.rows.length, 0);
  }
  equal(await fixture({ terminal: null }).reconcile(), "unknown");
  equal(await reconcile(origin.attemptId, capture.evidenceId, null), "unknown");
  await assertHistory(test, "uncertain");
});

Deno.test("review 7579335170: an older receipt cannot turn an ordinary error into acceptance", async () => {
  const test = fixture();
  equal(await test.reconcile(), "accepted");
  test.events.length = 0;
  const result = await reconcile(origin.attemptId, capture.evidenceId, {
    ...test.ports,
    commonTransaction: () => {
      throw new Error("ordinary transaction refusal");
    },
  });
  equal({ result, events: test.events }, {
    result: "unknown",
    events: ["g4-historical-read"],
  });
});

Deno.test("definitive refusal, a mismatched result, and an invalid transaction witness do not read", async () => {
  const test = fixture();
  equal(await test.reconcile(), "accepted");
  const call = test.ports.commonTransaction;
  for (
    const commonTransaction of [
      () => Promise.resolve({ kind: "rejected" } as const),
      async (...[attempt, permit, work]: Parameters<typeof call>) => {
        await call(attempt, permit, work);
        return null as unknown as Awaited<ReturnType<typeof call>>;
      },
      async (...[attempt, permit, work]: Parameters<typeof call>) => {
        await call(attempt, permit, work);
        return { kind: "committed", resolution: "accepted" } as const;
      },
      async (...[attempt, permit, work]: Parameters<typeof call>) => {
        return await call(attempt, permit, (tx) => {
          work(tx);
          return work(tx);
        });
      },
    ] as ReconciliationPorts["commonTransaction"][]
  ) {
    test.events.length = 0;
    equal(
      await reconcile(origin.attemptId, capture.evidenceId, {
        ...test.ports,
        commonTransaction,
      }),
      "unknown",
    );
    equal(test.events.includes("g3-independent-readback"), false);
  }
  equal(test.journal.length, 1);
  for (const ackProof of ["wrong_xid", "wrong_connection"] as const) {
    const test = fixture({ lostAck: true, ackProof });
    equal(await test.reconcile(), "unknown");
    equal(test.readerXids, []);
    equal(test.journal.length, 1);
  }
});

const letterUuid = (i: number) => `a000000${i}-a111-4abc-8abc-abcdef123456`;
const uuidCapture: Capture = {
  ...capture,
  evidenceId: letterUuid(8),
  captureId: letterUuid(9),
  origin: {
    ...origin,
    attemptId: letterUuid(1),
    permitId: letterUuid(2),
    reservationId: letterUuid(3),
    ownerId: letterUuid(0),
    runId: letterUuid(4),
    occurrenceId: letterUuid(5),
    consentId: letterUuid(6),
    stopInstanceId: letterUuid(7),
  },
};

Deno.test("P3(b) canonical DB readback resolves a committed write with differently cased UUID evidence", async () => {
  const canonical = uuidCapture.origin.ownerId;
  const seed: Capture = {
    ...uuidCapture,
    origin: { ...uuidCapture.origin, ownerId: canonical.toUpperCase() },
  };
  const test = fixture({ capture: seed, lostAck: true });
  const result = await reconcile(seed.origin.attemptId, seed.evidenceId, {
    ...test.ports,
    async g3Readback(...args) {
      const read = await test.ports.g3Readback(...args);
      return read && { ...read, row: { ...read.row, owner_id: canonical } };
    },
  });
  equal(test.journal.length, 1);
  equal(test.readerXids, [test.journal[0].write_xid]);
  equal(result, "accepted");
  equal(test.journal[0].owner_id, canonical);
});

Deno.test("P3(b) normalizes all proven UUID spellings and does not append again", async () => {
  const seed: Capture = {
    ...uuidCapture,
    origin: { ...uuidCapture.origin, startEpoch: "9223372036854775807" },
  };
  const test = fixture({ capture: seed });
  const uuidKeys = [
    "attemptId",
    "permitId",
    "reservationId",
    "ownerId",
    "runId",
    "occurrenceId",
    "consentId",
    "stopInstanceId",
  ] as const;
  const spelled = { ...seed.origin };
  for (const key of uuidKeys) spelled[key] = spelled[key].toUpperCase();
  test.setEvidence(observation({
    ...seed,
    origin: spelled,
    evidenceId: seed.evidenceId.toUpperCase(),
    captureId: seed.captureId.toUpperCase(),
  }));
  const ports: ReconciliationPorts = {
    ...test.ports,
    commonTransaction(attemptId, permitId, work) {
      return test.ports.commonTransaction(attemptId, permitId, (tx) =>
        work({
          ...tx,
          historical: { ...tx.historical, origin: spelled },
          receipts: tx.receipts.map((receipt) => ({
            ...receipt,
            capture: {
              ...receipt.capture,
              evidenceId: receipt.capture.evidenceId.toUpperCase(),
            },
          })),
        }));
    },
  };
  const run = () =>
    reconcile(
      seed.origin.attemptId.toUpperCase(),
      seed.evidenceId.toUpperCase(),
      ports,
    );
  equal(await run(), "accepted");
  const stored = test.rows[0];
  equal(stored.decision, "accepted");
  for (const key of Object.keys(seed) as (keyof Capture)[]) {
    equal(stored.capture[key], seed[key]);
  }
  equal(await run(), "already_recorded");
  equal(test.journal.length, 1);
  equal(test.readerXids, []);
  equal(test.events, [
    "g4-historical-read",
    "common-original-pair:open",
    "g3-append",
    "g4-historical-read",
    "common-original-pair:open",
  ]);
});

Deno.test("P3(b) ambiguous UUIDs and out-of-range or differing epochs never append or send", async () => {
  const seed: Capture = {
    ...uuidCapture,
    origin: { ...uuidCapture.origin, startEpoch: "9007199254740993" },
  };
  const previousFetch = globalThis.fetch;
  let sendCalls = 0;
  globalThis.fetch = () => {
    sendCalls++;
    throw new Error("unexpected outbound transport");
  };
  try {
    const test = fixture({ capture: seed });
    const { attemptId } = seed.origin;
    for (
      const invalid of [
        attemptId.replaceAll("-", ""),
        `{${attemptId}}`,
        `${attemptId}\n`,
      ]
    ) {
      equal(await reconcile(invalid, seed.evidenceId, test.ports), "unknown");
      equal(await reconcile(attemptId, invalid, test.ports), "unknown");
    }
    equal(test.events, []);
    for (
      const malformed of [
        { ...seed, evidenceId: letterUuid(9) },
        { ...seed, captureId: "{" + seed.captureId + "}" },
      ]
    ) {
      test.events.length = 0;
      test.setEvidence(observation(malformed));
      equal(await test.reconcile(), "unknown");
      equal(test.events, ["g4-historical-read"]);
    }
    for (
      const update of [
        { consentId: `{${seed.origin.consentId}}` },
        { runId: letterUuid(9) },
        { workspaceId: seed.origin.workspaceId.toUpperCase() },
        { startEpoch: "9007199254740992" },
        { startEpoch: "9223372036854775808" },
        { startEpoch: "-1" },
        { startEpoch: "+9" },
        { startEpoch: "09" },
        { startEpoch: "9e0" },
        { startEpoch: "9\n" },
        { startEpoch: 9 as unknown as string },
      ]
    ) {
      test.events.length = 0;
      test.setEvidence(
        observation({ ...seed, origin: { ...seed.origin, ...update } }),
      );
      equal(await test.reconcile(), "unknown");
      equal(test.events[0], "g4-historical-read");
      equal(test.events.filter((event) => event === "g3-append"), []);
    }
    equal(test.journal.length, 0);
    equal(test.readerXids, []);
    equal(sendCalls, 0);
    equal(await listReconciledHistory(test.history), [{
      reservationId: seed.origin.reservationId,
      status: "uncertain",
    }]);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

Deno.test("P3 committed without a resolution stays unknown and never retries", async () => {
  const test = fixture();
  const appendError = new Error("fixture append failed before a decision");
  let appendAttempts = 0;
  const result = await reconcile(origin.attemptId, capture.evidenceId, {
    ...test.ports,
    async commonTransaction(attemptId, permitId, work) {
      await test.ports.commonTransaction(attemptId, permitId, (tx) => {
        try {
          work({
            ...tx,
            append() {
              appendAttempts++;
              throw appendError;
            },
          });
        } catch (error) {
          equal(error === appendError, true);
        }
        return "unknown";
      });
      // Deliberately violate the port contract after the callback did not decide.
      return { kind: "committed" } as unknown as Awaited<
        ReturnType<ReconciliationPorts["commonTransaction"]>
      >;
    },
  });
  equal(appendAttempts, 1);
  equal(test.journal.length, 0);
  equal(test.readerXids, []);
  equal(test.events, ["g4-historical-read", "common-original-pair:open"]);
  equal(result, "unknown");
});

Deno.test("P3 a thrown independent G3 readback leaves this commit unknown without retry", async () => {
  const test = fixture({ lostAck: true });
  const readbacks: string[][] = [];
  const result = await reconcile(origin.attemptId, capture.evidenceId, {
    ...test.ports,
    g3Readback(...selectors) {
      readbacks.push(selectors);
      throw new Error("fixture readback failed");
    },
  });
  equal(result, "unknown");
  equal(readbacks, [[
    origin.attemptId,
    capture.evidenceId,
    capture.receiptSha256,
    "9007199254741005",
  ]]);
  equal(test.journal.length, 1);
  equal(test.events, [
    "g4-historical-read",
    "common-original-pair:open",
    "g3-append",
  ]);
});

Deno.test("P3 an asynchronously rejected common transaction does not recover or replay", async () => {
  const test = fixture();
  const result = await reconcile(origin.attemptId, capture.evidenceId, {
    ...test.ports,
    async commonTransaction(...args) {
      await test.ports.commonTransaction(...args);
      throw new Error("ordinary fixture rejection after asynchronous work");
    },
  });
  equal(result, "unknown");
  equal(test.journal.length, 1);
  equal(test.readerXids, []);
  equal(test.events, [
    "g4-historical-read",
    "common-original-pair:open",
    "g3-append",
  ]);
});

Deno.test("losing a no-write replay reply never recovers an older accepted receipt as a new write", async () => {
  const test = fixture({ lostAck: true });
  equal(await test.reconcile(), "accepted");
  test.events.length = 0;
  equal(await test.reconcile(), "unknown");
  equal(test.journal.length, 1);
  equal(test.events, ["g4-historical-read", "common-original-pair:open"]);
  equal(test.readerXids, ["9007199254741005"]);
  await assertHistory(test, "synthetic_published");
});

Deno.test("the G3 row alone reconstructs all capture evidence and preserves microseconds", async () => {
  const test = fixture();
  equal(await test.reconcile(), "accepted");
  const row = structuredClone(test.journal[0]);
  equal({
    save: row.save_xid,
    start: row.start_xid,
    captured: row.capture_xid,
    writer: row.write_xid,
    startedUs: row.started_at_us,
    closedUs: row.closes_before_us,
    receivedUs: row.response_received_us,
    http: row.http_status,
  }, {
    save: origin.saveXid,
    start: origin.startXid,
    captured: capture.captureXid,
    writer: "9007199254741005",
    startedUs: origin.startedAtUs,
    closedUs: origin.closesBeforeUs,
    receivedUs: capture.responseReceivedUs,
    http: 201,
  });
  const decoded = readJournalReceipt(row);
  equal(decoded?.decision, "accepted");
  for (const key of Object.keys(capture) as (keyof Capture)[]) {
    if (key === "origin") continue;
    equal(decoded?.capture[key], capture[key]);
  }
  for (const key of Object.keys(origin) as (keyof Origin)[]) {
    equal(decoded?.capture.origin[key], origin[key]);
  }
  equal(readJournalReceipt({ ...row, write_xid: row.save_xid }), null);
  equal(
    readJournalReceipt({ ...row, response_received_us: row.closes_before_us }),
    null,
  );
  equal(readJournalReceipt({ ...row, http_status: 200 }), null);
  // This fresh view can render from the durable G3 row, without any G4 port.
  const fresh = {
    originalRow: {
      reservationId: row.reservation_id,
      status: "uncertain" as const,
    },
    historical: test.pair(),
    receipts: [decoded!],
  };
  const reader: HistoryReader = {
    scope: origin,
    list: () => Promise.resolve([fresh]),
    get: () => Promise.resolve(fresh),
  };
  const detail = await getReconciledHistory(reader, origin.reservationId);
  equal(detail, {
    reservationId: origin.reservationId,
    status: "synthetic_published",
  });
  equal(await listReconciledHistory(reader), [detail]);
});
