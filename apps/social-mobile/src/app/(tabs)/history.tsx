import { useRouter } from 'expo-router';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { mockRepository } from '@/data/mock-repository';
import { colors } from '@/constants/theme';
import { Card, EmptyState, Pill, Screen, SectionTitle, styles } from '@/components/ui';
import { filterHistoryPosts, resolvePostsView } from '@/domain/data-view';
import type { PostStatus } from '@/domain/types';
import { useActiveAccount } from '@/providers/active-account-provider';
import { useAuth } from '@/providers/auth-provider';
import { listQaResults, qaHistoryScope, type QaG3ResultReader } from '../../../qa/g3-history/results.ts';
import { useDataStatus } from '@/providers/data-provider';

const statusLabels: Record<PostStatus, { label: string; tone: 'neutral' | 'success' | 'warning' | 'danger' }> = { draft: { label: '下書き', tone: 'neutral' }, scheduled: { label: '投稿待ち', tone: 'warning' }, publishing: { label: '投稿中', tone: 'warning' }, published: { label: '投稿成功', tone: 'success' }, failed: { label: '失敗', tone: 'danger' } };

export default function HistoryScreen({ qaG3Reader }: { qaG3Reader?: QaG3ResultReader } = {}) {
  const router = useRouter();
  const { activeAccount } = useActiveAccount();
  const { session } = useAuth();
  const { status, reason, snapshot } = useDataStatus();
  const mockHistory = mockRepository.getHistory().filter((post) => post.accountId === activeAccount?.id);
  const view = resolvePostsView(status, reason, snapshot?.history, mockHistory);
  const historyPosts = view.kind === 'posts' ? filterHistoryPosts(view.posts) : [];
  const sessionUser = session?.user;
  const scope = qaHistoryScope(status === 'ready' && sessionUser?.is_anonymous !== true,
    sessionUser?.id, snapshot?.workspace?.id, activeAccount);
  const existingNonAiIds = new Set(view.kind === 'posts'
    ? view.posts.filter(({ origin }) => origin !== 'ai_generated').map(({ id }) => id)
    : []);
  const dailyResults = listQaResults(qaG3Reader, scope).filter(({ id }) => !existingNonAiIds.has(id));
  const dailyIds = new Set(dailyResults.map(({ id }) => id));
  const rows = [
    ...historyPosts.filter(({ id }) => !dailyIds.has(id)).map((post) => ({
      id: post.id, scheduledAt: post.scheduledAt, text: post.text,
      view: {
        ...statusLabels[post.status],
        note: post.status === 'failed' ? '接続を確認して、必要なら内容を見直してください。' : null,
      },
    })),
    ...dailyResults,
  ];

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ gap: 16 }}>
        <SectionTitle detail={dailyResults.length ? "保存された投稿結果を確認できます" : "published / failed を確認できます"}>投稿履歴</SectionTitle>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Pill tone="success">投稿済み</Pill>
          <Pill tone="danger">失敗</Pill>
        </View>
        {view.kind === 'loading' ? (
          <Text style={styles.muted}>読み込み中…</Text>
        ) : view.kind === 'unavailable' ? (
          <EmptyState title="投稿履歴を確認できません" detail={view.reason ?? '時間をおいて再度お試しください。'} />
        ) : rows.length ? (
          rows
            .sort((a, b) => new Date(b.scheduledAt).getTime() - new Date(a.scheduledAt).getTime())
            .map((post) => {
              const result = post.view;
              return (
                <Pressable key={post.id} accessibilityRole="button" onPress={() => router.push({ pathname: '/posts/[id]', params: { id: post.id } })} style={({ pressed }) => pressed && styles.buttonPressed}>
                  <Card>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text style={{ color: colors.ink, fontWeight: '700' }}>
                        {new Date(post.scheduledAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                      </Text>
                      <Pill tone={result.tone}>{result.label}</Pill>
                    </View>
                    <Text style={{ color: colors.ink }}>{post.text || '（本文は投稿の確認画面で表示されます）'}</Text>
                    {result.note ? <Text style={styles.muted}>{result.note}</Text> : null}
                  </Card>
                </Pressable>
              );
            })
        ) : (
          <EmptyState title="投稿履歴はありません" detail="投稿が完了するとここに表示されます。" />
        )}
      </ScrollView>
    </Screen>
  );
}
