import { useEffect, useRef, useState } from 'react';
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
import type { AutopilotPort } from './port.ts';
import { startAutopilot, type StartResult, writeAndRead } from './start-flow.ts';

export type Page = 'home' | 'settings' | 'history' | 'stop';
export const pages: readonly Page[] = ['home', 'settings', 'history', 'stop'];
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
  },
) {
  const initial = options.initialDraft ?? emptyDraft;
  const [overview, setOverview] = useState<Overview | null>(options.initialOverview ?? null);
  const [posts, setPosts] = useState<PostsResult | null>(null);
  const [page, setPage] = useState<Page>(options.initialPage);
  const [provider, setProvider] = useState<Provider>('x');
  const [draft, setDraft] = useState<Settings>(() =>
    draftFor(options.initialOverview ?? null, 'x', initial)
  );
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const busyRef = useRef(false);
  const draftEdited = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function guarded(run: () => Promise<void>) {
    if (busyRef.current) return;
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
    setAgreed(false);
  }
  async function refresh() {
    await guarded(async () => {
      try {
        applyOverview(await port.readOverview(), draftEdited.current);
        setFeedback(null);
      } catch {
        applyOverview(null, true);
        setFeedback('状態を確認できませんでした。');
      }
    });
  }
  useEffect(() => {
    if (!options.initialOverview) void refresh();
    // The containing panel is remounted when identity or port changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [port]);
  useEffect(() => {
    if (page !== 'history' || !overview) {
      setPosts(null);
      return;
    }
    let current = true;
    setPosts(null);
    const { from, to } = todayRange(overview.checkedAt);
    void port.readPosts(from, to).then((value) => {
      if (current) setPosts(value);
    }).catch(() => {
      if (current) setPosts(null);
    });
    return () => {
      current = false;
    };
  }, [page, overview, port]);
  function chooseProvider(next: Provider) {
    if (busyRef.current || next === provider) return;
    setProvider(next);
    draftEdited.current = false;
    setDraft(draftFor(overview, next, initial));
    setAgreed(false);
    setFeedback(null);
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
    setAgreed(false);
    setFeedback(null);
  }
  function finish(result: StartResult, savedSettings = false) {
    if (!alive.current) return;
    const preserveDraft = result.kind !== 'read_back' || !savedSettings;
    if (result.kind !== 'read_back') draftEdited.current = true;
    applyOverview(result.overview, preserveDraft);
    setFeedback(resultFeedback(result));
  }
  async function start() {
    const selected = overview?.providers.find((row) => row.provider === provider);
    if (
      !selected || !overview || !agreed || !isValidSettings(draft) || overview.stopAll ||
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
    if (!busyRef.current && overview) setAgreed((value) => !value);
  }

  return {
    overview,
    posts,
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
