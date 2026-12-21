import { parseClock, SCHEDULE_TIME_ZONE } from "../../src/domain/schedule-planner.ts";

type PublishBand = Readonly<{ timeZone: typeof SCHEDULE_TIME_ZONE; start: string; end: string }>;

export type QaThreadsMediaMode = "text" | "image";

export type DisplayedTerms = Readonly<{
  userId: string;
  workspaceId: string;
  provider: "x" | "threads";
  threadsMediaMode?: QaThreadsMediaMode;
  socialAccountId: string;
  accountLabel: string;
  connectionGeneration: string;
  postType: string;
  frequencyPerWeek: number;
  contentRevision: string;
  candidateRevision: string;
  publishBand: PublishBand;
}>;

export type ServerTerms = Omit<DisplayedTerms, "publishBand"> & Readonly<{ publishBand?: unknown }>;

type ObservedContext = Readonly<{
  kind: "server_confirmed";
  // A local session incarnation, never a credential or an outgoing argument.
  sessionRevision: string;
  terms: ServerTerms;
}>;

export type DisplayedConfirmation = Readonly<{ terms: DisplayedTerms }>;
// The outcomes belong to the QA fixture. They do not describe a production RPC.
export type QaApproval = Readonly<{ candidate: DisplayedTerms; terms: DisplayedTerms }>;
type TestOnlyPort = (approval: QaApproval) => Promise<"saved" | "stale_revision">;
type ConfirmResult = "ignored" | "simulated" | "stale_revision" | "candidate_unavailable" | "unavailable";
type CandidateRead = () => ObservedContext | null;
export type QaReceiptRead =
  | { status: "found"; approval: Readonly<{ candidate: ServerTerms; terms: ServerTerms }> }
  | { status: "missing" | "ambiguous" };
type ReceiptRead = (terms: DisplayedTerms) => Promise<QaReceiptRead>;
type OpenResult =
  | { status: "ready"; candidate: DisplayedConfirmation }
  | { status: "candidate_unavailable" | "busy" };
type ReviewResult =
  | { status: "ready"; confirmation: DisplayedConfirmation }
  | { status: "ignored" | "invalid_band" | "invalid_frequency" | "stale_revision" | "candidate_unavailable" };

const utcMicroseconds = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/u;

export function readPublishBand(value: unknown): PublishBand | null {
  if (!value || typeof value !== "object" ||
    !("timeZone" in value) || value.timeZone !== SCHEDULE_TIME_ZONE ||
    !("start" in value) || typeof value.start !== "string" ||
    !("end" in value) || typeof value.end !== "string") return null;
  const { start, end } = value;
  const startMinute = parseClock(start);
  const endMinute = parseClock(end, true);
  if (startMinute === null || endMinute === null || startMinute >= endMinute ||
    start !== start.trim() || end !== end.trim()) return null;
  return Object.freeze({ timeZone: SCHEDULE_TIME_ZONE, start, end });
}

function pinContext(observed: ObservedContext | null) {
  if (observed?.kind !== "server_confirmed") return null;
  const {
    userId,
    workspaceId,
    provider,
    threadsMediaMode,
    socialAccountId,
    accountLabel,
    connectionGeneration,
    postType,
    frequencyPerWeek,
    contentRevision,
    candidateRevision,
  } = observed.terms;
  const publishBand = readPublishBand(observed.terms.publishBand);
  const identity = [
    observed.sessionRevision,
    userId,
    workspaceId,
    socialAccountId,
    accountLabel,
    connectionGeneration,
    postType,
    candidateRevision,
  ];
  if (
    !publishBand || identity.some((value) => typeof value !== "string" || !value.trim()) ||
    (provider !== "x" && provider !== "threads") ||
    (threadsMediaMode !== undefined && (provider !== "threads" || (threadsMediaMode !== "text" && threadsMediaMode !== "image"))) ||
    !Number.isSafeInteger(frequencyPerWeek) ||
    frequencyPerWeek < 1 || typeof contentRevision !== "string" ||
    !utcMicroseconds.test(contentRevision) ||
    !Number.isFinite(Date.parse(contentRevision))
  ) return null;
  const canonicalMillis = contentRevision.slice(0, 23) + "Z";
  if (new Date(contentRevision).toISOString() !== canonicalMillis) return null;
  return {
    key: JSON.stringify([
      ...identity,
      provider,
      threadsMediaMode,
      frequencyPerWeek,
      contentRevision,
      publishBand,
    ]),
    terms: Object.freeze({
      userId,
      workspaceId,
      provider,
      ...(threadsMediaMode === undefined ? {} : { threadsMediaMode }),
      socialAccountId,
      accountLabel,
      connectionGeneration,
      postType,
      frequencyPerWeek,
      contentRevision,
      candidateRevision,
      publishBand,
    }),
  };
}

export function matchesCurrentTerms(displayed: ServerTerms, observation: ObservedContext) {
  const current = pinContext(observation);
  return current !== null && pinContext({ ...observation, terms: displayed })?.key === current.key;
}

export function approvedTermsForCandidate(
  approval: Extract<QaReceiptRead, { status: "found" }>["approval"],
  observation: ObservedContext,
): DisplayedTerms | null {
  if (!matchesCurrentTerms(approval.candidate, observation)) return null;
  const approved = pinContext({ ...observation, terms: approval.terms });
  if (!approved || (approved.terms.provider === "threads" && approved.terms.threadsMediaMode !== "text")) return null;
  // The person supplies the desired frequency and may edit the recommended band.
  return matchesCurrentTerms({
    ...approved.terms,
    publishBand: approval.candidate.publishBand,
    frequencyPerWeek: approval.candidate.frequencyPerWeek,
  }, observation) ? approved.terms : null;
}

// Test-only read and save ports for the same simulated server.
export function createInitialConsentConfirmation(
  testOnlyPort: TestOnlyPort,
  readCandidate: CandidateRead,
  readReceipt: ReceiptRead,
) {
  let current: ReturnType<typeof pinContext> = null;
  let editing: DisplayedConfirmation | null = null;
  let pending: DisplayedConfirmation | null = null;
  let inFlight = false;
  let completedKey: string | null = null;

  return {
    async restore(): Promise<DisplayedTerms | null> {
      try {
        const original = pinContext(readCandidate());
        if (!original) return null;
        const receipt = await readReceipt(original.terms);
        if (receipt.status !== "found") return null;
        const latest = readCandidate();
        if (!latest || pinContext(latest)?.key !== original.key) return null;
        const terms = approvedTermsForCandidate(receipt.approval, latest);
        if (terms) completedKey = original.key;
        return terms;
      } catch {
        return null;
      }
    },

    open(): OpenResult {
      if (inFlight || editing || pending) return { status: "busy" };
      current = pinContext(readCandidate());
      if (!current) return { status: "candidate_unavailable" };
      if (current.key === completedKey) return { status: "busy" };
      editing = Object.freeze({ terms: current.terms });
      return { status: "ready", candidate: editing };
    },

    review(candidate: DisplayedConfirmation, start: string, end: string, frequency: string): ReviewResult {
      if (!current || editing !== candidate) return { status: "ignored" };
      const latest = pinContext(readCandidate());
      if (!latest || latest.key !== current.key) {
        editing = null;
        current = latest;
        return { status: latest ? "stale_revision" : "candidate_unavailable" };
      }
      const publishBand = readPublishBand({ timeZone: SCHEDULE_TIME_ZONE, start, end });
      if (!publishBand) return { status: "invalid_band" };
      const frequencyPerWeek = Number(frequency);
      if (!/^[1-9]\d*$/u.test(frequency) || !Number.isSafeInteger(frequencyPerWeek)) {
        return { status: "invalid_frequency" };
      }
      editing = null;
      pending = Object.freeze({ terms: Object.freeze({ ...current.terms, publishBand, frequencyPerWeek }) });
      return { status: "ready", confirmation: pending };
    },

    cancel(displayed: DisplayedConfirmation) {
      if (editing === displayed) editing = null;
      if (pending === displayed) pending = null;
    },

    async confirm(displayed: DisplayedConfirmation): Promise<ConfirmResult> {
      const observed = current;
      if (!observed || inFlight || pending !== displayed) {
        return "ignored";
      }
      // Consume the exact displayed confirmation before invoking any port.
      pending = null;
      inFlight = true;
      try {
        const outcome = await testOnlyPort({ candidate: observed.terms, terms: displayed.terms });
        if (outcome !== "saved" && outcome !== "stale_revision") return "unavailable";
        // A delayed positive reply applies only to the candidate actually confirmed.
        const latest = pinContext(readCandidate());
        if (!latest) {
          current = null;
          return "candidate_unavailable";
        }
        if (outcome === "stale_revision" || latest.key !== observed.key) {
          current = latest;
          return "stale_revision";
        }
        completedKey = latest.key;
        return "simulated";
      } catch {
        return current === observed ? "unavailable" : "ignored";
      } finally {
        inFlight = false;
      }
    },
  };
}
