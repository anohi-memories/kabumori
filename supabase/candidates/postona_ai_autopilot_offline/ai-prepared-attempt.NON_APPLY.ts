// Candidate projection from the Common Stop attempt row. No live store.
import { sha256Text } from "./g3-ai-save.NON_APPLY.ts";

export type AiAttemptIdentity = Readonly<{
  id: string;
  instanceId: string;
  provider: "x";
  ownerId: string;
  reservationId: string;
  leaseToken: string;
}>;

export type LockedAiAttempt =
  & AiAttemptIdentity
  & Readonly<{
    phase: "prepared" | "started" | "terminal";
    preparedBodySha256: string | null;
  }>;

// The prepare owner hashes the body it selected for this lease. The insert
// must commit with the attempt, before the prepare response is returned.
export async function pinAiPreparedAttempt(
  attempt: AiAttemptIdentity,
  selectedBody: string,
): Promise<LockedAiAttempt> {
  return {
    ...attempt,
    phase: "prepared",
    preparedBodySha256: await sha256Text(selectedBody),
  };
}
