// Isolated A, synthetic-only. The three ports represent separate owner
// boundaries; none is a live database, RPC, provider client, or authorizer.
import type {
  StartedPair,
  Terminal,
} from "../a09-x-single-terminal/transition.ts";

export type Origin =
  & StartedPair
  & Readonly<{
    ownerId: string;
    workspaceId: string;
    accountId: string;
    xUserId: string;
    runId: string;
    occurrenceId: string;
    consentId: string;
    credentialGeneration: string;
    stopInstanceId: string;
    startEpoch: string;
    saveXid: string;
    saveLifecycleVersion: string;
    contentSha256: string;
    intentSha256: string;
    startedAtUs: string;
    closesBeforeUs: string;
  }>;

export type Connection = Readonly<{
  login: string;
  physicalId: string;
  backendPid: number;
  databaseKey: string;
}>;

export type HistoricalPair = Readonly<{
  scope: "A_synthetic_non_withdrawn_x_daily";
  origin: Origin;
  originalWriter: Connection;
  terminal: Terminal | null;
}>;

type Snapshot = Readonly<{
  session: Connection;
  isolation: "repeatable_read";
  readOnly: true;
  snapshotId: string;
}>;

type VisibleRead = Readonly<{
  before: Snapshot;
  projectedFrom: Snapshot;
  after: Snapshot;
  commit: Readonly<{ xid: string; committed: true; visible: true }>;
}>;

export type Capture = Readonly<{
  evidenceId: string;
  origin: Origin;
  captureId: string;
  captureXid: string;
  receiptSha256: string;
  responseReceivedUs: string;
  httpStatus: 201;
  providerPostId: string;
}>;

export type Evidence = VisibleRead & Readonly<{ capture: Capture }>;
export type Receipt = Readonly<{
  decision: "accepted" | "quarantined";
  capture: Capture;
}>;
export type Resolution =
  | "accepted"
  | "quarantined"
  | "already_recorded"
  | "unknown";

type PairTransaction = Readonly<{
  session: Connection;
  // Assigned on this connection, before the transaction attempts COMMIT.
  topLevelXid: string;
  historical: HistoricalPair;
  receipts: readonly Receipt[];
  // Stages immutable G3 evidence inside the same lock/transaction.
  append(row: JournalRow): void;
}>;

type WriterTransaction = Readonly<{ session: Connection; topLevelXid: string }>;

type TransactionResult =
  | Readonly<{ kind: "committed"; resolution: Resolution }>
  | Readonly<{ kind: "rejected" }>
  // Reserved for the exact transaction whose COMMIT was sent and reply was lost.
  | Readonly<{ kind: "commit_unknown"; transaction: WriterTransaction }>;

export type ReconciliationPorts = Readonly<{
  scope: "A_synthetic_non_withdrawn_x_daily";
  // Separate adopted reader types remain unset in live SQL.
  g4ReaderLogin: string;
  g4Read(attemptId: string): Promise<Evidence | null>;
  commonTransaction(
    attemptId: string,
    permitId: string,
    work: (tx: PairTransaction) => Resolution,
  ): Promise<TransactionResult>;
  writerSession: Connection;
  g3ReaderLogin: string;
  g3Readback(
    attemptId: string,
    evidenceId: string,
    receiptSha256: string,
    writeXid: string,
  ): Promise<(VisibleRead & Readonly<{ row: JournalRow }>) | null>;
}>;

// One mapping for the independently readable G3 row. SQL xid8 and bigint
// columns are decoded as exact strings, never JavaScript numbers.
const originColumns = {
  attemptId: "attempt_id",
  permitId: "permit_id",
  reservationId: "reservation_id",
  startXid: "start_xid",
  ownerId: "owner_id",
  workspaceId: "workspace_id",
  accountId: "account_id",
  xUserId: "x_user_id",
  runId: "run_id",
  occurrenceId: "occurrence_id",
  consentId: "consent_id",
  credentialGeneration: "credential_generation",
  stopInstanceId: "stop_instance_id",
  startEpoch: "start_epoch",
  saveXid: "save_xid",
  saveLifecycleVersion: "save_lifecycle_version",
  contentSha256: "content_sha256",
  intentSha256: "intent_sha256",
  startedAtUs: "started_at_us",
  closesBeforeUs: "closes_before_us",
} as const satisfies Record<keyof Origin, string>;
type OriginColumn = (typeof originColumns)[keyof Origin];
const originEntries = Object.entries(originColumns) as [
  keyof Origin,
  OriginColumn,
][];
type StoredOrigin = Readonly<Record<OriginColumn, string>>;
export type JournalRow =
  & StoredOrigin
  & Readonly<{
    evidence_id: string;
    capture_id: string;
    capture_xid: string;
    evidence_sha256: string;
    response_received_us: string;
    http_status: number;
    provider_post_id: string;
    disposition: Receipt["decision"];
    write_xid: string;
  }>;
// G3 journal origin columns declared as uuid in the fixed 03 DDL.
const originUuidKeys = new Set<keyof Origin>([
  "attemptId",
  "permitId",
  "reservationId",
  "ownerId",
  "runId",
  "occurrenceId",
  "consentId",
  "stopInstanceId",
]);
const uuid = /^[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$/u;
const postId = /^[1-9][0-9]{0,29}$/u;
const hash = /^[0-9a-f]{64}$/u;
const micros = /^[1-9][0-9]{0,18}$/u;
const validXid = (value: string) =>
  typeof value === "string" && /^[1-9][0-9]{0,19}$/u.test(value) &&
  BigInt(value) >= 3n && BigInt(value) <= 18446744073709551615n;

function canonicalUuid(value: unknown): string | null {
  return typeof value === "string" && value.length === 36 && uuid.test(value)
    ? value.toLowerCase()
    : null;
}

function sameUuid(a: unknown, b: unknown): boolean {
  const left = canonicalUuid(a);
  return left !== null && left === canonicalUuid(b);
}

function validStartEpoch(value: unknown): boolean {
  // The fixed Common Stop ledger has a nonnegative bigint epoch.
  if (typeof value !== "string" || !/^(?:0|[1-9][0-9]{0,18})$/u.test(value)) {
    return false;
  }
  const exact = BigInt(value);
  return exact <= 9223372036854775807n && exact.toString() === value;
}

function sameOrigin(a: Origin, b: Origin): boolean {
  return originEntries.every(([key]) =>
    originUuidKeys.has(key)
      ? sameUuid(a[key], b[key])
      : typeof a[key] === "string" && !!a[key] && a[key] === b[key]
  );
}

function sameCapture(a: Capture, b: Capture): boolean {
  return sameUuid(a.evidenceId, b.evidenceId) &&
    sameUuid(a.captureId, b.captureId) &&
    a.captureXid === b.captureXid && a.receiptSha256 === b.receiptSha256 &&
    a.responseReceivedUs === b.responseReceivedUs &&
    a.httpStatus === b.httpStatus &&
    a.providerPostId === b.providerPostId && sameOrigin(a.origin, b.origin);
}

function validCapture(c: Capture): boolean {
  const {
    startedAtUs: start,
    closesBeforeUs: close,
    saveXid,
    startXid,
    xUserId,
  } = c.origin;
  return hash.test(c.receiptSha256) &&
    validXid(c.captureXid) && validXid(saveXid) && validXid(startXid) &&
    c.captureXid !== saveXid && c.captureXid !== startXid &&
    c.httpStatus === 201 && typeof c.providerPostId === "string" &&
    postId.test(c.providerPostId) && postId.test(xUserId) &&
    [start, close, c.responseReceivedUs].every((v) =>
      typeof v === "string" && micros.test(v) &&
      BigInt(v) <= 9223372036854775807n
    ) &&
    BigInt(start) <= BigInt(c.responseReceivedUs) &&
    BigInt(c.responseReceivedUs) < BigInt(close);
}

function normalizeCapture(c: Capture): Capture | null {
  const evidenceId = canonicalUuid(c.evidenceId);
  const captureId = canonicalUuid(c.captureId);
  if (!evidenceId || !captureId || !validStartEpoch(c.origin.startEpoch)) {
    return null;
  }
  const origin = { ...c.origin };
  for (const key of originUuidKeys) {
    const value = canonicalUuid(origin[key]);
    if (value === null) return null;
    origin[key] = value;
  }
  const capture = { ...c, origin, evidenceId, captureId };
  return validCapture(capture) ? capture : null;
}

function distinctWriteXid(xid: string, capture: Capture): boolean {
  return validXid(xid) && xid !== capture.origin.saveXid &&
    xid !== capture.origin.startXid &&
    xid !== capture.captureXid;
}

function journalRow(receipt: Receipt, writeXid: string): JournalRow {
  const c = receipt.capture;
  const stored = Object.fromEntries(
    originEntries.map(([key, column]) => [column, c.origin[key]]),
  ) as StoredOrigin;
  return Object.freeze({
    ...stored,
    evidence_id: c.evidenceId,
    capture_id: c.captureId,
    capture_xid: c.captureXid,
    evidence_sha256: c.receiptSha256,
    response_received_us: c.responseReceivedUs,
    http_status: c.httpStatus,
    provider_post_id: c.providerPostId,
    disposition: receipt.decision,
    write_xid: writeXid,
  });
}

export function readJournalReceipt(row: JournalRow): Receipt | null {
  if (
    row.http_status !== 201 ||
    (row.disposition !== "accepted" && row.disposition !== "quarantined")
  ) return null;
  if (
    !originEntries.every(([, column]) =>
      typeof row[column] === "string" && !!row[column]
    )
  ) return null;
  const origin = Object.fromEntries(
    originEntries.map(([key, column]) => [key, row[column]]),
  ) as Origin;
  const capture = normalizeCapture({
    origin,
    evidenceId: row.evidence_id,
    captureId: row.capture_id,
    captureXid: row.capture_xid,
    receiptSha256: row.evidence_sha256,
    responseReceivedUs: row.response_received_us,
    httpStatus: row.http_status,
    providerPostId: row.provider_post_id,
  });
  if (!capture || !distinctWriteXid(row.write_xid, capture)) return null;
  return { decision: row.disposition, capture };
}

function validSession(c: Connection): boolean {
  return !!c.login && !!c.physicalId && !!c.databaseKey &&
    Number.isSafeInteger(c.backendPid) && c.backendPid > 0;
}

function sameSession(a: Connection, b: Connection): boolean {
  return a.login === b.login && a.physicalId === b.physicalId &&
    a.backendPid === b.backendPid && a.databaseKey === b.databaseKey;
}

function separate(a: Connection, b: Connection): boolean {
  return a.databaseKey === b.databaseKey && a.login !== b.login &&
    a.physicalId !== b.physicalId && a.backendPid !== b.backendPid;
}

function independentRead(
  read: VisibleRead,
  xid: string,
  ...writers: Connection[]
): boolean {
  const { before, projectedFrom, after, commit } = read;
  return before.readOnly === true && after.readOnly === true &&
    before.isolation === "repeatable_read" &&
    after.isolation === before.isolation &&
    projectedFrom.readOnly === true &&
    projectedFrom.isolation === before.isolation &&
    !!before.snapshotId && after.snapshotId === before.snapshotId &&
    projectedFrom.snapshotId === before.snapshotId &&
    sameSession(before.session, projectedFrom.session) &&
    validSession(before.session) &&
    sameSession(before.session, after.session) &&
    commit.committed === true && commit.visible === true &&
    commit.xid === xid && validXid(xid) &&
    writers.every((writer) =>
      validSession(writer) && separate(before.session, writer)
    );
}

function effectiveCapture(
  pair: HistoricalPair,
  receipts: readonly Receipt[],
): Capture | null {
  if (
    pair.scope !== "A_synthetic_non_withdrawn_x_daily" ||
    pair.terminal?.state !== "dispatch_unknown"
  ) return null;
  const accepted = receipts.filter((r) => r.decision === "accepted");
  if (accepted.length !== 1) return null;
  const capture = normalizeCapture(accepted[0].capture);
  return capture && sameOrigin(pair.origin, capture.origin) ? capture : null;
}

// Called by a candidate ordinary-completion adapter under the same pair lock.
// The existing finish code is deliberately not replaced. If late evidence has
// been accepted, that history result is kept and no competing write is proposed.
export function blockOrdinaryCompletion(
  pair: HistoricalPair,
  receipts: readonly Receipt[],
): boolean {
  return pair.terminal !== null ||
    receipts.some((r) => r.decision === "accepted");
}

function decide(
  tx: PairTransaction,
  evidence: Evidence,
  writer: Connection,
  append: (receipt: Receipt) => void,
): Resolution {
  const pair = tx.historical;
  const c = evidence.capture;
  if (
    !sameSession(tx.session, writer) ||
    pair.scope !== "A_synthetic_non_withdrawn_x_daily" ||
    !independentRead(evidence, c.captureXid, tx.session, pair.originalWriter) ||
    !sameOrigin(pair.origin, c.origin) || !pair.terminal ||
    !["dispatch_unknown", "published", "started_not_dispatched_terminal"]
      .includes(pair.terminal.state)
  ) return "unknown";

  const exact = tx.receipts.find((r) => sameCapture(r.capture, c));
  if (exact) {
    return exact.decision === "accepted" ? "already_recorded" : "quarantined";
  }
  const accepted = effectiveCapture(pair, tx.receipts);
  const reusedId = tx.receipts.some((r) =>
    sameUuid(r.capture.evidenceId, c.evidenceId)
  );
  const publishedPostId = pair.terminal.state === "published"
    ? pair.terminal.providerPostId
    : accepted?.providerPostId;
  if (!reusedId && publishedPostId === c.providerPostId) {
    return "already_recorded";
  }

  const acceptedCount =
    tx.receipts.filter((r) => r.decision === "accepted").length;
  if (
    acceptedCount > 0 && !accepted && pair.terminal.state === "dispatch_unknown"
  ) return "unknown";
  const decision =
    reusedId || pair.terminal.state === "started_not_dispatched_terminal" ||
      publishedPostId !== undefined || acceptedCount !== 0
      ? "quarantined"
      : "accepted";
  append(Object.freeze({ decision, capture: c }));
  return decision;
}

export async function reconcile(
  suppliedAttemptId: string,
  suppliedEvidenceId: string,
  ports: ReconciliationPorts | null,
): Promise<Resolution> {
  const attemptId = canonicalUuid(suppliedAttemptId);
  const evidenceId = canonicalUuid(suppliedEvidenceId);
  if (
    ports?.scope !== "A_synthetic_non_withdrawn_x_daily" ||
    !attemptId || !evidenceId || !validSession(ports.writerSession) ||
    !ports.g4ReaderLogin || !ports.g3ReaderLogin ||
    ports.g4ReaderLogin === ports.g3ReaderLogin
  ) return "unknown";
  const writer = Object.freeze({ ...ports.writerSession });
  let evidence: Evidence;
  try {
    const observed = await ports.g4Read(attemptId); // selectors only; no caller-supplied post ID
    if (!observed) return "unknown";
    const snapshot = structuredClone(observed);
    const c = normalizeCapture(snapshot.capture);
    if (
      !c || c.evidenceId !== evidenceId || c.origin.attemptId !== attemptId ||
      snapshot.before.session.login !== ports.g4ReaderLogin ||
      !independentRead(snapshot, c.captureXid, writer)
    ) return "unknown";
    Object.freeze(c.origin);
    evidence = { ...snapshot, capture: Object.freeze(c) };
  } catch {
    return "unknown";
  }

  const { capture } = evidence;
  const work: {
    observations: number;
    decision?: Resolution;
    staged?: {
      receipt: Receipt;
      transaction: WriterTransaction;
    };
  } = { observations: 0 };
  let result: TransactionResult;
  try {
    result = await ports.commonTransaction(
      attemptId,
      capture.origin.permitId,
      (tx) => {
        if (++work.observations !== 1) return "unknown";
        if (!distinctWriteXid(tx.topLevelXid, capture)) {
          work.decision = "unknown";
          return work.decision;
        }
        const transaction = Object.freeze({
          session: Object.freeze({ ...tx.session }),
          topLevelXid: tx.topLevelXid,
        });
        work.decision = decide(tx, evidence, writer, (receipt) => {
          tx.append(journalRow(receipt, transaction.topLevelXid));
          work.staged = { receipt, transaction };
        });
        return work.decision;
      },
    );
  } catch {
    return "unknown"; // Ordinary failures provide no COMMIT ambiguity evidence.
  }
  if (
    work.observations !== 1 || !result || typeof result !== "object" ||
    result.kind === "rejected"
  ) return "unknown";
  if (result.kind === "committed") {
    return work.decision !== undefined && result.resolution === work.decision
      ? work.decision
      : "unknown";
  }

  // A no-write decision has no new receipt to recover. Verify the exact
  // transaction observed before COMMIT, not an older row for the evidence ID.
  const staged = work.staged;
  if (
    result.kind !== "commit_unknown" || !staged ||
    staged.receipt.decision !== work.decision ||
    result.transaction?.topLevelXid !== staged.transaction.topLevelXid ||
    !result.transaction.session ||
    !sameSession(result.transaction.session, staged.transaction.session)
  ) return "unknown";

  const xid = staged.transaction.topLevelXid;
  try {
    const read = await ports.g3Readback(
      attemptId,
      evidenceId,
      capture.receiptSha256,
      xid,
    );
    if (
      read && read.row.write_xid === xid &&
      read.before.session.login === ports.g3ReaderLogin &&
      independentRead(read, xid, writer, evidence.before.session)
    ) {
      const stored = readJournalReceipt(read.row);
      if (
        stored && stored.decision === staged.receipt.decision &&
        sameCapture(stored.capture, staged.receipt.capture)
      ) return stored.decision;
    }
  } catch {
    // Read failure remains unknown. Do not re-enter either writer or G4.
  }
  return "unknown";
}

export type HistoryRow = Readonly<{
  reservationId: string;
  status: "uncertain" | "published" | "planned" | "failed";
}>;
type HistorySnapshot = Readonly<{
  originalRow: HistoryRow;
  historical: HistoricalPair;
  receipts: readonly Receipt[];
}>;
export type HistoryReader = Readonly<{
  // Already authorized owner rows from one independent, consistent snapshot.
  scope: Pick<Origin, "ownerId" | "workspaceId" | "accountId">;
  list(): Promise<readonly HistorySnapshot[]>;
  get(reservationId: string): Promise<HistorySnapshot | null>;
}>;

function projectHistory(
  snapshot: HistorySnapshot,
  scope: HistoryReader["scope"],
) {
  const base = snapshot.originalRow;
  const capture = effectiveCapture(snapshot.historical, snapshot.receipts);
  if (
    base.status !== "uncertain" || !capture ||
    base.reservationId !== capture.origin.reservationId ||
    capture.origin.ownerId !== scope.ownerId ||
    capture.origin.workspaceId !== scope.workspaceId ||
    capture.origin.accountId !== scope.accountId
  ) return base;
  return { ...base, status: "synthetic_published" as const };
}

export async function listReconciledHistory(reader: HistoryReader) {
  return (await reader.list()).map((snapshot) =>
    projectHistory(snapshot, reader.scope)
  );
}

export async function getReconciledHistory(
  reader: HistoryReader,
  reservationId: string,
) {
  const snapshot = await reader.get(reservationId);
  return snapshot?.originalRow.reservationId === reservationId
    ? projectHistory(snapshot, reader.scope)
    : null;
}
