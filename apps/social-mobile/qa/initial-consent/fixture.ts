import type { PlannedPost } from '../../src/domain/types.ts';
import { approvedTermsForCandidate, createInitialConsentConfirmation, type DisplayedTerms, matchesCurrentTerms, readPublishBand, type QaApproval, type QaReceiptRead, type ServerTerms } from './confirmation.ts';
import { createQaAiPermissions } from './generation-permission.ts';
import type { ReadQaPlanEstimate } from './plan-estimate.ts';

// Concrete values stand for a synthetic server response in this QA entry.
const terms: ServerTerms = Object.freeze({
  userId: 'qa-person-1',
  workspaceId: 'qa-personal-workspace-1',
  provider: 'x',
  socialAccountId: 'qa-x-account-1',
  accountLabel: '合成 X アカウント',
  connectionGeneration: 'qa-connection-1',
  postType: 'ai_generated',
  frequencyPerWeek: 1,
  contentRevision: '2026-12-02T07:30:00.000000Z',
  candidateRevision: 'qa-candidate-1',
  publishBand: Object.freeze({ timeZone: 'Asia/Tokyo', start: '10:15', end: '12:45' }),
});

// This is a separate synthetic entitlement observation, never a consent receipt.
type QaPlanObservation = Readonly<{
  verification: 'verified_synthetic' | 'unverified';
  plan: 'monthly_980' | 'monthly_490';
  phase: 'effective' | 'scheduled';
  revision: number;
  platform: 'x' | 'threads';
  userId: string;
  workspaceId: string;
  socialAccountId: string;
}>;

type RecommendationReply = Pick<ServerTerms, 'contentRevision' | 'candidateRevision' | 'publishBand'>;
type QaSettingsChanges = Partial<Pick<ServerTerms,
  'userId' | 'workspaceId' | 'provider' | 'socialAccountId' | 'connectionGeneration' | 'contentRevision' |
  'accountLabel' | 'publishBand' | 'frequencyPerWeek' | 'threadsMediaMode'>>;

export function createInitialConsentQaServer(readPlanEstimate: ReadQaPlanEstimate = () => Promise.resolve('{"status":"unavailable"}')) {
  let serverSettings = terms;
  let planObservation: QaPlanObservation | null = {
    verification: 'verified_synthetic',
    plan: 'monthly_980',
    phase: 'effective',
    revision: 1,
    platform: 'x',
    userId: terms.userId,
    workspaceId: terms.workspaceId,
    socialAccountId: terms.socialAccountId,
  };
  let lastEffectivePlanRevision = 1;
  let candidateRevision = 1;
  let recommendationRequest = 0;
  let nextReplyGate: Promise<void> | undefined;
  const approvals: QaApproval[] = [];
  const saveAttempts: { displayedRevision: string; serverRevision: string }[] = [];
  const settingsReads: string[] = [];
  const receiptReads: DisplayedTerms[] = [];
  let receiptObservation: QaReceiptRead | undefined;

  const aiPermissions = createQaAiPermissions(() => {
    const { userId, workspaceId, socialAccountId, connectionGeneration } = serverSettings;
    return { userId, workspaceId, socialAccountId, connectionGeneration };
  });
  const current = () => ({
    kind: 'server_confirmed' as const, sessionRevision: 'qa-session-1', terms: serverSettings,
  });
  function readCurrentSettings() {
    settingsReads.push(serverSettings.contentRevision);
    return current();
  }

  async function save(approval: QaApproval): Promise<'stale_revision' | 'saved'> {
    // The current-candidate comparison and synthetic commit happen without yielding.
    const serverRevision = serverSettings.contentRevision;
    saveAttempts.push({ displayedRevision: approval.terms.contentRevision, serverRevision });
    if (!approvedTermsForCandidate(approval, current())) return 'stale_revision';
    approvals.push(approval);
    const replyGate = nextReplyGate;
    nextReplyGate = undefined;
    await replyGate;
    return 'saved';
  }

  function observePostingReceipt(observed: ReturnType<typeof current>): QaReceiptRead {
    if (receiptObservation) return receiptObservation;
    const matching = approvals.filter(({ candidate }) => matchesCurrentTerms(candidate, observed));
    if (matching.length === 1) return { status: 'found', approval: matching[0] };
    return { status: matching.length ? 'ambiguous' : 'missing' };
  }

  function readCurrentPostingConsent(): DisplayedTerms | null {
    const observed = current();
    const receipt = observePostingReceipt(observed);
    return receipt.status === 'found' ? approvedTermsForCandidate(receipt.approval, observed) : null;
  }

  function updateServerSettings(next: QaSettingsChanges) {
    candidateRevision++;
    const { publishBand, ...fields } = next;
    serverSettings = Object.freeze({
      ...serverSettings, ...fields,
      publishBand: publishBand ? Object.freeze({ ...publishBand }) : serverSettings.publishBand,
      candidateRevision: `qa-candidate-${candidateRevision}`,
    });
    aiPermissions.scopeOrDisclosureChanged();
  }

  async function refreshRecommendation(read: () => Promise<RecommendationReply>) {
    const request = ++recommendationRequest;
    const observed = serverSettings;
    try {
      const reply = await read();
      if (request !== recommendationRequest || serverSettings !== observed ||
          reply.contentRevision !== observed.contentRevision || reply.candidateRevision !== observed.candidateRevision) return 'stale';
      const band = readPublishBand(reply.publishBand);
      if (!band) return 'unavailable';
      const currentBand = readPublishBand(observed.publishBand);
      if (currentBand?.start === band.start && currentBand.end === band.end) return 'unchanged';
      updateServerSettings({ publishBand: band });
      return 'updated';
    } catch {
      return 'unavailable';
    }
  }

  return {
    save,
    readCurrentSettings,
    readCurrentPostingConsent,
    readPlanEstimate,
    aiPermissions,
    matchesCurrentPostingTerms(terms: DisplayedTerms) {
      const observed = current();
      return matchesCurrentTerms({
        ...terms,
        publishBand: observed.terms.publishBand,
        frequencyPerWeek: observed.terms.frequencyPerWeek,
      }, observed);
    },
    matchesCurrentPostingConsent(terms: DisplayedTerms) {
      const approved = readCurrentPostingConsent();
      return approved !== null && matchesCurrentTerms(terms, { ...current(), terms: approved });
    },
    readPlan() {
      const plan = planObservation;
      if (serverSettings.provider !== 'x' || !plan || plan.verification !== 'verified_synthetic' || plan.phase !== 'effective' || plan.platform !== 'x'
        || plan.userId !== serverSettings.userId || plan.workspaceId !== serverSettings.workspaceId
        || plan.socialAccountId !== serverSettings.socialAccountId) return { kind: 'unverified' } as const;
      if (plan.plan === 'monthly_980') return { kind: 'standard_x', monthlyYen: 980, dailyLimit: 5, revision: plan.revision } as const;
      if (plan.plan === 'monthly_490') return { kind: 'x_not_in_plan', monthlyYen: 490, revision: plan.revision } as const;
      return { kind: 'unverified' } as const;
    },
    setPlanObservation(observation: QaPlanObservation | null) {
      if (!observation) {
        planObservation = null;
        return;
      }
      if (observation.phase !== 'effective' || observation.platform !== 'x' ||
          observation.userId !== serverSettings.userId || observation.workspaceId !== serverSettings.workspaceId ||
          observation.socialAccountId !== serverSettings.socialAccountId ||
          !Number.isSafeInteger(observation.revision) || observation.revision <= lastEffectivePlanRevision) return;
      lastEffectivePlanRevision = observation.revision;
      planObservation = Object.freeze({ ...observation });
    },
    readReceipt(requested: DisplayedTerms): Promise<QaReceiptRead> {
      receiptReads.push(requested);
      const observed = current();
      return Promise.resolve(matchesCurrentTerms(requested, observed)
        ? observePostingReceipt(observed) : { status: 'missing' });
    },
    setReceiptObservation(observation: QaReceiptRead) {
      receiptObservation = observation;
    },
    updateServerSettings,
    refreshRecommendation,
    delayNextSaveResponse(until: Promise<void>) {
      nextReplyGate = until;
    },
    recordedConfirmations: () => approvals.map(({ terms }) => terms),
    recordedSaveAttempts: () => [...saveAttempts],
    recordedSettingsReads: () => [...settingsReads],
    recordedReceiptReads: () => [...receiptReads],
  };
}

export type InitialConsentQaServer = ReturnType<typeof createInitialConsentQaServer>;

export function createInitialConsentQaFixture(server: InitialConsentQaServer) {
  const controller = createInitialConsentConfirmation(server.save, server.readCurrentSettings, server.readReceipt);
  const posts: PlannedPost[] = [
    {
      id: 'qa-history-result-01',
      accountId: terms.socialAccountId,
      brandId: terms.workspaceId,
      scheduledAt: '2026-12-01T03:00:00Z',
      origin: 'ai_generated',
      status: 'failed',
      text: '合成履歴 A',
    },
    {
      id: 'qa-history-result-02',
      accountId: terms.socialAccountId,
      brandId: terms.workspaceId,
      scheduledAt: '2026-12-02T03:00:00Z',
      origin: 'ai_generated',
      status: 'published',
      text: '合成履歴 B',
    },
  ];

  return { ...server, controller, posts };
}

export type InitialConsentQaFixture = ReturnType<typeof createInitialConsentQaFixture>;
