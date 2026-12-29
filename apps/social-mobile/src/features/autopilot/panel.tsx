import { Alert, AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing } from '@/constants/theme';
import { AutopilotHistory, AutopilotHome, AutopilotSettings, AutopilotStop } from './screens.tsx';
import type { Overview, Provider, Settings } from './wire.ts';
import type { AutopilotPort } from './port-types.ts';
import { type Page, pages, useAutopilotSession } from './session.ts';

const navLabels: Record<Page, string> = {
  home: 'ホーム',
  settings: '設定・同意',
  history: '予定・履歴',
  stop: '停止・再開',
};
const defaultWindows = [{ start: '09:00', end: '21:00' }, { start: '10:00', end: '18:00' }, {
  start: '08:00',
  end: '20:00',
}];

export function AutopilotPanel(
  {
    port,
    initialOverview,
    initialDraft,
    initialPage = 'home',
    tail = false,
    onPageChange,
    onConnection,
    onManage,
    previewSlots,
  }: {
    port: AutopilotPort;
    initialOverview?: Overview;
    initialDraft?: Settings;
    initialPage?: Page;
    tail?: boolean;
    onPageChange?: (page: Page) => void;
    onConnection: (provider: Provider) => void;
    onManage?: () => void;
    previewSlots?: (settings: Settings) => string[];
  },
) {
  const s = useAutopilotSession(port, { initialOverview, initialDraft, initialPage, onPageChange, foregroundSource: AppState });
  function openSettings(provider: Provider) {
    s.chooseProvider(provider);
    s.navigate('settings');
  }
  function turnOff(provider: Provider) {
    if (s.busy) return;
    Alert.alert(
      '自動運用をオフにしますか？',
      '同意が取り消され、再開にはもう一度同意が必要です。',
      [
        { text: '戻る', style: 'cancel' },
        { text: 'オフにする', style: 'destructive', onPress: () => void s.disable(provider) },
      ],
    );
  }
  const windowOptions = defaultWindows;
  return (
    <>
      <View style={styles.main}>
        {s.page === 'home'
          ? (
            <AutopilotHome
              overview={s.overview}
              onSettings={openSettings}
              onConnection={onConnection}
              onHistory={() => s.navigate('history')}
              onStop={() => s.navigate('stop')}
              onRefresh={() => void s.refresh()}
            />
          )
          : null}
        {s.page === 'settings'
          ? (
            <AutopilotSettings
              overview={s.overview}
              provider={s.provider}
              draft={s.draft}
              slotTimes={previewSlots?.(s.draft) ?? s.slotTimes}
              windowOptions={windowOptions}
              agreed={s.agreed}
              busy={s.busy}
              feedback={s.feedback}
              startAtEnd={tail && initialPage === 'settings'}
              onProvider={s.chooseProvider}
              onDraft={s.updateDraft}
              onConsent={s.consent}
              onConnection={onConnection}
              onStart={() => void s.start()}
              onRefresh={() => void s.refresh()}
              onStop={() => s.navigate('stop')}
            />
          )
          : null}
        {s.page === 'history'
          ? (
            <AutopilotHistory
              overview={s.overview}
              now={s.historyNow}
              reading={s.readingHistory}
              onRetry={s.retryHistory}
              posts={s.posts?.posts ?? null}
              truncated={s.posts?.truncated ?? false}
              startAtEnd={tail && initialPage === 'history'}
            />
          )
          : null}
        {s.page === 'stop'
          ? (
            <AutopilotStop
              overview={s.overview}
              busy={s.busy}
              feedback={s.feedback}
              onChangeStop={(scope, stopped) => void s.setStopped(scope, stopped)}
              review={s.review}
              resume={s.resume}
              onReview={(scope) => void s.inspectSlots(scope)}
              onContinue={(request) => void s.confirmResume(request)}
              onBack={s.clearReview}
              onManage={onManage}
              onOff={turnOff}
              onRefresh={() => void s.refresh()}
            />
          )
          : null}
      </View>
      <View style={styles.nav}>
        {pages.map((tab) => (
          <Pressable
            key={tab}
            disabled={s.busy}
            accessibilityRole='tab'
            accessibilityState={{ selected: s.page === tab, disabled: s.busy }}
            onPress={() => s.navigate(tab)}
            style={[styles.tab, s.page === tab && styles.selected]}
          >
            <Text style={[styles.tabText, s.page === tab && styles.tabTextSelected]}>
              {navLabels[tab]}
            </Text>
          </Pressable>
        ))}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  main: { flex: 1 },
  nav: {
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    flexDirection: 'row',
    paddingHorizontal: spacing.xs,
    paddingTop: spacing.xs,
    gap: 2,
  },
  tab: {
    flex: 1,
    minHeight: 46,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selected: { backgroundColor: colors.primarySoft },
  tabText: { color: colors.muted, fontSize: 12, fontWeight: '700' },
  tabTextSelected: { color: colors.primary },
});
