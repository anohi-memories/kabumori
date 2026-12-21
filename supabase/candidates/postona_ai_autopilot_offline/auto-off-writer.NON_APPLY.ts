// Review-only transition and persistence contract. No product caller or role.
import { jstToUtcMs } from "../../../apps/social-mobile/src/domain/schedule-planner.ts";
import type { AccountBinding, AutoAdmissionSnapshot } from "./automation.ts";

export type AutoOffScope = Readonly<
  Pick<AccountBinding, "workspaceId" | "accountId">
>;
export type AutoConsentObservation = Pick<
  AutoAdmissionSnapshot,
  "approval" | "authority" | "g3Authority"
>;

export type AutoOffSnapshot = Readonly<{
  scope: AutoOffScope;
  verifiedActorId: string;
  ownerId: string;
  pendingOffId: string;
  revocationVersion: string;
}>;

export type AutoOffChange = Readonly<{
  enabled: false;
  revocationVersion: string;
  activeConsentId: null;
}>;

type OffReceipt = Readonly<{
  scope: AutoOffScope;
  operationId: string;
  revocationVersion: string;
}>;

export type AutoOffStore = {
  /**
   * Derive the actor from the existing verified owner session. After checking
   * ownership, record a durable OFF intent on the account scope. Keep readers
   * of admission and final start fenced while the outcome is unconfirmed.
   *
   * Under the same account lock used by AI admission, re-read owner and version.
   * Apply the returned fields together and record the exact receipt in one
   * transaction; an ambiguous commit keeps the intent. "denied" requires
   * authoritative no-write evidence. Resolve ambiguous receipts by exact ID;
   * never reuse an operation ID for another mutation. Never route this through account OFF,
   * logout or a generic settings update.
   */
  transactOwnerOff(
    scope: AutoOffScope,
    operationId: string,
    decide: (snapshot: AutoOffSnapshot | null) => AutoOffChange | null,
  ): Promise<
    | { status: "committed"; receipt: OffReceipt }
    | { status: "denied" | "unknown" }
  >;
};

export function validAutoRevocationVersion(value: unknown): value is string {
  return typeof value === "string" && /^(?:0|[1-9][0-9]*)$/u.test(value);
}

// The planner accepts padded dates. Here the input is also a stored cycle key.
export function canonicalJstToUtcMs(date: string, minutes: number) {
  return typeof date === "string" && date === date.trim()
    ? jstToUtcMs(date, minutes)
    : null;
}

function sameScope(left: AutoOffScope, right: AutoOffScope) {
  return left.workspaceId === right.workspaceId &&
    left.accountId === right.accountId;
}

export function createAutoOffWriter(store?: AutoOffStore) {
  return async (target: AutoOffScope, operationId: string): Promise<
    "off" | "denied" | "unavailable" | "unknown"
  > => {
    if (!store) return "unavailable";
    if (
      !target.workspaceId.trim() || !target.accountId.trim() ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u
        .test(operationId)
    ) return "denied";

    const scope = {
      workspaceId: target.workspaceId,
      accountId: target.accountId,
    };
    let proposedVersion: string | null = null;
    let decisions = 0;
    try {
      const result = await store.transactOwnerOff(
        { ...scope },
        operationId,
        (snapshot) => {
          if (
            ++decisions !== 1 || !snapshot ||
            !sameScope(snapshot.scope, scope) ||
            !snapshot.verifiedActorId ||
            snapshot.verifiedActorId !== snapshot.ownerId ||
            snapshot.pendingOffId !== operationId ||
            !validAutoRevocationVersion(snapshot.revocationVersion)
          ) return null;
          // Decimal string in this review model only. The DB representation is undecided.
          proposedVersion = String(BigInt(snapshot.revocationVersion) + 1n);
          return {
            enabled: false,
            revocationVersion: proposedVersion,
            activeConsentId: null,
          };
        },
      );
      if (result.status === "denied" && proposedVersion === null) {
        return "denied";
      }
      if (
        result.status !== "committed" || decisions !== 1 ||
        proposedVersion === null ||
        !sameScope(result.receipt.scope, scope) ||
        result.receipt.operationId !== operationId ||
        result.receipt.revocationVersion !== proposedVersion
      ) return "unknown";
      return "off";
    } catch {
      return "unknown";
    }
  };
}

/** Projection for trusted AI readers after a complete, current account read. */
export function isCurrentAutoConsent(
  snapshot:
    | Pick<AutoAdmissionSnapshot, "now" | "policy" | "approval" | "authority">
    | null,
): boolean {
  if (!snapshot) return false;
  const { now, policy, approval, authority } = snapshot;
  const start = canonicalJstToUtcMs(policy.weekFrom, 0);
  const end = canonicalJstToUtcMs(policy.weekTo, 1440);
  const account = policy.account;
  return start !== null && end !== null && Number.isSafeInteger(now) &&
    Number.isSafeInteger(policy.expiresAtMs) && now >= start &&
    now < Math.min(end, policy.expiresAtMs) && policy.enabled === true &&
    policy.settings.approvalMode === "auto_post_preference" &&
    approval?.status === "approved" &&
    approval.consentId === policy.consentId &&
    approval.weekFrom === policy.weekFrom &&
    authority.allowed === true && authority.commonStop === "clear" &&
    validAutoRevocationVersion(authority.revocationVersion) &&
    approval.revocationVersion === authority.revocationVersion &&
    [approval.account, authority.account].every((binding) =>
      sameScope(binding, account) && binding.userId === account.userId &&
      binding.generation === account.generation
    );
}
