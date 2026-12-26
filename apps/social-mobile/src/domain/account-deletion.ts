// Wire format and Japanese notices for the shared account-delete boundary.
// Keep notices aligned with supabase/functions/account-delete/user_notices.ts.
export const ACCOUNT_DELETION_FUNCTION = 'account-delete';
export const ACCOUNT_DELETION_CONFIRM_PHRASE = '削除する';
export const POSTONA_END_CONFIRMATION = 'END_POSTONA_SERVICE';
export const COMMON_ACCOUNT_DELETE_CONFIRMATION = 'DELETE_COMMON_ACCOUNT';

export type DeletionAvailability = 'available' | 'setup_pending';
export type DeletionAction = 'withdraw_postona' | 'delete_common_account';

export function deletionAvailability(input: { enabledFlag: string | undefined; backendAvailable: boolean }): DeletionAvailability {
  return input.backendAvailable && input.enabledFlag?.trim() === 'true' ? 'available' : 'setup_pending';
}

type Notice = { ja: string; kind: 'login' | 'consent' | 'retry' | 'wait' | 'operator' | 'blocked'; retryable: boolean };

const CONTACT = 'お問い合わせください。';
const GENERIC_END = '利用を終了できませんでした。時間をおいてもう一度お試しください。';
const GENERIC_DELETE = '共通アカウントを削除できませんでした。時間をおいてもう一度お試しください。';

/** Per provider that cannot be revoked from here: the local result and the remote line are SEPARATE lines. */
export const REMOTE_UNVERIFIED = {
  threads: {
    name: 'Threads',
    local: 'POSTONAに保存していたThreadsの連携情報（アクセストークンと投稿の設定）を削除します。',
    remote:
      'Threads（Meta）側のアプリへのアクセス許可は、このアプリからは取り消せません。取り消すには、Threads（Meta）側の設定でPOSTONAのアクセス許可を削除してください。',
    consent: 'Threads側の許可が残ることを理解したうえで、削除を続ける。',
  },
};

/** The two acts, side by side (shown before the confirmation of either). */
export const POSTONA_END_VS_ACCOUNT_DELETE = {
  postona_end: {
    title: 'POSTONAの利用を終了',
    removes: [
      'POSTONAのワークスペースと投稿の設定',
      'X連携（Xの認可の取り消しと、保存していた認証情報の削除）',
      'Threads連携（POSTONA内の連携情報と投稿の設定）',
      '予約中の投稿と、投稿の履歴・実行記録',
      '自動投稿の設定、自動投稿への同意、AIが作った投稿の案',
    ],
    keeps: ['ログイン用のアカウント', 'かぶモリの利用状況とデータ', 'XやThreadsにすでに公開された投稿'],
    reversible: 'あとから利用登録をやり直すことはできますが、削除したデータは元に戻りません。',
  },
  account_delete: {
    title: '共通アカウントを削除',
    removes: [
      'ログイン用のアカウント（メールアドレス・パスワードなど）',
      '共通アカウントで利用しているすべてのサービスのデータ（POSTONA・かぶモリを含む）',
    ],
    keeps: [
      'XやThreadsにすでに公開された投稿',
      '削除の実行記録（利用者IDから計算した識別子と日時・結果のみ）',
    ],
    reversible: '元に戻すことはできません。',
  },
} as const;

const n = (ja: string, kind: Notice['kind'], retryable: boolean): Notice => ({ ja, kind, retryable });

/** One notice per server error code (the type forces the list to stay complete). */
export const ERROR_NOTICES: Readonly<Record<string, Notice>> = {
  AUTH_REQUIRED: n('ログイン状態を確認できませんでした。もう一度ログインしてお試しください。', 'login', false),
  ACTION_REQUIRED: n('操作を確認できませんでした。アプリを最新版にしてからお試しください。', 'blocked', false),
  CONFIRMATION_REQUIRED: n('確認の入力が正しくありません。', 'blocked', false),
  REAUTH_REQUIRED: n('本人確認の有効期限が切れました。もう一度本人確認をしてください。', 'login', false),
  LIFECYCLE_VERSION_REQUIRED: n(GENERIC_DELETE, 'retry', true),
  LIFECYCLE_CHANGED: n('ご利用状況が変わりました。内容を確認して、もう一度お試しください。', 'retry', true),
  DELETION_BLOCKED: n('現在の状態では、アプリから削除できません。' + CONTACT, 'operator', false),
  COMMON_ACCOUNT_DELETION_UNAVAILABLE: n('共通アカウントの削除は、現在準備中です。お手数ですが' + CONTACT, 'operator', false),
  DELETION_IN_PROGRESS: n('別の端末または画面で手続きが進行中です。しばらく待ってから、もう一度お試しください。', 'wait', true),
  RECONCILIATION_REQUIRED: n('手続きの一部の結果を確認する必要があります。運営で確認しますので、しばらくお待ちください。', 'operator', false),
  APPLE_REAUTH_REQUIRED: n('Appleでサインインしたことのあるアカウントは、現在このアプリから削除できません。' + CONTACT, 'operator', false),
  APPLE_REVOCATION_UNAVAILABLE: n('Appleでサインインしたことのあるアカウントは、現在このアプリから削除できません。' + CONTACT, 'operator', false),
  APPLE_REVOKE_FAILED: n('Appleとの連携を解除できませんでした。時間をおいてもう一度お試しください。', 'retry', true),
  X_CLEANUP_UNSUPPORTED: n('X自動投稿のデータを安全に削除できる状態ではありません。' + CONTACT, 'operator', false),
  X_CLEANUP_IN_PROGRESS: n('X自動投稿の削除処理が進行中です。少し待ってからもう一度お試しください。', 'wait', true),
  X_CLEANUP_BLOCKED: n('X自動投稿のデータを削除できない状態です。' + CONTACT, 'operator', false),
  X_CLEANUP_FAILED: n('X自動投稿のデータを削除できませんでした。時間をおいてもう一度お試しください。', 'retry', true),
  PROVIDER_CLEANUP_BLOCKED: n(
    '連携しているSNS（Threadsなど）のデータをまだ削除できていません。時間をおいてもう一度お試しください。続く場合は' + CONTACT, 'retry', true),
  PROVIDER_REMOTE_UNVERIFIED: n(
    '連携しているSNS側のアクセス許可が取り消されたことを確認できませんでした。内容を確認のうえ、もう一度お試しください。', 'consent', true),
  PROVIDER_ADAPTER_MISSING: n('連携しているSNSのデータは、アプリからはまだ削除できません。' + CONTACT, 'operator', false),
  REMOTE_UNVERIFIED_ACK_REQUIRED: n(
    REMOTE_UNVERIFIED.threads.remote + '\n' + REMOTE_UNVERIFIED.threads.consent, 'consent', true),
  ACKNOWLEDGEMENT_INVALID: n(GENERIC_DELETE, 'retry', true),
  AI_LEDGER_BUSY: n('AIの処理がまだ終わっていません。時間をおいてもう一度お試しください。', 'wait', true),
  POSTONA_CLEANUP_BUSY: n('POSTONAのデータ整理を待っています。少し待ってから、もう一度お試しください。', 'wait', true),
  POSTONA_POST_IN_FLIGHT: n('送信中の投稿があるため、利用終了を保留しています。送信処理が終わってから、もう一度お試しください。', 'wait', true),
  CREDENTIAL_REFRESH_IN_PROGRESS: n('SNS連携の更新処理が進行中です。少し待ってから、もう一度お試しください。', 'wait', true),
  SERVICE_CLEANUP_INCOMPLETE: n('サービスのデータ削除が完了しませんでした。時間をおいてもう一度お試しください。', 'retry', true),
  SESSION_REVOKE_FAILED: n('ログイン中の端末をログアウトできませんでした。時間をおいてもう一度お試しください。', 'retry', true),
  STORAGE_CLEANUP_FAILED: n('保存されたファイルを削除できませんでした。時間をおいてもう一度お試しください。', 'retry', true),
  STORAGE_NOT_EMPTY: n('保存されたファイルの削除が完了しませんでした。時間をおいてもう一度お試しください。', 'retry', true),
  STORAGE_BUCKET_OWNED: n('保存領域の削除にはお手続きが必要です。' + CONTACT, 'operator', false),
  NOT_READY: n('削除の準備が完了しませんでした。時間をおいてもう一度お試しください。', 'retry', true),
  AUTH_DELETE_FAILED: n('ログイン情報を削除できませんでした。時間をおいてもう一度お試しください。', 'retry', true),
  AUTH_DELETE_UNCONFIRMED: n('ログイン情報の削除を確認できませんでした。運営で確認します。', 'operator', false),
  DELETION_VERIFICATION_PENDING: n('削除の最終確認が完了していません。運営で確認します。', 'operator', false),
  WITHDRAW_BLOCKED: n('現在の状態では、利用を終了できません。' + CONTACT, 'operator', false),
  WITHDRAW_INTERRUPTED: n('手続きが中断されました。もう一度お試しください。', 'retry', true),
  WITHDRAW_INCOMPLETE: n(GENERIC_END, 'retry', true),
  FAILED: n(GENERIC_END, 'retry', true),
};

/** What to show for a code the app does not know yet: never the server's text, never a success. */
export const UNKNOWN_CODE_NOTICE: Notice = n(GENERIC_END, 'retry', true);

export const UNCONFIRMED_DELETION = '手続きの結果を確認できませんでした。現在の利用状況を読み直します。';
const SESSION_CHANGED_NOTICE = 'ログイン状態が変わったため中止しました。もう一度本人確認をしてください。';

export function deletionErrorMessage(code: string, action?: DeletionAction): string {
  if (code === 'SESSION_CHANGED') return SESSION_CHANGED_NOTICE;
  if (code === 'UNCONFIRMED') return UNCONFIRMED_DELETION;
  // The acknowledgement copy is shown by the screen only for a validated challenge.
  if (code !== 'REMOTE_UNVERIFIED_ACK_REQUIRED' && Object.hasOwn(ERROR_NOTICES, code)) return ERROR_NOTICES[code].ja;
  return action === 'delete_common_account' ? GENERIC_DELETE : UNKNOWN_CODE_NOTICE.ja;
}

const record = (body: unknown): Record<string, unknown> =>
  typeof body === 'object' && body !== null && !Array.isArray(body) ? body as Record<string, unknown> : {};
const nonnegativeInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const stringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

export type DeletionFailure = { ok: false; code: string };
const failure = (code: string): DeletionFailure => ({ ok: false, code });

type AccountStatus = 'active' | 'deleting' | 'locked' | 'none' | 'unknown';
function isAccountStatus(value: unknown): value is AccountStatus {
  return value === 'active' || value === 'deleting' || value === 'locked' || value === 'none' || value === 'unknown';
}

export type ReadyDeletionPreview = {
  ok: true;
  accountStatus: AccountStatus;
  lifecycleVersion: number;
  postonaStatus: string | null;
  postonaEndAvailable: boolean;
  deletionAvailable: boolean;
  blockers: string[];
  appleSupported: boolean;
  appleCodeRequired: boolean;
  xCleanup: 'not_needed' | 'supported' | 'unsupported';
};

export type DeletionPreview = ReadyDeletionPreview | DeletionFailure;

export function parseDeletionPreview(status: number, body: unknown): DeletionPreview {
  const data = record(body);
  if (status !== 200 || data.ok !== true) {
    return failure(data.ok === false && typeof data.error === 'string' ? data.error : 'FAILED');
  }
  const apple = record(data.apple);
  const services = Array.isArray(data.services) ? data.services.map(record) : null;
  if (!isAccountStatus(data.account_status) || !nonnegativeInteger(data.lifecycle_version)
    || !services?.every((item) => typeof item.service === 'string' && typeof item.status === 'string')
    || new Set(services.map((item) => item.service)).size !== services.length
    || !stringArray(data.blockers)
    || typeof data.postona_end_available !== 'boolean' || typeof data.deletion_available !== 'boolean'
    || typeof apple.required !== 'boolean' || typeof apple.supported !== 'boolean'
    || typeof apple.code_required !== 'boolean' || (apple.code_required && !apple.required)
    || (data.x_cleanup !== 'not_needed' && data.x_cleanup !== 'supported' && data.x_cleanup !== 'unsupported')) {
    return failure('FAILED');
  }
  const postona = services.find((item) => item.service === 'x_autopost');
  return {
    ok: true,
    accountStatus: data.account_status,
    lifecycleVersion: data.lifecycle_version,
    postonaStatus: postona ? postona.status as string : null,
    postonaEndAvailable: data.postona_end_available,
    deletionAvailable: data.deletion_available,
    blockers: data.blockers,
    appleSupported: apple.supported,
    appleCodeRequired: apple.code_required,
    xCleanup: data.x_cleanup,
  };
}

export function deletionBlocker(preview: ReadyDeletionPreview, action: DeletionAction): string | null {
  if (action === 'delete_common_account') {
    if (!preview.deletionAvailable) return 'COMMON_ACCOUNT_DELETION_UNAVAILABLE';
    if (preview.blockers.length || (preview.accountStatus !== 'active' && preview.accountStatus !== 'deleting')) return 'DELETION_BLOCKED';
  } else {
    if (preview.accountStatus !== 'active' && preview.accountStatus !== 'none') return 'WITHDRAW_BLOCKED';
    if (!preview.postonaEndAvailable && preview.postonaStatus !== 'ended' && preview.postonaStatus !== null) return 'PROVIDER_ADAPTER_MISSING';
  }
  return preview.xCleanup === 'unsupported' ? 'X_CLEANUP_UNSUPPORTED' : null;
}

export type DeletionRequest = {
  context: DeletionContext;
  action: DeletionAction;
  preview: ReadyDeletionPreview;
  appleAuthorizationCode?: string;
  acknowledgeThreads?: boolean;
};

type UnconfirmedPosts = { xPostsUnconfirmed?: number | null; threadsPostsUnconfirmed?: number | null };
const readCount = (count: unknown) => count === null || nonnegativeInteger(count) ? count : undefined;
const readUnconfirmedPosts = (body: Record<string, unknown>): UnconfirmedPosts => ({
  xPostsUnconfirmed: readCount(body.x_posts_unconfirmed),
  threadsPostsUnconfirmed: readCount(body.threadsPostsUnconfirmed),
});

export type DeletionSuccess = UnconfirmedPosts & {
  ok: true;
  outcome: 'ended' | 'already_ended' | 'not_registered' | 'deleted';
  remoteUnverified: string[];
};
export type DeletionOutcome = DeletionSuccess | (DeletionFailure & UnconfirmedPosts & { threadsAcknowledgementRequired?: true; preview?: DeletionPreview });

export function parseDeletionResponse(action: DeletionAction, status: number, body: unknown): DeletionOutcome {
  const data = record(body);
  if (status >= 400 && data.ok === false && typeof data.error === 'string') {
    if (data.error !== 'REMOTE_UNVERIFIED_ACK_REQUIRED') {
      return Object.hasOwn(ERROR_NOTICES, data.error) && (readCount(data.x_posts_unconfirmed) !== undefined || readCount(data.threadsPostsUnconfirmed) !== undefined)
        ? { ...failure(data.error), ...readUnconfirmedPosts(data) }
        : failure(data.error);
    }
    const providers = Array.isArray(data.providers) ? data.providers.map(record) : [];
    return status === 409 && providers.length === 1 && providers[0].provider === 'threads' && providers[0].result === 'pending'
      ? { ok: false, code: data.error, threadsAcknowledgementRequired: true }
      : failure('UNCONFIRMED');
  }
  const outcome = data.outcome;
  if (status !== 200 || data.ok !== true
    || (action === 'delete_common_account' ? outcome !== 'deleted' : outcome !== 'ended' && outcome !== 'already_ended' && outcome !== 'not_registered')
    || (data.remote_unverified !== undefined && !stringArray(data.remote_unverified))
    || ![data.x_posts_unconfirmed, data.threadsPostsUnconfirmed].every((count) => count == null || nonnegativeInteger(count))) {
    return failure('UNCONFIRMED');
  }
  return {
    ok: true,
    outcome: outcome as DeletionSuccess['outcome'],
    remoteUnverified: data.remote_unverified ?? [],
    ...readUnconfirmedPosts(data),
  };
}

export function deletionResultLines(result: DeletionSuccess): string[] {
  const headings: Record<DeletionSuccess['outcome'], string> = {
    ended: 'POSTONAの利用を終了しました。ログイン用のアカウントとかぶモリのデータは残っています。',
    already_ended: 'POSTONAの利用はすでに終了しています。',
    not_registered: 'POSTONAの利用登録はありません。',
    deleted: '共通アカウントを削除しました。ご利用ありがとうございました。',
  };
  const lines = [headings[result.outcome]];
  if (result.remoteUnverified.includes('threads')) lines.push(REMOTE_UNVERIFIED.threads.remote);
  return [...lines, ...deletionCountLines(result)];
}

export function deletionCountLines(result: UnconfirmedPosts): string[] {
  const lines: string[] = [];
  for (const [provider, count] of [['X', result.xPostsUnconfirmed], ['Threads', result.threadsPostsUnconfirmed]] as const) {
    if (count === null) lines.push(`${provider}で投稿結果を確認できなかった投稿の件数を確認できませんでした。実際の投稿は${provider}でご確認ください。`);
    else if (count !== undefined && count > 0) lines.push(`${provider}への投稿結果を確認できなかった投稿が${count}件あります。実際に投稿されたかどうかは、${provider}でご確認ください。`);
  }
  return lines;
}

export type DeletionPlatformSupport = 'supported' | 'apple_native_required' | 'apple_unavailable';

/**
 * Deleting a Sign in with Apple login needs a native Apple authorization
 * code, which only the iOS app can obtain. Other platforms say so truthfully.
 */
export function deletionPlatformSupport(input: { appleCodeRequired: boolean; appleSupported: boolean; nativeAppleAvailable: boolean }): DeletionPlatformSupport {
  if (!input.appleCodeRequired) return 'supported';
  if (!input.appleSupported) return 'apple_unavailable';
  return input.nativeAppleAvailable ? 'supported' : 'apple_native_required';
}

export type ReauthMethod = 'email' | 'x' | 'google' | 'apple';

/** Re-authentication offered only through the user's own linked methods. */
export function reauthMethods(linkedProviders: readonly string[], usable: (method: ReauthMethod) => boolean): ReauthMethod[] {
  return (['email', 'x', 'google', 'apple'] as const).filter((method) => linkedProviders.includes(method) && usable(method));
}

/** The exact user + session the confirmation was made for. */
export type DeletionContext = { userId: string; sessionId: string };

export function sameDeletionContext(expected: DeletionContext | null, current: { userId: string | null; sessionId: string | null }): boolean {
  return expected !== null && current.userId === expected.userId && current.sessionId === expected.sessionId;
}
