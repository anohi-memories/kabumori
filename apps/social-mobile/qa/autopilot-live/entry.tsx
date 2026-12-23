import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { AutopilotPanel } from '../../src/features/autopilot/panel.tsx';
import { AutopilotHome, AutopilotSettings } from '../../src/features/autopilot/screens.tsx';
import { useAutopilotSession } from '../../src/features/autopilot/session.ts';
import type { Settings } from '../../src/features/autopilot/wire.ts';
import { createAutopilotFetchTransport, createAutopilotPort } from '../../src/features/autopilot/port.ts';
import { colors, radius, spacing } from '../../src/constants/theme';

const local = 'http://127.0.0.1:18781';
const placeholder = 'https://postona-rig.invalid/functions/v1/postona-autopilot-api';
type Bootstrap = { brand: string; token: string; slot: string; autorun?: boolean };
function useRigPort(fixture: Bootstrap) {
  // The real client still enforces HTTPS. The test target replaces fetch at
  // its explicit injection boundary and accepts exactly one placeholder URL.
  return useMemo(() => createAutopilotPort({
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
}
function Panel({ fixture }: { fixture: Bootstrap }) {
  const [control, setControl] = useState('試験操作を選択');
  const [busy, setBusy] = useState(false);
  const draft = useMemo(() => ({ theme: '試験用の散歩', tone: 'やわらかい', perDay: 1, start: fixture.slot, end: fixture.slot }), [fixture.slot]);
  const port = useRigPort(fixture);  async function command(action: string) {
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
    <View style={styles.header}><Text style={styles.title}>POSTONA　試験用</Text><Text style={styles.note}>偽の延長・接続／Mac内DB</Text></View>
    <View style={styles.controls}>
      {([['refresh-success','延長成功'],['refresh-invalid','延長無効'],['stop','サーバー停止']] as const).map(([action,label]) =>
        <Pressable key={action} accessibilityRole="button" disabled={busy} accessibilityLabel={'試験 '+label} style={styles.button} onPress={() => void command(action)}><Text style={styles.buttonText}>{label}</Text></Pressable>)}
    </View>
    <Text style={styles.note} accessibilityLiveRegion="polite">{control}</Text>
    <AutopilotPanel port={port} initialDraft={draft}
      onConnection={provider => provider === 'threads' ? Alert.alert('試験用接続', '合成のThreads再接続を行いますか？', [
        { text: '戻る', style: 'cancel' }, { text: '試験 再接続', onPress: () => void command('reconnect') },
      ]) : Alert.alert('試験用接続', '実際のSNSにはつなぎません。')} />
  </SafeAreaView>;
}
// Test-only scripted scenario through the same session hook and screen components.
// The runner never injects touches or product state; every state comes from the real API.
const hold = () => new Promise<void>(resolve => setTimeout(resolve, 12_000));
const windows = [{ start: '09:00', end: '21:00' }, { start: '10:00', end: '18:00' }, { start: '08:00', end: '20:00' }];
function ScenarioPanel({ fixture }: { fixture: Bootstrap }) {
  const initial = useMemo<Settings>(() => ({ theme: '試験用の散歩', tone: 'やわらかい', perDay: 2, start: '09:00', end: '21:00' }), []);
  const port = useRigPort(fixture);
  const s = useAutopilotSession(port, { initialDraft: initial, initialPage: 'home' });
  const [step, setStep] = useState(0);
  const [label, setLabel] = useState('試験準備中');
  const [error, setError] = useState(false);
  const executing = useRef(false);
  const saved = useRef<{ version: number; settings: string } | null>(null);
  const row = s.overview?.providers.find(v => v.provider === 'threads');
  const x = s.overview?.providers.find(v => v.provider === 'x');
  const settingsEqual = () => saved.current !== null && JSON.stringify(row?.settings) === saved.current.settings;
  const request = async (action: string, phase?: string) => {
    const result = await fetch(local + '/qa/control', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + fixture.token }, body: JSON.stringify({ action, phase }) });
    if (!result.ok) throw new Error('RIG_CONTROL_FAILED');
    return await result.json();
  };
  const checkpoint = async (phase: string) => {
    setLabel(phase);
    await request('checkpoint', phase);
    await hold();
  };
  useEffect(() => {
    if (step >= 14 || error) return;
    const timeout = setTimeout(() => { setError(true); setLabel('試験失敗: ' + step); }, 45_000);
    return () => clearTimeout(timeout);
  }, [step, error]);
  useEffect(() => {
    if (!row || !x || s.busy || executing.current || error || step >= 14) return;
    const advance = (run: () => Promise<void> | void) => {
      executing.current = true;
      void Promise.resolve().then(run).then(() => {
        executing.current = false;
        setStep(value => value + 1);
      }).catch(() => { executing.current = false; setError(true); setLabel('試験失敗: ' + step); });
    };
    const check = (value: unknown) => { if (!value) throw new Error('RIG_OBSERVATION_MISMATCH'); };
    switch (step) {
      case 0: advance(async () => {
        check(s.page === 'home' && row.reconnectSoon && !x.reconnectSoon && row.state === 'not_set_up');
        await checkpoint('01-home-warning'); s.chooseProvider('threads'); s.navigate('settings');
      }); break;
      case 1: if (s.provider === 'threads' && s.page === 'settings') advance(async () => {
        check(row.reconnectSoon); await checkpoint('02-settings-warning'); s.consent();
      }); break;
      case 2: if (s.agreed) advance(() => s.start()); break;
      case 3: advance(() => {
        check(row.state === 'running' && row.reconnectSoon && row.settings !== null);
        saved.current = { version: row.settingsVersion, settings: JSON.stringify(row.settings) };
        s.navigate('home');
      }); break;
      case 4: if (s.page === 'home') advance(async () => {
        await checkpoint('03-running-before-refresh');
        const result = await request('refresh-success'); check(result.detail.processed === 1 && result.detail.errors === 0);
        await s.refresh();
      }); break;
      case 5: advance(async () => {
        check(row.state === 'running' && !row.reconnectSoon && row.settingsVersion === saved.current?.version && settingsEqual());
        await checkpoint('04-success-home'); s.navigate('settings');
      }); break;
      case 6: if (s.page === 'settings') advance(async () => {
        check(!row.reconnectSoon); await checkpoint('05-success-settings');
        const result = await request('refresh-invalid'); check(result.detail.processed === 1 && result.detail.errors === 1);
        await s.refresh();
      }); break;
      case 7: advance(async () => {
        check(row.state === 'running' && row.reconnectSoon && row.settingsVersion === saved.current?.version && settingsEqual());
        await checkpoint('06-invalid-settings'); s.navigate('home');
      }); break;
      case 8: if (s.page === 'home') advance(async () => {
        await checkpoint('07-invalid-home');
        await request('reconnect'); await s.refresh();
      }); break;
      case 9: advance(async () => {
        check(row.state === 'needs_consent' && !row.reconnectSoon && row.settingsVersion === saved.current?.version && settingsEqual());
        await checkpoint('08-reconnected-home'); s.navigate('settings');
      }); break;
      case 10: if (s.page === 'settings') advance(async () => {
        check(!s.agreed && JSON.stringify(s.draft) === saved.current?.settings);
        await checkpoint('09-reconnected-settings'); s.consent();
      }); break;
      case 11: if (s.agreed) advance(() => s.start()); break;
      case 12: advance(() => {
        check(row.state === 'running' && !row.reconnectSoon && settingsEqual()); s.navigate('home');
      }); break;
      case 13: if (s.page === 'home') advance(async () => {
        await checkpoint('10-reconsent-running'); setLabel('M6 画面試験 PASS'); await request('stop');
      }); break;
    }
  }, [step, row, x, error, s.busy, s.page, s.provider, s.agreed, s.draft]);
  const openSettings = (provider: 'x' | 'threads') => { s.chooseProvider(provider); s.navigate('settings'); };
  const connection = () => Alert.alert('試験用接続', '実際のSNSにはつなぎません。');
  return <SafeAreaView style={styles.safe}>
    <View style={styles.header}><Text style={styles.title}>POSTONA 試験用</Text><Text style={styles.note}>合成延長・接続／Mac内DB</Text></View>
    <Text style={styles.note} accessibilityLiveRegion="polite">{label}</Text>
    <View style={{flex:1}}>{s.page === 'settings' ? <AutopilotSettings overview={s.overview} provider={s.provider} draft={s.draft}
      slotTimes={s.slotTimes} windowOptions={windows} agreed={s.agreed} busy={s.busy} feedback={s.feedback}
      onProvider={s.chooseProvider} onDraft={s.updateDraft} onConsent={s.consent} onStart={() => void s.start()}
      onRefresh={() => void s.refresh()} onStop={() => s.navigate('stop')} onConnection={connection} />
      : <AutopilotHome overview={s.overview} onSettings={openSettings} onConnection={connection}
        onHistory={() => s.navigate('history')} onStop={() => s.navigate('stop')} onRefresh={() => void s.refresh()} />}</View>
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
  return <SafeAreaProvider>{fixture ? (fixture.autorun ? <ScenarioPanel fixture={fixture}/> : <Panel fixture={fixture}/>) : <SafeAreaView style={styles.safe}><Text style={styles.title}>POSTONA 試験用</Text><Text>{failed ? '試験サーバーに接続できません' : '試験用の設定を読み込み中'}</Text></SafeAreaView>}</SafeAreaProvider>;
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
