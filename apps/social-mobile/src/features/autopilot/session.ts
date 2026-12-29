import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { reasonLabel, SIX_HOURS } from './contract.ts';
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

export type SlotReview = { scope: StopScope; rows: { provider: Provider; at: string; ref: string }[]; incomplete: boolean };

export async function readSlots(port: AutopilotPort, scope: StopScope, checkedAt: string): Promise<SlotReview> {
  const now = Date.parse(checkedAt);
  // Use server time. Include yesterday up to, but excluding, the six-hour cutoff.
  if (!Number.isFinite(now)) return { scope, rows: [], incomplete: true };
  const from = now - SIX_HOURS;
  const to = now + 86400000;
  try {
    const value = await port.readPosts(new Date(from).toISOString(), new Date(to).toISOString());
    const rows: SlotReview['rows'] = [];
    let incomplete = value.truncated;
    for (const row of value.posts) {
      if (row.provider && scope !== 'all' && row.provider !== scope) continue;
      if (row.state === 'checking' || !row.provider) {
        incomplete = true;
        continue;
      }
      if (row.state !== 'scheduled') continue;
      const at = Date.parse(row.at ?? '');
      if (!row.at || !Number.isFinite(at)) {
        incomplete = true;
        continue;
      }
      if (at > from && at < to) rows.push({ provider: row.provider, at: row.at, ref: row.ref });
    }
    return { scope, rows: rows.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)), incomplete };
  } catch {
    return { scope, rows: [], incomplete: true };
  }
}

export function resultFeedback(result: StartResult): string | null {
  if ('code' in result && result.code === 'NOT_AVAILABLE') {
    if (result.kind === 'enable_failed') return '設定と同意は保存されました。今は始められませんでした。';
    if (result.kind === 'save_failed') return '今は始められませんでした。';
    return '今は操作できませんでした。';
  }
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
  const [review, setReview] = useState<SlotReview | null>(null);
  const [resume, setResume] = useState<SlotReview | null>(null);
  const pendingResume = useRef<SlotReview | null>(null);
  const reviewEpoch = useRef(0);
  function clearReview() {
    reviewEpoch.current++;
    pendingResume.current = null;
    setResume(null);
    setReview(null);
  }
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const [busy, setBusy] = useState(!options.initialOverview);
  // A failed overview must not hide otherwise readable posts. The scoped port
  // still checks the current session for each read. Never reuse a previous flag.
  const waitingForOverview = busy && overview === null;
  const historyRequest = useMemo(() => page === 'history' && !waitingForOverview
    ? { overview, port, historyAttempt } : null, [page, overview, port, historyAttempt, waitingForOverview]);
  const [historyResult, setHistoryResult] = useState<{ request: NonNullable<typeof historyRequest>; value: PostsResult | null } | null>(null);
  const posts = historyRequest && historyResult?.request === historyRequest ? historyResult.value : null;
  const readingHistory = waitingForOverview || (historyRequest !== null && historyResult?.request !== historyRequest);

  // The clock is anchored to the latest server observation. Wake only when a
  // displayed window expires; no polling, refresh or mutation at the deadline.
  const offset = useMemo(() => overview ? Date.parse(overview.checkedAt) - Date.now() : 0, [overview]);
  const [, tick] = useState(0);
  const historyNow = Date.now() + offset;
  let nextExpiry = Infinity;
  for (const post of posts?.posts ?? []) {
    if (post.state !== 'scheduled' || !post.at) continue;
    const expires = Date.parse(post.at) + SIX_HOURS;
    if (expires > historyNow) nextExpiry = Math.min(nextExpiry, expires);
  }
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const timer = setTimeout(() => tick((v) => v + 1), Math.max(0, nextExpiry - (Date.now() + offset)));
    return () => clearTimeout(timer);
  }, [nextExpiry, offset]);
  const [provider, setProvider] = useState<Provider>('x');
  const [draft, setDraft] = useState<Settings>(() =>
    draftFor(options.initialOverview ?? null, 'x', initial)
  );
  const [agreement, setAgreement] = useState<Agreement | null>(null);
  const agreed = agreement !== null;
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
      clearReview();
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
  const readPausedOnEntry = useEffectEvent(() => {
    if (page !== 'stop' || !overview || busyRef.current || review || resume) return;
    if (overview.stopAll || overview.providers.some((p) => p.stopped)) void inspectSlots('all');
  });
  useEffect(() => { readPausedOnEntry(); }, [page, overview]);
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
      if (next !== 'active') clearReview();
      if (next === 'active' && previous !== 'active') refreshIfDue();
      previous = next;
    });
    return () => subscription.remove();
  }, [foregroundSource]);
  useEffect(() => {
    if (!historyRequest) return;
    let current = true;
    const { from, to } = todayRange(historyRequest.overview?.checkedAt ?? new Date(Date.now()).toISOString());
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
    if (busyRef.current || next === page) return;
    clearReview();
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
  async function inspectSlots(scope: StopScope, beforeResume = false) {
    if (!overview) return;
    await guarded(async () => {
      clearReview();
      const epoch = reviewEpoch.current;
      let value: SlotReview;
      try {
        const current = await port.readOverview();
        if (!alive.current || epoch !== reviewEpoch.current) return;
        setOverview(current);
        value = await readSlots(port, scope, current.checkedAt);
      } catch {
        // No current overview: do not offer a write against stale account settings.
        if (!alive.current || epoch !== reviewEpoch.current) return;
        setOverview(null);
        setFeedback('状態を確認できませんでした。');
        return;
      }
      if (!alive.current || epoch !== reviewEpoch.current) return;
      if (!beforeResume) {
        setReview(value);
      } else if (value.incomplete || value.rows.length > 0) {
        pendingResume.current = value;
        setResume(value);
      } else {
        finish(await writeAndRead(port, () => port.setStopped(scope, false)));
      }
    });
  }
  async function setStopped(scope: StopScope, stopped: boolean) {
    if (!overview) return;
    if (!stopped) return inspectSlots(scope, true);
    await guarded(async () => {
      clearReview();
      const epoch = reviewEpoch.current;
      const answer = await writeAndRead(port, () => port.setStopped(scope, true));
      finish(answer);
      if (!alive.current || !answer.overview || reviewEpoch.current !== epoch) return;
      const paused = scope === 'all' ? answer.overview.stopAll : answer.overview.providers.some((p) => p.provider === scope && p.stopped);
      if (paused) {
        const value = await readSlots(port, scope, answer.overview.checkedAt);
        if (alive.current && reviewEpoch.current === epoch) setReview(value);
      }
    });
  }
  async function confirmResume(request: SlotReview) {
    if (!overview || pendingResume.current !== request) return;
    await guarded(async () => {
      clearReview();
      finish(await writeAndRead(port, () => port.setStopped(request.scope, false)));
    });
  }
  async function disable(target: Provider) {
    if (busyRef.current) return;
    clearReview();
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
    historyNow,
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
    review,
    resume,
    inspectSlots,
    confirmResume,
    clearReview,
    disable,
    consent,
  };
}
