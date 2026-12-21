import {
  type IndependentReceiptRead,
  matchesIndependentReceiptRead,
} from "./independent-receipt-read.NON_APPLY.ts";
import type { BoundA09XClaim } from "./personal-daily-a09-worker.NON_APPLY.ts";

type ReadArgs = Parameters<NonNullable<BoundA09XClaim["readCommittedOnce"]>>;
type Lookup = Readonly<{ scheduleBindingId: string; expectedClaimXid: string }>;

// The proposed owner reader matches both lookup keys against committed ledger
// evidence. Its payload contains only the stored run ID and stored claim XID.
// Transport observations belong to the independent lease, outside the payload.
export type A09Stage09ClaimXidReader = Readonly<{
  mode: "offline-claim-xid";
  readOnce(lookup: Lookup): Promise<
    Readonly<{
      reader:
        & IndependentReceiptRead
        & Readonly<{
          readerLogin: string;
          readerConnectionId: string;
          readerTopXid: string | null;
        }>;
      proof: unknown;
    }> | null
  >;
}>;

/** Proposed reader contract for offline rehearsal; no installed reader is bound. */
export async function matchesStage09ClaimXidOnce(
  key: ReadArgs[0],
  writer: ReadArgs[1],
  pendingRunId: string,
  readerLogin: string,
  source: A09Stage09ClaimXidReader | null,
): Promise<boolean> {
  if (
    source?.mode !== "offline-claim-xid" || readerLogin === writer.writerLogin
  ) {
    return false;
  }
  const read = await source.readOnce(Object.freeze({
    scheduleBindingId: key.scheduleBindingId,
    expectedClaimXid: writer.claimXid,
  }));
  const reader = read?.reader;
  if (
    !reader || reader.readerLogin !== readerLogin ||
    !reader.readerConnectionId ||
    reader.readerConnectionId === writer.writerConnectionId ||
    reader.readerTopXid !== null ||
    !matchesIndependentReceiptRead({
      clusterSha256: writer.clusterSha256,
      databaseOid: writer.databaseOid,
      receiptWriterPid: writer.backendPid,
      receiptXid: writer.claimXid,
    }, reader)
  ) return false;

  const proof = read?.proof;
  // Compare exact text against the writer's already validated canonical xid8.
  if (
    !proof || typeof proof !== "object" || Object.keys(proof).length !== 2 ||
    !Object.hasOwn(proof, "runId") || !Object.hasOwn(proof, "claimXid")
  ) return false;
  const { runId, claimXid } = proof as Record<string, unknown>;
  return runId === pendingRunId && claimXid === writer.claimXid;
}
