import { reasons } from './wire.ts';
import type { Overview, Post, Provider, ProviderState, PostState } from './wire.ts';
export type { Overview, Post, PostState, Provider, ProviderOverview, ProviderState, Settings, Terms, PostsResult, StopScope } from './wire.ts';
export { supportedReasonCodes } from './wire.ts';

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

export function providerName(provider: Provider | null): string {
  return provider === null ? 'SNS未確認' : provider === 'x' ? 'X' : 'Threads';
}

// Copy follows the survey §5 and M3/M4 design §6.3. Never display an arbitrary
// server string, raw credential error or internal identifier.
export const SIX_HOURS = 6 * 3600000;

export function scheduleStatus(post: Post, overview: Overview | null, now: number) {
  const standard = postLabel(post.state);
  if (post.state !== 'scheduled') return { status: standard, note: null };
  const row = overview?.providers.find((item) => item.provider === post.provider);
  const paused = overview?.stopAll || row?.stopped;
  if (paused === undefined) {
    return { status: standard, note: '停止中かどうかを確認できませんでした。' };
  }
  if (!paused) return { status: standard, note: null };
  const expires = Date.parse(post.at ?? '') + SIX_HOURS;
  return {
    status: providerLabel('paused'),
    note: now < expires ? '再開すると、予定の時刻から6時間以内なら送られることがあります' : null,
  };
}

export function reasonLabel(code: unknown): string {
  if (typeof code === 'string' && code.startsWith('X_REJECTED_')) return 'SNSに投稿を受け付けてもらえませんでした';
  return typeof code === 'string' ? reasons.get(code) ?? UNKNOWN : UNKNOWN;
}

export function postDetail(state: unknown, reason: unknown): string | null {
  if (state === 'checking') return `${CHECKING}。SNSで確認してください。送り直しません。`;
  if (state === 'failed' && reason === null) return '投稿できませんでした';
  if (state === 'skipped' && reason === 'CREDENTIAL_BUSY') return '接続の確認が間に合わず、この回は投稿しませんでした';
  if (state === 'failed' || state === 'skipped') return reasonLabel(reason);
  if (!ownValue(postLabels, state)) return UNKNOWN;
  return reason === null ? null : reasonLabel(reason);
}

export function quotaText(quota: Overview['xToday']): string {
  return quota === null ? '確認できていません' : `${quota.used} / ${quota.limit} 件`;
}

export function japanTime(value: string | null, includeDate = false): string {
  if(value===null)return '時刻未確認';
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf())) return '時刻未確認';
  return new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo', ...(includeDate ? { month: 'numeric', day: 'numeric' } as const : {}),
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(date);
}

export function providerActionLabel(row: import('./wire.ts').ProviderOverview): string {
  return row.state === 'needs_connection' ? '接続を確認' : `${providerName(row.provider)}の設定`;
}
export function startButtonLabel(state: unknown): string {
  return state === 'running' ? '同意して変更を保存' : '同意して自動運用をオン';
}
export function individualStopLabel(stopped: boolean): string {
  return stopped ? '再開' : '一時停止';
}
export function postBodyText(post: import('./wire.ts').Post): string | null {
  if (post.state==='skipped') return '投稿は作られませんでした';
  if (post.state==='cancelled'&&post.body===null) return null;
  return post.body??'本文を確認できていません';
}
export function partitionPosts(posts:readonly import('./wire.ts').Post[]){
  const timestamp=(at:string|null)=>at===null?Number.NEGATIVE_INFINITY:Date.parse(at);
  const scheduled=posts.filter(row=>row.state==='scheduled'||row.state==='sending').sort((a,b)=>timestamp(a.at)-timestamp(b.at));
  const history=posts.filter(row=>row.state!=='scheduled'&&row.state!=='sending').sort((a,b)=>timestamp(b.at)-timestamp(a.at));
  return {scheduled,history};
}
