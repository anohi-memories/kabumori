// Isolated Personal v2 composition. No session verifier, writer or DB port is registered.
import {
  jstDateOf,
  parseClock,
  SCHEDULE_TIME_ZONE,
} from "../../../apps/social-mobile/src/domain/schedule-planner.ts";
import {
  type AutoAdmissionSnapshot,
  type AutoGenerationClaim,
  type AutoPolicy,
  type AutoRun,
  createOfflineAutomation,
  type OfflineAutomationDeps,
} from "../postona_ai_autopilot_offline/automation.ts";
import { sha256Text } from "../postona_ai_autopilot_offline/g3-ai-save.NON_APPLY.ts";
import {
  acceptsDurableConfirmation,
  type CurrentAuthority,
  type DurableConsent,
  type LockedWriterFence,
} from "./durable-consent-worker.NON_APPLY.ts";
import {
  noSyntheticXPublicationRoute,
  personalXPostingClass,
  type PersonalXPostingEntitlement,
  type SyntheticDailyPublicationRead,
  verifiedPersonalXPosting,
} from "./personal-daily-x-quota.NON_APPLY.ts";
import { dailySlotIsFree, planDailySlot } from "./daily-slot.NON_APPLY.ts";
export { dailySlotIsFree } from "./daily-slot.NON_APPLY.ts";
import {
  type PersonalAiDisclosureReader,
  type PersonalAiSyntheticProvider,
  preparePersonalAiGeneration,
  readPersonalAiDisclosure,
} from "./personal-ai-disclosure.NON_APPLY.ts";
import { prepareDurableSealIntent } from "./durable-save-intent.NON_APPLY.ts";

type PostingTerms = Readonly<{
  frequencyPerWeek: number;
  publishBand: Readonly<{
    timeZone: typeof SCHEDULE_TIME_ZONE;
    start: string;
    end: string;
  }>;
}>;

type ConfirmationExpectation = Parameters<typeof acceptsDurableConfirmation>[0];

type Candidate = ConfirmationExpectation & PostingTerms;
type Source = Readonly<{
  current: CurrentAuthority;
  writerFence: LockedWriterFence | null;
  // Only a server-side current-settings observation supplies these values.
  settings: Readonly<{ frequencyTargetPerWeek: number; publishBand?: unknown }>;
}>;
export type DurablePostingConsent = Readonly<{
  approval: DurableConsent;
  baseTermsSha256: string;
  posting: PostingTerms;
}>;
export type PersonalPostingObservation =
  & Source
  & Readonly<{
    consent: DurablePostingConsent | null;
    g4Generation: string;
    xPostingEntitlement?: PersonalXPostingEntitlement | null;
  }>;

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const DAY_MS = 86400000;
const JST_OFFSET_MS = 9 * 3600000;

export function postingTerms(
  settings: Source["settings"],
): PostingTerms | null {
  const { frequencyTargetPerWeek: count, publishBand: band } = settings;
  if (
    !Number.isInteger(count) || count < 1 || count > 2147483647 || !band ||
    typeof band !== "object" || !("timeZone" in band) ||
    band.timeZone !== SCHEDULE_TIME_ZONE || !("start" in band) ||
    typeof band.start !== "string" || !("end" in band) ||
    typeof band.end !== "string"
  ) return null;
  const start = band.start.trim();
  const end = band.end.trim();
  const startMinute = parseClock(start);
  const endMinute = parseClock(end, true);
  if (startMinute === null || endMinute === null || startMinute >= endMinute) {
    return null;
  }
  return Object.freeze({
    frequencyPerWeek: count,
    publishBand: Object.freeze({ timeZone: SCHEDULE_TIME_ZONE, start, end }),
  });
}

function samePosting(a: PostingTerms, b: PostingTerms) {
  return a.frequencyPerWeek === b.frequencyPerWeek &&
    a.publishBand?.timeZone === b.publishBand.timeZone &&
    a.publishBand?.start === b.publishBand.start &&
    a.publishBand?.end === b.publishBand.end;
}

// Extend the durable v4 digest without pretending this is the SQL JSON encoding.
function postingDigest(base: string, terms: PostingTerms) {
  const { publishBand, frequencyPerWeek } = terms;
  return sha256Text(JSON.stringify([
    "postona-personal-durable-posting-terms-v1",
    base,
    publishBand.timeZone,
    publishBand.start,
    publishBand.end,
    frequencyPerWeek,
  ]));
}

export async function previewPersonalPostingConsent(
  source: Source,
): Promise<Candidate | null> {
  const { current, writerFence } = source;
  const posting = postingTerms(source.settings);
  if (!posting || !acceptsDurableConfirmation(current, current, writerFence)) {
    return null;
  }
  const {
    accountId,
    settingsVersion,
    revocationVersion,
    effectiveStopGeneration,
    settingsGeneration,
    stateRowGeneration,
  } = current;
  return Object.freeze({
    ...posting,
    accountId,
    settingsVersion,
    revocationVersion,
    effectiveStopGeneration,
    settingsGeneration,
    stateRowGeneration,
    termsSha256: await postingDigest(current.termsSha256, posting),
  });
}

/** Run in the synthetic owner confirmation transaction. The request is an expectation. */
export async function confirmPersonalPostingConsent(
  expected: Candidate,
  source: Source,
  actor: Readonly<{ userId: string; explicit: true }> | null,
  issuedId: string,
): Promise<DurablePostingConsent | null> {
  const snapshot = structuredClone(source);
  const { current, writerFence } = snapshot;
  if (
    !writerFence || actor?.explicit !== true ||
    actor.userId !== current.ownerId ||
    current.activeConsentId !== null || !UUID.test(issuedId) ||
    !Number.isSafeInteger(current.nowMs) || current.nowMs <= 0
  ) return null;
  const shown = structuredClone(expected);
  const confirmed = await previewPersonalPostingConsent(snapshot);
  if (
    !confirmed || !samePosting(shown, confirmed) ||
    shown.termsSha256 !== confirmed.termsSha256 ||
    !acceptsDurableConfirmation(
      {
        ...shown,
        termsSha256: current.termsSha256,
      },
      current,
      writerFence,
    )
  ) return null;
  const { frequencyPerWeek, publishBand } = confirmed;
  return Object.freeze({
    baseTermsSha256: current.termsSha256,
    posting: Object.freeze({ frequencyPerWeek, publishBand }),
    approval: Object.freeze({
      ...writerFence,
      id: issuedId,
      approvedAtMs: current.nowMs,
      termsSha256: confirmed.termsSha256,
    }),
  });
}

export function matchingConsent(observed: PersonalPostingObservation | null) {
  const saved = observed?.consent;
  if (!observed || !saved?.posting?.publishBand) return null;
  const { current, writerFence } = observed;
  const { approval, baseTermsSha256, posting } = saved;
  const expected = { ...approval, termsSha256: baseTermsSha256 };
  const normalized = postingTerms(observed.settings);
  return normalized && samePosting(posting, normalized) &&
      UUID.test(approval.id) &&
      current.activeConsentId === approval.id &&
      Number.isSafeInteger(approval.approvedAtMs) &&
      Number.isSafeInteger(current.nowMs) &&
      current.nowMs >= approval.approvedAtMs &&
      acceptsDurableConfirmation(expected, current, writerFence) &&
      approval.ownerId === current.ownerId &&
      approval.workspaceId === current.workspaceId &&
      approval.xUserId === current.xUserId &&
      approval.credentialGeneration === current.credentialGeneration &&
      approval.lifecycleVersion === current.lifecycleVersion &&
      approval.stopEpoch === current.stopEpoch &&
      approval.contentRevision === current.contentRevision
    ? saved
    : null;
}

export function personalDailyPostingEntitlement(
  observed: PersonalPostingObservation | null,
) {
  return observed
    ? verifiedPersonalXPosting(observed.xPostingEntitlement, observed.current)
    : null;
}

export function personalDailyConsentedFrequency(
  observed: PersonalPostingObservation | null,
) {
  const entitlement = personalDailyPostingEntitlement(observed);
  return entitlement?.plainDailyLimit === 5
    ? matchingConsent(observed)?.posting.frequencyPerWeek ?? null
    : null;
}

function approvedPolicy(
  policy: AutoPolicy | null,
  observed: PersonalPostingObservation | null,
  requiresDailyEntitlement = false,
) {
  const saved = matchingConsent(observed);
  if (!policy || !saved) return null;
  const { approval, posting } = saved;
  const { account } = policy;
  if (
    policy.consentId !== approval.id || account.userId !== approval.ownerId ||
    account.workspaceId !== approval.workspaceId ||
    account.accountId !== approval.accountId ||
    account.generation !== approval.credentialGeneration
  ) return null;
  const { start, end } = posting.publishBand;
  const limit = requiresDailyEntitlement
    ? personalDailyConsentedFrequency(observed)
    : posting.frequencyPerWeek;
  if (limit === null) return null;
  return {
    ...policy,
    publishWindow: { start, end },
    ...(requiresDailyEntitlement
      ? { dailyConsentedFrequency: limit }
      : { settings: { ...policy.settings, frequencyTargetPerWeek: limit } }),
  };
}

// A fresh simulated owner observation supplies the same consent and settings at save.
export async function preparePersonalPostingSave(
  run: AutoRun,
  claim: AutoGenerationClaim,
  observed: PersonalPostingObservation | null,
) {
  const snapshot = structuredClone(observed);
  const saved = matchingConsent(snapshot);
  if (!snapshot || !saved) return null;
  const { approval, baseTermsSha256, posting } = saved;
  const { start, end } = posting.publishBand;
  const from = parseClock(start);
  const until = parseClock(end, true);
  const due = Date.parse(run.scheduledAt);
  if (from === null || until === null || !Number.isFinite(due)) return null;
  const localTimeMs = ((due + JST_OFFSET_MS) % DAY_MS + DAY_MS) % DAY_MS;
  if (
    localTimeMs < from * 60000 || localTimeMs >= until * 60000 ||
    await postingDigest(baseTermsSha256, posting) !== approval.termsSha256
  ) return null;
  return prepareDurableSealIntent(run, {
    ...claim,
    personalGeneration: "g5pv:" + approval.lifecycleVersion,
  }, {
    mode: "synthetic",
    consent: approval,
    current: { ...snapshot.current, termsSha256: approval.termsSha256 },
    g4Generation: snapshot.g4Generation,
  });
}

export type StoredPersonalOccurrence = Readonly<
  Pick<
    DurableConsent,
    | "ownerId"
    | "workspaceId"
    | "accountId"
    | "xUserId"
    | "credentialGeneration"
    | "termsSha256"
  > & {
    id: string;
    consentId: string;
    scheduledAt: string;
  }
>;

export type DailyIssuanceFence = Readonly<{
  lane: "daily" | "closed" | "legacy";
  legacyIssue: "closed" | "unknown" | "open";
  legacyStart: "closed" | "unknown" | "open";
  oldWeek: "absent" | "allocated" | "unknown";
  previousSave: "absent" | "present" | "unknown";
}>;

export function allowsDailyIssuance(fence: DailyIssuanceFence | null) {
  return fence?.lane === "daily" && fence.legacyIssue === "closed" &&
    fence.legacyStart === "closed" && fence.oldWeek === "absent" &&
    fence.previousSave === "absent";
}

type DailyOccurrence = Readonly<{
  request: Pick<StoredPersonalOccurrence, "id" | "scheduledAt">;
  read(id: string): StoredPersonalOccurrence | null;
  readFence(
    id: string,
    snapshot?: AutoAdmissionSnapshot,
  ): DailyIssuanceFence | null;
  readLocked(
    id: string,
    snapshot: AutoAdmissionSnapshot,
  ): StoredPersonalOccurrence | null;
  readPublicationAvailability?(
    request: DailyOccurrence["request"],
  ): SyntheticDailyPublicationRead | null;
}>;

function dueInApprovedBand(
  requested: DailyOccurrence["request"],
  stored: StoredPersonalOccurrence | null,
  saved: DurablePostingConsent | null,
  policy: AutoPolicy,
  now: number,
) {
  if (
    !saved || !stored || !UUID.test(requested.id) ||
    requested.id !== stored.id || requested.scheduledAt !== stored.scheduledAt
  ) {
    return null;
  }
  const { approval, posting } = saved;
  const subject = [
    "ownerId",
    "workspaceId",
    "accountId",
    "xUserId",
    "credentialGeneration",
    "termsSha256",
  ] as const;
  const due = Date.parse(stored.scheduledAt);
  if (
    stored.consentId !== approval.id ||
    policy.consentId !== approval.id ||
    subject.some((field) => stored[field] !== approval[field]) ||
    !Number.isFinite(due) ||
    new Date(due).toISOString() !== stored.scheduledAt ||
    due < approval.approvedAtMs || now < due ||
    !Number.isSafeInteger(policy.expiresAtMs) || now >= policy.expiresAtMs
  ) return null;

  const slot = planDailySlot(jstDateOf(due), {
    timeZone: posting.publishBand.timeZone,
    date_from: policy.weekFrom,
    date_to: policy.weekTo,
    window_start: posting.publishBand.start,
    window_end: posting.publishBand.end,
  }, now);
  return slot.status === "logical_slot" && due >= Date.parse(slot.opensAt) &&
      due < Date.parse(slot.closesBefore)
    ? {
      id: stored.id,
      scheduledAt: stored.scheduledAt,
      closesBefore: Date.parse(slot.closesBefore),
    }
    : null;
}

export function lockedPersonalOccurrenceTiming(
  request: DailyOccurrence["request"],
  stored: StoredPersonalOccurrence | null,
  policy: AutoPolicy,
  observed: PersonalPostingObservation,
  purpose: "start" | "record_plan_skip" = "start",
) {
  if (
    purpose === "record_plan_skip" &&
    personalDailyPostingEntitlement(observed)?.plainDailyLimit !== 0
  ) return null;
  const approved = approvedPolicy(policy, observed, purpose === "start");
  return approved && dueInApprovedBand(
    request,
    stored,
    matchingConsent(observed),
    approved,
    observed.current.nowMs,
  );
}

export function matchesLockedPersonalOccurrence(
  ...args: Parameters<typeof lockedPersonalOccurrenceTiming>
) {
  return lockedPersonalOccurrenceTiming(...args) !== null;
}

export function createOfflinePersonalPostingAutomation(
  deps: OfflineAutomationDeps,
  readCurrent: () => PersonalPostingObservation | null,
  readLockedSave: (
    transaction: AutoAdmissionSnapshot,
  ) => PersonalPostingObservation | null,
  ai: Readonly<{
    disclosure: PersonalAiDisclosureReader | null;
    provider: PersonalAiSyntheticProvider | null;
  }>,
  daily?: DailyOccurrence,
) {
  const request = daily && Object.freeze({ ...daily.request });
  const admission = deps.ledger.admission;
  return createOfflineAutomation({
    ...deps,
    readPolicy: () => approvedPolicy(deps.readPolicy(), readCurrent(), !!daily),
    ledger: {
      ...deps.ledger,
      admission: admission && {
        ...admission,
        transact(cycle, account, runId, decide, claim) {
          return admission.transact(
            cycle,
            account,
            runId,
            (snapshot, insert) => {
              const policy = snapshot &&
                approvedPolicy(
                  snapshot.policy,
                  readLockedSave(snapshot),
                  !!daily,
                );
              return decide(
                snapshot && policy ? { ...snapshot, policy } : null,
                insert,
              );
            },
            claim,
          );
        },
      },
    },
  }, {
    transport: "simulated_personal_v2",
    readGenerationDisclosure: (account) =>
      readPersonalAiDisclosure(ai.disclosure, ai.provider, account),
    prepareGeneration: (input) =>
      preparePersonalAiGeneration(ai.disclosure, ai.provider, input),
    scheduledOccurrence: daily && request
      ? (policy, now, occupied, snapshot) => {
        if (!allowsDailyIssuance(daily.readFence(request.id, snapshot))) {
          return null;
        }
        const stored = snapshot
          ? daily.readLocked(request.id, snapshot)
          : daily.read(request.id);
        const observed = snapshot ? readLockedSave(snapshot) : readCurrent();
        if (!dailySlotIsFree(request.scheduledAt, occupied)) {
          return null;
        }
        return dueInApprovedBand(
          request,
          stored,
          matchingConsent(observed),
          policy,
          now,
        );
      }
      : undefined,
    noRouteForNewGeneration: daily?.readPublicationAvailability && request
      ? () => {
        const observed = readCurrent();
        if (!observed) return false;
        try {
          return noSyntheticXPublicationRoute(
            daily.readPublicationAvailability?.(request) ?? null,
            request,
            observed.current,
            personalDailyPostingEntitlement(observed),
          );
        } catch {
          // An incomplete availability read grants no authority to skip or start.
          return false;
        }
      }
      : undefined,
    allowScheduledBody: daily
      ? (body) => personalXPostingClass(body) === "plain"
      : undefined,
    approvedSettingsVersion(observation) {
      const saved = matchingConsent(readCurrent());
      return saved && observation?.approval?.consentId === saved.approval.id
        ? saved.approval.settingsVersion
        : null;
    },
    async prove(run, claim, snapshot) {
      return (await preparePersonalPostingSave(
        run,
        claim,
        readLockedSave(snapshot),
      ))
        ?.expectedSave.proof ?? null;
    },
  });
}
