import { Stack, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { Text, View } from 'react-native';
import { Screen, styles } from '@/components/ui';
import { useAuth } from '@/providers/auth-provider';
import { useDataStatus } from '@/providers/data-provider';
import { useActiveAccount } from '@/providers/active-account-provider';
import { usePersonalWorkspace } from '@/features/personal-workspace/personal-workspace-provider';
import { getSupabaseConfig } from '@/lib/supabase';
import { ConnectedAutopilotPanel } from './connected-panel.tsx';
import { autopilotScope, POSTONA_AUTOPILOT_APP_ENABLED } from './app-entry.ts';
import { isPublicKey } from './wire.ts';

export function EnabledAutopilotPage() {
  const { session } = useAuth();
  const { status, snapshot, reload } = useDataStatus();
  const { activeAccount } = useActiveAccount();
  const { view } = usePersonalWorkspace();
  const router = useRouter();
  const scope = autopilotScope({
    session,
    status,
    verifiedWorkspaceId: view.kind === 'ready' ? view.workspaceId : null,
    snapshotPersonalId: snapshot?.personalWorkspaceId ?? null,
    selectedBrandId: activeAccount
      ? activeAccount.brandId ?? null
      : snapshot?.workspace?.id ?? null,
  });
  const token = useCallback(async () => session?.access_token ?? null, [session]);
  const config = getSupabaseConfig();
  let validConfig = false;
  if (config.ok && isPublicKey(config.config.publishableKey)) {
    try {
      const url = new URL(config.config.url);
      validConfig = url.protocol === 'https:' && !url.username && !url.password;
    } catch { /* unavailable */ }
  }
  if (!POSTONA_AUTOPILOT_APP_ENABLED || !scope || !config.ok || !validConfig) {
    return (
      <Screen>
        <Text style={styles.muted}>利用状況を確認できませんでした。</Text>
      </Screen>
    );
  }
  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ headerShown: true, title: 'AI自動運用' }} />
      <ConnectedAutopilotPanel
        brand={scope.brand}
        sessionKey={scope.sessionKey}
        supabaseUrl={config.config.url}
        anonKey={config.config.publishableKey}
        getAccessToken={token}
        onConnection={() => {
          // The overview may have seen an expired connection before the shared account list.
          reload();
          router.push('/accounts');
        }}
      />
    </View>
  );
}
