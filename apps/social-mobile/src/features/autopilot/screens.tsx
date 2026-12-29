import { useRef, type PropsWithChildren } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { ActionButton, Card, Pill, SectionTitle } from '@/components/ui';
import { colors, radius, spacing, typography } from '@/constants/theme';
import {
  japanTime, NO_PREVIEW, postDetail, scheduleStatus, providerLabel, providerName, quotaText, STOP_NOTE, UNKNOWN, providerActionLabel, startButtonLabel, individualStopLabel, postBodyText, partitionPosts,
  type Overview, type Post, type Provider, type ProviderOverview, type Settings,
} from './contract.ts';
import { isValidSettings } from './wire.ts';
import type { SlotReview } from './session.ts';

type StopScope = 'all' | Provider;
type WindowOption = { start: string; end: string };

export function PageBody({ children, startAtEnd = false }: PropsWithChildren<{ startAtEnd?: boolean }>) {
  const scroll = useRef<ScrollView>(null);
  const positioned = useRef(false);
  return <ScrollView ref={scroll} showsVerticalScrollIndicator={false} contentContainerStyle={styles.content}
    onContentSizeChange={() => {
      if (startAtEnd && !positioned.current) {
        positioned.current = true;
        scroll.current?.scrollToEnd({ animated: false });
      }
    }}>{children}</ScrollView>;
}

function Header({ title, subtitle }: { title: string; subtitle: string }) {
  return <View style={styles.heading}><Text style={styles.title}>{title}</Text><Text style={styles.bodyMuted}>{subtitle}</Text></View>;
}

function SecondaryButton({ label, onPress, disabled = false, danger = false }: {
  label: string; onPress: () => void; disabled?: boolean; danger?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled}
    onPress={onPress} style={({ pressed }) => [styles.secondary, danger && styles.dangerBorder, disabled && styles.disabled, pressed && styles.pressed]}>
    <Text style={[styles.secondaryText, danger && { color: colors.danger }]}>{label}</Text>
  </Pressable>;
}

function Choice({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress}
    style={[styles.choice, selected && styles.choiceSelected]}>
    <Text style={[styles.choiceText, selected && styles.choiceTextSelected]}>{label}</Text>
  </Pressable>;
}

function ProviderMark({ provider }: { provider: Provider | null }) {
  return <View style={[styles.mark, provider === 'threads' && styles.markThreads]}>
    <Text style={styles.markText}>{provider === null ? '?' : provider === 'x' ? 'X' : '@'}</Text>
  </View>;
}

function StatePill({ state }: { state: unknown }) {
  const { label, tone } = providerLabel(state);
  return <Pill tone={tone}>{label}</Pill>;
}

function ProviderLine({ row }: { row: ProviderOverview }) {
  return <View style={styles.row}>
    <ProviderMark provider={row.provider} />
    <View style={styles.grow}>
      <Text style={styles.strong}>{providerName(row.provider)}</Text>
      <Text numberOfLines={1} style={styles.muted}>{row.accountHandle ?? 'アカウントを確認できていません'}</Text>
    </View>
    <StatePill state={row.state} />
  </View>;
}

function ReconnectSoonNotice({ row, onConnection, busy = false }: {
  row: ProviderOverview; onConnection: (provider: Provider) => void; busy?: boolean;
}) {
  if (row.provider !== 'threads' || row.reconnectSoon !== true) return null;
  return <View style={styles.callout}>
    <Text style={styles.warning}>もうすぐ接続が切れます。再接続してください</Text>
    <SecondaryButton label="接続を確認" disabled={busy} onPress={() => onConnection('threads')} />
  </View>;
}

function ReadUnavailable({ onRefresh }: { onRefresh: () => void }) {
  return <Card>
    <Pill tone="warning">未確認</Pill>
    <Text style={styles.body}>{UNKNOWN}。状態を読み直してください。</Text>
    <SecondaryButton label="状態を読み直す" onPress={onRefresh} />
  </Card>;
}

export function AutopilotHome({ overview, onSettings, onConnection, onHistory, onStop, onRefresh }: {
  overview: Overview | null;
  onSettings: (provider: Provider) => void;
  onConnection: (provider: Provider) => void;
  onHistory: () => void;
  onStop: () => void;
  onRefresh: () => void;
}) {
  return <PageBody>
    <Header title="AI自動運用" subtitle="あなたの日々の発信を、AIと一緒に続けましょう。" />
    {overview === null ? <ReadUnavailable onRefresh={onRefresh} /> : <>
      <Card style={styles.hero}>
        <View style={styles.row}>
          <View style={styles.grow}>
            <Text style={styles.cardTitle}>SNSごとの運用状況</Text>
            <Text style={styles.muted}>確認時刻 {japanTime(overview.checkedAt, true)}（日本時間）</Text>
          </View>
          {overview.stopAll ? <Pill tone="warning">全体停止中</Pill> : null}
        </View>
        {overview.providers.map((row, index) => <View key={row.provider} style={[styles.providerBlock, index > 0 && styles.divider]}>
          <ProviderLine row={row} />
          <ReconnectSoonNotice row={row} onConnection={onConnection} />
          {row.state === 'needs_connection' ? <Text style={styles.warning}>SNSの接続を確認してください。</Text> : null}
          {row.state === 'not_set_up' ? <Text style={styles.muted}>投稿内容や回数を設定して始められます。</Text> : null}
          <SecondaryButton label={providerActionLabel(row)}
            onPress={() => row.state === 'needs_connection' ? onConnection(row.provider) : onSettings(row.provider)} />
        </View>)}
      </Card>
      <Card>
        <View style={styles.row}><View style={styles.grow}><Text style={styles.cardTitle}>今日のX投稿枠</Text><Text style={styles.muted}>すぐ投稿・予約・AIで共通</Text></View><Text style={styles.quota}>{quotaText(overview.xToday)}</Text></View>
        {overview.xToday !== null && overview.xToday.limit > 0 ? <View style={styles.track}><View style={[styles.fill, { width: `${Math.min(100, Math.max(0, overview.xToday.used / overview.xToday.limit * 100))}%` }]} /></View> : null}
      </Card>
    </>}
    <ActionButton label="今日の予定と履歴を見る" onPress={onHistory} />
    <SecondaryButton label="一時停止・再開" onPress={onStop} />
  </PageBody>;
}

export function AutopilotSettings({
  overview, provider, draft, slotTimes, windowOptions, agreed, busy, feedback,
  onProvider, onDraft, onConsent, onStart, onRefresh, onStop, onConnection, startAtEnd = false,
}: {
  overview: Overview | null; provider: Provider; draft: Settings; slotTimes: string[];
  windowOptions: readonly WindowOption[]; agreed: boolean; busy: boolean; feedback: string | null;
  onProvider: (provider: Provider) => void; onDraft: (draft: Settings) => void;
  onConnection: (provider: Provider) => void;
  onConsent: () => void; onStart: () => void; onRefresh: () => void; onStop: () => void; startAtEnd?: boolean;
}) {
  const row = overview?.providers.find((item) => item.provider === provider);
  const canStart = row !== undefined && overview !== null && !overview.stopAll && !row.stopped &&
    ['not_set_up', 'needs_consent', 'off', 'running'].includes(row.state) &&
    isValidSettings(draft) && agreed;
  return <PageBody startAtEnd={startAtEnd}>
    <Header title="自動運用の設定" subtitle="SNSごとに投稿の内容と時間を決めます。" />
    <View style={styles.choices}>{(['x', 'threads'] as const).map((item) => <Choice key={item} label={providerName(item)} selected={item === provider} onPress={() => onProvider(item)} />)}</View>
    {row ? <Card><ProviderLine row={row} /><ReconnectSoonNotice row={row} onConnection={onConnection} busy={busy} />{row.settings === null ? <Text style={styles.muted}>設定が確認できていません。内容を入力してください。</Text> : null}</Card>
      : <ReadUnavailable onRefresh={onRefresh} />}
    <Card>
      <SectionTitle>投稿内容</SectionTitle>
      <Text style={styles.label}>テーマ</Text>
      <TextInput accessibilityLabel="テーマ" style={styles.input} value={draft.theme} multiline editable={!busy} onChangeText={(theme) => onDraft({ ...draft, theme })} />
      <Text style={styles.label}>口調</Text>
      <TextInput accessibilityLabel="口調" style={styles.input} value={draft.tone} multiline editable={!busy} onChangeText={(tone) => onDraft({ ...draft, tone })} />
    </Card>
    <Card>
      <SectionTitle detail="時刻は日本時間です。">投稿する時間</SectionTitle>
      <Text style={styles.label}>1日の回数</Text>
      <View style={styles.choices}>{[1, 2, 3, 4, 5].map((perDay) => <Choice key={perDay} label={`${perDay}回`} selected={draft.perDay === perDay} onPress={() => onDraft({ ...draft, perDay })} />)}</View>
      <Text style={styles.label}>投稿時間帯</Text>
      <View style={styles.choices}>{windowOptions.map(({ start, end }) => <Choice key={`${start}-${end}`} label={`${start}〜${end}`} selected={draft.start === start && draft.end === end} onPress={() => onDraft({ ...draft, start, end })} />)}</View>
      <View style={styles.row}>
        <View style={styles.grow}><Text style={styles.label}>開始（HH:MM）</Text><TextInput accessibilityLabel="投稿開始時刻" style={styles.input} value={draft.start} editable={!busy} maxLength={5} onChangeText={start=>onDraft({...draft,start})} /></View>
        <View style={styles.grow}><Text style={styles.label}>終了（HH:MM）</Text><TextInput accessibilityLabel="投稿終了時刻" style={styles.input} value={draft.end} editable={!busy} maxLength={5} onChangeText={end=>onDraft({...draft,end})} /></View>
      </View>
      <View style={styles.callout}>
        <Text style={styles.label}>投稿時刻の見本</Text>
        <Text style={styles.body}>{slotTimes.length ? slotTimes.join('　/　') : '時間帯と回数を確認してください（30分以上の間隔が必要です）'}</Text>
      </View>
    </Card>
    <Card>
      <SectionTitle>始める前に確認</SectionTitle>
      <View style={styles.warningBox}>
        <Text style={styles.strong}>{NO_PREVIEW}</Text>
        <Text style={styles.body}>ホームの「一時停止・再開」から、全部またはSNSごとに止められます。</Text>
      </View>
      <Text style={styles.body}>{STOP_NOTE}</Text>
      {overview ? <View style={styles.callout}><Text style={styles.label}>同意の内容</Text><Text style={styles.body}>{overview.terms.text}</Text></View> : null}
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: agreed, disabled: busy || overview===null }} disabled={busy || overview===null}
        onPress={onConsent} style={styles.agreement}>
        <View style={[styles.checkbox, agreed && styles.checkboxChecked]}><Text style={styles.checkmark}>{agreed ? '✓' : ''}</Text></View>
        <Text style={[styles.body, styles.grow]}>この設定と自動投稿の内容に同意します。</Text>
      </Pressable>
      {feedback ? <Text accessibilityLiveRegion="polite" style={styles.warning}>{feedback}</Text> : null}
      <ActionButton label={busy ? '状態を確認しています…' : startButtonLabel(row?.state)} disabled={busy || !canStart} onPress={onStart} />
    </Card>
    <SecondaryButton label="一時停止・再開へ" onPress={onStop} />
  </PageBody>;
}

function PostRow({ post, overview, now }: { post: Post; overview: Overview | null; now: number }) {
  const { status, note } = scheduleStatus(post, overview, now);
  const detail = postDetail(post.state, post.reason);
  const body=postBodyText(post);
  return <Card>
    <View style={styles.row}><ProviderMark provider={post.provider} /><View style={styles.grow}>
      <Text style={styles.strong}>{providerName(post.provider)}</Text><Text style={styles.muted}>{japanTime(post.at, true)}</Text>
    </View><Pill tone={status.tone}>{status.label}</Pill></View>
    {body!==null?<Text style={post.body===null||post.state==='skipped'?styles.muted:styles.body}>{body}</Text>:null}
    {note ? <Text style={styles.warning}>{note}</Text> : null}
    {detail !== null ? <View style={styles.callout}><Text style={styles.body}>{detail}</Text></View> : null}
  </Card>;
}

export function AutopilotHistory({ overview, now, posts, truncated = false, startAtEnd = false, onRetry, reading = false }: { overview: Overview | null; now: number; reading?: boolean; onRetry?: () => void; posts: readonly Post[] | null; truncated?: boolean; startAtEnd?: boolean }) {
  const {scheduled:upcoming,history}=partitionPosts(posts??[]);
  return <PageBody startAtEnd={startAtEnd}>
    <Header title="今日の予定と履歴" subtitle="SNS別の予定と、確認できた投稿の状況です。日本時間で表示します。" />
    {reading ? (
      <Card><Text style={styles.body}>今日の予定と履歴を読み込んでいます…</Text></Card>
    ) : posts === null ? <Card>
      <Text style={styles.body}>{UNKNOWN}。予定と履歴を読み込めませんでした。</Text>
      {onRetry ? <SecondaryButton label="予定と履歴を読み直す" onPress={onRetry} /> : null}
    </Card> : <>
      {truncated ? <Text style={styles.warning}>一部の投稿を表示しています。</Text> : null}
      <SectionTitle>今日の予定</SectionTitle>
      {upcoming?.length ? upcoming.map((post) => <PostRow key={post.ref} post={post} overview={overview} now={now} />) : <Card><Text style={styles.muted}>予定はありません。</Text></Card>}
      <SectionTitle>投稿の履歴</SectionTitle>
      {history?.length ? history.map((post) => <PostRow key={post.ref} post={post} overview={overview} now={now} />) : <Card><Text style={styles.muted}>履歴はありません。</Text></Card>}
    </>}
  </PageBody>;
}

function PendingSlots({ review, overview, onManage }: { review: SlotReview; overview: Overview; onManage?: () => void }) {
  const { rows, incomplete } = review;
  return <>
    {incomplete ? <Text style={styles.warning}>予定の件数を確認できませんでした。</Text> : null}
    <Text style={styles.muted}>6時間前から明日の今ごろまでの予定です（日本時間）。</Text>
    {rows.length ? <>
      <Text style={styles.strong}>{incomplete ? '確認できた予定' : '送信前の予定'} {rows.length}件</Text>
      {rows.map((row) => {
        const handle = overview.providers.find((item) => item.provider === row.provider)?.accountHandle;
        return <Text key={row.ref} style={styles.body}>{providerName(row.provider)}{handle ? ' ' + handle : ''}　{japanTime(row.at, true)}</Text>;
      })}
    </> : !incomplete ? <Text style={styles.muted}>送信前の予定はありません。</Text> : null}
    {rows.some((p) => p.provider === 'threads') ? <Text style={styles.muted}>ThreadsのAIの予定はここでは取り消せません。</Text> : null}
    {onManage && (incomplete || rows.some((p) => p.provider === 'x')) ? <>
      <Text style={styles.muted}>投稿先と日時を確認し、不要な「AI自動予約」だけ取り消してください。</Text>
      <SecondaryButton label="Xの予約一覧を開く" onPress={onManage} />
    </> : null}
  </>;
}

export function AutopilotStop({ overview, onChangeStop, onOff, onRefresh, busy = false, feedback = null,
  review, resume, onReview, onContinue, onBack, onManage }: {
  overview: Overview | null; onChangeStop: (scope: StopScope, stopped: boolean) => void;
  onOff: (provider: Provider) => void; onRefresh: () => void; busy?: boolean; feedback?: string | null;
  review: SlotReview | null; resume: SlotReview | null;
  onReview: (scope: StopScope) => void; onContinue: (request: SlotReview) => void;
  onBack: () => void; onManage?: () => void;
}) {
  return <PageBody>
    <Header title="一時停止・再開" subtitle="自動運用だけを止めます。手動投稿は別の操作です。" />
    {feedback ? <Text accessibilityLiveRegion="polite" style={styles.warning}>{feedback}</Text> : null}
    {overview === null ? <ReadUnavailable onRefresh={onRefresh} /> : resume ? (
      <Card style={styles.hero}>
        <Text style={styles.cardTitle}>{resume.scope === 'all' ? 'すべてのSNS' : providerName(resume.scope)}を再開しますか？</Text>
        <Text style={styles.warning}>止めている間に時刻を過ぎた予定も、予定の時刻から6時間以内なら送られることがあります。</Text>
        {resume.incomplete ? <Text style={styles.body}>予定の件数を確認できませんでした。</Text>
          : <Text style={styles.body}>送信前の予定が{resume.rows.length}件あります。</Text>}
        <SecondaryButton label="先に予定を見る" disabled={busy} onPress={() => onReview(resume.scope)} />
        <ActionButton label="このまま再開する" disabled={busy} onPress={() => onContinue(resume)} />
        <SecondaryButton label="戻る" disabled={busy} onPress={onBack} />
      </Card>
    ) : <>
      {overview.stopAll || overview.providers.some((row) => row.stopped) ? <Card>
        <Text style={styles.body}>一時停止してもAIの予定は残ります。近い時刻に手動で予約できないことがあります。</Text>
        {review ? <PendingSlots review={review} overview={overview} onManage={onManage} /> : null}
        <SecondaryButton label="残っている予定を見る" disabled={busy} onPress={() => onReview('all')} />
      </Card> : null}
      <Card style={styles.hero}>
        <View style={styles.row}><Text style={[styles.cardTitle, styles.grow]}>すべてのSNS</Text><Pill tone={overview.stopAll ? 'warning' : 'neutral'}>{overview.stopAll ? '停止中' : '全体停止なし'}</Pill></View>
        <Text style={styles.body}>一時停止しても設定と同意は残ります。</Text>
        <ActionButton label={overview.stopAll ? 'すべて再開する' : 'すべて一時停止する'} disabled={busy} onPress={() => onChangeStop('all', !overview.stopAll)} />
        <Text style={styles.muted}>{STOP_NOTE}</Text>
      </Card>
      <SectionTitle>個別に止める</SectionTitle>
      {overview.stopAll ? <Text style={styles.warning}>全体が停止中です。個別を再開しても全体を再開するまで動きません。</Text> : null}
      {overview.providers.map((row) => <Card key={row.provider}>
        <ProviderLine row={row} />
        <SecondaryButton label={individualStopLabel(row.stopped)} disabled={busy} onPress={() => onChangeStop(row.provider, !row.stopped)} />
      </Card>)}
      <Card>
        <SectionTitle detail="オフにすると同意が取り消されます。もう一度始めるときは同意が必要です。">自動運用をオフ</SectionTitle>
        {overview.providers.map((row) => <SecondaryButton key={row.provider} label={`${providerName(row.provider)}をオフ`} danger disabled={busy} onPress={() => onOff(row.provider)} />)}
      </Card>
    </>}
  </PageBody>;
}

const styles = StyleSheet.create({
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },
  heading: { gap: spacing.xs, marginBottom: 2 },
  title: { ...typography.title, color: colors.ink },
  body: { ...typography.body, color: colors.ink },
  bodyMuted: { ...typography.body, color: colors.muted },
  muted: { ...typography.caption, color: colors.muted },
  strong: { ...typography.body, fontWeight: '700', color: colors.ink },
  cardTitle: { ...typography.heading, color: colors.ink },
  label: { fontSize: 14, fontWeight: '700', color: colors.ink },
  quota: { fontSize: 19, fontWeight: '800', color: colors.ink },
  hero: { borderColor: colors.primary, borderWidth: 1 },
  grow: { flex: 1, minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  providerBlock: { gap: spacing.sm, paddingTop: spacing.xs, paddingBottom: spacing.xs },
  divider: { borderTopColor: colors.border, borderTopWidth: 1, paddingTop: spacing.md, marginTop: spacing.xs },
  mark: { height: 38, width: 38, borderRadius: radius.sm, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center' },
  markThreads: { backgroundColor: colors.primary },
  markText: { fontSize: 19, fontWeight: '700', color: colors.surface },
  warning: { ...typography.body, color: colors.warning },
  warningBox: { padding: spacing.sm, gap: spacing.xs, borderRadius: radius.sm, backgroundColor: colors.warningSoft },
  callout: { padding: spacing.sm, gap: spacing.xs, borderRadius: radius.sm, backgroundColor: colors.background },
  track: { height: 8, backgroundColor: colors.primarySoft, borderRadius: radius.sm, overflow: 'hidden' },
  fill: { height: 8, backgroundColor: colors.primary, borderRadius: radius.sm },
  secondary: { borderColor: colors.border, borderWidth: 1, borderRadius: radius.sm, alignItems: 'center', paddingHorizontal: spacing.sm, minHeight: 44, justifyContent: 'center', backgroundColor: colors.surface },
  secondaryText: { fontWeight: '700', color: colors.primary, fontSize: 14, textAlign: 'center' },
  dangerBorder: { borderColor: colors.danger },
  pressed: { opacity: 0.72 },
  disabled: { opacity: 0.45 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  choice: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center', borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  choiceSelected: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  choiceText: { color: colors.muted, fontSize: 14, fontWeight: '600' },
  choiceTextSelected: { color: colors.primary },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, minHeight: 42, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, color: colors.ink, ...typography.body },
  agreement: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  checkbox: { width: 25, height: 25, borderRadius: 6, borderWidth: 1, borderColor: colors.muted, backgroundColor: colors.surface, justifyContent: 'center', alignItems: 'center' },
  checkboxChecked: { backgroundColor: colors.primary, borderColor: colors.primary },
  checkmark: { color: colors.surface, fontWeight: '800', fontSize: 17 },
});
