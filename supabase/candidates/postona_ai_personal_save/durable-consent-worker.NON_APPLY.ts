// Candidate binding to the existing X Worker test lane. No service credentials or live port.
import {
  createWorkerHandler,
  type WorkerHttpOverrides,
} from "../../functions/postona-x-reservation-worker/http.ts";
import type { ClaimedReservation } from "../../functions/_shared/postona_reservations/worker.ts";
import type {
  BoundReservationDeliveryStore,
  OfflineXFinalStart,
} from "../../functions/_shared/postona_reservations/x_bound_delivery.ts";
import { canonicalJstToUtcMs } from "../postona_ai_autopilot_offline/auto-off-writer.NON_APPLY.ts";
import {
  isPositivePgBigint,
  sha256Text,
} from "../postona_ai_autopilot_offline/g3-ai-save.NON_APPLY.ts";

type Authority = Readonly<{
  ownerId: string;
  workspaceId: string;
  accountId: string;
  xUserId: string;
  credentialGeneration: string;
  lifecycleVersion: string;
  stopEpoch: string;
  effectiveStopGeneration: string;
  settingsGeneration: string;
  stateRowGeneration: string;
  settingsVersion: string;
  revocationVersion: string;
  contentRevision: string;
  termsSha256: string;
}>;

export type DurableConsent =
  & Authority
  & Readonly<{
    id: string;
    approvedAtMs: number;
  }>;

export type CurrentAuthority =
  & Authority
  & Readonly<{
    activeConsentId: string | null;
    nowMs: number;
    lifecycle: "active" | "stopped" | "deleting" | "unknown";
    commonStop: "open" | "stopped" | "unknown";
    verifiedX: boolean;
    publishing: boolean;
    pendingOff: boolean;
  }>;

export type Occurrence = Readonly<{
  runId: string;
  reservationId: string;
  leaseToken: string;
  consentId: string;
  stateRowGeneration: string;
  weekFrom: string;
  scheduledAt: string;
  contentSha256: string;
  workspaceId: string;
  accountId: string;
  xUserId: string;
  credentialGeneration: string;
}>;

export type LockedStart = Readonly<{
  consent: DurableConsent;
  current: CurrentAuthority;
  writerFence: LockedWriterFence | null;
  occurrence: Occurrence;
}>;

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const sha = /^[0-9a-f]{64}$/u;
const version = (value: string) => value === "0" || isPositivePgBigint(value);
const weekMs = 7 * 24 * 60 * 60 * 1000;
const jstMs = 9 * 60 * 60 * 1000;
const authorityFields = [
  "ownerId",
  "workspaceId",
  "accountId",
  "xUserId",
  "credentialGeneration",
  "lifecycleVersion",
  "stopEpoch",
  "effectiveStopGeneration",
  "settingsGeneration",
  "stateRowGeneration",
  "settingsVersion",
  "revocationVersion",
  "contentRevision",
  "termsSha256",
] as const satisfies readonly (keyof Authority)[];

// Only the synthetic owner transaction returns this projection today. A
// client preview, open marker or shared row read cannot issue a writer fence.
export type LockedWriterFence =
  & Authority
  & Readonly<{ mode: "synthetic_locked" }>;
type ConfirmationExpectation = Pick<
  Authority,
  | "accountId"
  | "settingsVersion"
  | "termsSha256"
  | "revocationVersion"
  | "effectiveStopGeneration"
  | "settingsGeneration"
  | "stateRowGeneration"
>;

function hasCurrentWriterFence(
  current: CurrentAuthority,
  writerFence: LockedWriterFence | null,
) {
  return writerFence?.mode === "synthetic_locked" &&
    uuid.test(current.ownerId) && !!current.workspaceId &&
    !!current.accountId &&
    sha.test(current.credentialGeneration) && sha.test(current.termsSha256) &&
    isPositivePgBigint(current.settingsVersion) &&
    isPositivePgBigint(current.lifecycleVersion) &&
    version(current.stopEpoch) && version(current.revocationVersion) &&
    isPositivePgBigint(writerFence.effectiveStopGeneration) &&
    isPositivePgBigint(writerFence.settingsGeneration) &&
    isPositivePgBigint(writerFence.stateRowGeneration) &&
    authorityFields.every((field) => current[field] === writerFence[field]) &&
    current.lifecycle === "active" && current.commonStop === "open" &&
    current.verifiedX === true && current.publishing === true &&
    current.pendingOff === false;
}

/** Check a presented preview against the observation inside the confirmation lock. */
export function acceptsDurableConfirmation(
  expected: ConfirmationExpectation,
  current: CurrentAuthority,
  writerFence: LockedWriterFence | null,
): boolean {
  return hasCurrentWriterFence(current, writerFence) &&
    expected.accountId === current.accountId &&
    expected.settingsVersion === current.settingsVersion &&
    sha.test(expected.termsSha256) &&
    expected.termsSha256 === current.termsSha256 &&
    expected.revocationVersion === current.revocationVersion &&
    expected.effectiveStopGeneration === current.effectiveStopGeneration &&
    expected.settingsGeneration === current.settingsGeneration &&
    expected.stateRowGeneration === current.stateRowGeneration;
}

// No week or expiry is placed on an approval. A week belongs to the G3 occurrence.
export async function acceptsDurableStart(
  claim: Readonly<ClaimedReservation>,
  generation: string,
  observed: LockedStart | null,
) {
  if (!observed?.consent || !observed.current || !observed.occurrence) {
    return false;
  }
  const { consent, current, occurrence } = observed;
  if (
    !uuid.test(consent.id) || !uuid.test(consent.ownerId) ||
    !consent.workspaceId || !consent.accountId || !consent.xUserId ||
    !sha.test(generation) || !sha.test(consent.termsSha256) ||
    !sha.test(occurrence.contentSha256) ||
    current.activeConsentId !== consent.id ||
    occurrence.consentId !== consent.id ||
    occurrence.stateRowGeneration !== consent.stateRowGeneration ||
    !hasCurrentWriterFence(current, observed.writerFence) ||
    !isPositivePgBigint(consent.lifecycleVersion) ||
    !isPositivePgBigint(consent.settingsVersion) ||
    !version(consent.revocationVersion) || !version(consent.stopEpoch) ||
    !Number.isSafeInteger(consent.approvedAtMs) ||
    !Number.isSafeInteger(current.nowMs) ||
    current.nowMs < consent.approvedAtMs ||
    !authorityFields.every((field) => consent[field] === current[field]) ||
    !uuid.test(occurrence.runId) || !uuid.test(occurrence.reservationId) ||
    !uuid.test(occurrence.leaseToken) ||
    occurrence.reservationId !== claim.reservationId ||
    occurrence.runId === occurrence.reservationId ||
    occurrence.leaseToken !== claim.leaseToken ||
    occurrence.accountId !== claim.socialAccountId ||
    occurrence.accountId !== consent.accountId ||
    occurrence.workspaceId !== consent.workspaceId ||
    occurrence.xUserId !== consent.xUserId ||
    occurrence.credentialGeneration !== generation ||
    generation !== consent.credentialGeneration
  ) return false;

  const weekStart = canonicalJstToUtcMs(occurrence.weekFrom, 0);
  const due = Date.parse(occurrence.scheduledAt);
  return weekStart !== null &&
    new Date(weekStart + jstMs).getUTCDay() === 1 &&
    Number.isFinite(due) &&
    new Date(due).toISOString() === occurrence.scheduledAt &&
    due >= consent.approvedAtMs && due >= weekStart &&
    due < weekStart + weekMs &&
    due <= current.nowMs &&
    await sha256Text(claim.body) === occurrence.contentSha256;
}

type SimulatedBroker = Readonly<{
  transport: "simulated";
  // Mirrors the broker's required atomic start transaction. The broker owns
  // the snapshot/permit, then the single publisher call and receipt. No split
  // client-side consent lookup followed by a direct publisher.
  submitUnderFence(
    request: Readonly<{ reservationId: string; leaseToken: string }>,
    recheck: (observation: LockedStart | null) => Promise<boolean>,
    signal?: AbortSignal,
  ): ReturnType<OfflineXFinalStart>;
}>;

export function bindDurableConsentToWorker(
  env: { get(name: string): string | undefined },
  simulated?: Readonly<{
    store: BoundReservationDeliveryStore;
    credentials: NonNullable<WorkerHttpOverrides["credentials"]>;
    broker: SimulatedBroker;
  }>,
) {
  if (!simulated || simulated.broker.transport !== "simulated") {
    // The exact existing Worker keeps the default disabled/no-dependencies path.
    return createWorkerHandler(env, { enabled: false });
  }
  return createWorkerHandler(env, {
    enabled: true,
    credentials: simulated.credentials,
    offlineFinalStart: {
      transport: "simulated",
      store: simulated.store,
      submit: (claim, { generation }, signal) =>
        simulated.broker.submitUnderFence(
          { reservationId: claim.reservationId, leaseToken: claim.leaseToken },
          (observation) => acceptsDurableStart(claim, generation, observation),
          signal,
        ),
    },
  });
}
