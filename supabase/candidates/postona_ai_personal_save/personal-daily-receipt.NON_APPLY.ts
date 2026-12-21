import { personalXPostingClass } from "./personal-daily-x-quota.NON_APPLY.ts";
// Fixture-only owner transaction and independent recovery. No sender or live port.
import type {
  AutoGenerationClaim,
  AutoPolicy,
  AutoRun,
} from "../postona_ai_autopilot_offline/automation.ts";
import {
  type G3SaveProof,
  type G3SaveReceipt,
  isPositivePgBigint,
  matchesG3Save,
  sha256Text,
} from "../postona_ai_autopilot_offline/g3-ai-save.NON_APPLY.ts";
import type { DurableSealIntent } from "./durable-save-intent.NON_APPLY.ts";
import {
  comparePersonalSaveRead,
  type IndependentSaveRead,
} from "./personal-save.NON_APPLY.ts";
import {
  allowsDailyIssuance,
  type DailyIssuanceFence,
  matchesLockedPersonalOccurrence,
  personalDailyConsentedFrequency,
  type PersonalPostingObservation,
  preparePersonalPostingSave,
  type StoredPersonalOccurrence,
} from "./personal-posting-consent.NON_APPLY.ts";

export type DailyDebit = Readonly<{
  occurrenceId: string;
  runId: string;
  weekFrom: string;
  slot: number;
  limit: number;
  epoch: string;
}>;

type DailySaveEvidence =
  & Readonly<{
    authority: PersonalPostingObservation;
    policy: AutoPolicy;
    occurrence: StoredPersonalOccurrence;
    debit: DailyDebit;
    scopeEpoch: string;
  }>
  & DailyIssuanceFence;

type CanonicalRow = Readonly<{
  reservationId: string;
  ownerId: string;
  workspaceId: string;
  accountId: string;
  scheduledAt: string;
  body: string;
  contentSha256: string;
}>;

type DailyReceipt = Readonly<{
  receipt: G3SaveReceipt;
  // The independent projection obtains these from the locked save binding,
  // never from the caller's expected scope.
  scope: DurableSealIntent["scope"];
  intentSha256: string;
  dailyIntentSha256: string;
  occurrenceId: string;
  debit: DailyDebit;
  writerTopLevelXid: string;
}>;

export type DailyPrepared = Readonly<{
  intent: DurableSealIntent;
  dailyIntentSha256: string;
  debit: DailyDebit;
  writer: IndependentSaveRead["writer"];
  writerTopLevelXid: string;
}>;

export type DailyReceiptRead = Readonly<{
  record: DailyReceipt;
  canonical: CanonicalRow;
  settled: Readonly<
    { reservationId: string; dailyIntentSha256: string; debit: DailyDebit }
  >;
  observation: IndependentSaveRead;
}>;

type DailySettlement = Readonly<{
  runId: string;
  occurrenceId: string;
  reservationId: string;
  dailyIntentSha256: string;
  writerTopLevelXid: string;
}>;

type OwnerTransaction = Readonly<{
  transport: "simulated";
  locked(): DailySaveEvidence | null;
  writer: IndependentSaveRead["writer"];
  writerTopLevelXid: string;
  // Both calls use the writer's reserved transaction. The final call must
  // reread the staged canonical row before writing either receipt or marker.
  insertCanonical(prepared: DailyPrepared, body: string): Promise<CanonicalRow>;
  settleWithReservation(record: DailyReceipt): Promise<DailySettlement | null>;
}>;

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

function sameDebit(left: DailyDebit, right: DailyDebit) {
  return left.occurrenceId === right.occurrenceId &&
    left.runId === right.runId &&
    left.weekFrom === right.weekFrom && left.slot === right.slot &&
    left.limit === right.limit && left.epoch === right.epoch;
}

export function dailyCommitDigest(intentSha256: string, debit: DailyDebit) {
  return sha256Text(JSON.stringify([
    "postona-personal-daily-commit-v1",
    intentSha256,
    debit.occurrenceId,
    debit.runId,
    debit.weekFrom,
    debit.slot,
    debit.limit,
    debit.epoch,
  ]));
}

async function matchesCanonical(prepared: DailyPrepared, row: CanonicalRow) {
  const { intent, debit } = prepared;
  return uuid.test(row.reservationId) && row.reservationId !== debit.runId &&
    row.reservationId !== debit.occurrenceId &&
    row.ownerId === intent.scope.ownerId &&
    row.workspaceId === intent.scope.workspaceId &&
    row.accountId === intent.scope.accountId &&
    row.scheduledAt === intent.scheduledAt &&
    row.contentSha256 === intent.expectedSave.proof.contentSha256 &&
    typeof row.body === "string" &&
    await sha256Text(row.body) === row.contentSha256;
}

// xid8 is unsigned 64-bit; accept only exact, normal transaction IDs.
export function isDailyWriterXid(value: unknown): value is string {
  return typeof value === "string" && /^[1-9][0-9]{0,19}$/u.test(value) &&
    BigInt(value) >= 3n && BigInt(value) <= 18446744073709551615n;
}

/** Staged receipt only. A caller must abort its transaction if this throws. */
export async function stagePersonalDailySave(
  requestedOccurrenceId: string,
  runInput: AutoRun,
  claimed: AutoGenerationClaim,
  expectedProof: G3SaveProof,
  tx: OwnerTransaction | null = null,
): Promise<
  Readonly<{ prepared: DailyPrepared; receipt: G3SaveReceipt }> | null
> {
  if (tx?.transport !== "simulated") return null;
  const { writerTopLevelXid } = tx;
  if (!isDailyWriterXid(writerTopLevelXid)) return null;
  const writer = Object.freeze({ ...tx.writer });
  const held = structuredClone(tx.locked());
  const run = structuredClone(runInput);
  if (!held || !allowsDailyIssuance(held)) return null;
  const { occurrence, debit, authority } = held;
  if (
    !uuid.test(requestedOccurrenceId) ||
    occurrence.id !== requestedOccurrenceId ||
    debit.occurrenceId !== occurrence.id || debit.runId !== run.id ||
    debit.runId === debit.occurrenceId || debit.weekFrom !== run.weekFrom ||
    occurrence.scheduledAt !== run.scheduledAt ||
    claimed.dailyOccurrence?.id !== occurrence.id ||
    claimed.dailyOccurrence?.scheduledAt !== occurrence.scheduledAt ||
    !isPositivePgBigint(debit.epoch) || debit.epoch !== held.scopeEpoch ||
    !Number.isSafeInteger(debit.slot) || debit.slot < 1 ||
    !Number.isSafeInteger(debit.limit) || debit.slot > debit.limit ||
    debit.limit !== personalDailyConsentedFrequency(authority) ||
    personalXPostingClass(run.body) !== "plain" ||
    !matchesLockedPersonalOccurrence(
      { id: requestedOccurrenceId, scheduledAt: run.scheduledAt },
      occurrence,
      held.policy,
      authority,
    )
  ) return null;
  const intent = await preparePersonalPostingSave(run, claimed, authority);
  if (!intent) return null;
  const { scope, consent } = intent;
  const fields = [
    "ownerId",
    "workspaceId",
    "accountId",
    "xUserId",
    "credentialGeneration",
    "consentId",
  ] as const;
  if (
    fields.some((key) => occurrence[key] !== scope[key]) ||
    occurrence.termsSha256 !== consent.termsSha256
  ) return null;
  const proof = intent.expectedSave.proof;
  if (
    Object.entries(proof).some(([key, value]) =>
      expectedProof[key as keyof G3SaveProof] !== value
    )
  ) return null;

  const dailyIntentSha256 = await dailyCommitDigest(intent.intentSha256, debit);
  const prepared = Object.freeze({
    intent,
    dailyIntentSha256,
    debit: Object.freeze(debit),
    writer,
    writerTopLevelXid,
  });
  const canonical = await tx.insertCanonical(prepared, run.body);
  if (!await matchesCanonical(prepared, canonical)) {
    throw new Error("DAILY_CANONICAL_MISMATCH");
  }
  const receipt = Object.freeze({
    ...proof,
    reservationId: canonical.reservationId,
  });
  const record = Object.freeze({
    receipt,
    scope: Object.freeze({ ...scope }),
    intentSha256: intent.intentSha256,
    dailyIntentSha256,
    occurrenceId: debit.occurrenceId,
    debit,
    writerTopLevelXid: prepared.writerTopLevelXid,
  });
  const settled = await tx.settleWithReservation(record);
  if (
    !settled || settled.runId !== debit.runId ||
    settled.occurrenceId !== debit.occurrenceId ||
    settled.reservationId !== canonical.reservationId ||
    settled.dailyIntentSha256 !== dailyIntentSha256 ||
    settled.writerTopLevelXid !== writerTopLevelXid
  ) throw new Error("DAILY_SETTLEMENT_UNVERIFIED");
  return { prepared, receipt };
}

/** An explicit read-only recovery. No issue, budget mutation, retry, or send type. */
export async function readPersonalDailyReceipt(
  prepared: DailyPrepared,
  reader:
    | Readonly<{
      transport: "simulated";
      read(prepared: DailyPrepared): Promise<DailyReceiptRead | null>;
    }>
    | null = null,
) {
  if (
    reader?.transport !== "simulated" ||
    !isDailyWriterXid(prepared.writerTopLevelXid)
  ) return null;
  try {
    const read = await reader.read(prepared);
    if (!read) return null;
    const { intent, debit, dailyIntentSha256, writer, writerTopLevelXid } =
      prepared;
    const { record, canonical, settled, observation } = read;
    if (
      intent.scope.runId !== debit.runId ||
      record.intentSha256 !== intent.intentSha256 ||
      Object.entries(intent.scope).some(([key, value]) =>
        record.scope[key as keyof typeof intent.scope] !== value
      ) ||
      await dailyCommitDigest(intent.intentSha256, debit) !==
        dailyIntentSha256 ||
      record.occurrenceId !== debit.occurrenceId ||
      !sameDebit(record.debit, debit) || !sameDebit(settled.debit, debit) ||
      record.dailyIntentSha256 !== dailyIntentSha256 ||
      settled.dailyIntentSha256 !== dailyIntentSha256 ||
      record.writerTopLevelXid !== writerTopLevelXid ||
      observation.writerTopLevelXid !== writerTopLevelXid ||
      observation.writer.backendPid !== writer.backendPid ||
      observation.writer.databaseOid !== writer.databaseOid ||
      observation.writer.clusterFingerprint !== writer.clusterFingerprint ||
      observation.writer.socketFingerprint !== writer.socketFingerprint ||
      !matchesG3Save(record.receipt, intent.expectedSave.proof) ||
      record.receipt.reservationId !== settled.reservationId ||
      record.receipt.reservationId !== canonical.reservationId ||
      !await matchesCanonical(prepared, canonical) ||
      comparePersonalSaveRead(intent.expectedSave, record.receipt, observation)
          .status !== "SYNTHETIC_MATCH"
    ) return null;
    return Object.freeze({
      reservationId: canonical.reservationId,
      runId: debit.runId,
      occurrenceId: debit.occurrenceId,
      launchAllowed: false as const,
    });
  } catch {
    return null;
  }
}
