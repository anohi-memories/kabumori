// Synthetic read contract for the isolated G1 routes. It has no production binding.
export type QaHistoryScope = Readonly<{ userId: string; workspaceId: string; accountId: string; platform?: 'x' | 'threads' }>;

export type QaResultEvidence = Readonly<{
  reservationId: string;
  owner: QaHistoryScope;
  source: string;
  scheduledAt: string;
  text: string;
  result: string;
  reason?: string;
}>;

// Only the dedicated synthetic read port may add this detail marker.
export type QaResultDetailEvidence = QaResultEvidence & Readonly<{
  qaConfirmation?: 'synthetic_verified';
}>;

export type QaG3ResultReader = Readonly<{
  list(scope: QaHistoryScope): readonly QaResultEvidence[];
  get(scope: QaHistoryScope, reservationId: string): QaResultDetailEvidence | null;
}>;

type ResultView = Readonly<{
  label: string;
  tone: 'success' | 'warning' | 'neutral';
  note: string | null;
}>;

type HistoryResult = Readonly<{ id: string; scheduledAt: string; text: string; view: ResultView }>;

export function qaHistoryScope(
  isReady: boolean,
  userId: string | undefined,
  workspaceId: string | undefined,
  account: { id: string; brandId?: string; platform: string } | null | undefined,
): QaHistoryScope | null {
  if (!isReady || !userId || !workspaceId || !account?.id || account.brandId !== workspaceId || (account.platform !== 'x' && account.platform !== 'threads')) return null;
  return { userId, workspaceId, accountId: account.id, ...(account.platform === 'threads' ? { platform: 'threads' as const } : {}) };
}

function resultView(row: QaResultEvidence): ResultView | null {
  switch (row.result) {
    case 'published':
      return { label: '投稿済み', tone: 'success', note: null };
    case 'outcome_unknown':
      return { label: row.source === 'g3_daily_threads_ai' ? 'Threadsで確認してください' : 'Xで確認してください', tone: 'warning', note: '投稿の結果が不明です。再送は行いません。' };
    case 'waiting_for_confirmation':
      if (row.reason !== 'previous_result_unconfirmed') return null;
      return { label: '前の投稿の確認待ち', tone: 'warning', note: 'サーバーから、前の投稿の確認待ちと通知されています。' };
    case 'skipped':
      if (row.reason === 'x_unavailable_on_effective_plan') {
        return { label: '確定見送り', tone: 'neutral', note: '実行時のプランではXに投稿できませんでした（試験用）。' };
      }
      if (row.reason !== 'confirmed_skip') return null;
      return { label: '確定見送り', tone: 'neutral', note: null };
    default:
      return null;
  }
}

function visible(row: QaResultEvidence, scope: QaHistoryScope): HistoryResult | null {
  const platform = scope.platform ?? 'x';
  const expected = platform === 'threads' ? 'g3_daily_threads_ai' : 'g3_daily_ai';
  if (row.source !== expected || (row.owner?.platform ?? 'x') !== platform || !row.reservationId || !Number.isFinite(Date.parse(row.scheduledAt))
      || row.owner?.userId !== scope.userId || row.owner.workspaceId !== scope.workspaceId
      || row.owner.accountId !== scope.accountId) return null;
  const view = resultView(row);
  return view ? { id: row.reservationId, scheduledAt: row.scheduledAt, text: row.text, view } : null;
}

export function listQaResults(reader: QaG3ResultReader | undefined, scope: QaHistoryScope | null): HistoryResult[] {
  if (!reader || !scope) return [];
  const results = new Map<string, HistoryResult>();
  const repeated = new Set<string>();
  for (const row of reader.list(scope)) {
    const result = visible(row, scope);
    if (!result || repeated.has(result.id)) continue;
    if (results.has(result.id)) {
      results.delete(result.id);
      repeated.add(result.id);
    } else {
      results.set(result.id, result);
    }
  }
  return [...results.values()];
}

export function getQaResult(
  reader: QaG3ResultReader | undefined,
  scope: QaHistoryScope | null,
  id: string | undefined,
): HistoryResult | null {
  if (!reader || !scope || typeof id !== 'string' || !id) return null;
  const row = reader.get(scope, id);
  if (row?.reservationId !== id) return null;
  const detail = visible(row, scope);
  if (!detail || row.source !== 'g3_daily_ai' || row.result !== 'published' || row.qaConfirmation !== 'synthetic_verified') return detail;
  return {
    ...detail,
    view: { ...detail.view, note: 'Xで確認済み（模擬照合）。この予約の結果のみを示します。後続投稿の確認待ちは解除しません。' },
  };
}
