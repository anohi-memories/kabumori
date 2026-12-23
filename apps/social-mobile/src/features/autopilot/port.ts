import {
  decodeOverview,
  decodePosts,
  isPublicKey,
  isRecord,
  knownRefusals,
  type Operation,
  type Overview,
  type PostsResult,
  type Provider,
  type Settings,
  type StopScope,
} from './wire.ts';

export const AUTOPILOT_FUNCTION = 'postona-autopilot-api';
export type StartInput = {
  provider: Provider;
  settings: Settings;
  expectedSettingsVersion: number;
  termsVersion: string;
};
export type MutationResult = { kind: 'applied' | 'unknown' } | { kind: 'refused'; code: string };
export interface AutopilotPort {
  readOverview(): Promise<Overview>;
  readPosts(from: string, to: string): Promise<PostsResult>;
  saveSettingsWithConsent(input: StartInput): Promise<MutationResult>;
  enable(provider: Provider): Promise<MutationResult>;
  disable(provider: Provider): Promise<MutationResult>;
  setStopped(scope: StopScope, stopped: boolean): Promise<MutationResult>;
}
type Transport = (
  call: {
    functionName: typeof AUTOPILOT_FUNCTION;
    accessToken: string;
    body: Record<string, unknown>;
  },
) => Promise<{ status: number; body: unknown }>;
type Dependencies = {
  brand: string;
  getAccessToken: () => Promise<string | null>;
  transport: Transport;
};

const uncertain: MutationResult = { kind: 'unknown' };
export function createAutopilotPort(deps: Dependencies): AutopilotPort {
  async function request(action: Operation, fields: Record<string, unknown> = {}) {
    const accessToken = await deps.getAccessToken().catch(() => null);
    if (!accessToken) return { status: 401, body: { ok: false, code: 'AUTH_REQUIRED' } };
    return await deps.transport({
      functionName: AUTOPILOT_FUNCTION,
      accessToken,
      body: { action, brand: deps.brand, ...fields },
    });
  }
  async function write(
    action: Operation,
    fields: Record<string, unknown>,
  ): Promise<MutationResult> {
    try {
      const answer = await request(action, fields);
      if (
        answer.status === 200 && isRecord(answer.body) && answer.body.ok === true &&
        Object.keys(answer.body).length === 1
      ) return { kind: 'applied' };
      if (
        answer.status >= 400 && answer.status < 500 && isRecord(answer.body) &&
        answer.body.ok === false &&
        typeof answer.body.code === 'string' && knownRefusals.has(answer.body.code)
      ) {
        return { kind: 'refused', code: answer.body.code };
      }
      return uncertain;
    } catch {
      return uncertain;
    }
  }
  return {
    async readOverview() {
      const response = await request('overview');
      const decoded =
        response.status === 200 && isRecord(response.body) && response.body.ok === true
          ? decodeOverview(response.body.overview)
          : null;
      if (!decoded) throw new Error('OVERVIEW_UNAVAILABLE');
      return decoded;
    },
    async readPosts(from, to) {
      const response = await request('posts', { from, to });
      const decoded =
        response.status === 200 && isRecord(response.body) && response.body.ok === true
          ? decodePosts(response.body)
          : null;
      if (!decoded) throw new Error('POSTS_UNAVAILABLE');
      return decoded;
    },
    saveSettingsWithConsent(input) {
      const { provider, settings, expectedSettingsVersion, termsVersion } = input;
      const { theme, tone, perDay, start, end } = settings;
      return write('save_with_consent', {
        provider,
        settings: { theme, tone, perDay, start, end },
        expectedSettingsVersion,
        termsVersion,
      });
    },
    enable: (provider) => write('enable', { provider }),
    disable: (provider) => write('disable', { provider }),
    setStopped: (scope, stopped) => write(stopped ? 'pause' : 'resume', { scope }),
  };
}

// Intended for the later approved live entry. No default instance, token
// storage, automatic retry, SDK retry, or redirect following.
export function createAutopilotFetchTransport(
  config: { supabaseUrl: string; anonKey: string; fetch?: typeof fetch; timeoutMs?: number },
): Transport {
  const base = new URL(config.supabaseUrl);
  if (
    base.protocol !== 'https:' || base.username || base.password || !isPublicKey(config.anonKey)
  ) {
    throw new Error('AUTOPILOT_CONFIG_INVALID');
  }
  const url = new URL('/functions/v1/postona-autopilot-api', base.origin);
  const send = config.fetch ?? fetch;
  return async ({ accessToken, body }) => {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), config.timeoutMs ?? 10000);
    try {
      const response = await send(url.toString(), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          apikey: config.anonKey,
          authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: abort.signal,
      });
      return { status: response.status, body: await response.json().catch(() => null) };
    } finally {
      clearTimeout(timer);
    }
  };
}
