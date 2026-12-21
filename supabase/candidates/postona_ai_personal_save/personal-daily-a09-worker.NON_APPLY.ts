// Isolated A09 worker entry. No ordinary X worker, HTTP sender or status
// lookup can enter this path or produce a fresh start acknowledgment.
import { bindA09LibpqMockOnly } from "./personal-daily-a09-libpq.NON_APPLY.ts";
import {
  type A09IssuanceRecoveryOrigin,
  type A09IssuanceRecoveryTransport,
  matchesA09IssuanceRecoveryOnce,
} from "./personal-daily-a09-issuance-recovery.NON_APPLY.ts";
import {
  type A09Stage09ClaimXidReader,
  matchesStage09ClaimXidOnce,
} from "./personal-daily-a09-stage09-claim-xid.NON_APPLY.ts";
import {
  type A09Stage09ProjectionTransport,
  inspectA09Stage09ProjectionOnce,
  type Stage09ReadDisposition,
} from "./personal-daily-a09-stage09-read.NON_APPLY.ts";
import {
  type IndependentReceiptRead,
  matchesIndependentReceiptRead,
} from "./independent-receipt-read.NON_APPLY.ts";
import {
  type IsolatedPg17MockStart,
  runIsolatedPg17MockX,
} from "./personal-daily-pg17-mock-start.NON_APPLY.ts";
import { isDailyWriterXid } from "./personal-daily-receipt.NON_APPLY.ts";

type Request = Parameters<typeof runIsolatedPg17MockX>[0];
type Result = Awaited<ReturnType<typeof runIsolatedPg17MockX>>;
type Binding = ReturnType<typeof bindA09LibpqMockOnly>;

// This orchestrates a bound port for both the native entry and offline
// regression. It does not convert a saved or independently read ID to an ACK.
export async function runBoundA09MockJob(request: Request, binding: Binding): Promise<Result> {
  if (!binding) return "refused";
  try {
    try {
      return await runIsolatedPg17MockX(request, binding.port);
    } finally {
      binding.close();
    }
  } catch {
    return "unknown";
  }
}

export async function runIsolatedA09LibpqWorker(
  request: Request,
  mockX: IsolatedPg17MockStart["mockX"],
): Promise<Result> {
  try {
    return await runBoundA09MockJob(request, bindA09LibpqMockOnly(mockX));
  } catch {
    return "unknown";
  }
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const claimFields = [
  "runId",
  "occurrenceId",
  "scheduledAt",
  "consentId",
  "settingsVersion",
  "revocationVersion",
  "budgetSlot",
] as const;

type ClaimKey = Readonly<{ scheduleBindingId: string }>;
type ClaimRow = Readonly<{
  runId: string;
  occurrenceId: string;
  scheduledAt: string;
  consentId: string;
  settingsVersion: string;
  revocationVersion: string;
  budgetSlot: number;
}>;
type ClaimWriter = Readonly<{
  clusterSha256: string;
  databaseOid: number;
  backendPid: number;
  claimXid: string;
  writerLogin: string;
  writerConnectionId: string;
  issuanceRecoveryOrigin?: A09IssuanceRecoveryOrigin;
}>;
type ClaimCommitAck = Readonly<{
  commandTag: string;
  readyForQuery: string;
  backendPid: number;
  topLevelXid: string;
  connectionId: string;
}>;
type ClaimObservation =
  | Readonly<{ kind: "refused" }>
  | Readonly<{ kind: "existing"; key: ClaimKey; row: ClaimRow }>
  | Readonly<{
    kind: "inserted_pending_commit";
    key: ClaimKey;
    row: ClaimRow;
    writer: ClaimWriter;
    commit: Readonly<
      { kind: "acknowledged"; ack: ClaimCommitAck } | { kind: "reply_unknown" }
    >;
  }>;
type ClaimRead =
  & IndependentReceiptRead
  & Readonly<{
    // Read from the persisted claim binding, separately from the XID status probe.
    persistedClaimXid: string;
    readerLogin: string;
    readerConnectionId: string;
    key: ClaimKey;
    row: ClaimRow;
  }>;

// Synthetic owner observations only. No native claim/read port is bound here.
export type BoundA09XClaim = Readonly<{
  mode: "simulated";
  clusterSha256: string;
  databaseOid: number;
  claimLogin: string;
  independentReaderLogin: string;
  claimOnce(key: ClaimKey): Promise<ClaimObservation>;
  issuanceRecovery?: A09IssuanceRecoveryTransport | null;
  stage09ClaimXid?: A09Stage09ClaimXidReader | null;
  stage09Projection?: A09Stage09ProjectionTransport | null;
  readCommittedOnce?(
    key: ClaimKey,
    writer: ClaimWriter,
  ): Promise<ClaimRead | null>;
}>;

type ClaimResult =
  | Readonly<{ kind: "refused" }>
  | Readonly<{ kind: "unknown"; stage09?: Stage09ReadDisposition }>
  | Readonly<{
    kind: "existing" | "new_claim_acknowledged" | "recovered_existing";
    runId: string;
    occurrenceId: string;
  }>;

function validClaimRow(row: ClaimRow): boolean {
  return [row.runId, row.occurrenceId, row.consentId].every((id) =>
    typeof id === "string" && UUID.test(id)
  ) && row.runId !== row.occurrenceId &&
    typeof row.scheduledAt === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(row.scheduledAt) &&
    typeof row.settingsVersion === "string" && row.settingsVersion.length > 0 &&
    typeof row.revocationVersion === "string" &&
    row.revocationVersion.length > 0 &&
    Number.isInteger(row.budgetSlot) && row.budgetSlot >= 1 &&
    row.budgetSlot <= 2147483647;
}

// Claim results identify runs only. Start acknowledgments remain in the separate
// start job above. Neither recovery nor replay receives a delivery capability.
export async function runBoundA09XClaimJob(
  input: ClaimKey,
  binding: BoundA09XClaim | null = null,
): Promise<ClaimResult> {
  const { scheduleBindingId } = input;
  if (
    !binding || binding.mode !== "simulated" ||
    typeof scheduleBindingId !== "string" ||
    !UUID.test(scheduleBindingId)
  ) return { kind: "refused" };
  const { claimLogin, independentReaderLogin, clusterSha256, databaseOid } =
    binding;
  if (
    !claimLogin || !independentReaderLogin ||
    claimLogin === independentReaderLogin ||
    !/^[0-9a-f]{64}$/u.test(clusterSha256) || !Number.isInteger(databaseOid) ||
    databaseOid <= 0 || databaseOid > 4294967295
  ) return { kind: "refused" };
  const key = Object.freeze({ scheduleBindingId });
  try {
    const recovery = binding.issuanceRecovery;
    const recoveryTransport = recovery && Object.freeze({
      mode: recovery.mode,
      clusterSha256: recovery.clusterSha256,
      borrow: recovery.borrow.bind(recovery),
    });
    const result = await binding.claimOnce(key);
    if (result.kind === "refused") return { kind: "refused" };
    if (
      result.key.scheduleBindingId !== key.scheduleBindingId ||
      !validClaimRow(result.row)
    ) {
      return { kind: "unknown" };
    }
    const row = Object.freeze({ ...result.row });
    const { runId, occurrenceId } = row;
    if (result.kind === "existing") {
      return { kind: "existing", runId, occurrenceId };
    }
    if (result.kind !== "inserted_pending_commit") return { kind: "unknown" };

    const origin = result.writer.issuanceRecoveryOrigin;
    const writer = Object.freeze({
      ...result.writer,
      issuanceRecoveryOrigin: origin && Object.freeze({ ...origin }),
    });
    if (
      writer.writerLogin !== claimLogin || !writer.writerConnectionId ||
      writer.clusterSha256 !== clusterSha256 ||
      writer.databaseOid !== databaseOid ||
      !Number.isSafeInteger(writer.backendPid) || writer.backendPid <= 0 ||
      !isDailyWriterXid(writer.claimXid)
    ) return { kind: "unknown" };

    if (result.commit.kind === "acknowledged") {
      const { ack } = result.commit;
      if (
        ack.commandTag !== "COMMIT" || ack.readyForQuery !== "I" ||
        ack.backendPid !== writer.backendPid ||
        ack.topLevelXid !== writer.claimXid ||
        ack.connectionId !== writer.writerConnectionId
      ) return { kind: "unknown" };
      return { kind: "new_claim_acknowledged", runId, occurrenceId };
    }
    if (result.commit.kind !== "reply_unknown") return { kind: "unknown" };
    if (recoveryTransport !== undefined) {
      const matched = await matchesA09IssuanceRecoveryOnce(
        key,
        writer,
        row,
        independentReaderLogin,
        recoveryTransport,
      );
      if (!matched) return { kind: "unknown" };
      return { kind: "recovered_existing", runId, occurrenceId };
    }
    if (binding.stage09ClaimXid !== undefined) {
      const matched = await matchesStage09ClaimXidOnce(
        key,
        writer,
        runId,
        independentReaderLogin,
        binding.stage09ClaimXid,
      );
      if (!matched) return { kind: "unknown" };
      return { kind: "recovered_existing", runId, occurrenceId };
    }
    if (binding.stage09Projection !== undefined) {
      const stage09 = await inspectA09Stage09ProjectionOnce(
        key,
        writer,
        independentReaderLogin,
        binding.stage09Projection,
      );
      return { kind: "unknown", stage09 };
    }
    if (!binding.readCommittedOnce) return { kind: "unknown" };

    const read = await binding.readCommittedOnce(key, writer);
    const claimCommitPin = {
      clusterSha256,
      databaseOid,
      receiptWriterPid: writer.backendPid,
      receiptXid: writer.claimXid,
    };
    if (
      !read || read.readerLogin !== independentReaderLogin ||
      !read.readerConnectionId ||
      read.readerConnectionId === writer.writerConnectionId ||
      read.key.scheduleBindingId !== key.scheduleBindingId ||
      read.persistedClaimXid !== writer.claimXid ||
      !matchesIndependentReceiptRead(claimCommitPin, read) ||
      !claimFields.every((field) => read.row[field] === row[field])
    ) return { kind: "unknown" };
    return { kind: "recovered_existing", runId, occurrenceId };
  } catch {
    // Other failures carry no proof that COMMIT was attempted for this request.
    return { kind: "unknown" };
  }
}
