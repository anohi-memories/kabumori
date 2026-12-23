export type Provider = 'x' | 'threads';
export type ProviderState = 'needs_connection' | 'not_set_up' | 'needs_consent' | 'off' | 'paused' | 'running' | 'unavailable';
export type PostState = 'scheduled' | 'sending' | 'posted' | 'failed' | 'checking' | 'cancelled' | 'skipped';

export type Settings = { theme: string; tone: string; perDay: number; start: string; end: string };
export type ProviderOverview = {
  provider: Provider;
  accountHandle: string | null;
  state: ProviderState;
  settings: Settings | null;
  settingsVersion: number;
  slotTimes: string[];
};
export type Overview = {
  checkedAt: string;
  stopAll: boolean;
  providers: ProviderOverview[];
  xToday: { used: number; limit: number } | null;
};
export type Post = {
  ref: string;
  provider: Provider;
  at: string;
  state: PostState;
  reason: string | null;
  body: string | null;
};

type Tone = 'neutral' | 'success' | 'warning' | 'danger';
type StateLabel = { label: string; tone: Tone };

export const UNKNOWN = '状況を確認できませんでした';
export const CHECKING = '投稿結果を確認中です';
export const NO_PREVIEW = '自動投稿では投稿前の確認はありません';
export const STOP_NOTE = 'すでに送信を始めた投稿は、止められないことがあります';

const unknownState: StateLabel = { label: UNKNOWN, tone: 'warning' };

const providerLabels: Record<ProviderState, StateLabel> = {
  needs_connection: { label: '要再接続', tone: 'warning' },
  not_set_up: { label: '未設定', tone: 'neutral' },
  needs_consent: { label: '同意が必要', tone: 'warning' },
  off: { label: 'オフ', tone: 'neutral' },
  paused: { label: '停止中', tone: 'warning' },
  running: { label: '運転中', tone: 'success' },
  unavailable: { label: '利用できません', tone: 'warning' },
};

const postLabels: Record<PostState, StateLabel> = {
  scheduled: { label: '予定', tone: 'neutral' },
  sending: { label: '送信中', tone: 'neutral' },
  posted: { label: '投稿済み', tone: 'success' },
  failed: { label: '失敗', tone: 'danger' },
  checking: { label: '確認中', tone: 'warning' },
  cancelled: { label: '取消済み', tone: 'neutral' },
  skipped: { label: '生成されなかった', tone: 'warning' },
};

function ownValue<T>(dictionary: Record<string, T>, key: unknown): T | undefined {
  return typeof key === 'string' && Object.hasOwn(dictionary, key) ? dictionary[key] : undefined;
}

export function providerLabel(state: unknown): StateLabel {
  return ownValue(providerLabels, state) ?? unknownState;
}
export function postLabel(state: unknown): StateLabel {
  return ownValue(postLabels, state) ?? unknownState;
}

export function providerName(provider: Provider): string {
  return provider === 'x' ? 'X' : 'Threads';
}

// Copy follows the survey §5 and M3/M4 design §6.3. Never display an arbitrary
// server string, raw credential error or internal identifier.
const reasonGroups: ReadonlyArray<{ codes: readonly string[]; text: string }> = [
  { codes: ['PLAN_X_DAILY_LIMIT', 'POSTONA_RESV_X_DAILY_LIMIT'], text: '今日のX投稿上限に達しました' },
  { codes: ['PLAN_GENERATION_DAILY_LIMIT'], text: '今日のAI生成上限に達しました' },
  { codes: ['PLAN_X_NOT_ALLOWED', 'PLAN_THREADS_NOT_ALLOWED'], text: '現在のプランでは利用できません' },
  { codes: ['PLAN_NOT_FOUND'], text: '現在のプランを確認できません' },
  { codes: ['CONSENT_MISSING', 'CONSENT_REVOKED', 'CONSENT_GENERATION_MISMATCH', 'SETTINGS_VERSION_MISMATCH', 'CONSENT_CHANGED'], text: '自動運用の内容を確認して、もう一度同意してください' },
  { codes: ['STOPPED', 'STOPPED_AFTER_START'], text: 'AI自動運用を停止しています' },
  { codes: ['ACCOUNT_NOT_CONNECTED', 'REAUTH_REQUIRED', 'CREDENTIAL_EXPIRED'], text: 'SNSの接続を確認してください' },
  { codes: ['CREDENTIAL_GENERATION_CHANGED', 'CREDENTIAL_CHANGED_DURING_SAVE'], text: '接続状態が変わりました。設定を確認してください' },
  { codes: ['PUBLISH_DISABLED'], text: 'Xの投稿許可がオフです' },
  { codes: ['QUOTA_BUSY', 'CREDENTIAL_BUSY', 'BUSY', 'RATE_LIMITED', 'POSTONA_RESV_SERVICE_BUSY'], text: 'ただいま確認が混み合っています。少しお待ちください' },
  { codes: ['CREDENTIAL_SOURCE_NOT_READY', 'CREDENTIAL_UNAVAILABLE', 'LEASE_TOO_SHORT'], text: '投稿の準備ができませんでした' },
  { codes: ['SERVICE_NOT_ACTIVE', 'ACCOUNT_NOT_ACTIVE'], text: '現在このサービス／アカウントは利用できません' },
  { codes: ['AI_SLOT_EXPIRED'], text: '予定の時間を過ぎたため送信できませんでした' },
  { codes: ['OUTSIDE_WINDOW'], text: '投稿予定の時間を確認してください' },
  { codes: ['LEASE_EXPIRED'], text: CHECKING },
  { codes: ['ALREADY_STARTED', 'START_NOT_ACTIVE', 'CREDENTIAL_ALREADY_ISSUED', 'RESERVATION_NOT_PLANNED', 'CONFLICT', 'RUN_NOT_FOUND', 'SLOT_ALREADY_SAVED', 'RETRY_ALREADY_USED'], text: '状況を再確認しています' },
  { codes: ['NOT_OWNER'], text: '情報を確認できません' },
  { codes: ['INVALID_ARGUMENT', 'INVALID_SETTINGS', 'INVALID_SLOT'], text: '設定を確認してください' },
  { codes: ['CREDENTIAL_REFRESH_REQUIRED', 'POSTONA_RESV_X_REFRESH_REQUIRED'], text: '接続を確認中です' },
  { codes: ['GENERATION_RESULT_LOST'], text: 'AI生成の結果を確認できませんでした' },
];

const reasons = new Map(reasonGroups.flatMap(({ codes, text }) => codes.map((code) => [code, text] as const)));
export const supportedReasonCodes = reasonGroups.flatMap(({ codes }) => codes);

export function reasonLabel(code: unknown): string {
  return typeof code === 'string' ? reasons.get(code) ?? UNKNOWN : UNKNOWN;
}

export function postDetail(state: unknown, reason: unknown): string | null {
  if (state === 'checking') return `${CHECKING}。SNSで確認してください。送り直しません。`;
  if (state === 'failed' || state === 'skipped') return reasonLabel(reason);
  if (!ownValue(postLabels, state)) return UNKNOWN;
  return reason === null ? null : reasonLabel(reason);
}

export function quotaText(quota: Overview['xToday']): string {
  return quota === null ? '確認できていません' : `${quota.used} / ${quota.limit} 件`;
}

export function japanTime(value: string, includeDate = false): string {
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf())) return '時刻未確認';
  return new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo', ...(includeDate ? { month: 'numeric', day: 'numeric' } as const : {}),
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(date);
}
