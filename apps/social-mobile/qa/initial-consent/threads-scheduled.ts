import type { QaG3ResultReader, QaHistoryScope, QaResultEvidence } from '../g3-history/results.ts';
import type { DisplayedTerms } from './confirmation.ts';
import type { InitialConsentQaServer } from './fixture.ts';

type ThreadsConnection = Readonly<Pick<DisplayedTerms,
  'userId' | 'workspaceId' | 'socialAccountId' | 'connectionGeneration' | 'accountLabel'>>;

type ThreadsHistory = Readonly<{
  owner: QaHistoryScope;
  listed: Readonly<{ reservationId: string; state: string; scheduledAt: string }> | null;
  receipt: Readonly<{ reservationId: string; state: string; simulated: boolean; providerPostId: string | null }>;
  text: string;
}>;

type ApprovedThreadsText = DisplayedTerms & Readonly<{ provider: 'threads'; threadsMediaMode: 'text' }>;

export type QaThreadsOutcome = 'sent' | 'uncertain';

export type QaThreadsScheduledPort = Readonly<{
  transport: 'simulated';
  connection: ThreadsConnection;
  poll(consent: ApprovedThreadsText, isCurrent: () => boolean, outcome?: QaThreadsOutcome): Promise<ThreadsHistory | null>;
}>;

export function createQaThreadsRun(server: InitialConsentQaServer, port: QaThreadsScheduledPort) {
  const { userId, workspaceId, socialAccountId, connectionGeneration } = port.connection;
  const owner: QaHistoryScope = { userId, workspaceId, accountId: socialAccountId, platform: 'threads' };
  const sameScope = (scope: QaHistoryScope) => scope.platform === 'threads' && scope.userId === userId &&
    scope.workspaceId === workspaceId && scope.accountId === socialAccountId;
  const rows = new Map<string, QaResultEvidence>();
  let busy = false;
  const reader: QaG3ResultReader = {
    list: (scope) => sameScope(scope) ? [...rows.values()] : [],
    get: (scope, id) => sameScope(scope) ? rows.get(id) ?? null : null,
  };

  async function advance(isSelected: () => boolean, outcome?: QaThreadsOutcome) {
    const approval = server.readCurrentPostingConsent();
    if (busy || port.transport !== 'simulated' || !approval || approval.provider !== 'threads' || approval.threadsMediaMode !== 'text' ||
        approval.connectionGeneration !== connectionGeneration ||
        !sameScope({ userId: approval.userId, workspaceId: approval.workspaceId, accountId: approval.socialAccountId, platform: approval.provider })) return;
    const isCurrent = () => {
      const permission = server.aiPermissions.read();
      return isSelected() && server.matchesCurrentPostingConsent(approval) && permission.kind === 'permitted' &&
        permission.grant.feature === 'scheduled_generation' &&
        permission.grant.scope.userId === userId && permission.grant.scope.workspaceId === workspaceId &&
        permission.grant.scope.socialAccountId === socialAccountId &&
        permission.grant.scope.connectionGeneration === connectionGeneration;
    };
    if (!isCurrent()) return;
    busy = true;
    try {
      const result = await port.poll({
        ...approval, provider: approval.provider, threadsMediaMode: approval.threadsMediaMode,
      }, isCurrent, outcome);
      if (!result || !isCurrent() || !sameScope(result.owner)) return;
      const { listed, receipt } = result;
      if (!listed || receipt.simulated !== true || listed.reservationId !== receipt.reservationId ||
          listed.state !== receipt.state || !receipt.reservationId || !Number.isFinite(Date.parse(listed.scheduledAt))) return;
      if ((receipt.state !== 'sent' || typeof receipt.providerPostId !== 'string' || !receipt.providerPostId) &&
          (receipt.state !== 'uncertain' || receipt.providerPostId !== null)) return;
      if (!rows.has(receipt.reservationId)) {
        rows.set(receipt.reservationId, Object.freeze({
          owner, source: 'g3_daily_threads_ai', reservationId: receipt.reservationId,
          scheduledAt: listed.scheduledAt, text: result.text,
          result: receipt.state === 'sent' ? 'published' : 'outcome_unknown',
        }));
      }
    } catch {
      // Without the paired T3 list/receipt evidence, leave ordinary history as observed.
    } finally {
      busy = false;
    }
  }
  return { reader, advance };
}
