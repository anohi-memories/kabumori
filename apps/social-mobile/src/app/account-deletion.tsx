import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { colors } from '@/constants/theme';
import { Card, Pill, Screen, SectionTitle, styles } from '@/components/ui';
import { PROVIDER_LABELS } from '@/domain/auth-flows';
import {
  ACCOUNT_DELETION_CONFIRM_PHRASE,
  ERROR_NOTICES,
  POSTONA_END_VS_ACCOUNT_DELETE,
  REMOTE_UNVERIFIED,
  deletionBlocker,
  deletionCountLines,
  deletionErrorMessage,
  deletionPlatformSupport,
  deletionResultLines,
  reauthMethods,
  type DeletionAction,
  type DeletionContext,
  type DeletionPreview,
  type ReauthMethod,
} from '@/domain/account-deletion';
import { LEGAL_LINK_LABELS } from '@/domain/legal-links';
import { LEGAL_LINKS } from '@/lib/legal-config';
import { useRouter } from 'expo-router';
import { useServiceLifecycle } from '@/features/service-enrollment/service-lifecycle';
import { useAuth } from '@/providers/auth-provider';

const inputStyle = { borderColor: colors.border, borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 9, color: colors.ink, backgroundColor: '#FFFFFF' };
const strongText = { color: colors.ink, fontWeight: '800' } as const;
const ACTIONS = {
  withdraw_postona: POSTONA_END_VS_ACCOUNT_DELETE.postona_end,
  delete_common_account: POSTONA_END_VS_ACCOUNT_DELETE.account_delete,
} as const;

function previewErrorMessage(code: string) {
  // A failed read tells us nothing about whether the withdrawal was committed.
  if (code === 'SESSION_CHANGED') return deletionErrorMessage(code);
  if (!Object.hasOwn(ERROR_NOTICES, code) || code === 'FAILED' || code === 'WITHDRAW_INCOMPLETE' || code === 'REMOTE_UNVERIFIED_ACK_REQUIRED') {
    return '現在の利用状況を読み込めませんでした。時間をおいてもう一度読み込んでください。';
  }
  return deletionErrorMessage(code);
}

function ActionButton({ label, onPress, disabled, danger }: { label: string; onPress: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.button, danger && { backgroundColor: colors.danger }, pressed && styles.buttonPressed, disabled && { opacity: 0.5 }]}>
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

function ActionSummary({ action, pending, children }: { action: DeletionAction; pending?: boolean; children?: ReactNode }) {
  const copy = ACTIONS[action];
  return (
    <Card>
      <Text style={strongText}>{copy.title}</Text>
      {pending ? <Pill tone="warning">準備中</Pill> : null}
      <Text style={styles.muted}>削除されるもの</Text>
      {copy.removes.map((line) => <Text key={line} style={styles.muted}>・{line}</Text>)}
      <Text style={styles.muted}>残るもの</Text>
      {copy.keeps.map((line) => <Text key={line} style={styles.muted}>・{line}</Text>)}
      <Text style={styles.muted}>{copy.reversible}</Text>
      {children}
    </Card>
  );
}

export default function AccountDeletionScreen() {
  const { accountDeletion, deletionContext } = useAuth();
  const enabled = accountDeletion === 'available';
  const supportHref = LEGAL_LINKS.support.href;
  return (
    <Screen>
      <ScrollView contentContainerStyle={{ gap: 16 }}>
        <SectionTitle>サービスの利用終了とアカウントの削除</SectionTitle>
        {!enabled ? (
          <>
            <ActionSummary action="withdraw_postona" pending />
            <ActionSummary action="delete_common_account" pending />
            {supportHref ? (
              <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(supportHref)}
                style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}>
                <Text style={styles.buttonText}>{LEGAL_LINK_LABELS.support}</Text>
              </Pressable>
            ) : null}
          </>
        ) : deletionContext ? (
          <DeletionControls key={deletionContext.userId} context={deletionContext} />
        ) : (
          <Card><Text style={styles.muted}>{deletionErrorMessage('AUTH_REQUIRED')}</Text></Card>
        )}
      </ScrollView>
    </Screen>
  );
}

type Scoped<T> = { context: DeletionContext; value: T };

function DeletionControls({ context }: { context: DeletionContext }) {
  const { onWithdrawal } = useServiceLifecycle();
  const router = useRouter();
  function leaveService(notice: string) {
    if (!onWithdrawal) return;
    // The outer gate unmounts the entire stack. Do not reopen this deep link
    // with a previous destructive route after the person explicitly returns.
    router.dismissTo('/');
    onWithdrawal(notice);
  }
  const { readiness, email, reauthenticate, deletionProviders, previewDeletion, deleteAccount,
    deletionSessionChangeNotice, claimDeletionSessionChangeNotice, pendingDeletionContext, takeDeletionContinuation } = useAuth();
  const [preview, setPreview] = useState<Scoped<DeletionPreview> | null>(null);
  const [providers, setProviders] = useState<Scoped<string[]> | null>(null);
  const [action, setAction] = useState<DeletionAction | null>(null);
  const [passwordEntry, setPasswordEntry] = useState<Scoped<string> | null>(null);
  const [phraseEntry, setPhraseEntry] = useState<Scoped<string> | null>(null);
  const [proof, setProof] = useState<Scoped<{ appleAuthorizationCode?: string }> | null>(null);
  const [challenge, setChallenge] = useState<Scoped<DeletionAction> | null>(null);
  const [feedback, setFeedback] = useState<Scoped<{ lines: string[]; success: boolean; uncertain?: boolean }> | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const previewRequest = useRef(0);
  const previewInFlight = useRef<DeletionContext | null>(null);
  const providerRequest = useRef(0);
  const mounted = useRef(false);
  const [providerFailure, setProviderFailure] = useState<DeletionContext | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const loadMethods = useCallback(async () => {
    const request = ++providerRequest.current;
    setProviderFailure(null);
    const result = await deletionProviders(context);
    if (!mounted.current || providerRequest.current !== request) return;
    if (result) setProviders({ context, value: result });
    else setProviderFailure(context);
  }, [context, deletionProviders]);

  const loadPreview = useCallback(async () => {
    if (previewInFlight.current === context) return;
    previewInFlight.current = context;
    const request = ++previewRequest.current;
    setPreview(null);
    const result = await previewDeletion(context);
    if (request === previewRequest.current) previewInFlight.current = null;
    if (!mounted.current || request !== previewRequest.current) return;
    setPreview({ context, value: result });
    return result;
  }, [context, previewDeletion]);

  // Opening the screen alone never changes the gate or starts a retry loop.
  async function checkOutcome() {
    const result = await loadPreview();
    if (result?.ok && result.postonaStatus === 'ended') {
      leaveService('利用状況を読み直しました。POSTONAの利用は終了しています。');
    }
  }

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      setPasswordEntry((current) => current?.context === context ? current : null);
      setPhraseEntry((current) => current?.context === context ? current : null);
      setProof((current) => current?.context === context ? current : null);
      setChallenge((current) => current?.context === context ? current : null);
      void loadPreview();
      void loadMethods();
    });
    return () => { active = false; };
  }, [context, loadMethods, loadPreview]);

  useEffect(() => {
    if (deletionSessionChangeNotice !== context) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active && claimDeletionSessionChangeNotice(context)) {
        setFeedback({ context, value: { lines: [deletionErrorMessage('SESSION_CHANGED')], success: false } });
      }
    });
    return () => { active = false; };
  }, [claimDeletionSessionChangeNotice, context, deletionSessionChangeNotice]);

  useEffect(() => {
    if (pendingDeletionContext !== context) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      const resumed = takeDeletionContinuation(context);
      if (!resumed) return;
      setAction(resumed.action);
      setProof({ context, value: { appleAuthorizationCode: resumed.appleAuthorizationCode } });
      setChallenge(resumed.challenge ? { context, value: resumed.action } : null);
      // Never replay the typed confirmation or the withdrawal itself.
      setPhraseEntry(null);
    });
    return () => { active = false; };
  }, [context, pendingDeletionContext, takeDeletionContinuation]);

  const password = passwordEntry?.context === context ? passwordEntry.value : '';
  const phrase = phraseEntry?.context === context ? phraseEntry.value : '';
  const shown = preview?.context === context ? preview.value : null;
  const ready = shown?.ok ? shown : null;
  const linked = providers?.context === context ? providers.value : null;
  const pinned = proof?.context === context ? proof.value : null;
  const threadsRequired = challenge?.context === context && challenge.value === action;
  const message = feedback?.context === context ? feedback.value : null;
  const recoveryStatus = message?.uncertain && ready
    ? action === 'withdraw_postona' && ready.postonaStatus === 'active'
      ? '読み直した利用状況：POSTONAの利用は継続中です。'
      : action === 'delete_common_account' && ready.accountStatus === 'deleting'
        ? '読み直した利用状況：共通アカウントの削除手続き中です。'
        : null
    : null;
  const commonNeedsApple = action === 'delete_common_account' && ready?.appleCodeRequired === true;
  const platform = deletionPlatformSupport({
    appleCodeRequired: commonNeedsApple,
    appleSupported: ready?.appleSupported === true,
    nativeAppleAvailable: Platform.OS === 'ios' && readiness('apple').usableNow,
  });
  const methods = reauthMethods(linked ?? [], (method) => (
    commonNeedsApple ? method === 'apple' && readiness('apple').usableNow : method === 'email' ? email.signIn : readiness(method).usableNow
  ));
  const canSubmit = Boolean(ready && action && !deletionBlocker(ready, action) && pinned && platform === 'supported'
    && (!commonNeedsApple || pinned.appleAuthorizationCode) && phrase.trim() === ACCOUNT_DELETION_CONFIRM_PHRASE && !busy);

  function select(next: DeletionAction) {
    if (busyRef.current) return;
    setAction(next);
    setFeedback(null);
    setProof(null);
    setChallenge(null);
    setPasswordEntry(null);
    setPhraseEntry(null);
    if (message?.success) void loadPreview();
  }

  async function confirmIdentity(method: ReauthMethod) {
    if (busyRef.current || !action || !ready || deletionBlocker(ready, action) || !methods.includes(method)) return;
    busyRef.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      const result = await reauthenticate(context, method, method === 'email' ? password : undefined, threadsRequired ? action : undefined, action);
      if (!mounted.current) return;
      if (result.ok) {
        setProof({ context: result.context, value: { appleAuthorizationCode: result.appleAuthorizationCode } });
        if (threadsRequired) setChallenge({ context: result.context, value: action });
      } else if (!result.cancelled) {
        setFeedback({ context, value: { lines: [result.message], success: false } });
      }
    } catch {
      if (mounted.current) setFeedback({ context, value: { lines: [deletionErrorMessage('REAUTH_REQUIRED')], success: false } });
    } finally {
      busyRef.current = false;
      if (mounted.current) { setBusy(false); setPasswordEntry(null); }
    }
  }

  async function submit(acknowledgeThreads: boolean) {
    if (busyRef.current || !ready || !action || !pinned || !canSubmit || acknowledgeThreads !== threadsRequired) return;
    busyRef.current = true;
    setBusy(true);
    setFeedback(null);
    // Apple authorization codes are single-use. Drop the local copy before any response.
    setProof({ context, value: {} });
    try {
      const outcome = await deleteAccount({ context, action, preview: ready, appleAuthorizationCode: pinned.appleAuthorizationCode, acknowledgeThreads });
      if (!mounted.current) return;
      if (outcome.ok) {
        setProof(null);
        setChallenge(null);
        setPhraseEntry(null);
        const lines = deletionResultLines(outcome);
        setFeedback({ context, value: { lines, success: true } });
        if (action === 'withdraw_postona') leaveService(lines.join('\n'));
        return;
      }
      if (outcome.code === 'SESSION_CHANGED') return;
      if (outcome.threadsAcknowledgementRequired) {
        setChallenge({ context, value: action });
        if (commonNeedsApple) setProof(null);
        return;
      }
      setChallenge(null);
      setProof(null);
      setPhraseEntry(null);
      if (outcome.preview) setPreview({ context, value: outcome.preview });
      if (outcome.code === 'UNCONFIRMED' && !outcome.preview) setPreview(null);
      if (action === 'withdraw_postona' && outcome.preview?.ok && outcome.preview.postonaStatus === 'ended') {
        leaveService('利用状況を読み直しました。POSTONAの利用は終了しています。');
      }
      setFeedback({ context, value: { lines: [deletionErrorMessage(outcome.code, action), ...deletionCountLines(outcome)],
        success: false, uncertain: outcome.code === 'UNCONFIRMED' } });
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <>
      {(['withdraw_postona', 'delete_common_account'] as const).map((option) => {
        const blocker = ready ? deletionBlocker(ready, option) : null;
        return (
          <ActionSummary key={option} action={option} pending={blocker === 'COMMON_ACCOUNT_DELETION_UNAVAILABLE'}>
            {blocker ? <Text style={styles.muted}>{deletionErrorMessage(blocker, option)}</Text> : null}
            {ready && !blocker && (action !== option || message?.success) ? (
              <ActionButton label={option === 'withdraw_postona' ? '利用終了の手続きへ' : '共通アカウント削除の手続きへ'} onPress={() => select(option)} disabled={busy} />
            ) : null}
          </ActionSummary>
        );
      })}
      {shown === null ? <ActivityIndicator color={colors.primary} /> : !shown.ok ? (
        <Card>
          <Text style={styles.muted}>{previewErrorMessage(shown.code)}</Text>
          <ActionButton label="もう一度読み込む" onPress={() => void checkOutcome()} disabled={busy} />
        </Card>
      ) : shown.postonaStatus === 'ended' ? <Text style={styles.muted}>現在の利用状況：POSTONAの利用は終了しています。</Text> : null}
      {ready && action && !deletionBlocker(ready, action) && !message?.success ? (
        platform !== 'supported' ? (
          <Card><Text style={styles.muted}>{platform === 'apple_native_required'
            ? 'Appleでログインしている場合は、iPhoneアプリから共通アカウントを削除してください。'
            : deletionErrorMessage('APPLE_REVOCATION_UNAVAILABLE')}</Text></Card>
        ) : (
          <Card>
            <Text style={strongText}>{ACTIONS[action].title}</Text>
            {threadsRequired ? (
              <View style={{ gap: 6 }}>
                <Text style={styles.muted}>{REMOTE_UNVERIFIED.threads.local}</Text>
                <Text style={styles.muted}>{REMOTE_UNVERIFIED.threads.remote}</Text>
                {commonNeedsApple && !pinned ? <Text style={styles.muted}>続けるにはAppleでもう一度本人確認をしてください。</Text> : null}
              </View>
            ) : null}
            <Text style={strongText}>本人確認</Text>
            {pinned ? <Pill tone="success">本人確認が済みました</Pill> : providerFailure === context ? (
              <>
                <Text style={styles.muted}>本人確認の方法を読み込めませんでした。通信状態を確認してください。</Text>
                <ActionButton label="本人確認の方法を読み直す" onPress={() => void loadMethods()} disabled={busy} />
              </>
            ) : linked === null ? <ActivityIndicator color={colors.primary} /> : null}
            {!pinned && linked !== null && methods.length === 0 ? <Text style={styles.muted}>本人確認に使えるログイン方法は現在準備中です。</Text> : null}
            {!pinned ? methods.map((method) => (
              <View key={method} style={{ gap: 6 }}>
                {method === 'email' ? (
                  <TextInput value={password} onChangeText={(value) => setPasswordEntry({ context, value })} placeholder="パスワード" secureTextEntry autoCapitalize="none"
                    autoComplete="current-password" style={inputStyle} editable={!busy} />
                ) : null}
                <ActionButton label={PROVIDER_LABELS[method] + 'で本人確認'} onPress={() => void confirmIdentity(method)} disabled={busy || (method === 'email' && !password)} />
              </View>
            )) : null}
            <Text style={styles.muted}>続けるには「{ACCOUNT_DELETION_CONFIRM_PHRASE}」と入力してください。</Text>
            <TextInput value={phrase} onChangeText={(value) => setPhraseEntry({ context, value })} autoCapitalize="none" style={inputStyle} editable={!busy} />
            <ActionButton label={threadsRequired ? REMOTE_UNVERIFIED.threads.consent : ACTIONS[action].title}
              onPress={threadsRequired ? () => void submit(true) : () => void submit(false)} disabled={!canSubmit} danger />
            {busy ? <ActivityIndicator color={colors.primary} /> : null}
          </Card>
        )
      ) : null}
      {message ? (
        <Card><Pill tone={message.success ? 'success' : 'warning'}>{message.success ? '手続き結果' : 'お知らせ'}</Pill>
          {message.lines.map((line) => <Text key={line} style={styles.muted}>{line}</Text>)}
          {recoveryStatus ? <Text style={styles.muted}>{recoveryStatus}</Text> : null}
          {message.uncertain && action === 'withdraw_postona' && ready && !deletionBlocker(ready, 'withdraw_postona') && ready.postonaStatus === 'active' ? (
            <ActionButton label="利用状況をもう一度確認する" onPress={() => void checkOutcome()} disabled={busy} />
          ) : null}</Card>
      ) : null}
    </>
  );
}
