import type { PropsWithChildren } from 'react';
import { ScrollView } from 'react-native';
import { Screen, SectionTitle } from '@/components/ui';

export function SettingsLayout({ children }: PropsWithChildren) {
  return (
    <Screen>
      <ScrollView contentContainerStyle={{ gap: 16 }}>
        <SectionTitle detail="投稿内容の好みを整えます。投稿の実行権限は別管理です。">
          あなたの投稿AI
        </SectionTitle>
        {children}
      </ScrollView>
    </Screen>
  );
}
