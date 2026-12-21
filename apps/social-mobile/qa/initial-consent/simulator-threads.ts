import type { QaHistoryScope } from '../g3-history/results.ts';
import type { QaThreadsScheduledPort } from './threads-scheduled.ts';
import { permitsPersonalDailyStartTime, planDailySlot } from './t3-start-window.ts';

const qaDay = '2026-12-07';
const reservationId = 'ed210000-0000-4000-8000-000000000001';
const connection = Object.freeze({
  userId: 'qa-person-1',
  workspaceId: 'qa-personal-workspace-1',
  socialAccountId: 'qa-threads-account-1',
  accountLabel: '合成Threads接続',
  connectionGeneration: 'qa-threads-connection-1',
});

// One synthetic occurrence per mounted QA session. Both the provider
// response and the history read are in this local store. Nothing is a live credential.
export function createSimulatorThreadsPort() {
  const owner: QaHistoryScope = Object.freeze({
    userId: connection.userId, workspaceId: connection.workspaceId,
    accountId: connection.socialAccountId, platform: 'threads',
  });
  type StoredResult = NonNullable<Awaited<ReturnType<QaThreadsScheduledPort['poll']>>>;
  let stored: StoredResult | null = null;
  let pollCalls = 0;
  let mockSends = 0;

  const port = {
    transport: 'simulated',
    connection,
    readLocalObservation: () => ({
      pollCalls, mockSends, reservationId: stored?.receipt.reservationId ?? null,
      state: stored?.receipt.state ?? null,
    }),
    poll(consent, isCurrent, outcome) {
      pollCalls++;
      if (!isCurrent() || consent.provider !== 'threads' || consent.threadsMediaMode !== 'text' ||
          consent.userId !== connection.userId || consent.workspaceId !== connection.workspaceId ||
          consent.socialAccountId !== connection.socialAccountId ||
          consent.connectionGeneration !== connection.connectionGeneration) return Promise.resolve(null);
      if (stored) return Promise.resolve(stored);
      const band = consent.publishBand;
      const slot = planDailySlot(qaDay, {
        timeZone: band.timeZone, date_from: qaDay, date_to: qaDay,
        window_start: band.start, window_end: band.end,
      }, Date.parse(`${qaDay}T00:00:00+09:00`));
      if (slot.status !== 'logical_slot') return Promise.resolve(null);
      const scheduledMs = Date.parse(slot.opensAt);
      if (!permitsPersonalDailyStartTime(scheduledMs, scheduledMs, Date.parse(slot.closesBefore))) return Promise.resolve(null);

      // Persist the terminal result even if the simulated provider response is lost.
      // A later poll reads the same ID and never makes another simulated send.
      const state = outcome === 'uncertain' ? 'uncertain' : 'sent';
      mockSends++;
      stored = Object.freeze({
        owner,
        listed: Object.freeze({ reservationId, state, scheduledAt: slot.opensAt }),
        receipt: Object.freeze({ reservationId, state, simulated: true,
          providerPostId: state === 'sent' ? 'qa-local-threads-post-1' : null }),
        text: '承認した時間帯のThreadsテキスト（合成）',
      });
      return Promise.resolve(stored);
    },
  } satisfies QaThreadsScheduledPort & { readLocalObservation: () => {
    pollCalls: number; mockSends: number; reservationId: string | null; state: string | null;
  } };
  return Object.freeze(port);
}
