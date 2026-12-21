// Pure AI-only splice candidate. The database writer, reader and mark port are unregistered.
import {
  type G3SaveProof,
  type G3SaveReceipt,
  isPositivePgBigint,
  matchesG3Save,
  sha256Text,
} from "../postona_ai_autopilot_offline/g3-ai-save.NON_APPLY.ts";
import type {
  AutoGenerationClaim,
  AutoRun,
  StoredAutoRun,
} from "../postona_ai_autopilot_offline/automation.ts";
import type { PreparedAiStart } from "../postona_ai_autopilot_offline/g5-ai-start.NON_APPLY.ts";
import type { LockedAiAttempt } from "../postona_ai_autopilot_offline/ai-prepared-attempt.NON_APPLY.ts";
import { canonicalJstToUtcMs } from "../postona_ai_autopilot_offline/auto-off-writer.NON_APPLY.ts";
import {
  type G4AiVerdictEvidence,
  verifyG4AiVerdict,
} from "../postona_ai_autopilot_offline/g4-ai-verdict.NON_APPLY.ts";
import { g3CredentialGeneration } from "../../functions/_shared/postona_reservations/credential_generation_derivation.ts";
import {
  type Approval,
  type LockedAuthority,
  readOwnerSaveConsent,
} from "../postona_ai_g5_consent/owner-consent.NON_APPLY.ts";

export type PersonalLocked = Readonly<{
  mode: "synthetic";
  isolation: "read committed";
  personalGeneration: string;
  workerVerdict: string;
  boundOwnerEpoch: null;
  consent: LockedAuthority;
  approval: Approval | null;
  x: Readonly<{
    epoch: string;
    credentialGeneration: string;
    publishing: boolean;
    connected: boolean;
    verified: boolean;
    code: string;
  }>;
}>;

export type PersonalSavePlan = Readonly<{
  proof: G3SaveProof;
  personalGeneration: string;
  boundLifecycleVersion: string;
  boundOwnerEpoch: null;
  stableWeekKey: readonly [string, "x", string, string];
}>;

export type PersonalClaim =
  & AutoGenerationClaim
  & Readonly<{ personalGeneration: string }>;

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const hash = /^[0-9a-f]{64}$/u;
const xid = /^[1-9][0-9]*$/u;
const significant = (n: number) => Number.isSafeInteger(n) && n > 0;
const jstOffsetMs = 9 * 60 * 60 * 1000;
const weekMs = 7 * 24 * 60 * 60 * 1000;

export async function preparePersonalSave(
  run: AutoRun,
  claim: PersonalClaim,
  locked: PersonalLocked | null,
): Promise<PersonalSavePlan | null> {
  const { id, account, cycle, body, materialId, scheduledAt } = run;
  if (
    locked?.mode !== "synthetic" || locked.isolation !== "read committed" ||
    locked.workerVerdict !== "active" || locked.boundOwnerEpoch !== null ||
    typeof locked.consent?.lifecycleVersion !== "bigint" ||
    !locked.approval?.connection || !locked.x ||
    locked.x.connected !== true || locked.x.publishing !== true ||
    locked.x.verified !== true || locked.x.code !== "VERIFIED" ||
    !isPositivePgBigint(locked.x.epoch) ||
    locked.x.credentialGeneration !== `g4x1:${locked.x.epoch}` ||
    !uuid.test(id) || id !== claim.runId ||
    account.userId !== claim.account.userId ||
    account.workspaceId !== claim.account.workspaceId ||
    account.accountId !== claim.account.accountId ||
    account.generation !== claim.account.generation ||
    cycle.workspaceId !== account.workspaceId ||
    cycle.workspaceId !== claim.cycle.workspaceId || cycle.provider !== "x" ||
    claim.cycle.provider !== cycle.provider ||
    cycle.platformUserId !== claim.cycle.platformUserId ||
    cycle.platformUserId !== locked.consent.connection?.xUserId ||
    run.weekFrom !== cycle.weekFrom ||
    cycle.weekFrom !== claim.cycle.weekFrom ||
    run.consentId !== claim.consentId || !body.trim() || !materialId.trim() ||
    !isPositivePgBigint(claim.settingsVersion) ||
    (claim.revocationVersion !== "0" &&
      !isPositivePgBigint(claim.revocationVersion))
  ) return null;

  const lifecycle = locked.consent.lifecycleVersion.toString();
  if (
    !isPositivePgBigint(lifecycle) ||
    locked.personalGeneration !== `g5pv:${lifecycle}` ||
    claim.personalGeneration !== locked.personalGeneration ||
    await g3CredentialGeneration("x", locked.x.credentialGeneration) !==
      account.generation
  ) return null;

  const authority = readOwnerSaveConsent(
    {
      scope: {
        ownerId: account.userId,
        workspaceId: account.workspaceId,
        accountId: account.accountId,
      },
      approvalId: claim.consentId,
      generation: claim.account.generation,
      settingsVersion: BigInt(claim.settingsVersion),
      revocationVersion: BigInt(claim.revocationVersion),
      lifecycleVersion: locked.consent.lifecycleVersion,
      weekFrom: run.weekFrom,
    },
    locked.consent,
    locked.approval,
  );
  const weekStart = canonicalJstToUtcMs(run.weekFrom, 0);
  if (
    !authority || !locked.approval || weekStart === null ||
    !Number.isFinite(weekStart) ||
    new Date(weekStart + jstOffsetMs).getUTCDay() !== 1
  ) return null;
  const weekEnd = weekStart + weekMs;
  const scheduledMs = Date.parse(scheduledAt);
  const { expiresAtMs } = locked.approval;
  if (
    !Number.isFinite(scheduledMs) ||
    new Date(scheduledMs).toISOString() !== scheduledAt ||
    !Number.isSafeInteger(expiresAtMs) || expiresAtMs > weekEnd ||
    scheduledMs < weekStart || scheduledMs >= weekEnd ||
    scheduledMs >= expiresAtMs
  ) return null;

  const contentSha256 = await sha256Text(body);
  const stableWeekKey = [
    cycle.workspaceId,
    "x",
    cycle.platformUserId,
    cycle.weekFrom,
  ] as const;
  const inputSha256 = await sha256Text(JSON.stringify([
    "postona-ai-save-personal-v2",
    id,
    account.userId,
    ...stableWeekKey,
    account.accountId,
    account.generation,
    run.consentId,
    authority.revocationVersion,
    locked.personalGeneration,
    authority.settingsVersion,
    locked.approval.contentRevision,
    materialId,
    scheduledAt,
    contentSha256,
  ]));
  return {
    proof: {
      runId: id,
      contentSha256,
      inputSha256,
      revocationVersion: authority.revocationVersion,
      settingsVersion: authority.settingsVersion,
    },
    stableWeekKey,
    personalGeneration: locked.personalGeneration,
    boundLifecycleVersion: lifecycle,
    boundOwnerEpoch: null,
  };
}

type Session = Readonly<{
  clusterFingerprint: string;
  databaseOid: number;
  socketFingerprint: string;
  backendPid: number;
}>;

export type PersonalHistorySnapshot = Readonly<{
  mode: "synthetic";
  reader: Session;
  readerReadonly: true;
  readerIsolation: "repeatable read";
  ownerScopeVerified: true;
  boundOwnerEpoch: null;
  boundLifecycleVersion: string;
  markerReservationId: string;
  receipt: G3SaveReceipt;
}>;

export type IndependentSaveRead =
  & PersonalHistorySnapshot
  & Readonly<{
    writer: Session;
    writerTopLevelXid: string;
    observedXid: string;
    txStatus: "committed";
    visibleInSnapshot: true;
  }>;

// The read-only query joins the canonical reservation, marker and binding
// under a single committed snapshot. Retained transaction status is irrelevant.
export function matchesPersonalHistorySnapshot(
  plan: Pick<PersonalSavePlan, "proof" | "boundLifecycleVersion">,
  expected: G3SaveReceipt,
  snapshot: PersonalHistorySnapshot | null,
): boolean {
  return snapshot?.mode === "synthetic" &&
    !!snapshot.reader && hash.test(snapshot.reader.clusterFingerprint) &&
    significant(snapshot.reader.databaseOid) &&
    hash.test(snapshot.reader.socketFingerprint) &&
    significant(snapshot.reader.backendPid) &&
    snapshot.readerReadonly === true &&
    snapshot.readerIsolation === "repeatable read" &&
    snapshot.ownerScopeVerified === true &&
    snapshot.boundOwnerEpoch === null &&
    snapshot.boundLifecycleVersion === plan.boundLifecycleVersion &&
    matchesG3Save(expected, plan.proof) &&
    snapshot.receipt?.reservationId === expected.reservationId &&
    snapshot.markerReservationId === expected.reservationId &&
    matchesG3Save(snapshot.receipt, expected);
}

// Immediate recovery also verifies an independent session and the writer XID.
export function comparePersonalSaveRead(
  plan: Pick<PersonalSavePlan, "proof" | "boundLifecycleVersion">,
  writerReceipt: G3SaveReceipt,
  observation: IndependentSaveRead | null,
) {
  const refusal = {
    status: "REFUSED",
    database: "NOT_RUN",
    launch_allowed: false,
  } as const;
  if (
    !observation?.writer ||
    !matchesPersonalHistorySnapshot(plan, writerReceipt, observation) ||
    observation.txStatus !== "committed" ||
    observation.visibleInSnapshot !== true ||
    !xid.test(observation.writerTopLevelXid) ||
    observation.writerTopLevelXid !== observation.observedXid
  ) return refusal;
  const { writer, reader } = observation;
  if (
    !hash.test(writer.clusterFingerprint) ||
    writer.clusterFingerprint !== reader.clusterFingerprint ||
    !significant(writer.databaseOid) ||
    writer.databaseOid !== reader.databaseOid ||
    !hash.test(writer.socketFingerprint) ||
    writer.socketFingerprint !== reader.socketFingerprint ||
    !significant(writer.backendPid) || !significant(reader.backendPid) ||
    writer.backendPid === reader.backendPid
  ) return refusal;
  return { ...refusal, status: "SYNTHETIC_MATCH" as const };
}

export async function canStartPersonal(
  prepared: PreparedAiStart,
  held: PersonalLocked | null,
  claim: PersonalClaim,
  evidence:
    | Readonly<{
      receipt: IndependentSaveRead;
      reservation: StoredAutoRun;
      reservationStatus: "claimed" | "unavailable";
      attempt: LockedAiAttempt;
      xVerdict: G4AiVerdictEvidence;
      leaseExpiresAtMs: number;
      openPermit: boolean;
    }>
    | null,
): Promise<boolean> {
  if (
    !held || !evidence?.reservation || evidence.openPermit !== true ||
    evidence.reservationStatus !== "claimed"
  ) {
    return false;
  }
  const { run } = prepared;
  const { attempt, reservation } = evidence;
  const plan = await preparePersonalSave(run, claim, held);
  const storedPlan = await preparePersonalSave(reservation, claim, held);
  const receipt = run.saveReceipt;
  return !!plan && !!storedPlan && !!receipt &&
    matchesG3Save(receipt, plan.proof) &&
    matchesG3Save(receipt, storedPlan.proof) &&
    run.reservationId === receipt.reservationId &&
    reservation.reservationId === receipt.reservationId &&
    comparePersonalSaveRead(plan, receipt, evidence.receipt).status ===
      "SYNTHETIC_MATCH" &&
    matchesG3Save(reservation.saveReceipt, receipt) &&
    attempt?.phase === "prepared" && attempt.provider === "x" &&
    attempt.id === prepared.attemptId &&
    attempt.instanceId === prepared.instanceId &&
    attempt.reservationId === run.reservationId &&
    attempt.ownerId === run.account.userId &&
    attempt.leaseToken === prepared.leaseToken &&
    attempt.preparedBodySha256 === receipt.contentSha256 &&
    held.consent.nowMs >= Date.parse(run.scheduledAt) &&
    Number.isSafeInteger(evidence.leaseExpiresAtMs) &&
    evidence.leaseExpiresAtMs > held.consent.nowMs &&
    await verifyG4AiVerdict(prepared, evidence.xVerdict);
}
