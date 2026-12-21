import { Text } from 'react-native';
import { Card, Pill } from '@/components/ui';
import { colors } from '@/constants/theme';
import { failureReasonText } from '@/domain/post-interaction';
import type { PlannedPost, PostStatus } from '@/domain/types';

const statusLabels: Record<PostStatus, { label: string; tone: 'neutral' | 'success' | 'warning' | 'danger' }> = {
  draft: { label: '下書き', tone: 'neutral' },
  scheduled: { label: '投稿待ち', tone: 'warning' },
  publishing: { label: '投稿中', tone: 'warning' },
  published: { label: '投稿済み', tone: 'success' },
  failed: { label: '失敗', tone: 'danger' },
};

export function PostResultCard({ post }: { post: PlannedPost }) {
  const statusInfo = statusLabels[post.status];
  const failureReason = failureReasonText(post.status);

  return (
    <Card>
      <Pill tone={statusInfo.tone}>{statusInfo.label}</Pill>
      <Text selectable style={{ color: colors.ink, fontSize: 16, lineHeight: 25 }}>
        {post.text || '（本文はまだ取得できません）'}
      </Text>
      {failureReason ? <Text style={{ color: colors.danger }}>失敗理由: {failureReason}</Text> : null}
    </Card>
  );
}
