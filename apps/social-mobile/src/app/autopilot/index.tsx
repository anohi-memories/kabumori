import { Text } from 'react-native';
import { Screen, styles } from '@/components/ui';
import { POSTONA_AUTOPILOT_APP_ENABLED } from '@/features/autopilot/app-entry';

// Lazy-load the connected route only behind the source gate. No Auth hook,
// config lookup or port construction runs on a disabled direct open.
export default function AutopilotScreen() {
  if (!POSTONA_AUTOPILOT_APP_ENABLED) {
    return (
      <Screen>
        <Text style={styles.muted}>準備中です</Text>
      </Screen>
    );
  }
  const { EnabledAutopilotPage } = require(
    '@/features/autopilot/enabled-page',
  ) as typeof import('@/features/autopilot/enabled-page');
  return <EnabledAutopilotPage />;
}
