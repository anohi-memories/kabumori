// NON_APPLY: synthetic A only. SQL text is interpreted by this in-memory
// transport; no native client, connection string or production runner exists here.
import type { PgQueryClient } from "../../functions/_shared/postona_reservations/postgres_db.ts";
import type { A09IssuanceRecoveryTransport } from "./personal-daily-a09-issuance-recovery.NON_APPLY.ts";
import {
  type BoundA09XClaim,
  runBoundA09XClaimJob,
} from "./personal-daily-a09-worker.NON_APPLY.ts";

const BEGIN = "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY";
const SNAPSHOT = "SELECT pg_current_snapshot()";
const RECOVERY_SQL_SHA256 =
  "fb5e19b24dc8c7cd480e4c612a6cd4423d2137224f8cfdadd9199ea3474a1a18";
const readerLogin = "postona_x_issuance_recovery_reader";

type Query = Parameters<PgQueryClient["queryArray"]>[0];
type Status = "unstaged" | "in progress" | "committed" | "aborted";
type Case =
  | "before_commit"
  | "after_commit"
  | "rolled_back"
  | "restarted"
  | "begin_only"
  | "same_connection";
type Snapshot = Readonly<{
  token: string;
  xmax: bigint;
  inProgress: string | null;
}>;

function requireProof(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Error(reason);
}

function same(actual: unknown, expected: unknown) {
  requireProof(
    JSON.stringify(actual) === JSON.stringify(expected),
    `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
  );
}

function id(n: number) {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

async function digest(sql: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(sql),
  );
  return Array.from(
    new Uint8Array(bytes),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function runScenario(kind: Case, serial: number) {
  const trace: string[] = [];
  const sql: string[] = [];
  const fixture = serial * 100;
  const key = { scheduleBindingId: id(fixture + 1) };
  const row = {
    runId: id(fixture + 2),
    occurrenceId: id(fixture + 3),
    consentId: id(fixture + 4),
    scheduledAt: "2026-12-13T01:00:00.000Z",
    settingsVersion: "7",
    revocationVersion: "3",
    budgetSlot: 1,
  };
  const origin = {
    systemIdentifier: "987654321",
    postmasterStartedAtUs: "900000000",
    ownerId: id(fixture + 5),
    workspaceId: `synthetic_workspace_${serial}`,
    accountId: `synthetic_account_${serial}`,
    providerUserId: `synthetic_x_${serial}`,
    connectionGeneration: "b".repeat(64),
    receiptId: id(fixture + 6),
  };
  const writer = {
    clusterSha256: "a".repeat(64),
    databaseOid: 11,
    backendPid: 10,
    claimXid: String(1000 + fixture),
    writerLogin: "synthetic_claim",
    writerConnectionId: "10:100000001",
    issuanceRecoveryOrigin: origin,
  };
  const reader = kind === "same_connection"
    ? { pid: writer.backendPid, connectionId: writer.writerConnectionId }
    : { pid: 20, connectionId: "20:100000002" };
  let status: Status = "unstaged";
  let readerStartedUs = origin.postmasterStartedAtUs;
  let readerOpen = false;
  let pinned: Snapshot | null = null;
  let observation: {
    snapshot: string;
    xid: string;
    status: Status;
    visible: boolean;
    admitted: boolean;
  } | null = null;
  let observerAck: {
    commandTag: "COMMIT";
    readyForQuery: "I";
    topLevelXid: string;
    backendPid: number;
    connectionId: string;
  } | null = null;

  function finishWriter(command: "COMMIT" | "ROLLBACK", confirmed?: Snapshot) {
    requireProof(status === "in progress", "writer has no staged claim");
    if (kind !== "after_commit" && kind !== "restarted") {
      if (!readerOpen || !confirmed || confirmed !== pinned) {
        trace.push("guard_refused_no_snapshot");
        throw new Error("the independent SELECT has not fixed the snapshot");
      }
    }
    status = command === "COMMIT" ? "committed" : "aborted";
    trace.push(command === "COMMIT" ? "writer_commit" : "writer_rollback");
    if (command === "COMMIT") {
      // Test-observer channel only. claimOnce never returns this ACK.
      observerAck = {
        commandTag: "COMMIT",
        readyForQuery: "I",
        topLevelXid: writer.claimXid,
        backendPid: writer.backendPid,
        connectionId: writer.writerConnectionId,
      };
      trace.push("observer_commit_ack");
    }
  }

  async function onReader(query: Query): Promise<{ rows: unknown[][] }> {
    sql.push(query.text);
    if (query.text === BEGIN) {
      requireProof(!readerOpen && !pinned, "duplicate reader transaction");
      readerOpen = true;
      trace.push("reader_begin");
      return { rows: [] };
    }
    requireProof(readerOpen, "reader transaction is not open");
    if (query.text === SNAPSHOT) {
      requireProof(!pinned, "no replacement snapshot is permitted");
      const xmax = BigInt(writer.claimXid) + 1n;
      const inProgress = status === "in progress" ? writer.claimXid : null;
      pinned = Object.freeze({
        token: `${inProgress ?? xmax}:${xmax}:${inProgress ?? ""}`,
        xmax,
        inProgress,
      });
      trace.push("reader_select_snapshot");
      return { rows: [[pinned.token]] };
    }
    if (query.text === "ROLLBACK") {
      readerOpen = false;
      trace.push("reader_rollback");
      return { rows: [] };
    }
    if (await digest(query.text) !== RECOVERY_SQL_SHA256) {
      trace.push("unexpected_sql");
      throw new Error("only the fixed recovery SELECT may read");
    }
    requireProof(pinned, "recovery read has no previously fixed snapshot");
    same(query.args, [
      key.scheduleBindingId,
      writer.claimXid,
      readerLogin,
      writer.databaseOid,
      writer.backendPid,
      writer.writerConnectionId,
      origin.systemIdentifier,
      origin.postmasterStartedAtUs,
    ]);
    // Status is taken at the read. Visibility is derived from the immutable
    // snapshot's XID interval and its captured in-progress transaction.
    const visible = BigInt(writer.claimXid) < pinned.xmax &&
      pinned.inProgress !== writer.claimXid;
    const admitted = status === "committed" && visible &&
      readerStartedUs === origin.postmasterStartedAtUs;
    observation = {
      snapshot: pinned.token,
      xid: writer.claimXid,
      status,
      visible,
      admitted,
    };
    trace.push("reader_recovery_select");
    const peer = {
      admitted,
      login: readerLogin,
      direct_login: true,
      pid: reader.pid,
      connection_id: reader.connectionId,
      system_identifier: origin.systemIdentifier,
      database_oid: writer.databaseOid,
      started_us: readerStartedUs,
      local_primary: true,
      isolation: "repeatable read",
      read_only: true,
      rls_enabled: true,
      reader_xid: null,
      claim_status: status,
      claim_visible: visible,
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
      receiptXid: String(BigInt(writer.claimXid) - 1n),
      generationRunId: id(fixture + 7),
      generationOccurrenceId: id(fixture + 8),
      approvalId: id(fixture + 9),
      lifecycleVersion: "4",
    };
    return {
      rows: [[
        admitted,
        JSON.stringify(peer),
        admitted ? JSON.stringify(g5) : null,
        admitted
          ? JSON.stringify({
            ...g5,
            writerPid: writer.backendPid,
            writerLogin: writer.writerLogin,
          })
          : null,
      ]],
    };
  }

  const transport: A09IssuanceRecoveryTransport = {
    mode: "offline-issuance-recovery",
    clusterSha256: writer.clusterSha256,
    async borrow() {
      trace.push("borrow_reader");
      if (
        reader.pid === writer.backendPid ||
        reader.connectionId === writer.writerConnectionId
      ) {
        trace.push("guard_refused_same_connection");
        throw new Error("reader must be independently borrowed");
      }
      return {
        readyForQuery: "I",
        async discard() {
          trace.push("discard_reader");
          readerOpen = false;
        },
        client: {
          async queryArray(query) {
            const reply = await onReader(query);
            if (query.text !== BEGIN) return reply;

            // Add the explicit priming SELECT on the very same synthetic lease.
            // Resolving BEGIN alone is deliberately not enough to release COMMIT.
            if (kind === "begin_only") finishWriter("COMMIT");
            const { rows } = await onReader({ text: SNAPSHOT });
            const confirmed = pinned;
            requireProof(confirmed, "snapshot SELECT was not completed");
            same(rows, [[confirmed.token]]);
            trace.push("observer_snapshot_confirmed");
            if (kind === "before_commit") finishWriter("COMMIT", confirmed);
            if (kind === "rolled_back") finishWriter("ROLLBACK", confirmed);
            return reply;
          },
        },
      };
    },
  };
  const binding: BoundA09XClaim = {
    mode: "simulated",
    clusterSha256: writer.clusterSha256,
    databaseOid: writer.databaseOid,
    claimLogin: writer.writerLogin,
    independentReaderLogin: readerLogin,
    async claimOnce(request) {
      trace.push("claim_once");
      requireProof(status === "unstaged", "claim retry is forbidden");
      same(request, key);
      status = "in progress";
      trace.push("writer_staged", "writer_completion_queued");
      if (kind === "after_commit" || kind === "restarted") {
        finishWriter("COMMIT");
      }
      if (kind === "restarted") {
        readerStartedUs = "910000000";
        trace.push("postmaster_generation_changed");
      }
      // The reply channel has failed; the old writer can still be finishing.
      trace.push("worker_reply_unknown");
      return {
        kind: "inserted_pending_commit",
        key,
        row,
        writer,
        commit: { kind: "reply_unknown" },
      };
    },
    issuanceRecovery: transport,
    stage09ClaimXid: {
      mode: "offline-claim-xid",
      async readOnce() {
        trace.push("unexpected_stage09_fallback");
        throw new Error("no fallback reader");
      },
    },
    async readCommittedOnce() {
      trace.push("unexpected_legacy_fallback");
      throw new Error("no fallback reader");
    },
  };

  const result = await runBoundA09XClaimJob(key, binding);
  return { trace, sql, observation, observerAck, result, row, writer };
}

const start = ["claim_once", "writer_staged", "writer_completion_queued"];
const readerOpen = ["borrow_reader", "reader_begin"];
const pin = ["reader_select_snapshot", "observer_snapshot_confirmed"];
const committed = ["writer_commit", "observer_commit_ack"];
const readerEnd = [
  "reader_recovery_select",
  "reader_rollback",
  "discard_reader",
];

Deno.test("A09 fixed RR snapshot excludes a subsequently committed issuance", async () => {
  const run = await runScenario("before_commit", 1);
  same(run.trace, [
    ...start,
    "worker_reply_unknown",
    ...readerOpen,
    ...pin,
    ...committed,
    ...readerEnd,
  ]);
  same(run.observation, {
    snapshot: "1100:1101:1100",
    xid: "1100",
    status: "committed",
    visible: false,
    admitted: false,
  });
  same(run.observerAck, {
    commandTag: "COMMIT",
    readyForQuery: "I",
    topLevelXid: "1100",
    backendPid: run.writer.backendPid,
    connectionId: run.writer.writerConnectionId,
  });
  same(run.result, { kind: "unknown" });
  same(run.sql.length, 4);
  same(run.sql.slice(0, 2), [BEGIN, SNAPSHOT]);
  same(run.sql[3], "ROLLBACK");
  console.log(
    "A negative trace:",
    run.trace.join(" > "),
    JSON.stringify(run.observation),
  );
});

Deno.test("A09 post-COMMIT snapshot recovers only the original run", async () => {
  const run = await runScenario("after_commit", 2);
  same(run.trace, [
    ...start,
    ...committed,
    "worker_reply_unknown",
    ...readerOpen,
    ...pin,
    ...readerEnd,
  ]);
  same(run.observation, {
    snapshot: "1201:1201:",
    xid: "1200",
    status: "committed",
    visible: true,
    admitted: true,
  });
  same(run.result, {
    kind: "recovered_existing",
    runId: run.row.runId,
    occurrenceId: run.row.occurrenceId,
  });
});

Deno.test("A09 distinguishes rollback from committed but invisible", async () => {
  const run = await runScenario("rolled_back", 3);
  same(run.trace, [
    ...start,
    "worker_reply_unknown",
    ...readerOpen,
    ...pin,
    "writer_rollback",
    ...readerEnd,
  ]);
  same(run.observation, {
    snapshot: "1300:1301:1300",
    xid: "1300",
    status: "aborted",
    visible: false,
    admitted: false,
  });
  same(run.observerAck, null);
  same(run.result, { kind: "unknown" });
});

Deno.test("A09 refuses a committed visible run from a different postmaster generation", async () => {
  const run = await runScenario("restarted", 4);
  same(run.trace, [
    ...start,
    ...committed,
    "postmaster_generation_changed",
    "worker_reply_unknown",
    ...readerOpen,
    ...pin,
    ...readerEnd,
  ]);
  same(run.observation, {
    snapshot: "1401:1401:",
    xid: "1400",
    status: "committed",
    visible: true,
    admitted: false,
  });
  same(run.result, { kind: "unknown" });
});

Deno.test("A09 cannot release writer COMMIT on reader BEGIN alone", async () => {
  const run = await runScenario("begin_only", 5);
  same(run.trace, [
    ...start,
    "worker_reply_unknown",
    ...readerOpen,
    "guard_refused_no_snapshot",
    "discard_reader",
  ]);
  same(run.sql, [BEGIN]);
  same(run.observerAck, null);
  same(run.observation, null);
  same(run.result, { kind: "unknown" });
});

Deno.test("A09 cannot pin or commit through a reused writer connection", async () => {
  const run = await runScenario("same_connection", 6);
  same(run.trace, [
    ...start,
    "worker_reply_unknown",
    "borrow_reader",
    "guard_refused_same_connection",
  ]);
  same(run.sql, []);
  same(run.observerAck, null);
  same(run.observation, null);
  same(run.result, { kind: "unknown" });
});
