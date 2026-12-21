import type { QaG3ResultReader } from '../g3-history/results.ts';
import type { InitialConsentQaServer } from './fixture.ts';
import { createSyntheticRun, type SyntheticOccurrence } from './synthetic-occurrence.ts';
import { planDailySlot } from './t3-start-window.ts';

const qaDay = '2026-12-07';
const occurrenceKey = 'qa-approved-t3-band';

export function createSimulatorBandRun(server: InitialConsentQaServer) {
  let run: ReturnType<typeof createSyntheticRun> | undefined;
  let window: { opensAt: number; closesBefore: number } | undefined;
  let approved: ReturnType<typeof server.readCurrentPostingConsent> = null;
  const reader: QaG3ResultReader = {
    list: (scope) => run?.reader.list(scope) ?? [],
    get: (scope, id) => run?.reader.get(scope, id) ?? null,
  };

  function advance(when: 'start' | 'before' | 'at_end' | 'commit_at_end') {
    if (!run) {
      const consent = server.readCurrentPostingConsent();
      if (!consent || server.aiPermissions.read().kind !== 'permitted') return null;
      const band = consent.publishBand;
      const slot = planDailySlot(qaDay, {
        timeZone: band.timeZone, date_from: qaDay, date_to: qaDay,
        window_start: band.start, window_end: band.end,
      }, Date.parse(`${qaDay}T00:00:00+09:00`));
      if (slot.status !== 'logical_slot') return null;
      const occurrence: SyntheticOccurrence = {
        key: occurrenceKey, atUtc: slot.opensAt, weekBucket: qaDay,
        text: '承認した時間帯で投稿した合成結果', decision: { kind: 'send_to_fake_x' },
      };
      window = { opensAt: Date.parse(slot.opensAt), closesBefore: Date.parse(slot.closesBefore) };
      approved = consent;
      run = createSyntheticRun(server, [occurrence], () => 'published');
    }
    if (!window || !approved || !server.matchesCurrentPostingConsent(approved)) return null;
    const { opensAt, closesBefore } = window;
    const observed = when === 'before' ? opensAt - 1 : when === 'at_end' ? closesBefore : opensAt;
    const commitAt = when === 'commit_at_end' ? closesBefore : observed;
    return run.startAt(occurrenceKey, observed, commitAt);
  }

  function reviseBand() {
    const consent = server.readCurrentPostingConsent();
    if (!consent) return;
    const { publishBand: band } = consent;
    const revised = band.end !== '24:00' ? { ...band, end: '24:00' }
      : band.start !== '00:00' ? { ...band, start: '00:00' }
      : { ...band, end: '23:59' };
    server.updateServerSettings({ publishBand: revised });
  }

  return { reader, advance, reviseBand };
}
