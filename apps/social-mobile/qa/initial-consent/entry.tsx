import { registerRootComponent } from 'expo';
import { useEffect, useMemo, useRef, useState } from 'react';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import HistoryScreen from '../../src/app/(tabs)/history';
import PostDetailScreen from '../../src/app/posts/[id]';
import { ActionButton } from '@/components/ui';
import type { QaG3ResultReader, QaHistoryScope } from '../g3-history/results.ts';
import { createInitialConsentQaFixture, createInitialConsentQaServer, type InitialConsentQaServer } from './fixture.ts';
import { InitialConsentQaPreview } from './preview.tsx';
import { QaRouteProvider, type QaDestination } from './route-ports.tsx';
import { createSyntheticRun, type SyntheticOccurrence } from './synthetic-occurrence.ts';
import { createSimulatorBandRun } from './simulator-band.ts';
import type { QaThreadsMediaMode } from './confirmation.ts';
import { createQaThreadsRun, type QaThreadsOutcome, type QaThreadsScheduledPort } from './threads-scheduled.ts';
import { createSimulatorThreadsPort } from './simulator-threads.ts';
import { hasSyntheticConfirmation, QA_CONFIRMATION_DEADLINE_MS, type ReadQaConfirmation } from './confirmation-wire.ts';

const simulatorOccurrence: SyntheticOccurrence = {
  key: 'qa-initial-consent', atUtc: '2026-12-03T05:25:00Z', weekBucket: 'qa-week-a',
  text: '履歴まで届いた合成結果', decision: { kind: 'send_to_fake_x' },
};

export function createSimulatorSession(
  server = createInitialConsentQaServer(),
  occurrences: readonly SyntheticOccurrence[] = [simulatorOccurrence],
  fakeX: Parameters<typeof createSyntheticRun>[2] = () => 'published',
  readConfirmation?: ReadQaConfirmation,
  now = () => performance.now(),
) {
  server.aiPermissions.setDisclosure({
    verification: 'verified_synthetic', feature: 'scheduled_generation',
    providerId: 'qa-synthetic', providerLabel: '合成AI（試験用）', disclosureVersion: 'qa-v1',
    retentionLabel: '合成の保持条件', dataKinds: ['saved_themes', 'approved_style'],
  });
  const run = createSyntheticRun(server, occurrences, fakeX);
  return {
    server,
    run,
    readConfirmation: readConfirmation ?? run.readConfirmation,
    now,
    advance() {
      // An explicit tap advances only this fixed QA occurrence. No timer is installed.
      const occurrence = occurrences[0];
      return occurrence ? run.tick(occurrence.key, Date.parse(occurrence.atUtc)) : null;
    },
  };
}

type SimulatorSession = ReturnType<typeof createSimulatorSession>;

function createDedicatedBandSession(owner?: Pick<QaThreadsScheduledPort['connection'], 'userId' | 'workspaceId'>) {
  const session = createSimulatorSession(undefined, []);
  const current = owner ? session.server.readCurrentSettings().terms : null;
  if (owner && current && (owner.userId !== current.userId || owner.workspaceId !== current.workspaceId)) {
    session.server.updateServerSettings({ userId: owner.userId, workspaceId: owner.workspaceId });
    const { socialAccountId } = current;
    session.server.setPlanObservation({
      verification: 'verified_synthetic', plan: 'monthly_980', phase: 'effective', revision: 2, platform: 'x',
      userId: owner.userId, workspaceId: owner.workspaceId, socialAccountId,
    });
  }
  const band = createSimulatorBandRun(session.server);
  return {
    ...session,
    run: { ...session.run, reader: band.reader },
    advance: () => band.advance('start'),
    band,
  };
}

function createDedicatedThreadsSession(port: QaThreadsScheduledPort) {
  const session = createSimulatorSession(undefined, []);
  session.server.updateServerSettings({ ...port.connection, provider: 'threads' });
  const threads = createQaThreadsRun(session.server, port);
  return { ...session, run: { ...session.run, reader: threads.reader }, band: null, threads };
}

function readScope(server: InitialConsentQaServer): QaHistoryScope {
  const { userId, workspaceId, socialAccountId, provider } = server.readCurrentSettings().terms;
  return { userId, workspaceId, accountId: socialAccountId, ...(provider === 'threads' ? { platform: provider } : {}) };
}

type InitialConsentQaProps = {
  session?: SimulatorSession;
  scope?: QaHistoryScope;
  threadsPort?: QaThreadsScheduledPort;
};

export function InitialConsentQaRoot({ session, scope, threadsPort, localThreadsOutcomeControl }: InitialConsentQaProps & {
  localThreadsOutcomeControl?: boolean;
} = {}) {
  const [x] = useState(() => session ? { ...session, band: null } : createDedicatedBandSession(threadsPort?.transport === 'simulated' ? threadsPort.connection : undefined));
  const [threads] = useState(() => threadsPort?.transport === 'simulated' ? createDedicatedThreadsSession(threadsPort) : null);
  const [provider, setProvider] = useState<'x' | 'threads'>('x');
  const selected = useRef<{ provider: 'x' | 'threads' }>({ provider: 'x' });
  const active = provider === 'threads' && threads ? threads : x;
  const threadTerms = provider === 'threads' ? threads?.server.readCurrentSettings().terms : undefined;
  const mediaRevision = threadTerms?.candidateRevision;
  const fixture = useMemo(() => createInitialConsentQaFixture(active.server), [active.server, mediaRevision]);
  const [destination, setDestination] = useState<QaDestination>({ pathname: 'settings' });
  function choose(next: 'x' | 'threads') {
    selected.current = { provider: next };
    setProvider(next);
    setDestination({ pathname: 'settings' });
  }
  function advance(outcome?: QaThreadsOutcome) {
    const view = selected.current;
    if (view.provider !== provider) return;
    return provider === 'threads' && threads ? threads.threads.advance(() => selected.current === view, outcome) : active.advance();
  }
  const [revision, setRevision] = useState(0);
  function selectThreadsMedia(mode: QaThreadsMediaMode | undefined) {
    if (selected.current.provider !== 'threads' || !threads ||
        threads.server.readCurrentSettings().terms.threadsMediaMode === mode) return;
    threads.server.updateServerSettings({ threadsMediaMode: mode });
    setRevision((value) => value + 1);
  }
  const { run } = active;
  const currentScope = scope ?? readScope(active.server);
  const { userId, workspaceId, accountId } = currentScope;
  const id = destination.pathname === '/posts/[id]' ? destination.params.id : null;
  const row = id ? run.reader.get(currentScope, id) : null;
  const canRead = row?.source === 'g3_daily_ai' && row.result === 'published';
  // Reopening the same ID or returning to a previous scope creates a fresh lookup.
  const request = useMemo(() => id && canRead ? {
    reservationId: id, scope: { userId, workspaceId, accountId },
  } : null, [destination, revision, id, canRead, userId, workspaceId, accountId]);
  const [verifiedRead, setVerifiedRead] = useState<typeof request>(null);

  useEffect(() => {
    if (!request) return;
    let current = true;
    const startedAt = active.now();
    void Promise.resolve().then(async () => {
      if (!current) return;
      const wire = await active.readConfirmation(request.scope, request.reservationId);
      const elapsed = active.now() - startedAt;
      if (current && elapsed >= 0 && elapsed < QA_CONFIRMATION_DEADLINE_MS &&
          hasSyntheticConfirmation(wire, request.reservationId)) setVerifiedRead(request);
    }).catch(() => { /* Absence of confirmation leaves the existing detail intact. */ });
    return () => { current = false; };
  }, [active, request]);

  const detailReader: QaG3ResultReader = {
    ...run.reader,
    get(requestedScope, requestedId) {
      const row = run.reader.get(requestedScope, requestedId);
      if (row?.source === 'g3_daily_ai' && row.result === 'published' && request && verifiedRead === request &&
          requestedId === request.reservationId && requestedScope.userId === request.scope.userId &&
          requestedScope.workspaceId === request.scope.workspaceId && requestedScope.accountId === request.scope.accountId) {
        return { ...row, qaConfirmation: 'synthetic_verified' };
      }
      return row;
    },
  };
  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1 }}>
        <QaRouteProvider value={{ scope: currentScope, destination, push: setDestination }}>
          {destination.pathname === 'settings' ? (
            <>
              {threads ? (
                <ActionButton label={provider === 'threads' ? 'X接続を選択（試験用）' : 'Threads接続を選択（試験用）'}
                  onPress={() => choose(provider === 'threads' ? 'x' : 'threads')} />
              ) : null}
              {threadTerms ? (
                <>
                  <ActionButton label="画像ありにする（試験用）" onPress={() => selectThreadsMedia('image')} />
                  <ActionButton label="媒体を不明にする（試験用）" onPress={() => selectThreadsMedia(undefined)} />
                  <ActionButton label="画像を取り除きテキストのみを選択（試験用）" onPress={() => selectThreadsMedia('text')} />
                </>
              ) : null}
              <InitialConsentQaPreview
                key={mediaRevision ?? provider}
                provider={provider}
                threadsMediaMode={threadTerms?.threadsMediaMode}
                fixture={fixture}
                onOpenHistory={() => setDestination({ pathname: '/(tabs)/history' })}
              />
              <ActionButton label="試験用の定刻に進む" onPress={() => advance()} />
              {provider === 'threads' && localThreadsOutcomeControl ? (
                <ActionButton label="試験用の定刻に進む（Threads応答不明）" onPress={() => advance('uncertain')} />
              ) : null}
              {active.band ? (
                <>
                  <ActionButton label="試験用に開始直前を確認" onPress={() => active.band?.advance('before')} />
                  <ActionButton label="試験用に終了時刻を確認" onPress={() => active.band?.advance('at_end')} />
                  <ActionButton label="試験用に確定時の終了境界を確認" onPress={() => active.band?.advance('commit_at_end')} />
                  <ActionButton label="試験用に時間帯の版を変更" onPress={active.band.reviseBand} />
                </>
              ) : null}
            </>
          ) : destination.pathname === '/(tabs)/history' ? (
            <>
              <HistoryScreen qaG3Reader={run.reader} />
              <ActionButton label="設定へ戻る" onPress={() => setDestination({ pathname: 'settings' })} />
            </>
          ) : (
            <>
              <PostDetailScreen qaG3Reader={detailReader} />
              {canRead ? (
                <ActionButton label="模擬照合を再確認" onPress={() => setRevision((value) => value + 1)} />
              ) : null}
              <ActionButton label="投稿履歴へ戻る" onPress={() => setDestination({ pathname: '/(tabs)/history' })} />
            </>
          )}
        </QaRouteProvider>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

export function launchInitialConsentQa(buildTarget: unknown) {
  if (buildTarget !== 'g1-consent-history-offline') throw new Error('Dedicated offline POSTONA QA target required');
  registerRootComponent<InitialConsentQaProps & { shell?: boolean }>(function InitialConsentSimulatorRoot(props: InitialConsentQaProps = {}) {
    const [localThreads] = useState(() => !props.session && !props.threadsPort ? createSimulatorThreadsPort() : undefined);
    return (
      <InitialConsentQaRoot
        {...props}
        threadsPort={props.threadsPort ?? localThreads}
        localThreadsOutcomeControl={localThreads !== undefined}
      />
    );
  });
}
