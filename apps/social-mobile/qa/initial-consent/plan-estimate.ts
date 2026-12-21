import type { DisplayedTerms } from './confirmation.ts';

type EstimateSettings = Pick<DisplayedTerms, 'userId' | 'workspaceId' | 'socialAccountId' |
  'connectionGeneration' | 'contentRevision' | 'candidateRevision' | 'publishBand' | 'frequencyPerWeek'>;

export type QaPlanEstimateRequest = Readonly<EstimateSettings & { planRevision: number }>;
export type QaPlanEstimateReply =
  | Readonly<{ status: 'estimated'; estimatedSlots: number }>
  | Readonly<{ status: 'unavailable' }>;

// The promise belongs to the caller's request. The wire body never echoes scope or settings.
export type ReadQaPlanEstimate = (request: QaPlanEstimateRequest) => Promise<string>;

export function createEstimateRequest(
  { userId, workspaceId, socialAccountId, connectionGeneration, contentRevision, candidateRevision,
    publishBand, frequencyPerWeek }: DisplayedTerms,
  planRevision: number,
): QaPlanEstimateRequest {
  return Object.freeze({
    userId, workspaceId, socialAccountId, connectionGeneration, contentRevision, candidateRevision,
    publishBand, frequencyPerWeek, planRevision,
  });
}

export function decodeQaPlanEstimate(wire: string): QaPlanEstimateReply | null {
  if (typeof wire !== 'string') return null;
  try {
    const raw: unknown = JSON.parse(wire);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Object.hasOwn(raw, 'status')) return null;
    const { status, estimatedSlots } = raw as Record<string, unknown>;
    const length = Object.keys(raw).length;
    if (status === 'unavailable' && length === 1) return { status };
    if (status === 'estimated' && length === 2 && Object.hasOwn(raw, 'estimatedSlots') &&
        typeof estimatedSlots === 'number' && Number.isSafeInteger(estimatedSlots) && estimatedSlots >= 0) {
      return { status, estimatedSlots };
    }
    return null;
  } catch {
    return null;
  }
}
