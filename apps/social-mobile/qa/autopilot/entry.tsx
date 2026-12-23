import { useEffect, useRef, useState } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { colors, radius, spacing } from '@/constants/theme';
import {
  AutopilotHome, AutopilotSettings, AutopilotHistory, AutopilotStop,
} from '../../src/features/autopilot/screens.tsx';
import type { Overview, Provider, Settings } from '../../src/features/autopilot/contract.ts';
import { startAutopilot } from '../../src/features/autopilot/start-flow.ts';
import { AutopilotFixture, initialSettings, samplePosts, sampleSlotTimes, windows, type Scenario } from './fixture.ts';
import { pages, qaRoute, type Page } from './route.ts';

const navLabels: Record<Page, string> = { home: 'ホーム', settings: '設定・同意', history: '予定・履歴', stop: '停止・再開' };

const scenarioLabels: Record<Scenario, string> = { normal: '通常（運転中）', paused: '停止中', reconnect: '要再接続', unknown: '状態未確認', 'enable-fails': '同意保存後ON失敗', 'read-fails': '読み直し失敗' };

function QaScreens({ initialPage, scenario, tail, onScenario }: { initialPage: Page; scenario: Scenario; tail: boolean; onScenario: (scenario: Scenario, page: Page) => void }) {
  const [fixture] = useState(() => new AutopilotFixture(scenario));
  const [overview, setOverview] = useState<Overview | null>(() => fixture.snapshot());
  const [page, setPage] = useState<Page>(initialPage);
  const [provider, setProvider] = useState<Provider>('x');
  const [draft, setDraft] = useState<Settings>(() => overview?.providers[0]?.settings ?? { ...initialSettings });
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [scenarioMenu, setScenarioMenu] = useState(false);
  const busyRef = useRef(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  function chooseProvider(next: Provider) {
    if (busyRef.current) return;
    setProvider(next);
    setDraft(overview?.providers.find((row) => row.provider === next)?.settings ?? { ...initialSettings });
    setAgreed(false);
    setFeedback(null);
  }

  function updateDraft(next: Settings) {
    if (busyRef.current) return;
    setDraft(next);
    setAgreed(false);
    setFeedback(null);
  }

  async function refresh() {
    if (busyRef.current) return;
    try {
      const next = await fixture.readOverview();
      setOverview(next);
      setFeedback(null);
      setAgreed(false);
    } catch {
      setOverview(null);
    }
  }

  async function start() {
    const selected = overview?.providers.find((row) => row.provider === provider);
    if (busyRef.current || !selected || !agreed || !sampleSlotTimes(draft).length) return;
    busyRef.current = true;
    setBusy(true);
    setFeedback(null);
    const result = await startAutopilot(fixture, { provider, settings: { ...draft }, expectedSettingsVersion: selected.settingsVersion });
    if (result.kind === 'read_back') {
      setOverview(result.overview);
      const state = result.overview.providers.find((row) => row.provider === provider)?.state;
      setFeedback(state === 'running' ? '設定と同意を保存し、運転中であることを確認しました。' : '設定を保存しました。現在の状態を確認してください。');
    } else {
      // Invalidate the previous snapshot after incomplete write/read-back.
      // In particular, an older running state must not survive an ON refusal.
      setOverview(null);
      setFeedback(result.kind === 'enable_failed'
        ? '設定と同意は保存されました。オンにできませんでした。状態を読み直してください。'
        : result.kind === 'read_failed'
          ? '状態を読み直せませんでした。運転中か確認できていません。'
          : '設定と同意を保存できませんでした。状態を読み直してください。');
    }
    setAgreed(false);
    setBusy(false);
    busyRef.current = false;
  }

  function openSettings(next: Provider) {
    chooseProvider(next);
    setPage('settings');
  }

  function turnOff(next: Provider) {
    Alert.alert('自動運用をオフにしますか？', '同意が取り消され、再開にはもう一度同意が必要です。', [
      { text: '戻る', style: 'cancel' },
      { text: 'オフにする', style: 'destructive', onPress: () => setOverview(fixture.turnOff(next)) },
    ]);
  }

  return <SafeAreaView style={styles.safe}>
    <View style={styles.top}>
      <Text style={styles.brand}>POSTONA</Text>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: scenarioMenu, disabled: busy }} disabled={busy}
        onPress={() => setScenarioMenu((value) => !value)} style={styles.scenarioButton}>
        <Text style={styles.scenarioText}>状態切替</Text>
      </Pressable>
      <View style={styles.badge}><Text style={styles.badgeText}>確認用の見本データ</Text></View>
    </View>
    {scenarioMenu ? <View style={styles.scenarioMenu}>
      {Object.entries(scenarioLabels).map(([value, label]) => <Pressable key={value} accessibilityRole="button"
        accessibilityState={{ selected: value === scenario }} onPress={() => onScenario(value as Scenario, page)} style={styles.scenarioOption}>
        <Text style={styles.scenarioText}>{label}</Text>
      </Pressable>)}
    </View> : null}
    <View style={styles.main}>
      {page === 'home' ? <AutopilotHome overview={overview} onSettings={openSettings} onHistory={() => setPage('history')} onStop={() => setPage('stop')} onRefresh={() => void refresh()} /> : null}
      {page === 'settings' ? <AutopilotSettings overview={overview} provider={provider} draft={draft} slotTimes={sampleSlotTimes(draft)} windowOptions={windows} agreed={agreed} busy={busy} feedback={feedback}
        startAtEnd={tail && initialPage === 'settings'} onProvider={chooseProvider} onDraft={updateDraft} onConsent={() => setAgreed((value) => !value)} onStart={() => void start()} onRefresh={() => void refresh()} onStop={() => setPage('stop')} /> : null}
      {page === 'history' ? <AutopilotHistory posts={scenario === 'unknown' ? null : samplePosts} startAtEnd={tail && initialPage === 'history'} /> : null}
      {page === 'stop' ? <AutopilotStop overview={overview} onChangeStop={(scope, stopped) => setOverview(fixture.setStopped(scope, stopped))} onOff={turnOff} onRefresh={() => void refresh()} /> : null}
    </View>
    <View style={styles.nav}>
      {pages.map((tab) => <Pressable key={tab} disabled={busy} accessibilityRole="tab" accessibilityState={{ selected: page === tab, disabled: busy }}
        onPress={() => setPage(tab)} style={[styles.tab, page === tab && styles.tabSelected]}>
        <Text style={[styles.tabText, page === tab && styles.tabTextSelected]}>{navLabels[tab]}</Text>
      </Pressable>)}
    </View>
  </SafeAreaView>;
}

export function AutopilotQa() {
  const [route, setRoute] = useState<{ page: Page; scenario: Scenario; tail: boolean; sequence: number }>({ page: 'home', scenario: 'normal', tail: false, sequence: 0 });
  useEffect(() => {
    let active = true;
    function apply(url: string | null) {
      const next = qaRoute(url);
      if (active && next) setRoute((previous) => ({ ...next, sequence: previous.sequence + 1 }));
    }
    // Only local Expo Go QA deep links are recognized. Nothing is opened or
    // fetched here, and the product router is not part of this entry bundle.
    void Linking.getInitialURL().then(apply).catch(() => {});
    const subscription = Linking.addEventListener('url', ({ url }) => apply(url));
    return () => { active = false; subscription.remove(); };
  }, []);
  return <SafeAreaProvider><QaScreens key={route.sequence} initialPage={route.page} scenario={route.scenario} tail={route.tail} onScenario={(scenario, page) => setRoute((previous) => ({ page, scenario, tail: false, sequence: previous.sequence + 1 }))} /></SafeAreaProvider>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  main: { flex: 1 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingLeft: spacing.md, paddingRight: 70, paddingTop: spacing.sm, paddingBottom: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface },
  brand: { color: colors.primary, fontSize: 18, fontWeight: '800', letterSpacing: 1 },
  scenarioButton: { paddingVertical: spacing.sm, paddingHorizontal: spacing.xs },
  scenarioText: { color: colors.primary, fontWeight: '700', fontSize: 12 },
  scenarioMenu: { backgroundColor: colors.surface, flexDirection: 'row', flexWrap: 'wrap', padding: spacing.sm, gap: spacing.xs, borderBottomColor: colors.border, borderBottomWidth: 1 },
  scenarioOption: { borderRadius: radius.sm, borderColor: colors.border, borderWidth: 1, minHeight: 44, padding: spacing.sm, justifyContent: 'center' },
  badge: { paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radius.sm, backgroundColor: colors.warningSoft },
  badgeText: { color: colors.warning, fontSize: 12, fontWeight: '700' },
  nav: { backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border, flexDirection: 'row', paddingHorizontal: spacing.xs, paddingTop: spacing.xs, gap: 2 },
  tab: { flex: 1, minHeight: 46, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  tabSelected: { backgroundColor: colors.primarySoft },
  tabText: { color: colors.muted, fontSize: 12, fontWeight: '700' },
  tabTextSelected: { color: colors.primary },
});
