import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, TextInput } from 'react-native';
import { ActionButton, Card, Screen, SectionTitle, styles } from '@/components/ui';
import { colors } from '@/constants/theme';
import { resolvePostsView } from '@/domain/data-view';
import { HistoryList } from '@/features/history/history-list';
import { PostResultCard } from '@/features/history/post-result-card';
import { SettingsLayout } from '@/features/settings/settings-layout';
import type { DisplayedConfirmation, DisplayedTerms, QaThreadsMediaMode } from './confirmation.ts';
import type { InitialConsentQaFixture } from './fixture.ts';
import { qaDataKinds, type QaAiPermission } from './generation-permission.ts';
import { createEstimateRequest, decodeQaPlanEstimate, type QaPlanEstimateRequest } from './plan-estimate.ts';

type Page = { kind: 'settings' } | { kind: 'history' } | { kind: 'detail'; id: string };
type Draft = { candidate: DisplayedConfirmation; start: string; end: string; frequency: string };
type Feedback = 'refreshed' | 'simulated' | 'candidate_unavailable' | 'invalid_band' | 'invalid_frequency';

const inputStyle = {
  borderColor: colors.border, borderWidth: 1, borderRadius: 8,
  paddingHorizontal: 10, paddingVertical: 9, color: colors.ink,
};

export function InitialConsentQaPreview({ fixture, provider = 'x', threadsMediaMode, onOpenHistory }: {
  fixture: InitialConsentQaFixture;
  provider?: 'x' | 'threads';
  threadsMediaMode?: QaThreadsMediaMode;
  onOpenHistory?: () => void;
}) {
  const [page, setPage] = useState<Page>({ kind: 'settings' });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [shown, setShown] = useState<DisplayedConfirmation | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [restored, setRestored] = useState<DisplayedTerms | null | undefined>(undefined);
  const [confirmedPosting, setConfirmedPosting] = useState<DisplayedTerms | null>(null);
  const [shownDisclosure, setShownDisclosure] = useState<QaAiPermission | null>(null);
  const controller = fixture.controller;
  const aiPermissions = fixture.aiPermissions;
  const draftRef = useRef<Draft | null>(null);
  const screenMounted = useRef(false);
  const plan = fixture.readPlan();
  const planRevision = plan.kind === 'standard_x' ? plan.revision : null;
  const eligibleForEstimate = shown !== null && fixture.matchesCurrentPostingTerms(shown.terms);
  const estimateRequest = useMemo(() => shown && eligibleForEstimate && planRevision !== null
    ? createEstimateRequest(shown.terms, planRevision)
    : null, [shown, eligibleForEstimate, planRevision]);
  const [estimate, setEstimate] = useState<{ request: QaPlanEstimateRequest; count: number } | null>(null);
  const count = estimate?.request === estimateRequest ? estimate.count : null;

  useEffect(() => {
    if (!shown || !estimateRequest) return;
    let current = true;
    void (async () => {
      try {
        const wire = await fixture.readPlanEstimate(estimateRequest);
        if (!current) return;
        const planNow = fixture.readPlan();
        if (planNow.kind !== 'standard_x' || planNow.revision !== estimateRequest.planRevision ||
            !fixture.matchesCurrentPostingTerms(shown.terms)) return;
        const reply = decodeQaPlanEstimate(wire);
        if (reply?.status === 'estimated') setEstimate({ request: estimateRequest, count: reply.estimatedSlots });
      } catch {
        // The confirmation remains usable without a planner estimate.
      }
    })();
    return () => { current = false; };
  }, [fixture, shown, estimateRequest]);

  useEffect(() => {
    let mounted = true;
    screenMounted.current = true;
    void controller.restore().then((restored) => {
      if (mounted) setRestored(restored);
    });
    return () => { mounted = false; screenMounted.current = false; };
  }, [controller]);

  async function confirm(confirmation: DisplayedConfirmation) {
    setShown((current) => (current === confirmation ? null : current));
    const result = await controller.confirm(confirmation);
    if (!screenMounted.current) return;
    if (result === 'stale_revision') {
      setFeedback('refreshed');
    } else if (result === 'simulated' || result === 'candidate_unavailable') {
      if (result === 'simulated') setConfirmedPosting(confirmation.terms);
      setFeedback(result);
    }
  }

  function updateDraft(next: Draft | null) {
    draftRef.current = next;
    setDraft(next);
  }

  function openEditor(reviewed?: DisplayedTerms) {
    const next = controller.open();
    if (next.status === 'ready') {
      const { start, end } = reviewed?.publishBand ?? next.candidate.terms.publishBand;
      setFeedback(null);
      updateDraft({ candidate: next.candidate, start, end, frequency: reviewed ? String(reviewed.frequencyPerWeek) : '' });
    } else if (next.status === 'candidate_unavailable') {
      setFeedback(next.status);
    }
  }

  function editReviewed(confirmation: DisplayedConfirmation) {
    const reviewed = fixture.matchesCurrentPostingTerms(confirmation.terms) ? confirmation.terms : undefined;
    controller.cancel(confirmation);
    setShown(null);
    openEditor(reviewed);
  }

  function review(candidate: DisplayedConfirmation) {
    const draft = draftRef.current;
    if (draft?.candidate !== candidate) return;
    const next = controller.review(candidate, draft.start, draft.end, draft.frequency);
    if (next.status === 'ignored') return;
    if (next.status === 'invalid_band' || next.status === 'invalid_frequency') {
      setFeedback(next.status);
      return;
    }
    updateDraft(null);
    if (next.status === 'ready') {
      setFeedback(null);
      setShown(next.confirmation);
    } else {
      setFeedback(next.status === 'stale_revision' ? 'refreshed' : next.status);
    }
  }

  function changeDraft(candidate: DisplayedConfirmation, field: 'start' | 'end' | 'frequency', value: string) {
    const draft = draftRef.current;
    if (draft?.candidate === candidate) updateDraft({ ...draft, [field]: value });
  }

  function closeConfirmation() {
    if (draftRef.current) controller.cancel(draftRef.current.candidate);
    if (shown) controller.cancel(shown);
    updateDraft(null);
    setShown(null);
    if (feedback === 'invalid_band' || feedback === 'invalid_frequency') setFeedback(null);
  }

  if (page.kind === 'history') {
    return (
      <>
        <Text>合成データの投稿履歴</Text>
        <HistoryList
          view={resolvePostsView('mock_preview', null, undefined, fixture.posts)}
          renderPostLink={(id, content) => (
            <Pressable
              key={id}
              accessibilityRole="button"
              onPress={() => setPage({ kind: 'detail', id })}
              style={({ pressed }) => pressed && styles.buttonPressed}
            >
              {content}
            </Pressable>
          )}
        />
        <ActionButton label="設定へ戻る" onPress={() => setPage({ kind: 'settings' })} />
      </>
    );
  }

  if (page.kind === 'detail') {
    const post = fixture.posts.find((row) => row.id === page.id);
    return (
      <Screen>
        <SectionTitle detail={page.id}>合成データの投稿詳細</SectionTitle>
        {post ? <PostResultCard post={post} /> : <Text>合成履歴に対象が見つかりません。</Text>}
        <ActionButton label="履歴へ戻る" onPress={() => setPage({ kind: 'history' })} />
      </Screen>
    );
  }

  const approved = confirmedPosting ?? restored;
  const posting = approved && fixture.matchesCurrentPostingTerms(approved) ? approved : null;
  const permission = aiPermissions.read();
  const disclosure = shownDisclosure && aiPermissions.isPending(shownDisclosure) ? shownDisclosure : null;
  const generationEnabled = !!posting && fixture.matchesCurrentPostingConsent(posting) && permission.kind === 'permitted' && (provider === 'threads' ? posting.threadsMediaMode === 'text' : plan.kind === 'standard_x');
  return (
    <SettingsLayout>
      <Card>
        <SectionTitle>SNSへの自動投稿設定と同意（試験用）</SectionTitle>
        <Text style={styles.muted}>確認操作を端末内で試します。実際の同意登録や投稿は行いません。</Text>
        <Text>利用枠（試験用）</Text>
        {provider === 'threads' ? (
          <>
            <Text>Threadsテキスト定刻（合成試験）</Text>
            <Text accessibilityLiveRegion="polite">{threadsMediaMode === 'text'
              ? '試験入力：テキストのみ'
              : threadsMediaMode === 'image' ? '未送信（試験用）：画像あり' : '未送信（試験用）：媒体が不明'}</Text>
          </>
        ) : plan.kind === 'standard_x' ? (
          <Text>{`月${plan.monthlyYen}円の通常X投稿の上限：日本時間で1日${plan.dailyLimit}件`}</Text>
        ) : plan.kind === 'x_not_in_plan' ? (
          <Text>{`月${plan.monthlyYen}円のプランではXに投稿できません。`}</Text>
        ) : (
          <Text>プランを確認できません。同意を記録してもXへの投稿は有効になりません。</Text>
        )}
        {feedback === 'refreshed' ? (
          <Text accessibilityLiveRegion="polite">
            設定または配信時間帯の候補が更新されました。最新の設定を取得しました。もう一度内容を確認してください。
          </Text>
        ) : null}
        {feedback === 'candidate_unavailable' ? (
          <Text accessibilityLiveRegion="polite">配信時間帯の候補を確認できません。時間帯が確定してから確認してください。</Text>
        ) : null}
        {feedback === 'invalid_band' ? (
          <Text accessibilityLiveRegion="polite">開始と終了を時:分で入力し、終了を開始より後にしてください。</Text>
        ) : null}
        {feedback === 'invalid_frequency' ? (
          <Text accessibilityLiveRegion="polite">投稿してほしい頻度を、週あたり1件以上の整数で入力してください。</Text>
        ) : null}
        {posting ? (
          <>
            <Text accessibilityLiveRegion="polite">{confirmedPosting
              ? '試験用の確認を記録しました。'
              : '試験用の保存済み確認を復元しました。'}</Text>
            <Text>{`配信時間帯（JST） ${posting.publishBand.start}〜${posting.publishBand.end}`}</Text>
            <Text>{`希望する投稿頻度：週${posting.frequencyPerWeek}件`}</Text>
          </>
        ) : null}
        {shown ? (
          <>
            <Text>{`${shown.terms.provider === 'threads' ? 'Threads' : 'X'}アカウント ${shown.terms.accountLabel}`}</Text>
            <Text>対象 AI自動投稿</Text>
            <Text>{`配信時間帯（JST） ${shown.terms.publishBand.start}〜${shown.terms.publishBand.end}`}</Text>
            <Text>{`希望する投稿頻度：週${shown.terms.frequencyPerWeek}件`}</Text>
            <Text>{`確認対象の設定版 ${shown.terms.contentRevision}`}</Text>
            <Text accessibilityLiveRegion="polite">{count === null
              ? '承認時間帯に入る目安：試算を取得できません。'
              : `承認時間帯に入る目安（試算・日本時間の1日）：${count}件`}</Text>
            {shown.terms.provider === 'threads' && shown.terms.threadsMediaMode !== 'text' ? (
              <Text>テキストのみを選んでから、改めて内容を確認してください（試験用）。</Text>
            ) : (
              <>
                {shown.terms.provider === 'threads' ? <Text>確認対象：テキストのみ（試験用）</Text> : null}
                <ActionButton label="内容を確認した（試験用）" onPress={() => void confirm(shown)} />
              </>
            )}
            <ActionButton label="内容を編集する" onPress={() => editReviewed(shown)} />
            <ActionButton label="初回確認をキャンセル" onPress={closeConfirmation} />
          </>
        ) : null}
        {draft ? (
          <>
            <Text>{`${draft.candidate.terms.provider === 'threads' ? 'Threads' : 'X'}アカウント ${draft.candidate.terms.accountLabel}`}</Text>
            <Text>おすすめの投稿時間帯（日本時間）</Text>
            <Text style={styles.muted}>必要に応じて時:分で変更できます。</Text>
            <Text>開始（JST）</Text>
            <TextInput
              accessibilityLabel="開始（JST）"
              value={draft.start}
              onChangeText={(value) => changeDraft(draft.candidate, 'start', value)}
              style={inputStyle}
            />
            <Text>終了（JST）</Text>
            <TextInput
              accessibilityLabel="終了（JST）"
              value={draft.end}
              onChangeText={(value) => changeDraft(draft.candidate, 'end', value)}
              style={inputStyle}
            />
            <Text>希望する投稿頻度（週あたりの件数）</Text>
            <TextInput
              accessibilityLabel="希望する投稿頻度（週あたりの件数）"
              value={draft.frequency}
              onChangeText={(value) => changeDraft(draft.candidate, 'frequency', value)}
              style={inputStyle}
              keyboardType="number-pad"
            />
            <ActionButton label="この内容で確認へ進む" onPress={() => review(draft.candidate)} />
            <ActionButton label="初回確認をキャンセル" onPress={closeConfirmation} />
          </>
        ) : null}
        {restored === undefined ? (
          <Text accessibilityLiveRegion="polite">保存済みの確認があるか照会しています。</Text>
        ) : null}
        {restored !== undefined && !posting && !shown && !draft ? (
          <ActionButton label="自動投稿の初回確認を開く" onPress={() => openEditor()} />
        ) : null}
        <ActionButton
          label="投稿履歴へ"
          onPress={() => {
            closeConfirmation();
            if (disclosure) aiPermissions.decide(disclosure, false);
            setShownDisclosure(null);
            if (onOpenHistory) onOpenHistory();
            else setPage({ kind: 'history' });
          }}
        />
      </Card>
      <Card>
        <SectionTitle>第三者AIへのデータ提供許可（試験用）</SectionTitle>
        <Text>対象：定刻の自動生成</Text>
        <Text accessibilityLiveRegion="polite">{generationEnabled
          ? '定刻の自動生成：有効（合成判定）'
          : '定刻の自動生成：無効（合成判定）'}</Text>
        <Text style={styles.muted}>SNSへの自動投稿同意と、定刻自動生成に使うデータ提供許可の両方が必要です。</Text>
        {permission.kind === 'unavailable' ? (
          <Text>提供元・データの種類・保持条件を確認できないため、データ提供を許可できません。</Text>
        ) : null}
        {permission.kind === 'permitted' ? (
          <>
            <Text>定刻自動生成用のデータ提供を許可済みです。（試験用）</Text>
            <ActionButton label="定刻自動生成のデータ提供許可を撤回" onPress={() => aiPermissions.revoke(permission.grant)} />
          </>
        ) : null}
        {permission.kind === 'needs_permission' && !disclosure ? (
          <>
            <Text>データ提供を許可しなくても、保存した投稿設定は保持されます。</Text>
            <ActionButton label="定刻自動生成のデータ提供を確認" onPress={() => setShownDisclosure(aiPermissions.open())} />
          </>
        ) : null}
        {disclosure ? (
          <>
            <Text>{`提供元（合成）：${disclosure.providerLabel}`}</Text>
            <Text>{`開示版（合成）：${disclosure.disclosureVersion}`}</Text>
            <Text>{`対象データ：${disclosure.dataKinds.map((kind) => qaDataKinds[kind]).join('、')}`}</Text>
            <Text>{`保持条件（合成）：${disclosure.retentionLabel}`}</Text>
            <ActionButton label="定刻自動生成のデータ提供を許可する" onPress={() => {
              if (aiPermissions.decide(disclosure, true)) setShownDisclosure(null);
            }} />
            <ActionButton label="定刻自動生成のデータ提供を許可しない" onPress={() => {
              if (aiPermissions.decide(disclosure, false)) setShownDisclosure(null);
            }} />
          </>
        ) : null}
      </Card>
    </SettingsLayout>
  );
}
