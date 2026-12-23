import { lazy, Suspense } from 'react';
import { Text } from 'react-native';
import { Screen, styles } from '@/components/ui';
import { POSTONA_AUTOPILOT_APP_ENABLED } from '@/features/autopilot/app-entry';

const EnabledAutopilotPage = lazy(async () => {
  const page = await import('@/features/autopilot/enabled-page');
  return { default: page.EnabledAutopilotPage };
});

// OFF never renders the lazy component, so the connected module is not loaded.
export default function AutopilotScreen() {
  if (!POSTONA_AUTOPILOT_APP_ENABLED) {
    return (
      <Screen>
        <Text style={styles.muted}>準備中です</Text>
      </Screen>
    );
  }
  return <Suspense fallback={null}><EnabledAutopilotPage /></Suspense>;
}
