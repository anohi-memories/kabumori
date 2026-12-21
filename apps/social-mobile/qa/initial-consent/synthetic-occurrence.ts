import type { InitialConsentQaServer } from './fixture.ts';
import type { QaG3ResultReader, QaHistoryScope, QaResultEvidence } from '../g3-history/results.ts';
import { jstDateOf } from '../../src/domain/schedule-planner.ts';
import { permitsPersonalDailyStartTime, planDailySlot } from './t3-start-window.ts';

type QaDecision =
  | Readonly<{ kind: 'send_to_fake_x' }>
  | Readonly<{ kind: 'server_wait'; reason: 'previous_result_unconfirmed' }>;

export type SyntheticOccurrence = Readonly<{
  key: string;
  atUtc: string;
  weekBucket: string;
  text: string;
  decision: QaDecision;
}>;

type FakeXResult = 'published' | 'outcome_unknown';
type Stored = { weekBucket: string; row: QaResultEvidence };
type ReservationFields = Omit<QaResultEvidence, 'result' | 'reason'>;
type Prepared = {
  weekBucket: string;
  fields: ReservationFields;
  approvalKey: string;
};

// Confirmed outcome supplied by the synthetic server for the saved reservation.
export type QaConfirmedPlanSkip = Readonly<{
  reservationId: string;
  platform: 'x' | 'threads';
  effectivePlanRevision: number;
  reason: 'x_unavailable_on_effective_plan';
}>;

// A fixed independent synthetic confirmation. The send simulation never creates it.
const confirmedFixture = {
  occurrenceKey: 'qa-initial-consent',
  reservationId: 'ed200000-0000-4000-8000-000000000001',
  owner: { userId: 'qa-person-1', workspaceId: 'qa-personal-workspace-1', accountId: 'qa-x-account-1' },
} as const;

function sameScope(a: QaHistoryScope, b: QaHistoryScope) {
  return a.userId === b.userId && a.workspaceId === b.workspaceId && a.accountId === b.accountId;
}

// Only the explicitly supplied synthetic occurrences are candidates. The clock
// and week bucket are test inputs; this does not implement product scheduling.
export function createSyntheticRun(
  server: InitialConsentQaServer,
  occurrences: readonly SyntheticOccurrence[],
  fakeX: (reservationId: string) => FakeXResult,
) {
  const expected = new Map(occurrences.map((item) => [item.key, item]));
  const stored = new Map<string, Stored>();
  const prepared = new Map<string, Prepared>();
  const reader: QaG3ResultReader = {
    list: (scope) => [...stored.values()].map(({ row }) => row).filter((row) => sameScope(scope, row.owner)),
    get: (scope, id) => [...stored.values()].find(({ row }) => row.reservationId === id && sameScope(scope, row.owner))?.row ?? null,
  };

  function eligibleSlot(slot: SyntheticOccurrence) {
    const terms = server.readCurrentPostingConsent();
    const permission = server.aiPermissions.read();
    if (!terms || terms.provider !== 'x' || permission.kind !== 'permitted') return null;
    const owner = Object.freeze({ userId: terms.userId, workspaceId: terms.workspaceId, accountId: terms.socialAccountId });
    const grant = permission.grant;
    if (grant.feature !== 'scheduled_generation' ||
        !sameScope(owner, { userId: grant.scope.userId, workspaceId: grant.scope.workspaceId, accountId: grant.scope.socialAccountId }) ||
        grant.scope.connectionGeneration !== terms.connectionGeneration) return null;

    const at = Date.parse(slot.atUtc);
    if (!Number.isSafeInteger(at)) return null;
    const jstDate = jstDateOf(at);
    const window = planDailySlot(jstDate, {
      timeZone: terms.publishBand.timeZone,
      date_from: jstDate, date_to: jstDate,
      window_start: terms.publishBand.start, window_end: terms.publishBand.end,
    }, at);
    if (window.status !== 'logical_slot') return null;
    const closesBefore = Date.parse(window.closesBefore);
    if (!permitsPersonalDailyStartTime(at, Date.parse(window.opensAt), closesBefore)) return null;
    return {
      owner, closesBefore,
      approvalKey: JSON.stringify([terms.connectionGeneration, terms.contentRevision, terms.candidateRevision,
        terms.publishBand.start, terms.publishBand.end, terms.frequencyPerWeek]),
      frequencyPerWeek: terms.frequencyPerWeek,
    };
  }

  function reserveEligible(
    slot: SyntheticOccurrence,
    { owner, approvalKey, frequencyPerWeek }: NonNullable<ReturnType<typeof eligibleSlot>>,
  ): ReservationFields | null {
    const { key } = slot;
    const existing = prepared.get(key);
    if (existing) return existing.approvalKey === approvalKey && sameScope(owner, existing.fields.owner)
      ? existing.fields : null;

    const existingInBucket = [...stored.values()].filter(({ row, weekBucket }) =>
      weekBucket === slot.weekBucket && sameScope(owner, row.owner)).length +
      [...prepared.values()].filter(({ fields, weekBucket }) =>
        weekBucket === slot.weekBucket && sameScope(owner, fields.owner)).length;
    if (existingInBucket >= frequencyPerWeek) return null;

    const sequence = String(stored.size + prepared.size + 1).padStart(12, '0');
    const reservationId = 'ed200000-0000-4000-8000-' + sequence;
    const fields = Object.freeze({ reservationId, owner, source: 'g3_daily_ai', scheduledAt: slot.atUtc, text: slot.text });
    prepared.set(key, { weekBucket: slot.weekBucket, fields, approvalKey });
    return fields;
  }

  function reserve(key: string): ReservationFields | null {
    const slot = expected.get(key);
    if (!slot || stored.has(key) || server.readPlan().kind !== 'standard_x') return null;
    const eligibility = eligibleSlot(slot);
    return eligibility ? reserveEligible(slot, eligibility) : null;
  }

  function tick(key: string, now: number, confirmedSkip?: QaConfirmedPlanSkip): QaResultEvidence | null {
    const slot = expected.get(key);
    if (!slot || now !== Date.parse(slot.atUtc)) return null;
    return startAt(key, now, now, confirmedSkip);
  }

  function startAt(key: string, now: number, commitAt: number, confirmedSkip?: QaConfirmedPlanSkip): QaResultEvidence | null {
    const slot = expected.get(key);
    if (!slot || stored.has(key)) return null;
    const plan = server.readPlan();
    if (plan.kind === 'unverified') return null;
    const eligibility = eligibleSlot(slot);
    if (!eligibility || !permitsPersonalDailyStartTime(now, Date.parse(slot.atUtc), eligibility.closesBefore) ||
        !permitsPersonalDailyStartTime(commitAt, now, eligibility.closesBefore)) return null;
    if (plan.kind === 'standard_x' && !reserveEligible(slot, eligibility)) return null;
    const reservation = prepared.get(key);
    if (!reservation || reservation.approvalKey !== eligibility.approvalKey ||
        !sameScope(reservation.fields.owner, eligibility.owner)) return null;

    const { fields, weekBucket } = reservation;
    let row: QaResultEvidence;
    if (plan.kind === 'x_not_in_plan') {
      if (slot.decision.kind !== 'send_to_fake_x' || confirmedSkip?.reason !== 'x_unavailable_on_effective_plan' ||
          confirmedSkip.platform !== 'x' || confirmedSkip.reservationId !== fields.reservationId ||
          confirmedSkip.effectivePlanRevision !== plan.revision) return null;
      row = { ...fields, result: 'skipped', reason: confirmedSkip.reason };
    } else {
      // Waiting is a distinct synthetic server decision. It is never inferred from another row.
      row = slot.decision.kind === 'server_wait'
        ? { ...fields, result: 'waiting_for_confirmation', reason: slot.decision.reason }
        : { ...fields, result: fakeX(fields.reservationId) };
    }
    stored.set(key, { row: Object.freeze(row), weekBucket });
    prepared.delete(key);
    return row;
  }

  function readConfirmation(scope: QaHistoryScope, reservationId: string): string {
    const row = stored.get(confirmedFixture.occurrenceKey)?.row;
    if (reservationId !== confirmedFixture.reservationId || !sameScope(scope, confirmedFixture.owner) ||
        row?.reservationId !== reservationId || !sameScope(scope, row.owner) ||
        row.source !== 'g3_daily_ai' || row.result !== 'published') return JSON.stringify({});
    return JSON.stringify({ reservationId, personalDailySendConfirmation: 'synthetic_verified' });
  }

  return { reader, readConfirmation, reserve, tick, startAt, rows: () => [...stored.values()].map(({ row }) => row) };
}
