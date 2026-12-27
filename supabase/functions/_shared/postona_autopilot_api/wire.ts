// M4b wire boundary (design 29 §2). Kept byte-identical with the Edge copy;
// the contract parity test guards against drift between runtimes.
export type Terms = { version: string; text: string };
export type Provider = 'x' | 'threads';
export type ProviderState =
  | 'needs_connection'
  | 'not_set_up'
  | 'needs_consent'
  | 'off'
  | 'paused'
  | 'running'
  | 'unavailable';
export type PostState =
  | 'scheduled'
  | 'sending'
  | 'posted'
  | 'failed'
  | 'checking'
  | 'cancelled'
  | 'skipped';

export type Settings = { theme: string; tone: string; perDay: number; start: string; end: string };
export type ProviderOverview = {
  provider: Provider;
  accountHandle: string | null;
  state: ProviderState;
  stopped: boolean;
  reconnectSoon: boolean;
  settings: Settings | null;
  settingsVersion: number;
  slotTimes: string[];
};
export type Overview = {
  checkedAt: string;
  stopAll: boolean;
  providers: ProviderOverview[];
  xToday: { used: number; limit: number } | null;
  terms: Terms;
};
export type Post = {
  ref: string;
  provider: Provider | null;
  at: string | null;
  state: PostState;
  reason: string | null;
  body: string | null;
};

export type PostsResult = { posts: Post[]; truncated: boolean };
export type StopScope = 'all' | Provider;
export type Operation =
  | 'overview'
  | 'posts'
  | 'save_with_consent'
  | 'enable'
  | 'disable'
  | 'pause'
  | 'resume';
const providerStates = new Set([
  'needs_connection',
  'not_set_up',
  'needs_consent',
  'off',
  'paused',
  'running',
  'unavailable',
]);
const postStates = new Set([
  'scheduled',
  'sending',
  'posted',
  'failed',
  'checking',
  'cancelled',
  'skipped',
]);
const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/u;
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;
export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
export const isProvider = (v: unknown): v is Provider => v === 'x' || v === 'threads';
export const isStopScope = (v: unknown): v is StopScope => v === 'all' || isProvider(v);
export const isTimestamp = (v: unknown): v is string =>
  typeof v === 'string' && iso.test(v) && Number.isFinite(Date.parse(v));
export const isVersion = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isNullableString = (v: unknown): v is string | null => v === null || typeof v === 'string';
const isClock = (v: unknown): v is string => typeof v === 'string' && clock.test(v);
const minutes = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
// 26 §3.1 / 31 §2.3: preview the same integer minute formula as slot_times_v2.
export function slotTimesPreview(perDay: unknown, start: unknown, end: unknown): string[] | null {
  if (
    typeof perDay !== 'number' || !Number.isInteger(perDay) || perDay < 1 || perDay > 5 ||
    !isClock(start) || !isClock(end)
  ) return null;
  const first = minutes(start), duration = minutes(end) - first;
  if (duration < (perDay - 1) * 30) return null;
  return Array.from({ length: perDay }, (_, index) => {
    const minute = first + (perDay === 1 ? 0 : Math.floor(duration * index / (perDay - 1)));
    return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${
      String(minute % 60).padStart(2, '0')
    }`;
  });
}
export function isValidSettings(v: unknown): v is Settings {
  return isRecord(v) && typeof v.theme === 'string' && !!v.theme.trim() &&
    typeof v.tone === 'string' && !!v.tone.trim() &&
    slotTimesPreview(v.perDay, v.start, v.end) !== null;
}
export function isValidRange(from: unknown, to: unknown): from is string {
  return isTimestamp(from) && isTimestamp(to) && Date.parse(to) > Date.parse(from) &&
    Date.parse(to) - Date.parse(from) <= 8 * 86400000;
}
const reasonGroups: readonly { codes: readonly string[]; text: string }[] = [
  { codes: ['NO_ELIGIBLE_PROVIDER'], text: '投稿できるSNSがありませんでした' },
  { codes: ['SERVICE_STATE_UNKNOWN'], text: '利用状況を確認できませんでした' },
  { codes: ['PROVIDER_UNKNOWN'], text: '投稿結果を確認中です' },
  {
    codes: ['X_REJECTED_400', 'X_REJECTED_401', 'X_REJECTED_403', 'X_REJECTED_429'],
    text: 'SNSに投稿を受け付けてもらえませんでした',
  },

  {
    codes: ['PLAN_X_DAILY_LIMIT', 'POSTONA_RESV_X_DAILY_LIMIT'],
    text: '今日のX投稿上限に達しました',
  },
  { codes: ['PLAN_GENERATION_DAILY_LIMIT'], text: '今日のAI生成上限に達しました' },
  {
    codes: ['PLAN_X_NOT_ALLOWED', 'PLAN_THREADS_NOT_ALLOWED'],
    text: '現在のプランでは利用できません',
  },
  { codes: ['PLAN_NOT_FOUND'], text: '現在のプランを確認できません' },
  {
    codes: [
      'CONSENT_MISSING',
      'CONSENT_REVOKED',
      'CONSENT_GENERATION_MISMATCH',
      'SETTINGS_VERSION_MISMATCH',
      'CONSENT_CHANGED',
    ],
    text: '自動運用の内容を確認して、もう一度同意してください',
  },
  { codes: ['STOPPED', 'STOPPED_AFTER_START'], text: 'AI自動運用を停止しています' },
  {
    codes: ['ACCOUNT_NOT_CONNECTED', 'REAUTH_REQUIRED', 'CREDENTIAL_EXPIRED'],
    text: 'SNSの接続を確認してください',
  },
  {
    codes: ['CREDENTIAL_GENERATION_CHANGED', 'CREDENTIAL_CHANGED_DURING_SAVE'],
    text: '接続状態が変わりました。設定を確認してください',
  },
  { codes: ['PUBLISH_DISABLED'], text: 'Xの投稿許可がオフです' },
  {
    codes: ['QUOTA_BUSY', 'CREDENTIAL_BUSY', 'BUSY', 'RATE_LIMITED', 'POSTONA_RESV_SERVICE_BUSY'],
    text: 'ただいま確認が混み合っています。少しお待ちください',
  },
  {
    codes: ['CREDENTIAL_SOURCE_NOT_READY', 'CREDENTIAL_UNAVAILABLE', 'LEASE_TOO_SHORT'],
    text: '投稿の準備ができませんでした',
  },
  {
    codes: ['SERVICE_NOT_ACTIVE', 'ACCOUNT_NOT_ACTIVE'],
    text: '現在このサービス／アカウントは利用できません',
  },
  { codes: ['AI_SLOT_EXPIRED'], text: '予定の時間を過ぎたため送信できませんでした' },
  { codes: ['OUTSIDE_WINDOW'], text: '投稿予定の時間を確認してください' },
  { codes: ['LEASE_EXPIRED', 'SEND_RESULT_UNKNOWN'], text: '投稿結果を確認中です' },
  {
    codes: [
      'ALREADY_STARTED',
      'START_NOT_ACTIVE',
      'CREDENTIAL_ALREADY_ISSUED',
      'RESERVATION_NOT_PLANNED',
      'CONFLICT',
      'RUN_NOT_FOUND',
      'SLOT_ALREADY_SAVED',
      'RETRY_ALREADY_USED',
    ],
    text: '状況を再確認しています',
  },
  { codes: ['NOT_OWNER'], text: '情報を確認できません' },
  {
    codes: ['INVALID_ARGUMENT', 'INVALID_SETTINGS', 'INVALID_SLOT'],
    text: '設定を確認してください',
  },
  {
    codes: ['CREDENTIAL_REFRESH_REQUIRED', 'POSTONA_RESV_X_REFRESH_REQUIRED'],
    text: '接続を確認中です',
  },
  {
    codes: ['GENERATION_FAILED', 'GENERATION_TIMEOUT', 'GENERATION_SAVE_FAILED'],
    text: 'AIの文章を用意できませんでした。この回は投稿しません',
  },
  {
    codes: ['THREADS_PREPUBLISH_FAILED', 'LANE_BUDGET_EXHAUSTED'],
    text: '投稿の準備ができませんでした',
  },
  { codes: ['SEND_REFUSED'], text: 'SNSに投稿を受け付けてもらえませんでした' },
  { codes: ['TERMS_CHANGED'], text: '同意の内容が新しくなりました。もう一度確認してください' },
  { codes: ['GENERATION_RESULT_LOST'], text: 'AI生成の結果を確認できませんでした' },
];

export const reasons = new Map(
  reasonGroups.flatMap(({ codes, text }) => codes.map((code) => [code, text] as const)),
);
export const supportedReasonCodes = reasonGroups.flatMap(({ codes }) => codes);

export const knownRefusals = new Set([
  'AUTH_REQUIRED',
  'AUTH_UNAVAILABLE',
  'NOT_OWNER',
  'ACCOUNT_NOT_ACTIVE',
  'SERVICE_NOT_ACTIVE',
  'ACCOUNT_NOT_CONNECTED',
  'INVALID_ARGUMENT',
  'INVALID_SETTINGS',
  'SETTINGS_VERSION_MISMATCH',
  'STOPPED',
  'TERMS_CHANGED',
  'NOT_AVAILABLE',
  'NOT_CONFIGURED',
  'BUSY',
  'DB_ERROR',
  'STORE_UNAVAILABLE',
  'REQUEST_TOO_LARGE',
  'METHOD_NOT_ALLOWED',
  'INVALID_REQUEST',
]);
function decodeSettings(v: unknown): Settings | null {
  if (
    !isRecord(v) || typeof v.theme !== 'string' || typeof v.tone !== 'string' ||
    typeof v.perDay !== 'number' || !Number.isInteger(v.perDay) || v.perDay < 1 || v.perDay > 5 ||
    !isClock(v.start) || !isClock(v.end)
  ) return null;
  return { theme: v.theme, tone: v.tone, perDay: v.perDay, start: v.start, end: v.end };
}
function decodeProvider(v: unknown): ProviderOverview | null {
  if (
    !isRecord(v) || !isProvider(v.provider) || !isNullableString(v.accountHandle) ||
    typeof v.state !== 'string' ||
    !providerStates.has(v.state) || typeof v.stopped !== 'boolean' ||
    !isVersion(v.settingsVersion) ||
    !Array.isArray(v.slotTimes) || v.slotTimes.length > 5 || !v.slotTimes.every(isClock)
  ) return null;
  const settings = v.settings === null ? null : decodeSettings(v.settings);
  if (v.settings !== null && settings === null) return null;
  return {
    provider: v.provider,
    accountHandle: v.accountHandle,
    state: v.state as ProviderState,
    stopped: v.stopped,
    reconnectSoon: v.provider === 'threads' && v.reconnectSoon === true,
    settings,
    settingsVersion: v.settingsVersion,
    slotTimes: [...v.slotTimes],
  };
}
export function decodeOverview(v: unknown): Overview | null {
  if (
    !isRecord(v) || !isTimestamp(v.checkedAt) || typeof v.stopAll !== 'boolean' ||
    !Array.isArray(v.providers) ||
    v.providers.length > 2 || !isRecord(v.terms) || typeof v.terms.version !== 'string' ||
    !v.terms.version ||
    typeof v.terms.text !== 'string' || !v.terms.text.trim()
  ) return null;
  const providers = v.providers.map(decodeProvider);
  if (
    providers.some((p) => p === null) ||
    new Set(providers.map((p) => p?.provider)).size !== providers.length ||
    providers.some((p) =>
      p?.state === 'running' &&
      (v.stopAll === true || p.stopped || p.settings === null || p.settingsVersion === 0)
    )
  ) return null;
  const q = v.xToday;
  if (q !== null && (!isRecord(q) || !isVersion(q.used) || q.limit !== 5)) return null;
  return {
    checkedAt: v.checkedAt,
    stopAll: v.stopAll,
    providers: providers as ProviderOverview[],
    xToday: q === null ? null : { used: q.used as number, limit: 5 },
    terms: { version: v.terms.version, text: v.terms.text },
  };
}
function decodePost(v: unknown): Post | null {
  if (
    !isRecord(v) || typeof v.ref !== 'string' || !/^[a-f0-9]{32}$/u.test(v.ref) ||
    !isProvider(v.provider) || !isTimestamp(v.at) || typeof v.state !== 'string' ||
    !postStates.has(v.state) || !isNullableString(v.reason) || !isNullableString(v.body)
  ) return null;
  if (
    (v.reason === 'SEND_RESULT_UNKNOWN' || v.reason === 'LEASE_EXPIRED' ||
      v.reason === 'PROVIDER_UNKNOWN') && v.state !== 'checking'
  ) return null;
  const reason = v.reason === null
    ? null
    : reasons.has(v.reason)
    ? v.reason
    : v.reason.startsWith('X_REJECTED_')
    ? 'X_REJECTED_'
    : 'UNKNOWN_REASON';
  return {
    ref: v.ref,
    provider: v.provider,
    at: v.at,
    state: v.state as PostState,
    reason,
    body: v.state === 'skipped' ? null : v.body,
  };
}

// An invalid row is intentionally projected to a display-only, inconclusive
// row with a synthetic response-local key. Never retain its body, raw reason
// or identifier, and never infer a provider/time from an invalid field.
function unconfirmedPost(v: unknown, index: number): Post {
  const row = isRecord(v) ? v : {};
  return {
    ref: `unconfirmed:${index}`,
    provider: isProvider(row.provider) ? row.provider : null,
    at: isTimestamp(row.at) ? row.at : null,
    state: 'checking',
    reason: 'PROVIDER_UNKNOWN',
    body: null,
  };
}
export function decodePosts(v: unknown): PostsResult | null {
  if (
    !isRecord(v) || typeof v.truncated !== 'boolean' || !Array.isArray(v.posts) ||
    v.posts.length > 100
  ) return null;
  const seen = new Set<string>();
  const posts = v.posts.map((row, index) => {
    const post = decodePost(row);
    if (!post || seen.has(post.ref)) return unconfirmedPost(row, index);
    seen.add(post.ref);
    return post;
  });
  return { posts, truncated: v.truncated };
}

// Accept only Supabase public keys. Decoding a legacy anon JWT here
// classifies the key; it does not verify a caller's identity.
export function isPublicKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (/^sb_publishable_[A-Za-z0-9_-]+$/u.test(value)) return true;
  const parts = value.split('.');
  if (parts.length !== 3 || !parts.every((part) => /^[A-Za-z0-9_-]+$/u.test(part))) return false;
  try {
    const part = parts[1];
    const claims: unknown = JSON.parse(
      atob(
        part.replace(/-/gu, '+').replace(/_/gu, '/').padEnd(Math.ceil(part.length / 4) * 4, '='),
      ),
    );
    return isRecord(claims) && claims.role === 'anon';
  } catch {
    return false;
  }
}
