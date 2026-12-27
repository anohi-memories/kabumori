import { useRouter } from 'expo-router';
import { lazy, Suspense } from 'react';
import { Text } from 'react-native';
import { ActionButton, Screen, styles } from '@/components/ui';
import { POSTONA_AUTOPILOT_APP_ENABLED } from '@/features/autopilot/app-entry';

const EnabledAutopilotPage = lazy(async () => {
  const page = await import('@/features/autopilot/enabled-page');
  return { default: page.EnabledAutopilotPage };
});

// OFF never renders the lazy component, so the connected module is not loaded.
export default function AutopilotScreen() {
  const router = useRouter();
  if (!POSTONA_AUTOPILOT_APP_ENABLED) {
    return (
      <Screen>
        <Text style={styles.muted}>AIによる自動投稿は準備中です。ホームでアカウントを確認できます。</Text>
        <ActionButton label="ホームに戻る" onPress={() => router.dismissTo('/')} />
      </Screen>
    );
  }
  return <Suspense fallback={null}><EnabledAutopilotPage /></Suspense>;
}
