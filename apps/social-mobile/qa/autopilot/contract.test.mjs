import test from 'node:test';
import assert from 'node:assert/strict';
import {
  providerLabel, postLabel, reasonLabel, postDetail, quotaText, japanTime,
  supportedReasonCodes, CHECKING, UNKNOWN,
} from '../../src/features/autopilot/contract.ts';
import { startAutopilot } from '../../src/features/autopilot/start-flow.ts';
import { AutopilotFixture, initialSettings, sampleSlotTimes, windows, samplePosts, QA_TERMS } from './fixture.ts';
import { qaRoute } from './route.ts';

test('all provider states and unknown values are displayed independently of settings', () => {
  const expected = {
    needs_connection: '要再接続', not_set_up: '未設定', needs_consent: '同意が必要', off: 'オフ',
    paused: '停止中', running: '運転中', unavailable: '利用できません',
  };
  for (const [state, label] of Object.entries(expected)) assert.equal(providerLabel(state).label, label);
  for (const state of ['__proto__', 'constructor', 'new_state', null, undefined, {}]) assert.equal(providerLabel(state).label, UNKNOWN);
});

test('all post states have distinct labels; checking does not become failed or posted', () => {
  const expected = { scheduled: '予定', sending: '送信中', posted: '投稿済み', failed: '失敗', checking: '確認中', cancelled: '取消済み', skipped: '生成されなかった' };
  for (const [state, label] of Object.entries(expected)) assert.equal(postLabel(state).label, label);
  assert.equal(postLabel('new_state').label, UNKNOWN);
  for (const code of supportedReasonCodes) {
    const detail = postDetail('checking', code);
    assert.ok(detail.includes(CHECKING));
    assert.ok(!/失敗|投稿済み/.test(detail));
  }
});

test('all reason codes use approved Japanese copies; unknown and null never leak', () => {
  const groups = [
    [['NO_ELIGIBLE_PROVIDER'],'投稿できるSNSがありませんでした'],
    [['SERVICE_STATE_UNKNOWN'],'利用状況を確認できませんでした'],
    [['PROVIDER_UNKNOWN'],'投稿結果を確認中です'],
    [['X_REJECTED_400','X_REJECTED_401','X_REJECTED_403','X_REJECTED_429'],'SNSに投稿を受け付けてもらえませんでした'],
    [['PLAN_X_DAILY_LIMIT', 'POSTONA_RESV_X_DAILY_LIMIT'], '今日のX投稿上限に達しました'],
    [['PLAN_GENERATION_DAILY_LIMIT'], '今日のAI生成上限に達しました'],
    [['PLAN_X_NOT_ALLOWED', 'PLAN_THREADS_NOT_ALLOWED'], '現在のプランでは利用できません'],
    [['PLAN_NOT_FOUND'], '現在のプランを確認できません'],
    [['CONSENT_MISSING', 'CONSENT_REVOKED', 'CONSENT_GENERATION_MISMATCH', 'SETTINGS_VERSION_MISMATCH', 'CONSENT_CHANGED'], '自動運用の内容を確認して、もう一度同意してください'],
    [['STOPPED', 'STOPPED_AFTER_START'], 'AI自動運用を停止しています'],
    [['ACCOUNT_NOT_CONNECTED', 'REAUTH_REQUIRED', 'CREDENTIAL_EXPIRED'], 'SNSの接続を確認してください'],
    [['CREDENTIAL_GENERATION_CHANGED', 'CREDENTIAL_CHANGED_DURING_SAVE'], '接続状態が変わりました。設定を確認してください'],
    [['PUBLISH_DISABLED'], 'Xの投稿許可がオフです'],
    [['QUOTA_BUSY', 'CREDENTIAL_BUSY', 'BUSY', 'RATE_LIMITED', 'POSTONA_RESV_SERVICE_BUSY'], 'ただいま確認が混み合っています。少しお待ちください'],
    [['CREDENTIAL_SOURCE_NOT_READY', 'CREDENTIAL_UNAVAILABLE', 'LEASE_TOO_SHORT'], '投稿の準備ができませんでした'],
    [['SERVICE_NOT_ACTIVE', 'ACCOUNT_NOT_ACTIVE'], '現在このサービス／アカウントは利用できません'],
    [['AI_SLOT_EXPIRED'], '予定の時間を過ぎたため送信できませんでした'],
    [['OUTSIDE_WINDOW'], '投稿予定の時間を確認してください'],
    [['LEASE_EXPIRED', 'SEND_RESULT_UNKNOWN'], CHECKING],
    [['ALREADY_STARTED', 'START_NOT_ACTIVE', 'CREDENTIAL_ALREADY_ISSUED', 'RESERVATION_NOT_PLANNED', 'CONFLICT', 'RUN_NOT_FOUND', 'SLOT_ALREADY_SAVED', 'RETRY_ALREADY_USED'], '状況を再確認しています'],
    [['NOT_OWNER'], '情報を確認できません'],
    [['INVALID_ARGUMENT', 'INVALID_SETTINGS', 'INVALID_SLOT'], '設定を確認してください'],
    [['CREDENTIAL_REFRESH_REQUIRED', 'POSTONA_RESV_X_REFRESH_REQUIRED'], '接続を確認中です'],
    [['GENERATION_FAILED','GENERATION_TIMEOUT','GENERATION_SAVE_FAILED'],'AIの文章を用意できませんでした。この回は投稿しません'],
    [['THREADS_PREPUBLISH_FAILED','LANE_BUDGET_EXHAUSTED'],'投稿の準備ができませんでした'],
    [['SEND_REFUSED'],'SNSに投稿を受け付けてもらえませんでした'],
    [['TERMS_CHANGED'],'同意の内容が新しくなりました。もう一度確認してください'],
    [['GENERATION_RESULT_LOST'], 'AI生成の結果を確認できませんでした'],
  ];
  assert.deepEqual(groups.flatMap(([codes]) => codes).sort(), [...supportedReasonCodes].sort());
  for (const [codes, expected] of groups) for (const code of codes) assert.equal(reasonLabel(code), expected);
  for (const value of [null, undefined, '__proto__', 'raw-secret-or-id', 'RESULT_UNKNOWN', 'UNCERTAIN', 0]) assert.equal(reasonLabel(value), UNKNOWN);
  assert.equal(postDetail('failed', null), '投稿できませんでした');
  assert.equal(postDetail('skipped','CREDENTIAL_BUSY'),'接続の確認が間に合わず、この回は投稿しませんでした');
  assert.equal(reasonLabel('X_REJECTED_500'),'SNSに投稿を受け付けてもらえませんでした');
  assert.equal(postDetail('skipped', null), UNKNOWN);
  assert.equal(postDetail('posted', null), null);
  assert.equal(postDetail('fake', null), UNKNOWN);
});

test('quota and date uncertainty are distinct from zero and successful state', () => {
  assert.equal(quotaText(null), '確認できていません');
  assert.equal(quotaText({ used: 0, limit: 5 }), '0 / 5 件');
  assert.equal(japanTime('2026-12-23T00:00:00Z'), '09:00');
  assert.equal(japanTime('invalid'), '時刻未確認');
});

test('fixture slot samples match design and reject an unknown configuration', () => {
  for (const { start, end, slots } of windows) {
    for (let perDay = 1; perDay <= 5; perDay++) assert.deepEqual(sampleSlotTimes({ ...initialSettings, start, end, perDay }), [...slots[perDay - 1]]);
  }
  assert.deepEqual(sampleSlotTimes({ ...initialSettings, perDay: 0 }), []);
  assert.deepEqual(sampleSlotTimes({ ...initialSettings, start: '19:00' }), ['19:00','20:00','21:00']);
  assert.deepEqual(sampleSlotTimes({ ...initialSettings, start: '21:30' }), []);
});

test('start saves settings and consent, then enables, then reads server state; no optimistic state', async () => {
  const fixture = new AutopilotFixture();
  const calls = [];
  const port = {
    saveSettingsWithConsent: async (input) => { calls.push('save'); return fixture.saveSettingsWithConsent(input); },
    enable: async (provider) => { calls.push('enable'); return fixture.enable(provider); },
    readOverview: async () => { calls.push('read'); return fixture.readOverview(); },
  };
  const result = await startAutopilot(port, { provider: 'threads', expectedSettingsVersion: 0, settings: initialSettings, termsVersion:QA_TERMS.version });
  assert.deepEqual(calls, ['save', 'enable', 'read']);
  assert.equal(result.kind, 'read_back');
  assert.equal(result.overview.providers.find(({ provider }) => provider === 'threads').state, 'running');
});

test('ON failure after consent save invalidates prior snapshot and does not return running', async () => {
  const fixture = new AutopilotFixture('enable-fails');
  const result = await startAutopilot(fixture, { provider: 'x', expectedSettingsVersion: 2, settings: initialSettings, termsVersion:QA_TERMS.version });
  assert.equal(result.kind,'enable_failed');
  assert.equal(result.code,'STOPPED');
  assert.equal(result.overview.providers[0].state,'off');
  assert.equal((await fixture.readOverview()).providers[0].state, 'off');
  assert.equal((await fixture.readOverview()).providers[0].settingsVersion, 3);
});

test('failed save does not call enable; lost read does not announce success', async () => {
  const calls = [];
  const port = {
    saveSettingsWithConsent: async () => { calls.push('save'); return {kind:'refused',code:'INVALID_SETTINGS'}; },
    enable: async () => { calls.push('enable'); },
    readOverview: async () => { calls.push('read'); throw Error('fake'); },
  };
  assert.deepEqual(await startAutopilot(port, { provider: 'x', expectedSettingsVersion: 2, settings: initialSettings, termsVersion:QA_TERMS.version }), { kind: 'save_failed', overview: null, code:'INVALID_SETTINGS' });
  assert.deepEqual(calls, ['save','read']);
  const fixture = new AutopilotFixture('read-fails');
  assert.deepEqual(await startAutopilot(fixture, { provider: 'x', expectedSettingsVersion: 2, settings: initialSettings, termsVersion:QA_TERMS.version }), { kind: 'read_failed', overview: null });
  assert.equal((await fixture.readOverview()).providers[0].state, 'running');
});

test('global and provider pause retain consent; OFF requires new consent', async () => {
  const fixture = new AutopilotFixture();
  await fixture.setStopped('x',true);
  assert.equal(fixture.snapshot().providers[0].stopped,true);
  assert.equal(fixture.snapshot().providers[0].state,'paused');
  await fixture.setStopped('all',true);
  await fixture.setStopped('all',false);
  assert.equal(fixture.snapshot().providers[0].state,'paused');
  await fixture.setStopped('x',false);
  assert.equal(fixture.snapshot().providers[0].state,'running');
  await fixture.disable('x');
  assert.equal((await fixture.enable('x')).kind,'refused');
  assert.equal(fixture.snapshot().providers[0].state, 'off');
});

test('QA fixtures cover all post states, null, paused and reconnect', () => {
  assert.deepEqual(new Set(samplePosts.map(({ state }) => state)), new Set(['scheduled', 'sending', 'posted', 'failed', 'checking', 'cancelled', 'skipped']));
  assert.equal(new AutopilotFixture('unknown').snapshot().xToday, null);
  assert.equal(new AutopilotFixture('paused').snapshot().providers[0].state, 'paused');
  assert.equal(new AutopilotFixture('reconnect').snapshot().providers[0].state, 'needs_connection');
});

test('only explicit local QA paths choose page and fixture', () => {
  assert.deepEqual(qaRoute('exp://127.0.0.1:8087/--/history?scenario=paused'), { page: 'history', scenario: 'paused', tail: false });
  assert.deepEqual(qaRoute('exp://localhost:8087/--/settings?scenario=unknown'), { page: 'settings', scenario: 'unknown', tail: false });
  assert.deepEqual(qaRoute('exp://localhost:8087/--/settings?view=end'), { page: 'settings', scenario: 'normal', tail: true });
  assert.equal(qaRoute('https://example.org/--/home'), null);
  assert.equal(qaRoute('exp://127.0.0.1:8087/--/unknown'), null);
  assert.equal(qaRoute('exp://prod.example.org/--/home'), null);
});
