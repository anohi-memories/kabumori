export type ReceiptCommitPin = Readonly<{
  clusterSha256: string;
  databaseOid: number;
  receiptWriterPid: number;
  receiptXid: string;
}>;

export type IndependentReceiptRead = Readonly<{
  clusterSha256: string;
  databaseOid: number;
  readerPid: number;
  observedXid: string;
  isolation: string;
  readOnly: boolean;
  txStatus: string;
  visibleInSnapshot: boolean;
}>;

/** Compare trusted observations only. The caller owns the source of each pin. */
export function matchesIndependentReceiptRead(
  pin: ReceiptCommitPin,
  read: IndependentReceiptRead,
): boolean {
  return read.readOnly === true && read.isolation === "repeatable read" &&
    read.txStatus === "committed" && read.visibleInSnapshot === true &&
    read.clusterSha256 === pin.clusterSha256 &&
    read.databaseOid === pin.databaseOid &&
    read.observedXid === pin.receiptXid &&
    Number.isSafeInteger(read.readerPid) && read.readerPid > 0 &&
    read.readerPid !== pin.receiptWriterPid;
}
