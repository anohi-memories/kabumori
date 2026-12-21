// Pure owner-side candidate. There is no registered SQL writer or reader.
import type { AutoRun } from "../postona_ai_autopilot_offline/automation.ts";
import { canonicalJstToUtcMs } from "../postona_ai_autopilot_offline/auto-off-writer.NON_APPLY.ts";
import {
  type G3SaveProof,
  type G3SaveReceipt,
  isPositivePgBigint,
  matchesG3Save,
  sha256Text,
} from "../postona_ai_autopilot_offline/g3-ai-save.NON_APPLY.ts";
import { g3CredentialGeneration } from "../../functions/_shared/postona_reservations/credential_generation_derivation.ts";
import type {
  CurrentAuthority,
  DurableConsent,
} from "./durable-consent-worker.NON_APPLY.ts";
import {
  comparePersonalSaveRead,
  type IndependentSaveRead,
  type PersonalClaim,
} from "./personal-save.NON_APPLY.ts";

type Scope = Readonly<{
  ownerId: string;
  workspaceId: string;
  accountId: string;
  xUserId: string;
  credentialGeneration: string;
  g4Generation: string;
  consentId: string;
  runId: string;
  settingsVersion: string;
  revocationVersion: string;
  lifecycleVersion: string;
  effectiveStopGeneration: string;
  settingsGeneration: string;
  stateRowGeneration: string;
}>;
type ObservedConsent = Readonly<{
  mode: "synthetic";
  consent: DurableConsent;
  current: CurrentAuthority;
  g4Generation: string;
}>;

export type DurableSealIntent = Readonly<{
  consent: DurableConsent;
  scope: Scope;
  expectedSave: Readonly<{ proof: G3SaveProof; boundLifecycleVersion: string }>;
  stableWeekKey: readonly [string, "x", string, string];
  materialId: string;
  scheduledAt: string;
  intentSha256: string;
}>;

export type IndependentCapture = Readonly<{
  scope: Scope;
  // Must come from a persistent binding in the independent snapshot. The
  // existing five-column SQL receipt cannot supply this value on its own.
  intentSha256: string;
  row: unknown;
  observation: Omit<IndependentSaveRead, "receipt">;
}>;

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const digest = /^[0-9a-f]{64}$/u;
const revision = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/u;
const counter = (v: string) => v === "0" || isPositivePgBigint(v);
const day = 86400000;
const jst = 9 * 3600000;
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
] as const;

export async function prepareDurableSealIntent(
  run: AutoRun,
  claim: PersonalClaim,
  observed: ObservedConsent | null,
): Promise<DurableSealIntent | null> {
  if (
    observed?.mode !== "synthetic" || !observed.consent || !observed.current ||
    typeof observed.g4Generation !== "string"
  ) return null;
  const consent = Object.freeze({ ...observed.consent });
  const { current, g4Generation } = observed;
  const { id, account, cycle, body, scheduledAt, materialId, weekFrom } = run;
  const { ownerId, workspaceId, accountId, xUserId, credentialGeneration } =
    consent;
  const { revocationVersion, settingsVersion, lifecycleVersion } = consent;
  if (
    !uuid.test(ownerId) || !uuid.test(consent.id) || !uuid.test(id) ||
    !workspaceId || !accountId || !xUserId ||
    !digest.test(credentialGeneration) ||
    !digest.test(consent.termsSha256) ||
    !isPositivePgBigint(lifecycleVersion) ||
    !isPositivePgBigint(settingsVersion) ||
    !isPositivePgBigint(consent.effectiveStopGeneration) ||
    !isPositivePgBigint(consent.settingsGeneration) ||
    !isPositivePgBigint(consent.stateRowGeneration) ||
    !counter(revocationVersion) || !counter(consent.stopEpoch) ||
    !revision.test(consent.contentRevision) ||
    !isPositivePgBigint(g4Generation.replace(/^g4x1:/u, "")) ||
    !authorityFields.every((key) => consent[key] === current[key]) ||
    current.activeConsentId !== consent.id || current.lifecycle !== "active" ||
    current.commonStop !== "open" || current.pendingOff !== false ||
    current.publishing !== true || current.verifiedX !== true ||
    run.consentId !== consent.id || claim.consentId !== consent.id ||
    claim.runId !== id || claim.settingsVersion !== settingsVersion ||
    claim.revocationVersion !== revocationVersion ||
    claim.personalGeneration !== `g5pv:${lifecycleVersion}` ||
    ![account, claim.account].every((a) =>
      a.userId === ownerId && a.workspaceId === workspaceId &&
      a.accountId === accountId && a.generation === credentialGeneration
    ) ||
    ![cycle, claim.cycle].every((c) =>
      c.workspaceId === workspaceId && c.provider === "x" &&
      c.platformUserId === xUserId && c.weekFrom === weekFrom
    ) ||
    typeof body !== "string" || !body.trim() ||
    typeof materialId !== "string" || !materialId.trim()
  ) return null;

  const start = canonicalJstToUtcMs(weekFrom, 0);
  const due = Date.parse(scheduledAt);
  const revisionTime = consent.contentRevision.slice(0, -4) + "Z";
  const revisionMs = Date.parse(revisionTime);
  if (
    start === null || !Number.isFinite(start) ||
    new Date(start + jst).getUTCDay() !== 1 ||
    !Number.isFinite(revisionMs) ||
    new Date(revisionMs).toISOString() !== revisionTime ||
    !Number.isFinite(due) || new Date(due).toISOString() !== scheduledAt ||
    !Number.isSafeInteger(consent.approvedAtMs) ||
    !Number.isSafeInteger(current.nowMs) ||
    current.nowMs < consent.approvedAtMs || current.nowMs < start ||
    current.nowMs >= start + 7 * day || due < consent.approvedAtMs ||
    due < start || due >= start + 7 * day ||
    await g3CredentialGeneration("x", g4Generation) !== credentialGeneration
  ) return null;

  const stableWeekKey = Object.freeze(
    [workspaceId, "x", xUserId, weekFrom] as const,
  );
  const scope = Object.freeze({
    ownerId,
    workspaceId,
    accountId,
    xUserId,
    credentialGeneration,
    g4Generation,
    consentId: consent.id,
    runId: id,
    settingsVersion,
    revocationVersion,
    lifecycleVersion,
    effectiveStopGeneration: consent.effectiveStopGeneration,
    settingsGeneration: consent.settingsGeneration,
    stateRowGeneration: consent.stateRowGeneration,
  });
  const contentSha256 = await sha256Text(body);
  // Existing personal_seal_v2 input layout, separate from the durable intent pin.
  const inputSha256 = await sha256Text(JSON.stringify([
    "postona-ai-save-personal-v2",
    id,
    ownerId,
    ...stableWeekKey,
    accountId,
    credentialGeneration,
    consent.id,
    revocationVersion,
    `g5pv:${lifecycleVersion}`,
    settingsVersion,
    consent.contentRevision,
    materialId,
    scheduledAt,
    contentSha256,
  ]));
  const intentSha256 = await sha256Text(JSON.stringify([
    "postona-ai-durable-seal-intent-v3",
    inputSha256,
    g4Generation,
    consent.termsSha256,
    consent.stopEpoch,
    consent.effectiveStopGeneration,
    consent.settingsGeneration,
    consent.stateRowGeneration,
    String(consent.approvedAtMs),
  ]));
  return Object.freeze({
    consent,
    scope,
    stableWeekKey,
    materialId,
    scheduledAt,
    intentSha256,
    expectedSave: Object.freeze({
      proof: Object.freeze({
        runId: id,
        inputSha256,
        contentSha256,
        settingsVersion,
        revocationVersion,
      }),
      boundLifecycleVersion: lifecycleVersion,
    }),
  });
}

export function decodeSealRow(
  row: unknown,
  proof: G3SaveProof,
): G3SaveReceipt | null {
  if (!row || typeof row !== "object") return null;
  const props = Object.getOwnPropertyDescriptors(row);
  const names = [
    "saved_run_id",
    "saved_reservation_id",
    "proof_version",
    "input_sha256",
    "content_sha256",
  ];
  if (
    Reflect.ownKeys(props).length !== names.length ||
    !names.every((n) => props[n] && "value" in props[n])
  ) return null;
  if (
    typeof props.saved_reservation_id.value !== "string" ||
    props.saved_run_id.value !== proof.runId ||
    props.proof_version.value !== 2 ||
    props.input_sha256.value !== proof.inputSha256 ||
    props.content_sha256.value !== proof.contentSha256
  ) return null;
  const receipt = { ...proof, reservationId: props.saved_reservation_id.value };
  return matchesG3Save(receipt, proof) ? Object.freeze(receipt) : null;
}

const unresolved = Object.freeze(
  { kind: "unresolved", database: "NOT_RUN" } as const,
);

export function decodeDurableSealReadback(
  intent: DurableSealIntent | null,
  writerRow: unknown,
  capture: IndependentCapture | null,
) {
  if (
    !intent || !isPositivePgBigint(intent.scope.stateRowGeneration) ||
    !capture?.scope || !capture.observation ||
    capture.intentSha256 !== intent.intentSha256 ||
    !Object.entries(intent.scope).every(([key, value]) =>
      capture.scope[key as keyof Scope] === value
    )
  ) return unresolved;
  const writerReceipt = decodeSealRow(writerRow, intent.expectedSave.proof);
  const readReceipt = decodeSealRow(capture.row, intent.expectedSave.proof);
  if (!writerReceipt || !readReceipt) return unresolved;
  const observation = { ...capture.observation, receipt: readReceipt };
  if (
    comparePersonalSaveRead(intent.expectedSave, writerReceipt, observation)
      .status !== "SYNTHETIC_MATCH"
  ) {
    return unresolved;
  }
  return {
    kind: "synthetic_match",
    database: "NOT_RUN",
    historyRequest: {
      consent: intent.consent,
      expectedSave: intent.expectedSave,
      writerReceipt,
    },
    historyEvidence: { scope: intent.scope, observation },
  } as const;
}
