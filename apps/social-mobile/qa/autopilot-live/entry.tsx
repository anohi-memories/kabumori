import { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { AutopilotPanel } from '../../src/features/autopilot/panel.tsx';
import { createAutopilotFetchTransport, createAutopilotPort } from '../../src/features/autopilot/port.ts';
import { colors, radius, spacing } from '../../src/constants/theme';

const local = 'http://127.0.0.1:18781';
const placeholder = 'https://postona-rig.invalid/functions/v1/postona-autopilot-api';
type Bootstrap = { brand: string; token: string; slot: string };
function Panel({ fixture }: { fixture: Bootstrap }) {
  const [control, setControl] = useState('試験操作を選択');
  const [busy, setBusy] = useState(false);
  // The real client still enforces HTTPS. The test target replaces fetch at
  // its explicit injection boundary and accepts exactly one placeholder URL.
  const port = useMemo(() => createAutopilotPort({
    brand: fixture.brand,
    getAccessToken: () => Promise.resolve(fixture.token),
    transport: createAutopilotFetchTransport({
      supabaseUrl: 'https://postona-rig.invalid',
      anonKey: 'sb_publishable_synthetic_rig',
      fetch: (input, init) => {
        if (String(input) !== placeholder) throw new Error('RIG_URL_REFUSED');
        return fetch(local + '/api', init);
      },
    }),
  }), [fixture]);
  async function command(action: string) {
    try {
      setBusy(true);
      setControl('試験操作中');
      const r = await fetch(local + '/qa/control', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + fixture.token }, body: JSON.stringify({ action }) });
      if (!r.ok) throw new Error('CONTROL_FAILED');
      const answer = await r.json();
      const detail = answer.detail;
      setControl(action === 'stop' ? '試験サーバー停止' : action === 'lose-next-save' ? '次回の保存応答を喪失' : detail ? `試験結果 ${JSON.stringify(detail)}` : '試験操作完了');
    } catch {
      setControl('試験サーバーに接続できません');
    } finally { setBusy(false); }
  }
  return <SafeAreaView style={styles.safe}>
    <View style={styles.header}><Text style={styles.title}>POSTONA　試験用</Text><Text style={styles.note}>偽AI・偽SNS／Mac内DB</Text></View>
    <View style={styles.controls}>
      {([['generate','生成'],['send','送信'],['lose-next-save','次の保存応答喪失'],['stop','サーバー停止']] as const).map(([action,label]) =>
        <Pressable key={action} accessibilityRole="button" disabled={busy} accessibilityLabel={'試験 '+label} style={styles.button} onPress={() => void command(action)}><Text style={styles.buttonText}>{label}</Text></Pressable>)}
    </View>
    <Text style={styles.note} accessibilityLiveRegion="polite">{control}</Text>
    <AutopilotPanel port={port} initialDraft={{ theme: '試験用の散歩', tone: 'やわらかい', perDay: 1, start: fixture.slot, end: fixture.slot }}
      onConnection={() => Alert.alert('試験用接続', '実際のSNSにはつなぎません。')} />
  </SafeAreaView>;
}
export function AutopilotLiveQa() {
  const [fixture,setFixture] = useState<Bootstrap | null>(null);
  const [failed,setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch(local + '/qa/bootstrap').then(r => {
      if (!r.ok) throw new Error('RIG_NOT_READY');
      return r.json();
    }).then(value => {
      if (alive) setFixture(value);
    }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, []);
  return <SafeAreaProvider>{fixture ? <Panel fixture={fixture}/> : <SafeAreaView style={styles.safe}><Text style={styles.title}>POSTONA 試験用</Text><Text>{failed ? '試験サーバーに接続できません' : '試験用の設定を読み込み中'}</Text></SafeAreaView>}</SafeAreaProvider>;
}
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  header: { paddingHorizontal: spacing.md, paddingVertical: 4, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontWeight: '800', color: colors.ink, fontSize: 16 },
  note: { fontSize: 11, color: colors.ink, paddingHorizontal: spacing.sm, textAlign: 'center' },
  controls: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: 4, paddingHorizontal: 4 },
  button: { backgroundColor: colors.ink, paddingVertical: 7, paddingHorizontal: 8, borderRadius: radius.sm },
  buttonText: { color: '#fff', fontSize: 11, fontWeight: '700' },
});
