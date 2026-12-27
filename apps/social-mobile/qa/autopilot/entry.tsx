import { useEffect, useState } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { colors, radius, spacing } from '@/constants/theme';
import { AutopilotPanel } from '../../src/features/autopilot/panel.tsx';
import { providerName } from '../../src/features/autopilot/contract.ts';
import { AutopilotFixture, initialSettings, sampleSlotTimes, type Scenario } from './fixture.ts';
import { qaRoute, type Page } from './route.ts';

const scenarioLabels: Record<Scenario, string> = { normal: '通常（運転中）', paused: '停止中', reconnect: '要再接続', 'reconnect-soon': '接続期限接近', unknown: '状態未確認', 'enable-fails': '同意保存後ON失敗', 'read-fails': '読み直し失敗' };

function QaScreens({ initialPage, scenario, tail, onScenario }: { initialPage: Page; scenario: Scenario; tail: boolean; onScenario: (scenario: Scenario, page: Page) => void }) {
  const [fixture] = useState(() => new AutopilotFixture(scenario));
  const [page,setPage]=useState<Page>(initialPage);
  const [scenarioMenu,setScenarioMenu]=useState(false);
  return <SafeAreaView style={styles.safe}>
    <View style={styles.top}>
      <Text style={styles.brand}>POSTONA</Text>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: scenarioMenu, disabled: false }}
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
    <AutopilotPanel port={fixture} initialOverview={fixture.snapshot()} initialDraft={initialSettings} initialPage={initialPage} tail={tail}
      previewSlots={sampleSlotTimes} onPageChange={setPage} onConnection={provider=>Alert.alert(`${providerName(provider)}の接続を確認`,'確認用の見本データです。')}/>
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
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingLeft: spacing.md, paddingRight: 70, paddingTop: spacing.sm, paddingBottom: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface },
  brand: { color: colors.primary, fontSize: 18, fontWeight: '800', letterSpacing: 1 },
  scenarioButton: { paddingVertical: spacing.sm, paddingHorizontal: spacing.xs },
  scenarioText: { color: colors.primary, fontWeight: '700', fontSize: 12 },
  scenarioMenu: { backgroundColor: colors.surface, flexDirection: 'row', flexWrap: 'wrap', padding: spacing.sm, gap: spacing.xs, borderBottomColor: colors.border, borderBottomWidth: 1 },
  scenarioOption: { borderRadius: radius.sm, borderColor: colors.border, borderWidth: 1, minHeight: 44, padding: spacing.sm, justifyContent: 'center' },
  badge: { paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radius.sm, backgroundColor: colors.warningSoft },
  badgeText: { color: colors.warning, fontSize: 12, fontWeight: '700' },
});
