import { createContext, useContext, type PropsWithChildren } from 'react';
import type { SocialMobileContentSettings } from '../../src/domain/content-settings.ts';
import type { DataStatus } from '../../src/domain/data-view.ts';
import type { PlannedPost, SocialAccount } from '../../src/domain/types.ts';
import type { QaHistoryScope } from '../g3-history/results.ts';

export type QaDestination =
  | { pathname: 'settings' }
  | { pathname: '/(tabs)/history' }
  | { pathname: '/posts/[id]'; params: { id: string } };

const qaRoutes = createContext<{
  scope: QaHistoryScope;
  destination: QaDestination;
  push: (destination: QaDestination) => void;
} | null>(null);
export const QaRouteProvider = qaRoutes.Provider;

function useQaRoutes() {
  const state = useContext(qaRoutes);
  if (!state) throw new Error('Synthetic route state required');
  return state;
}

export function useRouter() {
  const { push } = useQaRoutes();
  return { push };
}

export function useLocalSearchParams<T>() {
  const { destination } = useQaRoutes();
  return (destination.pathname === '/posts/[id]' ? destination.params : {}) as T;
}

export function useAuth() {
  const { scope } = useQaRoutes();
  return { session: { user: { id: scope.userId, is_anonymous: false } } };
}

export function useActiveAccount() {
  const { scope } = useQaRoutes();
  const activeAccount: SocialAccount = {
    id: scope.accountId, brandId: scope.workspaceId, platform: scope.platform ?? 'x',
    connectionStatus: 'connected', postingState: 'paused',
    profile: { displayName: '合成アカウント', handle: 'qa-handle', avatarColor: '#000',
      voice: { tone: '', language: 'ja', avoid: [] } },
  };
  return { activeAccount, accounts: [activeAccount] };
}

export function useDataStatus(): {
  status: DataStatus;
  reason: null;
  snapshot: { workspace: { id: string }; history: PlannedPost[] };
} {
  const { scope } = useQaRoutes();
  return {
    status: 'ready', reason: null,
    snapshot: { workspace: { id: scope.workspaceId }, history: [] },
  };
}

// The existing routes import these symbols; the dedicated resolver binds them here.
export const mockRepository = { getHistory: (): PlannedPost[] => [] };
export const supabase = null;
export class SupabaseContentSettingsRepository {
  constructor(_client: never) {
    throw new Error('No content settings client in dedicated QA');
  }

  read(_workspaceId: string): Promise<{ state: 'ready' | 'unavailable'; data: SocialMobileContentSettings }> {
    throw new Error('No content settings read in dedicated QA');
  }
}

export function Link(_props: PropsWithChildren<{ href: string; asChild?: boolean }>): never {
  // Only the unreachable legacy detail branch uses Link.
  throw new Error('External navigation is disabled in dedicated QA');
}
