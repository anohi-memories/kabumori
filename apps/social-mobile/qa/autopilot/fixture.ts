import type { Overview, Post, Provider, ProviderOverview, Settings, PostsResult } from '../../src/features/autopilot/contract.ts';
import { isValidRange } from '../../src/features/autopilot/wire.ts';
import type { StartInput, AutopilotPort, MutationResult } from '../../src/features/autopilot/port.ts';

export const QA_TERMS = Object.freeze({
  version:'m4b-qa-sample-v1',
  text:'確認用の見本データ。自動投稿では投稿前の確認はありません。設定したSNSの投稿は一時停止またはオフで止められます。',
});

export type Scenario = 'normal' | 'paused' | 'reconnect' | 'unknown' | 'enable-fails' | 'read-fails';
export const scenarios: readonly Scenario[] = ['normal', 'paused', 'reconnect', 'unknown', 'enable-fails', 'read-fails'];
export const windows = [
  { start: '09:00', end: '21:00', slots: [['09:00'], ['09:00', '21:00'], ['09:00', '15:00', '21:00'], ['09:00', '13:00', '17:00', '21:00'], ['09:00', '12:00', '15:00', '18:00', '21:00']] },
  { start: '10:00', end: '18:00', slots: [['10:00'], ['10:00', '18:00'], ['10:00', '14:00', '18:00'], ['10:00', '12:40', '15:20', '18:00'], ['10:00', '12:00', '14:00', '16:00', '18:00']] },
  { start: '08:00', end: '20:00', slots: [['08:00'], ['08:00', '20:00'], ['08:00', '14:00', '20:00'], ['08:00', '12:00', '16:00', '20:00'], ['08:00', '11:00', '14:00', '17:00', '20:00']] },
] as const;

export const initialSettings: Settings = {
  theme: '暮らしの小さな発見、季節の話題',
  tone: '親しみやすく、やさしい口調',
  perDay: 3, start: '09:00', end: '21:00',
};

// Fixed samples of the server slot_times_v2 output, not a second scheduler.
export function sampleSlotTimes(settings: Settings): string[] {
  const window = windows.find(({ start, end }) => start === settings.start && end === settings.end);
  return window && Number.isInteger(settings.perDay) && settings.perDay >= 1 && settings.perDay <= 5
    ? [...window.slots[settings.perDay - 1]] : [];
}

const date = '2026-12-23';
const time = (hourMinute: string) => `${date}T${hourMinute}:00+09:00`;
export const samplePosts: Post[] = [
  { ref: '00000000000000000000000000000001', provider: 'x', at: time('15:00'), state: 'scheduled', reason: null, body: '午後のお茶の時間。小さな休憩も大切に。' },
  { ref: '00000000000000000000000000000002', provider: 'threads', at: time('14:00'), state: 'sending', reason: null, body: '冬の朝、窓辺のひかりがきれいでした。' },
  { ref: '00000000000000000000000000000003', provider: 'x', at: time('09:00'), state: 'posted', reason: null, body: 'おはようございます。今日も自分のペースで。' },
  { ref: '00000000000000000000000000000004', provider: 'threads', at: time('11:00'), state: 'failed', reason: 'REAUTH_REQUIRED', body: '今日はあたたかい飲み物を。' },
  { ref: '00000000000000000000000000000005', provider: 'x', at: time('12:00'), state: 'checking', reason: 'LEASE_EXPIRED', body: '冬の小さな楽しみを見つけよう。' },
  { ref: '00000000000000000000000000000006', provider: 'x', at: time('13:00'), state: 'skipped', reason: 'PLAN_X_DAILY_LIMIT', body: null },
  { ref: '00000000000000000000000000000007', provider: 'threads', at: time('08:00'), state: 'cancelled', reason: null, body: null },
];

type StopScope = 'all' | Provider;
type SimulatedProvider = { handle: string | null; settings: Settings | null; version: number; consent: boolean; enabled: boolean; paused: boolean; connected: boolean };

export class AutopilotFixture implements AutopilotPort {
  private stoppedAll: boolean;
  private readonly accounts: Record<Provider, SimulatedProvider>;
  private readonly quota: Overview['xToday'];
  private shouldFailEnable: boolean;
  private shouldFailRead = false;
  private readonly scenario: Scenario;
  constructor(scenario: Scenario = 'normal') {
    this.scenario = scenario;
    this.stoppedAll = scenario === 'paused';
    this.quota = scenario === 'unknown' ? null : { used: 2, limit: 5 };
    this.shouldFailEnable = scenario === 'enable-fails';
    this.accounts = {
      x: {
        handle: scenario === 'unknown' ? null : '@sample_village',
        settings: scenario === 'unknown' ? null : { ...initialSettings },
        version: 2, consent: scenario !== 'enable-fails' && scenario !== 'read-fails', enabled: scenario !== 'enable-fails' && scenario !== 'read-fails',
        paused: false, connected: scenario !== 'reconnect',
      },
      threads: {
        handle: '@sample_coffee', settings: null, version: 0, consent: false, enabled: false,
        paused: false, connected: scenario !== 'reconnect',
      },
    };
  }

  snapshot(): Overview {
    return { checkedAt: time('14:05'), stopAll: this.stoppedAll, providers: (['x', 'threads'] as const).map((provider) => this.provider(provider)), xToday: this.quota ? { ...this.quota } : null, terms:{...QA_TERMS} };
  }

  private provider(provider: Provider): ProviderOverview {
    const row = this.accounts[provider];
    let state: ProviderOverview['state'];
    if (this.scenario === 'unknown' && provider === 'x') state = 'unavailable';
    else if (!row.connected) state = 'needs_connection';
    else if (!row.settings) state = 'not_set_up';
    else if (!row.enabled) state = 'off';
    else if (!row.consent) state = 'needs_consent';
    else if (this.stoppedAll || row.paused) state = 'paused';
    else state = 'running';
    return {
      provider, accountHandle: row.handle, state, stopped:row.paused,
      settings: row.settings ? { ...row.settings } : null,
      settingsVersion: row.version, slotTimes: row.settings ? sampleSlotTimes(row.settings) : [],
    };
  }

  async saveSettingsWithConsent(input: StartInput): Promise<MutationResult> {
    const row = this.accounts[input.provider];
    if (input.termsVersion !== QA_TERMS.version) return {kind:'refused',code:'TERMS_CHANGED'};
    if (!row.connected || this.stoppedAll || row.paused || row.version !== input.expectedSettingsVersion ||
        !input.settings.theme.trim() || !input.settings.tone.trim() || !sampleSlotTimes(input.settings).length) return {kind:'refused',code:'SETTINGS_VERSION_MISMATCH'};
    row.settings = { ...input.settings };
    row.version += 1;
    row.consent = true;
    return {kind:'applied'};
  }

  async enable(provider: Provider): Promise<MutationResult> {
    const row = this.accounts[provider];
    if (this.shouldFailEnable || !row.consent || !row.connected || this.stoppedAll || row.paused) {
      this.shouldFailEnable = false;
      return {kind:'refused',code:'STOPPED'};
    }
    row.enabled = true;
    this.shouldFailRead = this.scenario === 'read-fails';
    return {kind:'applied'};
  }

  async readOverview(): Promise<Overview> {
    if (this.shouldFailRead) {
      this.shouldFailRead = false;
      throw new Error('simulated lost read');
    }
    return this.snapshot();
  }

  async readPosts(from: string, to: string):Promise<PostsResult> {
    if(this.scenario==='unknown'||!isValidRange(from,to)) throw new Error('simulated read failure');
    return {posts:samplePosts.filter(r=>Date.parse(r.at)>=Date.parse(from)&&Date.parse(r.at)<Date.parse(to))
      .sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)).map(r=>({...r})),truncated:false};
  }

  async setStopped(scope: StopScope, stopped: boolean): Promise<MutationResult> {
    if (scope === 'all') this.stoppedAll = stopped;
    else this.accounts[scope].paused = stopped;
    return {kind:'applied'};
  }

  async disable(provider: Provider): Promise<MutationResult> {
    this.accounts[provider].enabled = false;
    this.accounts[provider].consent = false;
    return {kind:'applied'};
  }
}
