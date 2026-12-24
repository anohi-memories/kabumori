import { loginSessionIdOf } from '@/domain/service-enrollment';
import { authReply } from '@/domain/auth-reply';
import Constants from 'expo-constants';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import { THREADS_CONNECT_FUNCTION, threadsCallbackDelivery, type ThreadsCallbackDelivery } from '@/domain/threads-connect';
import type { ThreadsConnectStarterDeps } from '@/features/threads-connect/threads-connect-starter';
import { supabase } from '@/lib/supabase';

/**
 * The registered HTTPS callback, from app config (`expo.extra.threadsConnectCallbackUrl`). Not set today: it
 * must be the exact URL registered in the Meta app AND a verified app link (Associated Domains / Android
 * App Links) of this app, which is an operator step. Until then the flow answers CALLBACK_NOT_CONFIGURED.
 */
export function configuredThreadsCallback(): string | null {
  const extra = Constants.expoConfig?.extra as Record<string, unknown> | undefined;
  const value = extra?.threadsConnectCallbackUrl;
  return typeof value === 'string' ? value : null;
}

/** How the HTTPS callback returns into THIS build on THIS device (app config + platform; see the domain rule). */
export function threadsCallbackDeliveryHere(): ThreadsCallbackDelivery {
  const config = Constants.expoConfig as { ios?: { associatedDomains?: unknown }; android?: { intentFilters?: unknown } } | null | undefined;
  return threadsCallbackDelivery({
    platform: Platform.OS,
    iosVersion: Platform.Version,
    callback: configuredThreadsCallback(),
    associatedDomains: config?.ios?.associatedDomains,
    androidIntentFilters: config?.android?.intentFilters,
  });
}

/** The real dependencies of the connect flow. `session` is read at every step (never cached). */
export function productionThreadsConnectDeps(session: () => { userId: string; token: string } | null): ThreadsConnectStarterDeps {
  const delivery = threadsCallbackDeliveryHere();
  return {
    registeredCallback: delivery.ok ? delivery.callback : null,
    unavailableCode: delivery.ok ? undefined : delivery.code,
    session,
    async invoke(body, originalToken) {
      let token = originalToken;
      if (!supabase) return { ok: false, payload: { error: 'AUTH_REQUIRED' } };
      // Auth events can arrive between the start reply and the browser being
      // dismissed, before React commits the new login. Never forward a stale callback.
      if (body.action === 'callback') {
        const live = await authReply(supabase.auth.getSession()).catch(() => null);
        const current = session();
        const fresh = live?.data.session;
        const expected = current && loginSessionIdOf(current.userId, originalToken);
        if (live?.error || !current || !expected || !fresh || fresh.user.id !== current.userId ||
          loginSessionIdOf(current.userId, current.token) !== expected ||
          loginSessionIdOf(current.userId, fresh.access_token) !== expected) {
          return { ok: false, payload: { error: 'AUTH_REQUIRED' } };
        }
        token = fresh.access_token;
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      const { data, error } = await supabase.functions.invoke<unknown>(THREADS_CONNECT_FUNCTION, {
        body,
        signal: controller.signal,
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => ({ data: null, error: { context: null } })).finally(() => clearTimeout(timer));
      if (!error) return { ok: true, payload: data };
      const response = (error as { context?: unknown }).context as { clone?: () => { json: () => Promise<unknown> }; json?: () => Promise<unknown> } | null | undefined;
      // G1 TASK 49 (found on the iOS Simulator): Expo's fetch answers with a Response that is not `instanceof Response`, so every refusal
      // read as the generic failure. Any context that reads as JSON is read; anything else stays the generic failure.
      if (response && typeof response.json === 'function') {
        try {
          return { ok: false, payload: typeof response.clone === 'function' ? await response.clone().json() : await response.json() };
        } catch {
          /* the generic failure below */
        }
      }
      // A missing callback response can follow a successful exchange. Read
      // the shared list before offering another attempt, never resend a code.
      if (body.action === 'callback') {
        return { ok: false, payload: { error: 'COMPLETE_OUTCOME_UNKNOWN', reconciliation_required: true } };
      }
      return { ok: false, payload: null };
    },
    // iOS: a private auth session (the person picks the Threads account; same choice as X) that catches the HTTPS
    // return through the universal-link callback (iOS 17.4+, Associated Domains). Android: the verified App Link.
    openAuthSession: (url, redirectUrl) =>
      WebBrowser.openAuthSessionAsync(url, redirectUrl, delivery.ok ? delivery.authSessionOptions : undefined),
    dismissAuthSession: () => {
      try {
        WebBrowser.dismissAuthSession();
      } catch {
        /* already closed */
      }
    },
    onAppLink(listener) {
      const subscription = Linking.addEventListener('url', (event) => listener(event.url));
      return () => subscription.remove();
    },
    wait: (ms, cancelled) => new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      void cancelled.then(() => clearTimeout(timer));
    }),
    now: () => Date.now(),
  };
}
