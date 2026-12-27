import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { reasonLabel } from './contract.ts';
import {
  isValidSettings,
  type Overview,
  type PostsResult,
  type Provider,
  type Settings,
  slotTimesPreview,
  type StopScope,
} from './wire.ts';
import type { AutopilotPort } from './port-types.ts';
import { startAutopilot, type StartResult, writeAndRead } from './start-flow.ts';

export type Page = 'home' | 'settings' | 'history' | 'stop';
export const pages: readonly Page[] = ['home', 'settings', 'history', 'stop'];
const REFRESH_INTERVAL_MS = 30_000;
type ForegroundSource = { currentState: string | null; addEventListener(name: 'change', listener: (state: string) => void): { remove(): void } };
type Agreement = { provider: Provider; settingsVersion: number; termsVersion: string; termsText: string };
function agreementFor(overview: Overview | null, provider: Provider): Agreement | null {
  const row = overview?.providers.find((item) => item.provider === provider);
  return overview && row ? { provider, settingsVersion: row.settingsVersion, termsVersion: overview.terms.version, termsText: overview.terms.text } : null;
}
function sameAgreement(left: Agreement, right: Agreement | null) {
  return right !== null && left.provider === right.provider && left.settingsVersion === right.settingsVersion &&
    left.termsVersion === right.termsVersion && left.termsText === right.termsText;
}
const emptyDraft: Settings = { theme: '', tone: '', perDay: 1, start: '09:00', end: '21:00' };
function draftFor(overview: Overview | null, provider: Provider, initial: Settings): Settings {
  return { ...(overview?.providers.find((row) => row.provider === provider)?.settings ?? initial) };
}
export function todayRange(checkedAt: string): { from: string; to: string } {
  const jst = new Date(Date.parse(checkedAt) + 9 * 3600000);
  const start = Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), jst.getUTCDate()) - 9 * 3600000;
  return { from: new Date(start).toISOString(), to: new Date(start + 86400000).toISOString() };
}
export function resultFeedback(result: StartResult): string | null {
  switch (result.kind) {
    case 'read_back':
      return null;
    case 'uncertain_read_back':
      return '操作の返事を確認できませんでした。読み直した現在の状態を表示しています。';
    case 'read_failed':
      return '状態を確認できませんでした。読み直してください。';
    case 'enable_failed':
      return `設定と同意は保存されました。オンにできませんでした。${reasonLabel(result.code)}${
        result.overview === null ? ' 状態を確認できませんでした。' : ''
      }`;
    case 'save_failed':
    case 'write_failed':
      return reasonLabel(result.code) +
        (result.overview === null ? ' 状態を確認できませんでした。' : '');
  }
}

// Shared by both the isolated fixtures and the explicitly injected HTTP port.
export function useAutopilotSession(
  port: AutopilotPort,
  options: {
    initialOverview?: Overview;
    initialPage: Page;
    initialDraft?: Settings;
    onPageChange?: (page: Page) => void;
    foregroundSource?: ForegroundSource;
  },
) {
  const initial = options.initialDraft ?? emptyDraft;
  const foregroundSource = options.foregroundSource;
  const [overview, setOverview] = useState<Overview | null>(options.initialOverview ?? null);
  const [page, setPage] = useState<Page>(options.initialPage);
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const historyRequest = useMemo(() => page === 'history' && overview ? { overview, port, historyAttempt } : null, [page, overview, port, historyAttempt]);
  const [historyResult, setHistoryResult] = useState<{ request: NonNullable<typeof historyRequest>; value: PostsResult | null } | null>(null);
  const posts = historyRequest && historyResult?.request === historyRequest ? historyResult.value : null;
  const readingHistory = historyRequest !== null && historyResult?.request !== historyRequest;
  const [provider, setProvider] = useState<Provider>('x');
  const [draft, setDraft] = useState<Settings>(() =>
    draftFor(options.initialOverview ?? null, 'x', initial)
  );
  const [agreement, setAgreement] = useState<Agreement | null>(null);
  const agreed = agreement !== null;
  const [busy, setBusy] = useState(!options.initialOverview);
  const [feedback, setFeedback] = useState<string | null>(null);
  const busyRef = useRef(!options.initialOverview);
  const draftEdited = useRef(false);
  const lastRead = useRef<number | null>(null);
  const pendingHistoryReads = useRef(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function guarded(run: () => Promise<void>) {
    if (!alive.current || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await run();
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(false);
    }
  }
  function applyOverview(next: Overview | null, preserveDraft = false) {
    if (!alive.current) return;
    setOverview(next);
    if (!preserveDraft) {
      setDraft(draftFor(next, provider, initial));
      draftEdited.current = false;
    }
    setAgreement(null);
  }
  async function refresh() {
    await guarded(async () => {
      try {
        const next = await port.readOverview();
        if (!alive.current) return;
        setOverview(next);
        const preserveDraft = draftEdited.current || agreement !== null;
        if (!preserveDraft) setDraft(draftFor(next, provider, initial));
        if (agreement && !sameAgreement(agreement, agreementFor(next, provider))) {
          // Keep the user's input even when a changed revision requires consent again.
          draftEdited.current = true;
          setAgreement(null);
        }
        setFeedback(null);
      } catch {
        if (!alive.current) return;
        setOverview(null);
        setFeedback('状態を確認できませんでした。');
      } finally {
        lastRead.current = Date.now();
      }
    });
  }
  const refreshIfDue = useEffectEvent(() => {
    if (!alive.current || busyRef.current || pendingHistoryReads.current > 0) return;
    const previous = lastRead.current;
    const elapsed = previous === null ? null : Date.now() - previous;
    if (elapsed !== null && elapsed >= 0 && elapsed <= REFRESH_INTERVAL_MS) return;
    void refresh();
  });
  useEffect(() => {
    if (options.initialOverview) return;
    let current = true;
    async function loadInitialOverview() {
      try {
        const next = await port.readOverview();
        if (!current) return;
        setOverview(next);
        setDraft(draftFor(next, 'x', initial));
        setAgreement(null);
        setFeedback(null);
      } catch {
        if (current) setFeedback('状態を確認できませんでした。');
      } finally {
        if (current) {
          lastRead.current = Date.now();
          busyRef.current = false;
          setBusy(false);
        }
      }
    }
    void loadInitialOverview();
    return () => { current = false; };
  }, [port, options.initialOverview, initial]);
  useEffect(() => {
    if (page === 'home' || page === 'stop') refreshIfDue();
  }, [page]);
  useEffect(() => {
    if (!foregroundSource) return;
    let previous = foregroundSource.currentState;
    const subscription = foregroundSource.addEventListener('change', (next) => {
      if (next === 'active' && previous !== 'active') refreshIfDue();
      previous = next;
    });
    return () => subscription.remove();
  }, [foregroundSource]);
  useEffect(() => {
    if (!historyRequest) return;
    let current = true;
    const { from, to } = todayRange(historyRequest.overview.checkedAt);
    pendingHistoryReads.current += 1;
    void historyRequest.port.readPosts(from, to).then((value) => {
      if (current) setHistoryResult({ request: historyRequest, value });
    }).catch(() => {
      if (current) setHistoryResult({ request: historyRequest, value: null });
    }).finally(() => {
      pendingHistoryReads.current -= 1;
    });
    return () => {
      current = false;
    };
  }, [historyRequest]);
  function chooseProvider(next: Provider) {
    if (busyRef.current || next === provider) return;
    setProvider(next);
    draftEdited.current = false;
    setDraft(draftFor(overview, next, initial));
    setAgreement(null);
    setFeedback(null);
  }
  function retryHistory() {
    if (!overview) void refresh();
    else if (!pendingHistoryReads.current) setHistoryAttempt((value) => value + 1);
  }
  function navigate(next: Page) {
    if (busyRef.current) return;
    setPage(next);
    options.onPageChange?.(next);
  }
  function updateDraft(next: Settings) {
    if (busyRef.current) return;
    setDraft(next);
    draftEdited.current = true;
    setAgreement(null);
    setFeedback(null);
  }
  function finish(result: StartResult, savedSettings = false) {
    if (!alive.current) return;
    lastRead.current = Date.now();
    const preserveDraft = result.kind !== 'read_back' || !savedSettings;
    if (result.kind !== 'read_back') draftEdited.current = true;
    applyOverview(result.overview, preserveDraft);
    setFeedback(resultFeedback(result));
  }
  async function start() {
    const selected = overview?.providers.find((row) => row.provider === provider);
    if (
      !selected || !overview || !agreement || !sameAgreement(agreement, agreementFor(overview, provider)) || !isValidSettings(draft) || overview.stopAll ||
      selected.stopped ||
      !['not_set_up', 'needs_consent', 'off', 'running'].includes(selected.state)
    ) return;
    await guarded(async () =>
      finish(
        await startAutopilot(port, {
          provider,
          settings: { ...draft },
          expectedSettingsVersion: selected.settingsVersion,
          termsVersion: overview.terms.version,
        }, selected.state === 'running'),
        true,
      )
    );
  }
  async function setStopped(scope: StopScope, stopped: boolean) {
    if (!overview) return;
    await guarded(async () =>
      finish(await writeAndRead(port, () => port.setStopped(scope, stopped)))
    );
  }
  async function disable(target: Provider) {
    if (!overview) return;
    await guarded(async () => finish(await writeAndRead(port, () => port.disable(target))));
  }
  function consent() {
    if (!busyRef.current && overview) {
      const basis = agreementFor(overview, provider);
      if (basis) setAgreement((value) => value ? null : basis);
    }
  }

  return {
    overview,
    posts,
    readingHistory,
    retryHistory,
    page,
    provider,
    draft,
    agreed,
    busy,
    feedback,
    slotTimes: slotTimesPreview(draft.perDay, draft.start, draft.end) ?? [],
    chooseProvider,
    navigate,
    updateDraft,
    refresh,
    start,
    setStopped,
    disable,
    consent,
  };
}
