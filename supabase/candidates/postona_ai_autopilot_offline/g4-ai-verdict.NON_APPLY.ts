// AI-only verdict. The lock owner supplies one authoritative projection.
// No credential reader, caller identity, token, or live driver is accepted.
import { g3CredentialGeneration } from "../../functions/_shared/postona_reservations/credential_generation_derivation.ts";
import { isPositivePgBigint } from "./g3-ai-save.NON_APPLY.ts";
import type { PreparedAiStart } from "./g5-ai-start.NON_APPLY.ts";

export type G4AiVerdictEvidence = Readonly<{
  provider: "x";
  origin: "ai_generated";
  verified: boolean;
  code: string;
  ownerId: string;
  workspaceId: string;
  socialAccountId: string;
  platformUserId: string;
  connectionEpoch: string;
  credentialGeneration: string;
  claimCredentialGeneration: string;
  runId: string;
  reservationId: string;
  attemptId: string;
  instanceId: string;
  leaseToken: string;
  inputSha256: string;
}>;

// Daily Personal uses a locked attempt bound to a committed daily receipt.
// It has no G3 claim lease and cannot use the ordinary credential RPC.
export type DailyG4AiVerdictEvidence =
  & Omit<G4AiVerdictEvidence, "leaseToken">
  & Readonly<{
    leaseToken: null;
    lane: "personal_daily";
    occurrenceId: string;
    consentId: string;
    dailyIntentSha256: string;
  }>;
type DailyTarget =
  & Pick<PreparedAiStart, "attemptId" | "instanceId" | "run">
  & Pick<DailyG4AiVerdictEvidence, "occurrenceId" | "dailyIntentSha256">;

const fields = [
  "provider",
  "origin",
  "verified",
  "code",
  "ownerId",
  "workspaceId",
  "socialAccountId",
  "platformUserId",
  "connectionEpoch",
  "credentialGeneration",
  "claimCredentialGeneration",
  "runId",
  "reservationId",
  "attemptId",
  "instanceId",
  "leaseToken",
  "inputSha256",
] as const satisfies readonly (keyof G4AiVerdictEvidence)[];

function hasFields(evidence: object, expected: readonly string[]) {
  return Object.keys(evidence).length === expected.length &&
    expected.every((field) => Object.hasOwn(evidence, field));
}

async function verifyG4Scope(
  { run, attemptId, instanceId }: Pick<
    PreparedAiStart,
    "attemptId" | "instanceId" | "run"
  >,
  evidence: G4AiVerdictEvidence | DailyG4AiVerdictEvidence,
): Promise<boolean> {
  const receipt = run.saveReceipt;
  if (
    !receipt ||
    evidence.provider !== "x" || evidence.origin !== "ai_generated" ||
    evidence.verified !== true || evidence.code !== "VERIFIED" ||
    evidence.ownerId !== run.account.userId ||
    evidence.workspaceId !== run.account.workspaceId ||
    evidence.socialAccountId !== run.account.accountId ||
    !evidence.platformUserId ||
    evidence.platformUserId !== run.cycle.platformUserId ||
    evidence.runId !== run.id ||
    evidence.reservationId !== receipt.reservationId ||
    evidence.attemptId !== attemptId || evidence.instanceId !== instanceId ||
    evidence.inputSha256 !== receipt.inputSha256 ||
    !isPositivePgBigint(evidence.connectionEpoch) ||
    evidence.credentialGeneration !== `g4x1:${evidence.connectionEpoch}`
  ) return false;

  const current = await g3CredentialGeneration(
    "x",
    evidence.credentialGeneration,
  );
  return current !== null && current === run.account.generation &&
    current === evidence.claimCredentialGeneration;
}

export async function verifyG4AiVerdict(
  target: PreparedAiStart,
  evidence: G4AiVerdictEvidence | null | undefined,
): Promise<boolean> {
  return !!evidence && typeof evidence === "object" &&
    hasFields(evidence, fields) && evidence.leaseToken === target.leaseToken &&
    await verifyG4Scope(target, evidence);
}

const dailyFields = [
  ...fields,
  "lane",
  "occurrenceId",
  "consentId",
  "dailyIntentSha256",
] as const satisfies readonly (keyof DailyG4AiVerdictEvidence)[];

export async function verifyDailyG4AiVerdict(
  target: DailyTarget,
  evidence: DailyG4AiVerdictEvidence | null,
): Promise<boolean> {
  return !!evidence && typeof evidence === "object" &&
    hasFields(evidence, dailyFields) && evidence.lane === "personal_daily" &&
    evidence.leaseToken === null &&
    evidence.occurrenceId === target.occurrenceId &&
    evidence.consentId === target.run.consentId &&
    evidence.dailyIntentSha256 === target.dailyIntentSha256 &&
    await verifyG4Scope(target, evidence);
}
