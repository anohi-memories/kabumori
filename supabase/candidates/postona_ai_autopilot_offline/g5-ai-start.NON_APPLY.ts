// AI-specific Common Stop mark contract. No production lock adapter is registered.
import type {
  AutoAdmissionSnapshot,
  AutoGenerationClaim,
  StoredAutoRun,
} from "./automation.ts";
import { isCurrentAutoConsent } from "./auto-off-writer.NON_APPLY.ts";
import type { LockedAiAttempt } from "./ai-prepared-attempt.NON_APPLY.ts";
import {
  matchesG3Save,
  matchesG3SavedPayload,
} from "./g3-ai-save.NON_APPLY.ts";
import {
  type G4AiVerdictEvidence,
  verifyG4AiVerdict,
} from "./g4-ai-verdict.NON_APPLY.ts";

export type PreparedAiStart = Readonly<{
  attemptId: string;
  instanceId: string;
  leaseToken: string;
  run: StoredAutoRun;
}>;

export type LockedAiStart =
  & Pick<
    AutoAdmissionSnapshot,
    "now" | "policy" | "approval" | "authority" | "g3Authority"
  >
  & Readonly<{
    // Read with the start lock, independently of the outbound payload.
    attempt: LockedAiAttempt | null;
    lifecycle: "active" | "denied" | "unknown";
    claim: AutoGenerationClaim;
    reservation: StoredAutoRun;
    reservationState: "claimed" | "unavailable";
    leaseExpiresAtMs: number;
    saveState: "confirmed" | "pending" | "unknown";
    xVerdict: G4AiVerdictEvidence | null;
  }>;

export type AiStartUnderLock = (
  target: PreparedAiStart,
  allow: (current: LockedAiStart | null) => Promise<boolean>,
) => Promise<"started" | "refused" | "unknown">;
// The DB port must check login/common account, then controls under FOR UPDATE.
// It supplies current canonical evidence there, holds the fences during allow,
// and then checks the still-open permit and commits the prepared->started
// transition in that same transaction. Only a definite commit returns started.
// Reading outside the transaction or forwarding an arbitrary mark is invalid.

function sameAccount(
  left: StoredAutoRun["account"],
  right: StoredAutoRun["account"],
) {
  return left.userId === right.userId &&
    left.workspaceId === right.workspaceId &&
    left.accountId === right.accountId && left.generation === right.generation;
}

function sameCycle(
  left: StoredAutoRun["cycle"],
  right: StoredAutoRun["cycle"],
) {
  return left.workspaceId === right.workspaceId &&
    left.provider === right.provider &&
    left.platformUserId === right.platformUserId &&
    left.weekFrom === right.weekFrom;
}

async function eligible(
  target: PreparedAiStart,
  current: LockedAiStart | null,
) {
  if (!current || !isCurrentAutoConsent(current)) return false;
  const { run } = target;
  const { attempt, reservation, claim, policy, authority } = current;
  const expected = run.saveReceipt;
  if (
    !expected || expected.runId !== run.id ||
    expected.reservationId !== run.reservationId ||
    current.lifecycle !== "active" || current.saveState !== "confirmed" ||
    current.reservationState !== "claimed" ||
    !Number.isSafeInteger(current.leaseExpiresAtMs) ||
    current.leaseExpiresAtMs <= current.now ||
    !attempt || attempt.phase !== "prepared" || attempt.provider !== "x" ||
    attempt.ownerId !== run.account.userId || attempt.id !== target.attemptId ||
    attempt.instanceId !== target.instanceId ||
    attempt.leaseToken !== target.leaseToken ||
    attempt.reservationId !== run.reservationId ||
    attempt.preparedBodySha256 !== expected.contentSha256 ||
    reservation.id !== run.id ||
    reservation.reservationId !== run.reservationId ||
    !sameAccount(reservation.account, run.account) ||
    !sameCycle(reservation.cycle, run.cycle) ||
    !matchesG3Save(reservation.saveReceipt, expected) ||
    claim.runId !== run.id || !sameAccount(claim.account, run.account) ||
    !sameCycle(claim.cycle, run.cycle) ||
    claim.consentId !== run.consentId ||
    claim.revocationVersion !== expected.revocationVersion ||
    !sameAccount(policy.account, run.account) ||
    policy.consentId !== run.consentId ||
    policy.weekFrom !== run.weekFrom ||
    authority.revocationVersion !== expected.revocationVersion
  ) return false;

  // The prepared-attempt digest and the recomputed G3 and outbound digests
  // must all equal the same confirmed receipt.
  return await matchesG3SavedPayload(
    reservation,
    claim,
    current.g3Authority,
    expected,
  ) &&
    await matchesG3SavedPayload(run, claim, current.g3Authority, expected) &&
    await verifyG4AiVerdict(target, current.xVerdict);
}

export function createG5AiStartGuard(withLock?: AiStartUnderLock) {
  return async (prepared: PreparedAiStart): Promise<boolean> => {
    if (!withLock) return false;
    const target = structuredClone(prepared);
    let observations = 0;
    let approved = false;
    const outcome = await withLock(
      structuredClone(target),
      async (snapshot) => {
        if (++observations !== 1) return false;
        approved = await eligible(
          target,
          snapshot && structuredClone(snapshot),
        );
        return approved && observations === 1;
      },
    );
    if (outcome === "refused") return false;
    if (outcome === "started" && observations === 1 && approved) return true;
    // The broker maps a lost or invalid acknowledgment to unknown, with no send.
    throw new Error("AI_START_OUTCOME_UNCONFIRMED");
  };
}
