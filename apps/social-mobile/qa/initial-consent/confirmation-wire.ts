import type { QaHistoryScope } from '../g3-history/results.ts';

// Local QA deadline for a single detail lookup.
export const QA_CONFIRMATION_DEADLINE_MS = 5_000;

export type ReadQaConfirmation = (scope: QaHistoryScope, reservationId: string) => string | Promise<string>;

export function hasSyntheticConfirmation(wire: string, expectedReservationId: string): boolean {
  try {
    if (typeof wire !== 'string') return false;
    const response: unknown = JSON.parse(wire);
    if (!response || typeof response !== 'object' || Array.isArray(response)) return false;
    const record = response as Record<string, unknown>;
    return Object.keys(record).length === 2 &&
      Object.hasOwn(record, 'reservationId') && record.reservationId === expectedReservationId &&
      Object.hasOwn(record, 'personalDailySendConfirmation') && record.personalDailySendConfirmation === 'synthetic_verified';
  } catch {
    return false;
  }
}
