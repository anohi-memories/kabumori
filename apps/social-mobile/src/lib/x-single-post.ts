import { fetch as secureFetch } from 'expo/fetch';
import type { Session } from '@supabase/supabase-js';
import { loginSessionIdOf } from '@/domain/service-enrollment';
import type { SocialAccount } from '@/domain/types';
import { isPublicKey } from '@/features/autopilot/wire';
import { sha256Hex } from '@/features/manual-publish/manual-publish-hash';
import { createSinglePostPort } from '@/features/manual-publish/single-post-port';
import { ACCOUNT_RE, SINGLE_POST_FUNCTION, X_REFRESH_REQUIRED } from '@/features/manual-publish/single-post-contract';
import type { ManualPublishPort, PortReadiness } from '@/features/manual-publish/manual-publish-port';
import { getSupabaseConfig, supabase } from '@/lib/supabase';

export const POSTONA_X_SINGLE_POST_APP_ENABLED = false as const;
export const X_DAY_LIMIT = 'POSTONA_RESV_X_DAILY_LIMIT';
export { X_REFRESH_REQUIRED };
const unavailable = { kind: 'unavailable', code: 'CHECK_FAILED' } as const;

export function manualLogin(session: Session | null): string | null {
  if (!POSTONA_X_SINGLE_POST_APP_ENABLED || !session || session.user.is_anonymous === true) return null;
  const id = loginSessionIdOf(session.user.id, session.access_token);
  if (!id) return null;
  try {
    const part = session.access_token.split('.')[1];
    const claims = JSON.parse(atob(part.replace(/-/gu, '+').replace(/_/gu, '/').padEnd(Math.ceil(part.length / 4) * 4, '=')));
    return claims.role === 'authenticated' && claims.is_anonymous === false ? sha256Hex(session.user.id + ':' + id) : null;
  } catch {
    return null;
  }
}

// A stalled SDK read must not resume a timed-out send. Also fence every dispatch
// after a database read, as the device can have changed logins meanwhile.
async function bounded<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error('TIMEOUT'));
        }, 20000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function manualConnection(login: string | null, accounts: readonly SocialAccount[]): ManualPublishPort | null {
  if (!POSTONA_X_SINGLE_POST_APP_ENABLED) return null;
  async function current() {
    if (!login || !supabase) return null;
    const { data, error } = await supabase.auth.getSession();
    return !error && data.session && manualLogin(data.session) === login ? data.session.access_token : null;
  }

  async function request(signal: AbortSignal, path: string, body?: unknown) {
    const config = getSupabaseConfig();
    if (!config.ok || !isPublicKey(config.config.publishableKey)) throw new Error('CONFIG');
    const { url, publishableKey } = config.config;
    const origin = new URL(url);
    if (origin.protocol !== 'https:' || ![origin.origin, origin.origin + '/'].includes(url)) throw new Error('ORIGIN');
    const token = await current();
    if (!token || signal.aborted) throw new Error('LOGIN');
    const response = await secureFetch(origin.origin + path, {
      method: body === undefined ? 'GET' : 'POST', signal, credentials: 'omit', redirect: 'error',
      headers: { apikey: publishableKey, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.redirected || signal.aborted) throw new Error('TRANSPORT');
    return { status: response.status, body: await response.json() };
  }

  const endpoint = '/functions/v1/' + SINGLE_POST_FUNCTION;
  async function inspect(signal: AbortSignal, id: string): Promise<PortReadiness> {
    const account = accounts.find((row) => row.id === id && row.platform === 'x');
    if (!account?.brandId || !ACCOUNT_RE.test(id) || account.connectionStatus !== 'connected' || account.postingState !== 'active') return unavailable;
    const path = '/rest/v1/social_accounts?select=id,brand_id,platform,handle,connection_status,publish_enabled&id=eq.' + encodeURIComponent(id) + '&limit=2';
    const { status, body } = await request(signal, path);
    const row = status === 200 && Array.isArray(body) && body.length === 1 ? body[0] : null;
    if (!row || row.id !== id || row.platform !== 'x' || row.brand_id !== account.brandId ||
      typeof row.handle !== 'string' || !row.handle || '@' + row.handle.replace(/^@/u, '') !== account.profile.handle ||
      !['connected', 'identity_verified'].includes(row.connection_status) || row.publish_enabled !== true) return unavailable;
    const answer = await request(signal, endpoint, { readiness: { socialAccountId: id } });
    if (!await current()) return unavailable;
    if (answer.status === 409 && answer.body?.ok === false) {
      const code = answer.body.code;
      if (code === X_DAY_LIMIT || code === X_REFRESH_REQUIRED) return { kind: 'unavailable', code };
    }
    return answer.status === 200 && answer.body?.ok === true && answer.body.ready === true &&
      Object.keys(answer.body).length === 2 ? { kind: 'ready' } : unavailable;
  }

  return createSinglePostPort({
    getAccessToken: () => bounded(current).catch(() => null),
    checkReadiness: (id) => bounded((signal) => inspect(signal, id)).catch(() => unavailable),
    transport: ({ body }) => bounded(async (signal) => {
      const checked = await inspect(signal, body.socialAccountId).catch(() => unavailable);
      if (checked.kind !== 'ready') {
        const code = checked.kind === 'unavailable' ? checked.code : 'CHECK_FAILED';
        return { status: 409, body: { ok: false, code } };
      }
      const answer = await request(signal, endpoint, body);
      if (signal.aborted || !(await current())) throw new Error('LOGIN');
      return answer;
    }),
  });
}
