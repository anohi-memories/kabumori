import { authReply } from '@/domain/auth-reply';
import { Stack, useRouter } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { Screen, styles } from '@/components/ui';
import { useAuth } from '@/providers/auth-provider';
import { useDataStatus } from '@/providers/data-provider';
import { useActiveAccount } from '@/providers/active-account-provider';
import { usePersonalWorkspace } from '@/features/personal-workspace/personal-workspace-provider';
import { supabase, getSupabaseConfig } from '@/lib/supabase';
import { ConnectedAutopilotPanel } from './connected-panel.tsx';
import { autopilotScope, POSTONA_AUTOPILOT_APP_ENABLED } from './app-entry.ts';
import { isPublicKey } from './wire.ts';

export function EnabledAutopilotPage() {
  const { session } = useAuth();
  const { status, snapshot, reload } = useDataStatus();
  const { activeAccount } = useActiveAccount();
  const { view, retry } = usePersonalWorkspace();
  const router = useRouter();
  const workspace = {
    status,
    verifiedWorkspaceId: view.kind === 'ready' ? view.workspaceId : null,
    snapshotPersonalId: snapshot?.personalWorkspaceId ?? null,
    selectedBrandId: activeAccount
      ? activeAccount.brandId ?? null
      : snapshot?.workspace?.id ?? null,
  };
  const scope = autopilotScope({ ...workspace, session });
  // React may not have committed the sign-out yet when a consent write resolves.
  // Never send the second operation with a previous login's captured bearer.
  const token = async () => {
    if (!supabase || !scope) return null;
    const { data, error } = await authReply(supabase.auth.getSession());
    const fresh = data.session;
    if (error || !fresh || autopilotScope({ ...workspace, session: fresh })?.sessionKey !== scope.sessionKey) return null;
    return fresh.access_token;
  };
  const config = getSupabaseConfig();
  let validConfig = false;
  if (config.ok && isPublicKey(config.config.publishableKey)) {
    try {
      const url = new URL(config.config.url);
      validConfig = url.protocol === 'https:' && !url.username && !url.password;
    } catch { /* unavailable */ }
  }
  if (!POSTONA_AUTOPILOT_APP_ENABLED) return null;
  if (!scope || !config.ok || !validConfig) {
    return (
      <Screen>
        <Text style={styles.muted}>{view.kind === 'relogin' ? 'ログインの有効期限を確認できません。もう一度ログインしてください。' : '利用状況を確認できませんでした。通信状態を確認して、もう一度お試しください。'}</Text>
        <Pressable accessibilityRole="button" onPress={() => { retry(); reload(); }} style={{ paddingVertical: 14 }}>
          <Text>利用状況を読み直す</Text>
        </Pressable>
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
        onManage={() => router.push('/reservations')}
        onConnection={() => {
          // The overview may have seen an expired connection before the shared account list.
          reload();
          router.push('/accounts');
        }}
      />
    </View>
  );
}
