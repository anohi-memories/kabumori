// The G5-owned registration of provider cleanup adapters (T10). SOURCE CANDIDATE.
//
// An adapter is written and reviewed by the owner of the provider (Threads: POSTONA / F4, under
// supabase/functions/_shared/social/); this file is where the account-delete function learns that it exists.
// Registration is deliberately explicit: an import a reviewer can see, never a dynamic load, so a deployed
// bundle contains exactly what was reviewed.
//
// Threads only removes the local footprint. The existing acknowledgement tells the person how to
// revoke access in Threads' settings; this adapter sends no request to Meta.
import type { ProviderCleanupAdapter } from './provider_cleanup.ts';
import { createThreadsCleanupRpcStore, createThreadsProviderCleanupAdapter } from '../_shared/social/threads_provider_cleanup.ts';

export type RemoteRevoke = 'supported' | 'unsupported';
export type ProviderRegistration = {
  adapters: readonly ProviderCleanupAdapter[];
  /**
   * What each adapter can confirm of the REMOTE grant. A provider not listed counts as 'unsupported': the
   * person must acknowledge, before anything changes, that the remote authorization stays.
   */
  remoteRevoke: Readonly<Record<string, RemoteRevoke>>;
};
export type RegistryConfig = {
  supabaseUrl: string;
  /** The service credential of this function (the role the cleanup RPCs are granted to). */
  serviceKey: string;
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>;
};

export function providerRegistration(config: RegistryConfig): ProviderRegistration {
  const store = createThreadsCleanupRpcStore(
    { supabaseUrl: config.supabaseUrl, apiKey: config.serviceKey, bearer: config.serviceKey },
    config.fetchImpl,
  );
  return {
    adapters: [createThreadsProviderCleanupAdapter(store)],
    remoteRevoke: { threads: 'unsupported' },
  };
}
