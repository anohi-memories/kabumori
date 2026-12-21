// Candidate owner-transaction boundary. No live connection or role is registered.
import { validAutoRevocationVersion } from "./auto-off-writer.NON_APPLY.ts";
import type { AutoGenerationClaim, AutoRun } from "./automation.ts";

export type SaveAuthority = Readonly<{
  ownerEpoch: string;
  lifecycleVersion: string;
  settingsVersion: string;
  // The G5 approval record supplies this value independently of the active settings row.
  approvedSettingsVersion: string;
}>;

export type G3SaveProof = Readonly<{
  runId: string;
  contentSha256: string;
  inputSha256: string;
  revocationVersion: string;
  settingsVersion: string;
}>;

export type G3SaveReceipt = G3SaveProof & Readonly<{ reservationId: string }>;
type StoredRead = (runId: string) => Promise<G3SaveReceipt | null>;

const digest = /^[0-9a-f]{64}$/u;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u;

// Match the canonical positive bigint printed by PostgreSQL, including G4 epochs.
export function isPositivePgBigint(value: unknown): value is string {
  return typeof value === "string" && /^[1-9][0-9]{0,18}$/u.test(value) &&
    BigInt(value) <= 9223372036854775807n;
}

export function approvedAutoSettingsVersion(
  authority?: SaveAuthority,
): string | null {
  return authority &&
      isPositivePgBigint(authority.settingsVersion) &&
      authority.settingsVersion === authority.approvedSettingsVersion
    ? authority.settingsVersion
    : null;
}

export async function sha256Text(value: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(
    new Uint8Array(bytes),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
}

// The caller obtains authority and approved content under the owner transaction.
export async function g3SaveProof(
  run: AutoRun,
  claim: AutoGenerationClaim,
  authority: SaveAuthority | undefined,
): Promise<G3SaveProof | null> {
  const settingsVersion = approvedAutoSettingsVersion(authority);
  if (
    !authority || !settingsVersion ||
    settingsVersion !== claim.settingsVersion ||
    !uuid.test(run.id) || run.id !== claim.runId ||
    run.account.userId !== claim.account.userId ||
    run.account.workspaceId !== claim.account.workspaceId ||
    run.account.accountId !== claim.account.accountId ||
    run.account.generation !== claim.account.generation ||
    !digest.test(run.account.generation) ||
    run.cycle.workspaceId !== run.account.workspaceId ||
    run.cycle.workspaceId !== claim.cycle.workspaceId ||
    run.cycle.provider !== "x" || run.cycle.provider !== claim.cycle.provider ||
    run.cycle.platformUserId !== claim.cycle.platformUserId ||
    run.weekFrom !== run.cycle.weekFrom ||
    run.weekFrom !== claim.cycle.weekFrom ||
    run.consentId !== claim.consentId ||
    !validAutoRevocationVersion(claim.revocationVersion) ||
    ![authority.ownerEpoch, authority.lifecycleVersion]
      .every(isPositivePgBigint) ||
    typeof run.body !== "string" || !run.body.trim() ||
    typeof run.materialId !== "string" || !run.materialId.trim() ||
    typeof run.scheduledAt !== "string" ||
    !Number.isFinite(Date.parse(run.scheduledAt)) ||
    new Date(run.scheduledAt).toISOString() !== run.scheduledAt
  ) return null;
  const contentSha256 = await sha256Text(run.body);
  const { workspaceId, provider, platformUserId, weekFrom } = run.cycle;
  const inputSha256 = await sha256Text(JSON.stringify([
    "postona-ai-save-v1",
    run.id,
    run.account.userId,
    workspaceId,
    provider,
    platformUserId,
    weekFrom,
    run.account.accountId,
    run.account.generation,
    run.consentId,
    claim.revocationVersion,
    authority.ownerEpoch,
    authority.lifecycleVersion,
    settingsVersion,
    run.materialId,
    run.scheduledAt,
    contentSha256,
  ]));
  return {
    runId: run.id,
    contentSha256,
    inputSha256,
    revocationVersion: claim.revocationVersion,
    settingsVersion,
  };
}

export async function matchesG3SavedPayload(
  run: AutoRun & { reservationId: string },
  claim: AutoGenerationClaim | undefined,
  authority: SaveAuthority | undefined,
  receipt: G3SaveReceipt | undefined,
): Promise<boolean> {
  if (!claim || !receipt || receipt.reservationId !== run.reservationId) {
    return false;
  }
  const proof = await g3SaveProof(run, claim, authority);
  return proof !== null && matchesG3Save(receipt, proof);
}

export function matchesG3Save(
  receipt: G3SaveReceipt | boolean | null | undefined,
  proof: G3SaveProof | G3SaveReceipt,
): receipt is G3SaveReceipt {
  return !!receipt && typeof receipt === "object" &&
    uuid.test(proof.runId) && digest.test(proof.inputSha256) &&
    digest.test(proof.contentSha256) &&
    receipt.runId === proof.runId && uuid.test(receipt.reservationId) &&
    receipt.reservationId !== proof.runId &&
    (!("reservationId" in proof) ||
      receipt.reservationId === proof.reservationId) &&
    validAutoRevocationVersion(proof.revocationVersion) &&
    isPositivePgBigint(proof.settingsVersion) &&
    receipt.revocationVersion === proof.revocationVersion &&
    receipt.settingsVersion === proof.settingsVersion &&
    receipt.inputSha256 === proof.inputSha256 &&
    receipt.contentSha256 === proof.contentSha256;
}

// Read-only replay. DB adapter must verify owner scope and authoritative commit;
// this returns the exact historical receipt and grants no generation or send.
export async function readCommittedG3Save(
  proof: G3SaveProof | G3SaveReceipt,
  reader?: StoredRead,
): Promise<
  | { status: "committed"; receipt: G3SaveReceipt }
  | { status: "conflict" | "unknown" }
> {
  if (!reader) return { status: "unknown" };
  try {
    const receipt = await reader(proof.runId);
    if (!receipt) return { status: "unknown" };
    return matchesG3Save(receipt, proof)
      ? { status: "committed", receipt }
      : { status: "conflict" };
  } catch {
    return { status: "unknown" };
  }
}
