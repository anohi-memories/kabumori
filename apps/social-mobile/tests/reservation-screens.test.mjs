// G1 TASK 30 / 31: the X / Threads reservations screen (src/app/reservations/index.tsx) on G3's stores. The REAL view rules
// (reservation-view.ts), G3's REAL gates, disabled stores and code -> action table, and the REAL screen (transpiled, stubbed
// React / RN / router), driven by scripted stand-ins of the stores and by G3's REAL stores over a scripted fetch. Their
// "saved" proves the screen and the wiring only -- not that a real server adopted anything. Nothing leaves the process.
import test from 'node:test';
import { Buffer } from 'node:buffer';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
import * as view from '../src/features/reservations/reservation-view.ts';
import { buildReservationPorts } from '../src/features/reservations/live-reservation-ports.ts';
import { reservationErrorAction } from '../src/features/schedule/reservation-error-actions.ts';
import { POSTONA_RESERVATION_PERSISTENCE_ENABLED } from '../src/features/schedule/reservation-store.ts';
import { POSTONA_THREADS_RESERVATION_PERSISTENCE_ENABLED } from '../src/features/schedule/remote-threads-reservation-store.ts';
import * as enrollment from '../src/domain/service-enrollment.ts';
import * as reconnectSignal from '../src/features/reservations/x-reconnect-signal.ts';
import * as xWriteView from '../src/features/reservations/x-write-view.ts';
import * as xRowGeneration from '../src/features/reservations/x-row-generation.ts';
import * as timeEdit from '../src/features/schedule/time-edit.ts';

const NETWORK = ['fetch', 'XMLHttpRequest', 'WebSocket'];
const savedGlobals = new Map();
let trapped = 0;
test.before(() => {
  for (const name of NETWORK) {
    savedGlobals.set(name, globalThis[name]);
    globalThis[name] = function forbidden() { trapped += 1; throw new Error(`network entry point ${name} must not be used`); };
  }
});
test.beforeEach(() => { reconnectSignal.clearAllXReconnectRequired(); reconnectSignal.clearXServiceRestarted('person-1'); reconnectSignal.forgetXReconnectedAfterRestart('person-1'); });
test.after(() => {
  for (const name of NETWORK) {
    if (savedGlobals.get(name) === undefined) delete globalThis[name];
    else globalThis[name] = savedGlobals.get(name);
  }
  assert.equal(trapped, 0);
});

const NOW = new Date('2026-10-31T00:00:00Z');
const row = (id, over = {}) => ({ reservationId: id, draftId: `d-${id}`, scheduledAt: '2026-11-02T00:30:00Z', status: 'planned', revision: 1, consentState: 'confirmed', body: `本文${id}`, ...over });
const receipt = (state, over = {}) => ({ reservationId: 'th-1', state, providerPostId: null, outcomeCode: null, afterFreeze: false, simulated: true, ...over });

// ---------------------------------------------------------------------------------------------------------------
// The rules (pure).

test('「予約済み」 only for planned + confirmed (X) and a pending receipt (Threads); uncertain is "check", never editable', () => {
  const statuses = ['planned', 'claimed', 'published', 'failed', 'uncertain', 'cancelled', 'expired'];
  const consents = ['confirmed', 'needs_reconfirm', 'ai_owner_opt_in'];
  for (const status of statuses) {
    for (const consentState of consents) {
      const v = view.xRowView(row('r', { status, consentState }));
      assert.equal(v.label === '予約済み', status === 'planned' && consentState === 'confirmed', `${status}/${consentState}`);
      if (status !== 'planned') assert.deepEqual([v.canReschedule, v.needsReconfirm, v.canCancel], [false, false, false], `${status}: no edit`);
    }
  }
  assert.equal(view.xRowView(row('r', { status: 'uncertain' })).label, 'Xで確認してください');
  assert.match(view.xRowView(row('r', { status: 'uncertain' })).detail, /自動で送り直すことはありません/u);
  const reconfirm = view.xRowView(row('r', { consentState: 'needs_reconfirm' }));
  assert.deepEqual([reconfirm.label, reconfirm.needsReconfirm, reconfirm.canReschedule, reconfirm.canCancel], ['再確認が必要', true, true, true]);
  for (const state of ['sent', 'failed', 'cancelled', 'pending', 'uncertain', null]) {
    const r = view.threadsReceiptView(state);
    assert.equal(r.label === '予約済み', state === 'pending', String(state));
    assert.equal(r.canCancel, state === 'pending', String(state));
  }
  assert.equal(view.threadsReceiptView('uncertain').label, 'Threadsで確認してください');
  assert.match(view.threadsReceiptView('uncertain').detail, /作り直すことはありません/u);
  assert.match(view.threadsReceiptView(null).detail, /作り直すことはありません/u);
});

test('every store action maps to one safe screen behaviour', () => {
  const expected = {
    sign_in: ['settings', true, false], start_service: ['settings', true, false], reconnect_x: ['accounts', true, false],
    reconnect_threads: ['accounts', true, false], not_available: [null, true, false], reload: [null, false, true],
    final: [null, false, true], not_found: [null, false, true], fix_input: [null, false, false], retry_later: [null, false, false], check: [null, false, true],
  };
  for (const [action, [button, blocks, reread]] of Object.entries(expected)) {
    const v = view.actionView(action, 'x');
    assert.deepEqual([v.button, v.blocks, v.reread], [button, blocks, reread], action);
    assert.doesNotMatch(v.message, /予約しました|保存しました|投稿しました/u, `${action}: never success`);
  }
  assert.match(view.actionView('not_available', 'threads').message, /Threadsの予約は、いまは使えません/u);
  assert.match(view.actionView('check', 'x').message, /自動で送り直すことはありません/u);
  assert.match(view.actionView('retry_later', 'x').message, /何も変更されていません/u);
  for (const text of Object.values(view.GATE_OFF_TEXT)) assert.match(text, /「予約済み」と表示されることはありません/u);
});

test('time input: Japan time "YYYY-MM-DD HH:mm", a real date, in the future; formatJst is its inverse', () => {
  assert.deepEqual(view.parseJstInput('2026-11-01 09:30', NOW), { ok: true, iso: '2026-11-01T09:30:00+09:00' });
  assert.equal(view.formatJst('2026-11-01T00:30:00Z'), '2026-11-01 09:30');
  assert.equal(view.formatJst('not a date'), '');
  for (const text of ['2026-11-01T09:30', '2026/11/01 09:30', '', '2026-11-1 9:30']) assert.equal(view.parseJstInput(text, NOW).ok, false, text);
  assert.match(view.parseJstInput('2026-02-30 09:00', NOW).message, /ありません/u);
  assert.match(view.parseJstInput('2026-11-01 24:00', NOW).message, /ありません/u);
  assert.match(view.parseJstInput('2026-10-31 08:59', NOW).message, /これから/u);
  assert.equal(view.parseJstInput('2026-10-31 09:01', NOW).ok, true);
});

test('only an account of the person\'s own personal workspace, connected, on the chosen platform', () => {
  const acc = (over = {}) => ({ brandId: 'u_me', connectionStatus: 'connected', platform: 'x', ...over });
  assert.equal(view.accountRefusal(acc(), 'x', 'u_me'), null);
  assert.match(view.accountRefusal(null, 'x', 'u_me'), /まだ接続されていません/u);
  assert.match(view.accountRefusal(acc({ platform: 'threads' }), 'x', 'u_me'), /Xアカウントを選んで/u);
  assert.match(view.accountRefusal(acc({ brandId: 'shared' }), 'x', 'u_me'), /個人ワークスペース/u);
  assert.match(view.accountRefusal(acc({ brandId: undefined }), 'x', 'u_me'), /個人ワークスペース/u);
  assert.match(view.accountRefusal(acc(), 'x', null), /個人ワークスペース/u, 'W0 not ready: refused');
  assert.match(view.accountRefusal(acc({ connectionStatus: 'needs_attention' }), 'x', 'u_me'), /接続し直して/u);
});

const OFF = { x: POSTONA_RESERVATION_PERSISTENCE_ENABLED, threads: POSTONA_THREADS_RESERVATION_PERSISTENCE_ENABLED };
const untouchedClient = () => {
  const client = { reads: 0, auth: { getSession: async () => { client.reads += 1; return { data: { session: { access_token: 'never' } }, error: null }; } } };
  return client;
};

test('both gates of this build are OFF: G3\'s disabled stores, whatever client is handed over; every call NOT_AVAILABLE, no token read, no fetch', async () => {
  assert.equal(POSTONA_RESERVATION_PERSISTENCE_ENABLED, false);
  assert.equal(POSTONA_THREADS_RESERVATION_PERSISTENCE_ENABLED, false);
  const client = untouchedClient();
  let fetched = 0;
  const d = buildReservationPorts(OFF, { supabaseUrl: 'https://proj.example.test', session: client, publishableKey: 'sb_publishable_testkey01', fetch: async () => { fetched += 1; throw new Error('no'); } });
  assert.equal(d.x.enabled, false); assert.equal(d.threads.enabled, false);
  for (const call of [d.x.list('a'), d.x.get('r'), d.x.reschedule('r', 1, 't'), d.x.reconfirm('r', 1, 's'), d.x.cancel('r', 1), d.threads.cancel('r', 'a', 'c'), d.threads.receipt('a', 'c')]) {
    assert.deepEqual(await call, { ok: false, code: 'NOT_AVAILABLE' });
  }
  assert.deepEqual(await d.threads.create({ socialAccountId: 'a', clientRequestId: 'c', text: 't', contentSha256: 's', scheduledAt: 'x' }), { kind: 'not_available' });
  assert.equal(d.actionOf, reservationErrorAction);
  assert.equal(d.actionOf('NOT_AVAILABLE'), 'not_available');
  assert.equal(d.actionOf('SOMETHING'), 'check');
  assert.equal(client.reads, 0); assert.equal(fetched, 0);
  // a gate ON without a client is disabled too
  const noClient = buildReservationPorts({ x: true, threads: true }, null);
  assert.equal(noClient.x.enabled, false); assert.equal(noClient.threads.enabled, false);
});

// ---------------------------------------------------------------------------------------------------------------
// The real screen over scripted stores.

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = (user, session, n = 1) => `${b64({ alg: 'ES256' })}.${b64({ sub: user, session_id: session, n })}.sig${n}`;
const S1 = '11111111-1111-4111-8111-111111111111';
const S2 = '22222222-2222-4222-8222-222222222222';

const walk = (node, visit) => {
  if (Array.isArray(node)) return node.forEach((child) => walk(child, visit));
  if (node === null || typeof node !== 'object') return;
  visit(node);
  walk(node.props?.children, visit);
};
const flat = (children) => [children].flat(Infinity).filter((c) => typeof c === 'string' || typeof c === 'number').join('');
const texts = (tree) => { const out = []; walk(tree, (n) => { if (['Text', 'Pill'].includes(n.type)) out.push(flat(n.props.children)); }); return out; };
const has = (tree, fragment) => texts(tree).some((t) => t.includes(fragment));
const buttons = (tree, label) => { const out = []; walk(tree, (n) => { if (n.type === 'ActionButton' && n.props.label === label) out.push(n.props); }); return out; };
const button = (tree, label, index = 0) => buttons(tree, label)[index];
const chip = (tree, label) => { let found; walk(tree, (n) => { if (n.type === 'Chip' && n.props.label === label) found = n.props; }); return found; };
const field = (tree, label) => { let found; walk(tree, (n) => { if (n.type === 'TextInput' && n.props.accessibilityLabel === label) found = n.props; }); return found; };
const rowPress = (tree, label) => { let found; walk(tree, (n) => { if (n.type === 'Pressable' && n.props.accessibilityLabel === label) found = n.props; }); return found; };
const settle = async () => { for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

/** Scripted stand-ins of G3's X / Threads stores: answers per method in order; `hold` keeps one pending until release(). */
function scriptedPorts({ x = true, threads = true } = {}) {
  const calls = [];
  const queues = {};
  const held = [];
  const method = (store, name) => (...args) => {
    calls.push([`${store}.${name}`, ...args]);
    const answer = (queues[`${store}.${name}`] ?? []).shift();
    assert.ok(answer, `unexpected ${store}.${name}(${JSON.stringify(args)})`);
    if (!answer.hold) return Promise.resolve(answer.value);
    return new Promise((resolve) => held.push(() => resolve(answer.value)));
  };
  const value = {
    x: { enabled: x, list: method('x', 'list'), get: method('x', 'get'), reschedule: method('x', 'reschedule'), reconfirm: method('x', 'reconfirm'), cancel: method('x', 'cancel') },
    threads: { enabled: threads, create: method('threads', 'create'), cancel: method('threads', 'cancel'), receipt: method('threads', 'receipt') },
    actionOf: reservationErrorAction,
  };
  const answer = (name, result, hold = false) => { (queues[name] ??= []).push({ value: result, hold }); };
  return { value, calls, answer, release: async () => { held.shift()(); await settle(); }, count: (name) => calls.filter((c) => c[0] === name).length };
}

const xAccount = (id = 'acc-x', over = {}) => ({ id, brandId: 'u_me', platform: 'x', connectionStatus: 'connected', profile: { handle: `@${id}`, displayName: id }, ...over });
const thAccount = (id = 'acc-th', over = {}) => ({ id, brandId: 'u_me', platform: 'threads', connectionStatus: 'connected', profile: { handle: `@${id}`, displayName: id }, ...over });

async function mount({ store = scriptedPorts(), accounts = [xAccount(), thAccount()], workspace = { kind: 'ready', workspaceId: 'u_me' }, token = jwt('user-A', S1), userId = 'user-A' } = {}) {
  const slots = []; let cursor = 0; const effects = []; const pendingEffects = [];
  const slot = (init) => { const i = cursor++; if (!(i in slots)) slots[i] = init(); return i; };
  const react = {
    useState: (initial) => { const i = slot(() => (typeof initial === 'function' ? initial() : initial)); return [slots[i], (v) => { slots[i] = typeof v === 'function' ? v(slots[i]) : v; }]; },
    useRef: (initial) => slots[slot(() => ({ current: initial }))],
    useEffect: (effect, deps) => {
      const i = cursor++;
      const previous = effects[i];
      if (!previous || !deps || deps.length !== previous.deps.length || deps.some((d, k) => !Object.is(d, previous.deps[k]))) pendingEffects.push({ i, effect, deps });
    },
  };
  const world = { token, userId, accounts, workspace, pushes: [], dismissed: [], ports: store.value, ids: 0, refocus: 0 };
  const stubs = {
    react,
    'react/jsx-runtime': { jsx: (type, props) => ({ type: typeof type === 'function' ? type.name : type, props }), jsxs: (type, props) => ({ type: typeof type === 'function' ? type.name : type, props }), Fragment: 'Fragment' },
    'react-native': { Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', TextInput: 'TextInput', View: 'View' },
    'expo-router': { useRouter: () => ({ push: (href) => world.pushes.push(href), dismissTo: (href) => { world.pushes.push(href); world.dismissed.push(href); } }) },
    '@/constants/theme': { colors: { primary: 'p', primarySoft: 'ps', surface: 's', border: 'b', ink: 'i' } },
    '@/components/sign-out-button': { SignOutButton: 'SignOutButton' },
    '@/components/ui': { ActionButton: 'ActionButton', Card: 'Card', Pill: 'Pill', Screen: 'Screen', SectionTitle: 'SectionTitle', styles: { muted: {} } },
    '@/domain/service-enrollment': enrollment,
    '@/features/personal-workspace/personal-workspace-provider': { usePersonalWorkspace: () => ({ view: world.workspace, retry() {} }) },
    '@/features/reservations/reservation-ports': {},
    '@/features/reservations/reservation-view': view,
    '@/features/reservations/x-reconnect-signal': { ...reconnectSignal, useXReconnectSignal: () => 0 },
    '@/features/reservations/x-write-view': xWriteView,
    '@/features/reservations/x-row-generation': xRowGeneration,
    '@/features/schedule/time-edit': timeEdit,
    '@/features/reservations/use-refocus-count': { useRefocusCount: () => world.refocus },
    '@/features/reservations/use-reservation-ports': { useReservationPorts: () => world.ports, newClientRequestId: () => `cid-${++world.ids}`, contentSha256: async (text) => `sha256:${text}` },
    '@/providers/active-account-provider': { useActiveAccount: () => ({ accounts: world.accounts }) },
    '@/providers/auth-provider': { useAuth: () => ({ session: world.token ? { access_token: world.token, user: { id: world.userId } } : null }) },
  };
  const source = await readFile(new URL('../src/app/reservations/index.tsx', import.meta.url), 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const loaded = { exports: {} };
  const RealDate = Date;
  class FixedDate extends RealDate { constructor(...args) { super(...(args.length ? args : [NOW.getTime()])); } static now() { return NOW.getTime(); } }
  vm.runInNewContext(js, { module: loaded, exports: loaded.exports, Promise, Date: FixedDate, require: (name) => { assert.ok(Object.hasOwn(stubs, name), `unexpected import ${name}`); return stubs[name]; } });
  const renderOnce = () => {
    cursor = 0;
    const tree = loaded.exports.default();
    while (pendingEffects.length) {
      const { i, effect, deps } = pendingEffects.shift();
      effects[i]?.cleanup?.();
      effects[i] = { deps: deps ?? [], cleanup: effect() };
    }
    return tree;
  };
  const render = async () => { for (let i = 0; i < 4; i += 1) { renderOnce(); await settle(); } return renderOnce(); };
  return { world, store, render, renderOnce };
}
/** Mounted on the X tab (its list read answered empty), then switched to Threads. */
async function threadsScreen(store) {
  store.answer('x.list', { ok: true, value: [] });
  const h = await mount({ store });
  chip(await h.render(), 'Threads').onPress();
  return h;
}
const press = async (h, label, index = 0) => { const b = button(h.renderOnce(), label, index); assert.ok(b, `button ${label}`); assert.notEqual(b.disabled, true, `${label} enabled`); b.onPress(); await settle(); return h.render(); };
const open = async (h, label) => { rowPress(h.renderOnce(), label).onPress(); return h.render(); };

test('H5-14 P3 409: one request was sent, so the interruption must not claim it was never sent', async () => {
  const store = scriptedPorts(); store.answer('x.list', { ok: true, value: [row('h14', { revision: 7 })] });
  const h = await mount({ store }); await h.render();
  let tree = await open(h, '予約 2026-11-02 09:30'); field(tree, '新しい日時').onChangeText('2026-11-05 10:00');
  store.answer('x.reschedule', { ok: false, code: 'POSTONA_RESV_STALE_REVISION' });
  store.answer('x.list', { ok: true, value: [row('h14', { revision: 8 })] });
  tree = await press(h, '時刻を変更');
  assert.equal(store.count('x.reschedule'), 1); assert.ok(has(tree, '内容が更新されていました'));
  assert.ok(has(tree, '編集を中断')); assert.ok(has(tree, '2026-11-05 10:00'));
  assert.ok(!has(tree, '送信していません')); assert.equal(field(tree, '新しい日時'), undefined);
});

test('H5-14 mutation manage_no_success_clear: an applied edit is not reported as interrupted', async () => {
  const store = scriptedPorts(); store.answer('x.list', { ok: true, value: [row('h14', { revision: 7 })] });
  const h = await mount({ store }); await h.render(); let tree = await open(h, '予約 2026-11-02 09:30');
  field(tree, '新しい日時').onChangeText('2026-11-05 10:00');
  store.answer('x.reschedule', { ok: true, value: row('h14', { revision: 8, scheduledAt: '2026-11-05T01:00:00Z', consentState: 'needs_reconfirm' }) });
  tree = await press(h, '時刻を変更'); assert.equal(store.count('x.reschedule'), 1);
  assert.ok(has(tree, '時刻を変更しました')); assert.ok(!has(tree, '編集を中断'));
  assert.equal(field(tree, '新しい日時'), undefined); assert.ok(button(tree, '日時の編集を始める'));
});

test('H5-14 mutation manage_no_scope_clear: person A to B to A never revives A’s unsaved edit', async () => {
  const store = scriptedPorts(); store.answer('x.list', { ok: true, value: [row('h14', { revision: 7 })] });
  const h = await mount({ store }); await h.render(); let tree = await open(h, '予約 2026-11-02 09:30');
  field(tree, '新しい日時').onChangeText('2026-11-05 10:00');
  const original = { userId: h.world.userId, token: h.world.token, accounts: h.world.accounts, workspace: h.world.workspace };
  Object.assign(h.world, { userId: 'other', token: jwt('other', S2), accounts: [xAccount('other-x', { brandId: 'u_other' })], workspace: { kind: 'ready', workspaceId: 'u_other' } });
  store.answer('x.list', { ok: true, value: [] }); await h.render();
  Object.assign(h.world, original); store.answer('x.list', { ok: true, value: [row('h14', { revision: 7 })] }); tree = await h.render();
  assert.equal(field(tree, '新しい日時'), undefined); assert.ok(button(tree, '日時の編集を始める'));
  assert.ok(!has(tree, '2026-11-05 10:00')); assert.equal(store.count('x.reschedule'), 0);
});

test('H5 U1 manage: newer revision or time interrupts editing; the stale input never writes using the new revision', async () => {
  for (const patch of [{ revision: 8 }, { scheduledAt: '2026-11-04T00:30:00Z' }]) {
    const store = scriptedPorts();
    store.answer('x.list', { ok: true, value: [row('h5', { revision: 7 })] });
    const h = await mount({ store }); await h.render();
    let tree = await open(h, '予約 2026-11-02 09:30');
    field(tree, '新しい日時').onChangeText('2026-11-05 10:00');
    const staleButton = button(h.renderOnce(), '時刻を変更');
    store.answer('x.list', { ok: true, value: [row('h5', { revision: 7, ...patch })] });
    tree = await press(h, '最新の状態を読み込む');
    assert.equal(field(tree, '新しい日時'), undefined);
    assert.ok(has(tree, '編集を中断'));
    assert.ok(has(tree, '2026-11-05 10:00'));
    assert.equal(button(tree, '時刻を変更'), undefined);
    assert.equal(store.count('x.reschedule'), 0);
    assert.ok(staleButton, 'the original action existed; server CAS still guards a truly in-flight old handler');
    tree = await press(h, '日時の編集を始める');
    assert.equal(field(tree, '新しい日時').value, view.formatJst(row('h5', patch).scheduledAt));
    assert.equal(store.count('x.reschedule'), 0);
  }
});

test('gates OFF (G3\'s real disabled stores): the reason is shown, nothing is offered, nothing is called, nothing reads 「予約済み」', async () => {
  const h = await mount({ store: { value: buildReservationPorts(OFF, { supabaseUrl: 'https://proj.example.test', session: untouchedClient(), publishableKey: 'sb_publishable_testkey01' }) } });
  let tree = await h.render();
  assert.ok(has(tree, 'Xの予約の保存・変更・取消は、公開前の準備中のため、まだ使えません'));
  assert.equal(button(tree, '最新の状態を読み込む').disabled, true);
  assert.ok(!texts(tree).some((t) => t === '予約済み'));
  button(tree, '投稿予定タブを開く').onPress();
  assert.deepEqual(h.world.pushes, ['/(tabs)/schedule'], 'X reservations are made in the existing composer');
  assert.deepEqual(h.world.dismissed, ['/(tabs)/schedule'], 'T33: the tabs already open, so the preview there stays');
  assert.ok(has(tree, '「投稿予定」タブ'), 'T33: the tab has this name');
  chip(tree, 'Threads').onPress();
  tree = await h.render();
  assert.ok(has(tree, 'Threadsの予約は、公開前の準備中のため'));
  button(tree, '投稿予定を見る').onPress();
  assert.equal(h.world.dismissed.at(-1), '/(tabs)/schedule');
  assert.equal(button(tree, 'Threadsに予約する').disabled, true);
  field(tree, 'Threadsの本文').onChangeText('こんにちは');
  field(tree, 'Threadsの日時').onChangeText('2026-11-01 09:30');
  button(h.renderOnce(), 'Threadsに予約する').onPress(); // even if pressed: nothing is sent
  await settle();
  tree = await h.render();
  assert.ok(!texts(tree).some((t) => t.includes('予約しました')));
  assert.equal(h.world.ids, 0, 'no request id was even made');
});

test('X: the list as read; 「予約済み」 only for planned + confirmed; uncertain rows say "check X" and offer nothing', async () => {
  const store = scriptedPorts();
  store.answer('x.list', { ok: true, value: [row('b', { scheduledAt: '2026-11-03T00:00:00Z', status: 'uncertain' }), row('a'), row('c', { scheduledAt: '2026-11-04T00:00:00Z', consentState: 'needs_reconfirm' })] });
  const h = await mount({ store });
  let tree = await h.render();
  assert.deepEqual(store.calls, [['x.list', 'acc-x']]);
  assert.deepEqual(texts(tree).filter((t) => ['予約済み', 'Xで確認してください', '再確認が必要'].includes(t)), ['予約済み', 'Xで確認してください', '再確認が必要'], 'sorted by time');
  tree = await open(h, '予約 2026-11-03 09:00');
  assert.ok(has(tree, '自動で送り直すことはありません'));
  assert.equal(buttons(tree, '時刻を変更').length, 0); assert.equal(buttons(tree, '予約を取り消す').length, 0);
});

test('X reschedule → needs_reconfirm → 「再確認が必要」 → reconfirm with the body\'s SHA-256 and the revision last read → 「予約済み」', async () => {
  const store = scriptedPorts();
  store.answer('x.list', { ok: true, value: [row('a', { revision: 4 })] });
  const h = await mount({ store });
  await h.render();
  let tree = await open(h, '予約 2026-11-02 09:30');
  field(tree, '新しい日時').onChangeText('2026-11-05 10:00');
  store.answer('x.reschedule', { ok: true, value: row('a', { revision: 5, scheduledAt: '2026-11-05T01:00:00Z', consentState: 'needs_reconfirm' }) });
  tree = await press(h, '時刻を変更');
  assert.deepEqual(store.calls[1], ['x.reschedule', 'a', 4, '2026-11-05T10:00:00+09:00']);
  assert.ok(has(tree, '再確認が必要'));
  assert.ok(has(tree, '確認するまで投稿されません'));
  store.answer('x.reconfirm', { ok: true, value: row('a', { revision: 6, scheduledAt: '2026-11-05T01:00:00Z' }) });
  tree = await press(h, 'この本文で再確認する');
  assert.deepEqual(store.calls[2], ['x.reconfirm', 'a', 5, 'sha256:本文a']);
  assert.ok(texts(tree).includes('予約済み'));
  // an invalid time is refused before anything is sent
  tree = await press(h, '日時の編集を始める');
  field(tree, '新しい日時').onChangeText('来週');
  tree = await press(h, '時刻を変更');
  assert.ok(has(tree, '日時は「2026-11-01 09:30」の形で'));
  assert.equal(store.calls.length, 3);
});

test('X 409 stale / final / not found / unknown: one re-read, never repeat the write; other input refusals and 429 do not re-read', async () => {
  for (const [code, reread, words] of [
    ['POSTONA_RESV_STALE_REVISION', true, '内容が更新されていました'], ['POSTONA_RESV_ALREADY_FINAL', true, 'すでに確定'],
    ['POSTONA_RESV_NOT_FOUND', true, '見つかりませんでした'], ['SOMETHING_NEW', true, '結果を確認できませんでした'],
    ['POSTONA_RESV_TIME_OUT_OF_RANGE', false, '時刻や本文を見直して'],
    ['RATE_LIMITED', false, '何も変更されていません'],
  ]) {
    const store = scriptedPorts();
    store.answer('x.list', { ok: true, value: [row('a')] });
    const h = await mount({ store });
    await h.render();
    let tree = await open(h, '予約 2026-11-02 09:30');
    field(tree, '新しい日時').onChangeText('2026-11-05 10:00');
    store.answer('x.reschedule', { ok: false, code });
    if (reread) store.answer('x.list', { ok: true, value: [row('a', { revision: 2 })] });
    tree = await press(h, '時刻を変更');
    assert.ok(has(tree, words), code);
    assert.equal(has(tree, '最新の状態を読み込みます'), reread, `${code}: says it reads only when it does`);
    assert.equal(store.count('x.list'), reread ? 2 : 1, code);
    assert.equal(store.count('x.reschedule'), 1, `${code}: never re-sent`);
    assert.ok(!texts(tree).some((t) => t.includes('時刻を変更しました')), code);
  }
});

test('X 401: "sign in again", no write and no read with that token; a new token reads again and the writes come back', async () => {
  const store = scriptedPorts();
  store.answer('x.list', { ok: true, value: [row('a')] });
  const h = await mount({ store });
  await h.render();
  let tree = await open(h, '予約 2026-11-02 09:30');
  store.answer('x.cancel', { ok: false, code: 'AUTH_REQUIRED' });
  await press(h, '予約を取り消す'); // first press asks to confirm
  tree = await press(h, '本当に取り消す');
  assert.ok(has(tree, 'ログインし直すまで予約を操作できません'));
  assert.equal(button(tree, '最新の状態を読み込む').disabled, true);
  assert.equal(button(tree, '予約を取り消す')?.disabled ?? true, true);
  button(tree, '設定画面を開く').onPress();
  assert.deepEqual(h.world.pushes, ['/(tabs)/settings']);
  assert.deepEqual(h.world.dismissed, ['/(tabs)/settings'], 'T33: not a second set of tabs');
  await h.render();
  assert.equal(store.count('x.list'), 1, 'nothing more with the refused token');
  h.world.token = jwt('user-A', S1, 2); // refreshed
  store.answer('x.list', { ok: true, value: [row('a')] });
  tree = await h.render();
  assert.equal(store.count('x.list'), 2);
  assert.ok(!has(tree, 'ログインし直すまで'));
  assert.equal(button(tree, '最新の状態を読み込む').disabled, false);
});

test('X 403 service / X not verified: writes off with the way out (settings / accounts); reads still work; a good read clears the service block, a new connect the reconnect', async () => {
  for (const [code, label, href, words] of [
    ['POSTONA_RESV_SERVICE_NOT_ACTIVE', '設定画面を開く', '/(tabs)/settings', '利用登録が有効でない'],
    ['POSTONA_RESV_X_ACCOUNT_NOT_VERIFIED', 'アカウント画面を開く', '/accounts', 'Xを接続し直して'],
  ]) {
    const store = scriptedPorts();
    store.answer('x.list', { ok: true, value: [row('a')] });
    const h = await mount({ store });
    await h.render();
    let tree = await open(h, '予約 2026-11-02 09:30');
    field(tree, '新しい日時').onChangeText('2026-11-05 10:00');
    store.answer('x.reschedule', { ok: false, code });
    tree = await press(h, '時刻を変更');
    assert.ok(has(tree, words), code);
    assert.equal(button(tree, '時刻を変更').disabled, true, `${code}: writes off`);
    buttons(tree, label).at(-1).onPress();
    assert.deepEqual(h.world.pushes, [href]);
    store.answer('x.list', { ok: true, value: [row('a')] });
    tree = await press(h, '最新の状態を読み込む');
    if (code === 'POSTONA_RESV_SERVICE_NOT_ACTIVE') assert.equal(button(tree, '時刻を変更').disabled, false, `${code}: a good read clears it`);
    else {
      // A read does not prove the connection: only a new connect (the accounts screen) clears a server's "reconnect".
      assert.equal(button(tree, '時刻を変更').disabled, true, `${code}: a good read does not clear it`);
      assert.ok(has(tree, 'Xの再接続が必要です'));
      reconnectSignal.clearAllXReconnectRequired();
      assert.equal(button(await h.render(), '時刻を変更').disabled, false, `${code}: a new connect clears it`);
    }
    assert.equal(store.count('x.reschedule'), 1);
  }
});

test('X not verified: the new connect alone turns the writes back on (no read needed); a confirmed reconnect blocks nothing else', async () => {
  const store = scriptedPorts();
  store.answer('x.list', { ok: true, value: [row('a')] });
  const h = await mount({ store });
  await h.render();
  let tree = await open(h, '予約 2026-11-02 09:30');
  field(tree, '新しい日時').onChangeText('2026-11-05 10:00');
  store.answer('x.reschedule', { ok: false, code: 'POSTONA_RESV_X_ACCOUNT_NOT_VERIFIED' });
  tree = await press(h, '時刻を変更');
  assert.equal(button(tree, '時刻を変更').disabled, true);
  reconnectSignal.clearAllXReconnectRequired();
  assert.equal(button(await h.render(), '時刻を変更').disabled, false);
});

test('G1 T33 a restart observed in this app: the rows stay readable, X writes are off and the way out is the accounts screen, for this person only', async () => {
  const store = scriptedPorts();
  store.answer('x.list', { ok: true, value: [row('a')] });
  const h = await mount({ store });
  await h.render();
  let tree = await open(h, '予約 2026-11-02 09:30');
  assert.ok(has(tree, 'Xの接続記録があっても'), 'nothing observed: the supplement, not a refusal');
  assert.equal(button(tree, '時刻を変更').disabled, false);
  reconnectSignal.markXServiceRestarted('someone-else');
  assert.equal(button(await h.render(), '時刻を変更').disabled, false, 'another person\'s restart changes nothing here');
  reconnectSignal.clearXServiceRestarted('someone-else');
  reconnectSignal.markXServiceRestarted(h.world.userId);
  tree = await h.render();
  assert.equal(button(tree, '時刻を変更').disabled, true);
  assert.ok(has(tree, 'X自動投稿を再開しました'));
  assert.ok(!has(tree, '再接続が必要'), 'not a server\'s refusal, so it does not say so');
  assert.ok(button(tree, 'アカウント画面を開く'));
  assert.equal(store.count('x.reschedule'), 0);
  reconnectSignal.clearXServiceRestarted(h.world.userId);
  assert.equal(button(await h.render(), '時刻を変更').disabled, false);
});

test('T34 RESV-1 on this screen: a failed read is not 「予約はありません」; a good read says it again; RESV-7: the reader\'s press clears the old warning, not a success', async () => {
  const store = scriptedPorts();
  store.answer('x.list', { ok: false, code: 'NETWORK_ERROR' });
  const h = await mount({ store });
  let tree = await h.render();
  tree = await h.render();
  assert.ok(!has(tree, 'このアカウントの予約はありません'), 'not known to be empty');
  assert.ok(has(tree, '予約があるかどうかを確認できていません'));
  const warnings = () => texts(tree).filter((t) => t.includes('確認できません') || t.includes('確認できませんでした'));
  store.answer('x.list', { ok: true, value: [] });
  tree = await press(h, '最新の状態を読み込む');
  assert.ok(has(tree, 'このアカウントの予約はありません'));
  assert.ok(!has(tree, '予約があるかどうかを確認できていません'));
  assert.deepEqual(warnings(), [], 'the failed read\'s warning does not stay after a good read');
});

test('T34 RESV-4: the 401 card has the sign-out right there', async () => {
  const store = scriptedPorts();
  store.answer('x.list', { ok: false, code: 'POSTONA_RESV_AUTH_REQUIRED' });
  const h = await mount({ store });
  await h.render();
  const tree = await h.render();
  let signOut = 0; walk(tree, (n) => { if (n.type === 'SignOutButton') signOut += 1; });
  assert.equal(signOut, 1);
});

test('T35 disconnected X account of the person: rows are read, 「ありません」 only for an answered empty list, time changes stay off, a cancel goes; the way out is the accounts screen', async () => {
  const store = scriptedPorts();
  store.answer('x.list', { ok: true, value: [row('a')] });
  const h = await mount({ store });
  const connected = h.world.accounts;
  h.world.accounts = connected.map((item) => ({ ...item, connectionStatus: 'needs_attention' }));
  await h.render();
  let tree = await h.render();
  assert.equal(store.count('x.list'), 1, 'the read goes');
  assert.ok(has(tree, '既存の予約の確認と取消はできます'));
  assert.ok(!has(tree, 'このアカウントの予約はありません'));
  assert.ok(button(tree, 'アカウント画面を開く'));
  assert.ok(!has(tree, 'Xの接続記録があっても'));
  tree = await open(h, '予約 2026-11-02 09:30');
  assert.equal(button(tree, '時刻を変更').disabled, true);
  assert.equal(button(tree, '予約を取り消す').disabled, false);
  tree = await press(h, '予約を取り消す');
  assert.equal(store.count('x.cancel'), 0, 'the first press asks');
  store.answer('x.cancel', { ok: true, value: row('a', { status: 'cancelled', revision: 2 }) });
  await press(h, '本当に取り消す');
  assert.equal(store.count('x.cancel'), 1);
});

test('T35 disconnected: a failed read is not 「ありません」; an empty answer is; a 401 stops reads and the cancel; another workspace is not read at all', async () => {
  let store = scriptedPorts();
  store.answer('x.list', { ok: false, code: 'NETWORK_ERROR' });
  let h = await mount({ store });
  h.world.accounts = h.world.accounts.map((item) => ({ ...item, connectionStatus: 'needs_attention' }));
  await h.render();
  let tree = await h.render();
  assert.ok(!has(tree, 'このアカウントの予約はありません'));
  assert.ok(has(tree, '予約があるかどうかを確認できていません'));
  store.answer('x.list', { ok: true, value: [] });
  tree = await press(h, '最新の状態を読み込む');
  assert.ok(has(tree, 'このアカウントの予約はありません'));

  store = scriptedPorts();
  store.answer('x.list', { ok: true, value: [row('a')] });
  h = await mount({ store });
  h.world.accounts = h.world.accounts.map((item) => ({ ...item, connectionStatus: 'needs_attention' }));
  await h.render();
  await h.render();
  await open(h, '予約 2026-11-02 09:30');
  await press(h, '予約を取り消す');
  store.answer('x.cancel', { ok: false, code: 'POSTONA_RESV_AUTH_REQUIRED' });
  tree = await press(h, '本当に取り消す');
  assert.equal(button(tree, '最新の状態を読み込む').disabled, true, '401: no read with that token');
  assert.equal(button(tree, '予約を取り消す')?.disabled ?? true, true, '401: no cancel with that token');

  store = scriptedPorts();
  h = await mount({ store });
  h.world.accounts = h.world.accounts.map((item) => ({ ...item, brandId: 'shared', connectionStatus: 'needs_attention' }));
  await h.render();
  tree = await h.render();
  assert.equal(store.count('x.list'), 0, 'another workspace');
  assert.ok(has(tree, 'ご自身の個人ワークスペース'));
});

test('T35 a cancel also goes during a server\'s reconnect refusal, an observed restart and a service refusal; time changes do not', async () => {
  for (const setup of [
    (h) => reconnectSignal.markXReconnectRequired(h.world.accounts[0].id),
    (h) => reconnectSignal.markXServiceRestarted(h.world.userId),
  ]) {
    const store = scriptedPorts();
    store.answer('x.list', { ok: true, value: [row('a')] });
    const h = await mount({ store });
    await h.render();
    await h.render();
    setup(h);
    const tree = await open(h, '予約 2026-11-02 09:30');
    assert.equal(button(tree, '時刻を変更').disabled, true);
    assert.equal(button(tree, '予約を取り消す').disabled, false);
    await press(h, '予約を取り消す');
    store.answer('x.cancel', { ok: true, value: row('a', { status: 'cancelled', revision: 2 }) });
    await press(h, '本当に取り消す');
    assert.equal(store.count('x.cancel'), 1);
    assert.equal(reconnectSignal.isXReconnectRequired(h.world.accounts[0].id) || reconnectSignal.isXServiceRestarted(h.world.userId), true, 'a cancel clears neither');
    reconnectSignal.clearAllXReconnectRequired();
    reconnectSignal.clearXServiceRestarted(h.world.userId);
  }
});

test('T35 Threads is not widened: a disconnected Threads account is refused before a request, as before', async () => {
  const store = scriptedPorts();
  const h = await mount({ store, accounts: [xAccount('acc-t', { platform: 'threads', connectionStatus: 'needs_attention' })] });
  chip(await h.render(), 'Threads').onPress();
  const tree = await h.render();
  assert.ok(has(tree, 'Threadsアカウントの接続を確認できません'));
  assert.equal(store.calls.length, 0);
  assert.match(view.accountRefusal({ brandId: 'me', connectionStatus: 'needs_attention', platform: 'threads' }, 'threads', 'me'), /接続し直して/u);
  assert.equal(view.accountRefusal({ brandId: 'me', connectionStatus: 'needs_attention', platform: 'x' }, 'x', 'me', false), null);
  assert.match(view.accountRefusal({ brandId: 'other', connectionStatus: 'needs_attention', platform: 'x' }, 'x', 'me', false), /個人ワークスペース/u);
});

test('T37 NOT_PLANNED on the manage screen: no false 確定; the row stops being 予約済み, no time change, the cancel stays and goes; it is not offered again after a re-read; ALREADY_FINAL keeps its own words', async () => {
  const store = scriptedPorts();
  const id = 't37-a';
  store.answer('x.list', { ok: true, value: [row(id)] });
  const h = await mount({ store });
  await h.render();
  let tree = await open(h, '予約 2026-11-02 09:30');
  assert.ok(has(tree, '予約済み'));
  field(tree, '新しい日時').onChangeText('2026-11-05 10:00');
  store.answer('x.reschedule', { ok: false, code: 'POSTONA_RESV_NOT_PLANNED' });
  store.answer('x.list', { ok: true, value: [row(id)] });
  tree = await press(h, '時刻を変更');
  assert.equal(store.count('x.reschedule'), 1);
  assert.ok(has(tree, 'サーバーがこの予約の変更を受け付けませんでした'));
  assert.ok(!has(tree, '変更・取消はできません'), 'the cancel is still there');
  assert.ok(has(tree, '変更できない予約'));
  assert.ok(!texts(tree).includes('予約済み'));
  assert.equal(buttons(tree, '時刻を変更').length, 0);
  assert.equal(button(tree, '予約を取り消す').disabled, false);
  await press(h, '予約を取り消す');
  store.answer('x.cancel', { ok: true, value: row(id, { status: 'cancelled', revision: 2 }) });
  tree = await press(h, '本当に取り消す');
  assert.ok(has(tree, '取消済み'));
  assert.ok(!has(tree, '変更できない予約'), 'a cancelled row reads cancelled');

  const final = scriptedPorts();
  final.answer('x.list', { ok: true, value: [row('t37-b')] });
  const g = await mount({ store: final });
  await g.render();
  tree = await open(g, '予約 2026-11-02 09:30');
  field(tree, '新しい日時').onChangeText('2026-11-05 10:00');
  final.answer('x.reschedule', { ok: false, code: 'POSTONA_RESV_ALREADY_FINAL' });
  final.answer('x.list', { ok: true, value: [row('t37-b', { status: 'cancelled' })] });
  tree = await press(g, '時刻を変更');
  assert.ok(has(tree, '変更・取消はできません'));
  assert.equal(reconnectSignal.isXRowNotEditable('t37-b'), false);
});

test('T37 a cancel answered NOT_PLANNED is not recorded as a row left to cancel', async () => {
  const store = scriptedPorts();
  store.answer('x.list', { ok: true, value: [row('t37-c')] });
  const h = await mount({ store });
  await h.render();
  await open(h, '予約 2026-11-02 09:30');
  await press(h, '予約を取り消す');
  store.answer('x.cancel', { ok: false, code: 'POSTONA_RESV_NOT_PLANNED' });
  store.answer('x.list', { ok: true, value: [row('t37-c', { status: 'claimed' })] });
  const tree = await press(h, '本当に取り消す');
  assert.equal(reconnectSignal.isXRowNotEditable('t37-c'), false);
  assert.ok(!has(tree, '取り消して、作り直すことができます'), 'the words do not offer a cancel that was just refused');
});

test('T37 after a restart + reconnect on the manage screen: writes back on, one note, only with rows, only for this person; a failed read says nothing about rows', async () => {
  const store = scriptedPorts();
  store.answer('x.list', { ok: true, value: [row('n')] });
  const h = await mount({ store });
  reconnectSignal.markXServiceRestarted(h.world.userId);
  await h.render();
  let tree = await h.render();
  assert.ok(has(tree, 'X自動投稿を再開しました'));
  assert.ok(!has(tree, '再開前に保存した予約は'));
  reconnectSignal.clearXServiceRestarted(h.world.userId);
  tree = await open(h, '予約 2026-11-02 09:30');
  assert.ok(has(tree, '再開前に保存した予約は'));
  assert.ok(!has(tree, 'Xの接続記録があっても'), 'one note');
  assert.equal(button(tree, '時刻を変更').disabled, false);
  assert.ok(texts(tree).includes('予約済み'), 'no row is singled out or called failed');
  const other = scriptedPorts();
  other.answer('x.list', { ok: false, code: 'NETWORK_ERROR' });
  const g = await mount({ store: other });
  await g.render();
  assert.ok(!has(await g.render(), '再開前に保存した予約は'));
  reconnectSignal.forgetXReconnectedAfterRestart(h.world.userId);
  const third = scriptedPorts();
  third.answer('x.list', { ok: true, value: [row('n')] });
  const j = await mount({ store: third, userId: 'someone-else' });
  reconnectSignal.markXServiceRestarted(h.world.userId);
  reconnectSignal.clearXServiceRestarted(h.world.userId);
  assert.ok(!has(await j.render(), '再開前に保存した予約は'));
  reconnectSignal.forgetXReconnectedAfterRestart(h.world.userId);
});

test('X cancel asks twice; a double tap sends once; the revision last read is sent', async () => {
  const store = scriptedPorts();
  store.answer('x.list', { ok: true, value: [row('a', { revision: 7 })] });
  const h = await mount({ store });
  await h.render();
  await open(h, '予約 2026-11-02 09:30');
  let tree = await press(h, '予約を取り消す');
  assert.equal(store.count('x.cancel'), 0, 'first press only asks');
  store.answer('x.cancel', { ok: true, value: row('a', { revision: 8, status: 'cancelled' }) }, true);
  const confirm = button(tree, '本当に取り消す');
  confirm.onPress(); confirm.onPress(); // double tap before any re-render
  await settle();
  assert.equal(store.count('x.cancel'), 1);
  assert.deepEqual(store.calls.find((c) => c[0] === 'x.cancel'), ['x.cancel', 'a', 7]);
  await store.release();
  tree = await h.render();
  assert.ok(texts(tree).includes('取消済み'));
  assert.ok(has(tree, '予約を取り消しました'));
});

test('another account / person / login while an edit is out: its answer and its notice reach nobody else', async () => {
  const store = scriptedPorts();
  store.answer('x.list', { ok: true, value: [row('a')] });
  const accounts = [xAccount('acc-1'), xAccount('acc-2')];
  const h = await mount({ store, accounts });
  await h.render();
  let tree = await open(h, '予約 2026-11-02 09:30');
  field(tree, '新しい日時').onChangeText('2026-11-05 10:00');
  store.answer('x.reschedule', { ok: true, value: row('a', { revision: 2, consentState: 'needs_reconfirm' }) }, true);
  button(h.renderOnce(), '時刻を変更').onPress();
  await settle();
  store.answer('x.list', { ok: true, value: [row('z')] });
  chip(h.renderOnce(), '@acc-2').onPress(); // switch the account while the edit is out
  tree = await h.render();
  assert.deepEqual(store.calls.at(-1), ['x.list', 'acc-2']);
  await store.release();
  tree = await h.render();
  assert.ok(!has(tree, '時刻を変更しました'), 'the old account\'s notice is not shown here');
  assert.ok(!texts(tree).includes('再確認が必要'), 'the old account\'s row is not shown here');
  // another person: the list is read for them, with their own scope
  store.answer('x.list', { ok: true, value: [] });
  h.world.userId = 'user-B'; h.world.token = jwt('user-B', S2);
  h.world.accounts = [xAccount('acc-b')];
  tree = await h.render();
  assert.deepEqual(store.calls.at(-1), ['x.list', 'acc-b']);
  assert.ok(has(tree, 'このアカウントの予約はありません'));
  // signed out: nothing is read or offered
  h.world.token = null; h.world.userId = null;
  tree = await h.render();
  assert.ok(has(tree, 'ログインが確認できないため'));
  assert.equal(button(tree, '最新の状態を読み込む').disabled, true);
});

test('switching accounts: the old account\'s rows and notices are not shown, and its late refusal neither re-reads nor blocks the new one', async () => {
  const store = scriptedPorts();
  store.answer('x.list', { ok: true, value: [row('a')] });
  const h = await mount({ store, accounts: [xAccount('acc-1'), xAccount('acc-2')] });
  await h.render();
  await open(h, '予約 2026-11-02 09:30');
  await press(h, '予約を取り消す');
  store.answer('x.cancel', { ok: true, value: row('a', { revision: 2, status: 'cancelled' }) });
  let tree = await press(h, '本当に取り消す');
  assert.ok(has(tree, '予約を取り消しました'));
  store.answer('x.list', { ok: true, value: [] }, true);
  chip(h.renderOnce(), '@acc-2').onPress();
  tree = await h.render();
  assert.ok(!has(tree, '予約を取り消しました'), 'acc-1\'s notice is not acc-2\'s');
  assert.equal(rowPress(tree, '予約 2026-11-02 09:30'), undefined, 'acc-1\'s rows are not shown while acc-2 is read');
  await store.release();
  tree = await h.render();
  assert.ok(has(tree, 'このアカウントの予約はありません'));
  // back to acc-1: a reschedule is out when the person switches to acc-2; it is refused late (stale revision)
  store.answer('x.list', { ok: true, value: [row('b')] });
  chip(h.renderOnce(), '@acc-1').onPress();
  tree = await h.render();
  tree = await open(h, '予約 2026-11-02 09:30');
  field(tree, '新しい日時').onChangeText('2026-11-05 10:00');
  store.answer('x.reschedule', { ok: false, code: 'POSTONA_RESV_STALE_REVISION' }, true);
  button(h.renderOnce(), '時刻を変更').onPress();
  await settle();
  store.answer('x.list', { ok: true, value: [] });
  chip(h.renderOnce(), '@acc-2').onPress();
  await h.render();
  const lists = store.count('x.list');
  await store.release();
  tree = await h.render();
  assert.equal(store.count('x.list'), lists, 'no re-read was triggered by another account\'s answer');
  assert.ok(!has(tree, '内容が更新されていました'));
  assert.equal(button(tree, '最新の状態を読み込む').disabled, false);
});

test('fail-closed before any request: another workspace\'s account, W0 not ready, no account (a disconnected own account is read: T35)', async () => {
  for (const [options, words] of [
    [{ accounts: [xAccount('acc-s', { brandId: 'shared-brand' })] }, '個人ワークスペースのアカウントだけ'],
    [{ workspace: { kind: 'preparing' } }, '個人ワークスペースのアカウントだけ'],
    [{ workspace: { kind: 'unconfirmed' } }, '個人ワークスペースのアカウントだけ'],
    [{ accounts: [] }, 'まだ接続されていません'],
  ]) {
    const store = scriptedPorts();
    const h = await mount({ store, ...options });
    const tree = await h.render();
    assert.ok(has(tree, words), words);
    assert.equal(store.calls.length, 0, words);
    assert.equal(button(tree, '最新の状態を読み込む').disabled, true, words);
    button(tree, 'アカウント画面を開く').onPress();
    assert.deepEqual(h.world.pushes, ['/accounts']);
  }
});

test('Threads create: saved only with a pending receipt; one press = one new request id; the text and time go as typed', async () => {
  const store = scriptedPorts();
  const h = await threadsScreen(store);
  let tree = await h.render();
  field(tree, 'Threadsの本文').onChangeText('  新メニューのお知らせ  ');
  field(tree, 'Threadsの日時').onChangeText('2026-11-01 09:30');
  store.answer('threads.create', { kind: 'saved', receipt: receipt('pending') }, true);
  const create = button(h.renderOnce(), 'Threadsに予約する');
  create.onPress(); create.onPress(); // double tap
  await settle();
  assert.equal(store.count('threads.create'), 1);
  assert.deepEqual(JSON.parse(JSON.stringify(store.calls[1])), ['threads.create', { socialAccountId: 'acc-th', clientRequestId: 'cid-1', text: '新メニューのお知らせ', contentSha256: 'sha256:新メニューのお知らせ', scheduledAt: '2026-11-01T09:30:00+09:00' }]);
  await store.release();
  tree = await h.render();
  assert.ok(texts(tree).includes('予約済み'));
  assert.ok(has(tree, '予約しました（受領票で確認済み）'));
  // a second create is a new request with a new id
  field(tree, 'Threadsの本文').onChangeText('二件目');
  field(tree, 'Threadsの日時').onChangeText('2026-11-02 09:30');
  store.answer('threads.create', { kind: 'saved', receipt: receipt('pending', { reservationId: 'th-2' }) });
  tree = await press(h, 'Threadsに予約する');
  assert.equal(store.calls.at(-1)[1].clientRequestId, 'cid-2');
  assert.equal(texts(tree).filter((t) => t === '予約済み').length, 2);
  assert.equal(field(tree, 'Threadsの本文').value, '', 'the form is cleared after a saved create');
  // cancel asks twice, with the receipt's reservation id and the same request id
  await press(h, '予約を取り消す', 0);
  store.answer('threads.cancel', { ok: true, value: receipt('cancelled') });
  tree = await press(h, '本当に取り消す');
  assert.deepEqual(store.calls.at(-1), ['threads.cancel', 'th-1', 'acc-th', 'cid-1']);
  assert.ok(texts(tree).includes('取消済み'));
});

test('Threads create uncertain: kept to read its receipt, never created again; an uncertain receipt says "check Threads"', async () => {
  const store = scriptedPorts();
  const h = await threadsScreen(store);
  let tree = await h.render();
  field(tree, 'Threadsの本文').onChangeText('本文');
  field(tree, 'Threadsの日時').onChangeText('2026-11-01 09:30');
  store.answer('threads.create', { kind: 'uncertain', code: 'UNCERTAIN' });
  tree = await press(h, 'Threadsに予約する');
  assert.ok(has(tree, '同じ予約を作り直すことはありません'));
  assert.ok(texts(tree).includes('受領票を確認中'));
  assert.equal(field(tree, 'Threadsの本文').value, '本文', 'the typed text stays');
  store.answer('threads.receipt', { ok: true, value: receipt('uncertain') });
  tree = await press(h, '受領票を確認');
  assert.deepEqual(store.calls.at(-1), ['threads.receipt', 'acc-th', 'cid-1']);
  assert.ok(texts(tree).includes('Threadsで確認してください'));
  assert.equal(buttons(tree, '予約を取り消す').length, 0);
  assert.equal(store.count('threads.create'), 1, 'never re-created');
  // a receipt that reads not found: nothing was stored
  store.answer('threads.receipt', { ok: false, code: 'POSTONA_THREADS_RESV_NOT_FOUND' });
  tree = await press(h, '受領票を確認');
  assert.ok(texts(tree).includes('予約は見つかりませんでした'));
  assert.equal(store.count('threads.receipt'), 2, 'a read is not followed by another read');
});

test('Threads refusals: U8 publish disabled → not available (writes off, receipts readable); fix_input keeps the form; 401 → sign in', async () => {
  const store = scriptedPorts();
  const h = await threadsScreen(store);
  let tree = await h.render();
  field(tree, 'Threadsの本文').onChangeText('本文');
  field(tree, 'Threadsの日時').onChangeText('2026-11-01 09:30');
  store.answer('threads.create', { kind: 'failed', code: 'POSTONA_THREADS_RESV_TEXT_INVALID' });
  tree = await press(h, 'Threadsに予約する');
  assert.ok(has(tree, '時刻や本文を見直して'));
  assert.equal(field(tree, 'Threadsの本文').value, '本文');
  assert.equal(buttons(tree, '受領票を確認').length, 0, 'nothing was written, nothing is kept');
  store.answer('threads.create', { kind: 'failed', code: 'POSTONA_THREADS_RESV_PUBLISH_DISABLED' });
  tree = await press(h, 'Threadsに予約する');
  assert.ok(has(tree, 'Threadsの予約は、いまは使えません'));
  assert.equal(button(tree, 'Threadsに予約する').disabled, true);
  const signIn = scriptedPorts();
  const s = await threadsScreen(signIn);
  tree = await s.render();
  field(tree, 'Threadsの本文').onChangeText('本文');
  field(tree, 'Threadsの日時').onChangeText('2026-11-01 09:30');
  signIn.answer('threads.create', { kind: 'failed', code: 'AUTH_REQUIRED' });
  tree = await press(s, 'Threadsに予約する');
  assert.ok(has(tree, 'ログインし直すまで予約を操作できません'));
  assert.equal(button(tree, 'Threadsに予約する').disabled, true);
  const reconnect = scriptedPorts();
  const r = await threadsScreen(reconnect);
  tree = await r.render();
  field(tree, 'Threadsの本文').onChangeText('本文');
  field(tree, 'Threadsの日時').onChangeText('2026-11-01 09:30');
  reconnect.answer('threads.create', { kind: 'failed', code: 'POSTONA_THREADS_RESV_ACCOUNT_NOT_VERIFIED' });
  tree = await press(r, 'Threadsに予約する');
  assert.ok(has(tree, 'Threadsアカウントの接続を確認できない'));
  buttons(tree, 'アカウント画面を開く').at(-1).onPress();
  assert.deepEqual(r.world.pushes, ['/accounts']);
});

// ---------------------------------------------------------------------------------------------------------------
// Wiring and boundary (source).

const read = (path) => readFile(new URL(`../src/${path}`, import.meta.url), 'utf8');
const code = (text) => text.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gmu, '');

test('navigation: home → /reservations; the route is registered in the stack; the composer stays where X reservations are made', async () => {
  const home = await read('app/(tabs)/index.tsx');
  assert.match(home, /<Link href="\/reservations" asChild>\s*<ActionButton label="X・Threadsの予約を管理"/u);
  const layout = await read('app/_layout.tsx');
  assert.match(layout, /<Stack\.Screen name="reservations\/index" options=\{\{ headerShown: true, title: '予約の管理' \}\} \/>/u);
  const screen = await read('app/reservations/index.tsx');
  assert.match(screen, /router\.dismissTo\('\/\(tabs\)\/schedule'\)/u);
});

test('boundary: the screen reaches the stores only through use-reservation-ports; the hook passes G3\'s own gates, never a literal; no network, storage or post of its own', async () => {
  const screen = code(await read('app/reservations/index.tsx'));
  const hook = code(await read('features/reservations/use-reservation-ports.ts'));
  const wiring = code(await read('features/reservations/live-reservation-ports.ts'));
  const contract = code(await read('features/reservations/reservation-ports.ts'));
  const rules = code(await read('features/reservations/reservation-view.ts'));
  const importsOf = (source) => [...source.matchAll(/from ['"]([^'"]+)['"]/gu)].map((m) => m[1]).sort();
  assert.deepEqual(importsOf(screen), ['@/components/sign-out-button', '@/components/ui', '@/constants/theme', '@/domain/service-enrollment', '@/features/personal-workspace/personal-workspace-provider',
    '@/features/reservations/reservation-ports', '@/features/reservations/reservation-view', '@/features/reservations/use-refocus-count', '@/features/reservations/use-reservation-ports',
    '@/features/reservations/x-reconnect-signal', '@/features/reservations/x-row-generation', '@/features/reservations/x-write-view',
    '@/features/schedule/time-edit', '@/providers/active-account-provider', '@/providers/auth-provider', 'expo-router', 'react', 'react-native']);
  assert.deepEqual(importsOf(hook), ['@/features/reservations/live-reservation-ports', '@/features/reservations/reservation-ports', '@/features/schedule/remote-threads-reservation-store',
    '@/features/schedule/reservation-store', '@/lib/supabase', 'expo-crypto', 'react']);
  assert.deepEqual(importsOf(wiring), ['../schedule/live-reservation-store.ts', '../schedule/remote-threads-reservation-store.ts', '../schedule/reservation-error-actions.ts', '../schedule/reservation-store.ts', './reservation-ports.ts']);
  assert.deepEqual(importsOf(contract), []);
  assert.deepEqual(importsOf(rules), ['./reservation-ports.ts']);
  assert.match(hook, /\{ x: POSTONA_RESERVATION_PERSISTENCE_ENABLED, threads: POSTONA_THREADS_RESERVATION_PERSISTENCE_ENABLED \}/u);
  assert.doesNotMatch(hook + wiring, /\btrue\b/u, 'no gate is turned on here');
  for (const [name, text] of [['screen', screen], ['contract', contract], ['rules', rules]]) {
    assert.doesNotMatch(text.replaceAll('@/features/schedule/time-edit', 'G1_pure_time_edit'), /features\/schedule\/|reservation-store|reservation-error-actions/u, `${name}: no G3 file (the explicitly listed G1 pure time-edit helper is allowed)`);
    assert.doesNotMatch(text, /supabase/u, `${name}: no client`);
  }
  for (const [name, text] of [['screen', screen], ['hook', hook], ['wiring', wiring], ['contract', contract], ['rules', rules]]) {
    assert.doesNotMatch(text, /fetch\(|functions\.invoke|\.rpc\(|\.from\(|AsyncStorage|SecureStore|localStorage|console\./u, `${name}: no network / storage / log`);
    assert.doesNotMatch(text, /publish\w*\(|manual-publish|start_x_autopost_service|x-oauth|oauth_state/iu, `${name}: no post, no service start, no OAuth`);
  }
});

test('the composer\'s store gets the public key too (only that one key of the screen\'s client)', async () => {
  const schedule = code(await read('app/(tabs)/schedule.tsx'));
  assert.match(schedule, /\{ supabaseUrl: config\.config\.url, session: supabase, publishableKey: config\.config\.publishableKey \}/u);
  assert.match(schedule, /createReservationStore\(POSTONA_RESERVATION_PERSISTENCE_ENABLED, live\)/u);
});

// ---------------------------------------------------------------------------------------------------------------
// The real hook.

async function loadHook({ config = { ok: true, config: { url: 'https://proj.example.test', publishableKey: 'sb_publishable_testkey01' } }, client = untouchedClient(), build = buildReservationPorts } = {}) {
  const source = await read('features/reservations/use-reservation-ports.ts');
  const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const loaded = { exports: {} };
  let memoRuns = 0;
  const stubs = {
    react: { useMemo: (make) => { memoRuns += 1; return make(); } },
    'expo-crypto': {},
    '@/features/reservations/live-reservation-ports': { buildReservationPorts: build },
    '@/features/schedule/reservation-store': { POSTONA_RESERVATION_PERSISTENCE_ENABLED },
    '@/features/schedule/remote-threads-reservation-store': { POSTONA_THREADS_RESERVATION_PERSISTENCE_ENABLED },
    '@/lib/supabase': { getSupabaseConfig: () => config, supabase: client },
  };
  vm.runInNewContext(js, { module: loaded, exports: loaded.exports, require: (name) => { assert.ok(Object.hasOwn(stubs, name), `unexpected import ${name}`); return stubs[name]; } });
  return { hook: loaded.exports.useReservationPorts, memoRuns: () => memoRuns, client };
}

test('the real hook: both gates as G3 set them (OFF), the person\'s client and the public key handed over; no client without a good config; disabled stores, nothing read', async () => {
  const seen = [];
  const spy = (gates, live) => { seen.push({ gates: { ...gates }, live: live && { ...live } }); return buildReservationPorts(gates, live); };
  const { hook, client } = await loadHook({ build: spy });
  const answer = hook();
  assert.equal(answer.x.enabled, false); assert.equal(answer.threads.enabled, false);
  assert.equal(answer.actionOf, reservationErrorAction);
  assert.deepEqual(JSON.parse(JSON.stringify(seen[0].gates)), { x: false, threads: false });
  assert.equal(seen[0].live.supabaseUrl, 'https://proj.example.test');
  assert.equal(seen[0].live.publishableKey, 'sb_publishable_testkey01');
  assert.equal(seen[0].live.session, client);
  assert.equal(client.reads, 0);
  const bad = await loadHook({ build: spy, config: { ok: false, kind: 'missing', reason: 'x' } });
  bad.hook();
  assert.equal(seen[1].live, null);
  const none = await loadHook({ build: spy, client: null });
  none.hook();
  assert.equal(seen[2].live, null);
});

// ---------------------------------------------------------------------------------------------------------------
// Send-now rows and the Threads limit.

test('a send-now row (draftId single:) is not a reservation: labelled, no time change, no 「予約済み」; it can be cancelled; other statuses keep their label', async () => {
  const single = (over = {}) => row('s', { draftId: 'single:abc', ...over });
  const planned = view.xRowView(single());
  assert.equal(planned.label, '即時投稿（送信待ち）');
  assert.equal(planned.canReschedule, false); assert.equal(planned.needsReconfirm, false); assert.equal(planned.canCancel, true);
  assert.equal(view.xRowView(single({ consentState: 'needs_reconfirm' })).needsReconfirm, false);
  assert.equal(view.xRowView(single({ status: 'published' })).label, '投稿済み');
  assert.equal(view.xRowView(single({ status: 'uncertain' })).canCancel, false);
  assert.equal(view.isSendNowRow(row('n')), false);
  assert.equal(view.isSendNowRow(row('n', { draftId: 'x-single:abc' })), false, 'only the prefix');

  const store = scriptedPorts();
  store.answer('x.list', { ok: true, value: [single(), single({ reservationId: 'p', status: 'published', scheduledAt: '2026-11-03T00:30:00Z' }), row('a', { scheduledAt: '2026-11-04T00:30:00Z' })] });
  const h = await mount({ store });
  await h.render();
  let tree = await open(h, '即時投稿 2026-11-02 09:30');
  assert.ok(texts(tree).includes('即時投稿（送信待ち）'));
  assert.equal(texts(tree).filter((text) => text === '予約済み').length, 1, 'only the real reservation');
  assert.equal(texts(tree).filter((text) => text === '即時投稿').length, 1, 'the finished send-now row keeps its kind');
  assert.equal(button(tree, '時刻を変更'), undefined);
  assert.equal(field(tree, '新しい日時'), undefined);
  tree = await press(h, '即時投稿を取り消す');
  assert.equal(store.count('x.cancel'), 0, 'asked twice');
  store.answer('x.cancel', { ok: true, value: single({ status: 'cancelled', revision: 2 }) });
  tree = await press(h, '本当に取り消す');
  assert.deepEqual(store.calls.at(-1), ['x.cancel', 's', 1]);
  assert.ok(has(tree, '即時投稿を取り消しました'));
  // an ordinary row still offers the time change
  tree = await open(h, '予約 2026-11-04 09:30');
  assert.ok(button(tree, '時刻を変更'));
});

test('Threads: the screen says the receipts are this device\'s memory only', async () => {
  const h = await threadsScreen(scriptedPorts());
  assert.ok(has(await h.render(), 'この端末で作成したものだけ'));
  assert.ok(has(h.renderOnce(), 'アプリを閉じると消え'));
});

// ---------------------------------------------------------------------------------------------------------------
// G3's REAL stores (gates passed ON, here only) over a scripted fetch: the HTTP the wiring really produces.

function wired(token = () => jwt('user-A', S1)) {
  const sent = [];
  const queues = {};
  const client = { auth: { getSession: async () => ({ data: { session: { access_token: token() } }, error: null }) } };
  const scripted = async (url, init) => {
    const call = JSON.parse(init.body);
    sent.push({ url, action: call.action, payload: call.payload, apikey: init.headers.apikey, authorization: init.headers.authorization });
    const next = (queues[`${url.includes('threads') ? 'threads' : 'x'}.${call.action}`] ?? []).shift();
    assert.ok(next, `unexpected ${url} ${call.action}`);
    if (next === 'network') throw new TypeError('network down');
    return new Response(JSON.stringify(next.body), { status: next.status });
  };
  return {
    sent,
    actions: () => sent.map((item) => item.action).join(','),
    reply: (name, status, body) => { (queues[name] ??= []).push({ status, body }); },
    down: (name) => { (queues[name] ??= []).push('network'); },
    value: buildReservationPorts({ x: true, threads: true }, { supabaseUrl: 'https://proj.example.test', session: client, publishableKey: 'sb_publishable_testkey01', fetch: scripted }),
  };
}
const wire = (id, over = {}) => ({ ...row(id), batchId: 'b1', mode: 'manual', origin: 'manual', ...over });
const rows = (...list) => ({ ok: true, reservations: list });
const refused = (code) => ({ ok: false, code });
const receiptBody = (state, reservationId = 'th-1') => ({ ok: true, receipt: { reservationId, state, providerPostId: null, outcomeCode: null, afterFreeze: false, simulated: false } });

test('wired: the X list goes to the real function path with the public key and the person\'s token; rows and rules as the store parses them', async () => {
  const w = wired();
  w.reply('x.list', 200, rows(wire('a'), wire('s', { draftId: 'single:abc', scheduledAt: '2026-11-03T00:30:00Z' })));
  const h = await mount({ store: w });
  const tree = await h.render();
  assert.equal(w.sent[0].url, 'https://proj.example.test/functions/v1/postona-x-reservations');
  assert.equal(w.sent[0].apikey, 'sb_publishable_testkey01');
  assert.equal(w.sent[0].authorization, `Bearer ${jwt('user-A', S1)}`);
  assert.equal(w.sent[0].payload.socialAccountId, 'acc-x');
  assert.equal(texts(tree).filter((text) => text === '予約済み').length, 1);
  assert.ok(texts(tree).includes('即時投稿（送信待ち）'));
});

test('wired: 401 stops that token (nothing more is sent); 403 keeps the writes off; 409 re-reads once; 429 changes nothing; each write sent once', async () => {
  // 401 on the list
  let w = wired();
  w.reply('x.list', 401, { message: 'Invalid JWT' });
  let h = await mount({ store: w });
  let tree = await h.render();
  assert.ok(has(tree, 'ログインの有効期限が切れた'));
  assert.equal(w.actions(), 'list');
  assert.equal(button(tree, '最新の状態を読み込む').disabled, true);

  // 403 on a write
  w = wired();
  w.reply('x.list', 200, rows(wire('a')));
  h = await mount({ store: w });
  await h.render();
  tree = await open(h, '予約 2026-11-02 09:30');
  field(tree, '新しい日時').onChangeText('2026-11-05 10:00');
  w.reply('x.reschedule', 403, refused('POSTONA_RESV_SERVICE_NOT_ACTIVE'));
  tree = await press(h, '時刻を変更');
  assert.ok(has(tree, '利用登録が有効でない'));
  assert.equal(button(tree, '時刻を変更').disabled, true);
  assert.equal(w.actions(), 'list,reschedule');

  // 409 stale: the same write never again, one read
  w = wired();
  w.reply('x.list', 200, rows(wire('a')));
  h = await mount({ store: w });
  await h.render();
  tree = await open(h, '予約 2026-11-02 09:30');
  field(tree, '新しい日時').onChangeText('2026-11-05 10:00');
  w.reply('x.reschedule', 409, refused('POSTONA_RESV_STALE_REVISION'));
  w.reply('x.list', 200, rows(wire('a', { revision: 9 })));
  tree = await press(h, '時刻を変更');
  assert.ok(has(tree, '内容が更新されていました'));
  assert.equal(w.actions(), 'list,reschedule,list');
  assert.equal(w.sent[1].payload.expectedRevision, 1);

  // 429: no re-read, no re-send, the row as it was
  w = wired();
  w.reply('x.list', 200, rows(wire('a')));
  h = await mount({ store: w });
  await h.render();
  tree = await open(h, '予約 2026-11-02 09:30');
  await press(h, '予約を取り消す');
  w.reply('x.cancel', 429, {});
  tree = await press(h, '本当に取り消す');
  assert.ok(has(tree, '混み合っている'));
  assert.ok(texts(tree).includes('予約済み'));
  assert.equal(w.actions(), 'list,cancel');
});

test('wired: a write whose answer is lost is never sent again and never reads as done: the store reads back, the screen says "check" and re-reads once', async () => {
  const w = wired();
  w.reply('x.list', 200, rows(wire('a')));
  const h = await mount({ store: w });
  await h.render();
  await open(h, '予約 2026-11-02 09:30');
  await press(h, '予約を取り消す');
  w.down('x.cancel');
  w.reply('x.get', 200, rows(wire('a')));
  w.reply('x.list', 200, rows(wire('a')));
  const tree = await press(h, '本当に取り消す');
  assert.ok(has(tree, '結果を確認できませんでした'));
  assert.equal(w.actions(), 'list,cancel,get,list');
  assert.ok(!has(tree, '予約を取り消しました'));
});

test('wired Threads: saved only by a pending receipt; an uncertain create is kept and never created again; U8 keeps the writes off with no row; receipts read by the same id', async () => {
  const fill = (tree) => { field(tree, 'Threadsの本文').onChangeText('本文'); field(tree, 'Threadsの日時').onChangeText('2026-11-05 10:00'); };
  // saved
  let w = wired();
  w.reply('x.list', 200, rows());
  let h = await mount({ store: w });
  await h.render();
  chip(h.renderOnce(), 'Threads').onPress();
  fill(await h.render());
  w.reply('threads.create', 200, { ok: true });
  w.reply('threads.receipt', 200, receiptBody('pending'));
  let tree = await press(h, 'Threadsに予約する');
  assert.ok(texts(tree).includes('予約済み'));
  assert.equal(w.sent[1].url, 'https://proj.example.test/functions/v1/postona-threads-reservations');
  assert.equal(w.actions(), 'list,create,receipt');

  // uncertain: the answer is lost and the receipt unreadable
  w = wired();
  w.reply('x.list', 200, rows());
  h = await mount({ store: w });
  await h.render();
  chip(h.renderOnce(), 'Threads').onPress();
  fill(await h.render());
  w.down('threads.create');
  w.down('threads.receipt');
  tree = await press(h, 'Threadsに予約する');
  assert.ok(has(tree, 'Threadsに届いたかどうか分かりません'));
  assert.ok(!texts(tree).includes('予約済み'));
  const id = w.sent[1].payload.clientRequestId;
  w.reply('threads.receipt', 200, receiptBody('uncertain'));
  tree = await press(h, '受領票を確認');
  assert.ok(texts(tree).includes('Threadsで確認してください'));
  assert.equal(w.sent.at(-1).payload.clientRequestId, id);
  assert.equal(w.sent.filter((item) => item.action === 'create').length, 1);

  // U8: the publish switch is off
  w = wired();
  w.reply('x.list', 200, rows());
  h = await mount({ store: w });
  await h.render();
  chip(h.renderOnce(), 'Threads').onPress();
  fill(await h.render());
  w.reply('threads.create', 403, refused('POSTONA_THREADS_RESV_PUBLISH_DISABLED'));
  tree = await press(h, 'Threadsに予約する');
  assert.ok(has(tree, 'いまは使えません'));
  assert.ok(!texts(tree).includes('予約済み'));
  assert.equal(button(tree, 'Threadsに予約する').disabled, true);
  assert.equal(w.actions(), 'list,create');
});

test('T39 S-4 the reservations screen: the label from the server\'s read (after a restart too); earlier offers a cancel only; current and unknown say so beside the row; a return reads again', async () => {
  const store = scriptedPorts();
  store.answer('x.list', { ok: true, value: [row('old', { connectionGeneration: 'earlier' }), row('now', { scheduledAt: '2026-11-03T00:30:00Z', connectionGeneration: 'current' }), row('bare', { scheduledAt: '2026-11-04T00:30:00Z' }), row('odd', { scheduledAt: '2026-11-05T00:30:00Z', connectionGeneration: 'later' })] });
  const h = await mount({ store });
  let tree = await h.render();
  assert.ok(texts(tree).includes(xRowGeneration.EARLIER_LABEL));
  assert.ok(has(tree, xRowGeneration.CURRENT_TEXT));
  assert.equal(texts(tree).filter((t) => t === xRowGeneration.UNKNOWN_TEXT).length, 2, 'absent and invalid');
  assert.ok(!texts(tree).includes('予約済み') || texts(tree).filter((t) => t === '予約済み').length === 3, 'the earlier row is not called 予約済み');
  tree = await open(h, `予約 ${view.formatJst('2026-11-02T00:30:00Z')}`);
  assert.ok(has(tree, xRowGeneration.EARLIER_TEXT));
  assert.equal(buttons(tree, '時刻を変更').length, 0);
  assert.equal(buttons(tree, 'この本文で再確認する').length, 0);
  assert.ok(buttons(tree, '予約を取り消す').length === 1, 'a cancel is left');
  assert.equal(store.count('x.list'), 1);
  store.answer('x.list', { ok: true, value: [row('old', { connectionGeneration: 'earlier' }), row('now', { scheduledAt: '2026-11-03T00:30:00Z' })] });
  h.world.refocus += 1;
  tree = await h.render();
  assert.equal(store.count('x.list'), 2, 'a return reads again');
  assert.ok(!has(tree, xRowGeneration.CURRENT_TEXT), 'the latest read has no field for it: not current any more');
  reconnectSignal.markXServiceRestarted('user-A');
  reconnectSignal.clearXServiceRestarted('user-A');
  assert.ok(has(await h.render(), '再開前に保存した予約は'), 'one row has no answer');
  store.answer('x.list', { ok: true, value: [row('old', { connectionGeneration: 'earlier' })] });
  h.world.refocus += 1;
  tree = await h.render();
  assert.ok(!has(tree, '再開前に保存した予約は'), 'every row answered');
  reconnectSignal.forgetXReconnectedAfterRestart('user-A');
});

// ---- G1 TASK 46 (G2 #10): the date input a Japanese keyboard types ----------------------------------------------------------------
test('T46 time input: full-width digits, 「ー」 / dashes, 「：」 and the ideographic space read as the same time; every old refusal stays', () => {
  const ok = '2026-11-01T09:30:00+09:00';
  for (const text of ['２０２６－１１－０１　０９：３０', '2026ー11ー01 09:30', '2026−11−01 09:30', '2026‐11‐01 09:30', '2026–11–01 09:30', ' 2026-11-01  09:30 ', '２０２６-１１-０１ ０９:３０']) {
    assert.deepEqual(view.parseJstInput(text, NOW), { ok: true, iso: ok }, text);
  }
  for (const text of ['2026-11-01T09:30', '2026/11/01 09:30', '２０２６／１１／０１ ０９：３０', '', '　', '2026-11-1 9:30', '２０２６-１１-１ ９:３０', '2026-11-01 09:30:00', '2026年11月01日 09時30分',
    '2026-11-01 09:30 +09:00', '2026-11-01 0930', '2026~11~01 09:30', '2026_11_01 09:30']) {
    assert.equal(view.parseJstInput(text, NOW).ok, false, text);
  }
  assert.match(view.parseJstInput('２０２６－０２－３０　０９：００', NOW).message, /ありません/u);
  assert.match(view.parseJstInput('２０２６－１１－０１　２４：００', NOW).message, /ありません/u);
  assert.match(view.parseJstInput('２０２６－１０－３１　０８：５９', NOW).message, /これから/u, 'JST: 08:59 JST is 23:59 UTC the day before NOW');
  assert.equal(view.parseJstInput('２０２６－１０－３１　０９：０１', NOW).ok, true);
  assert.equal(view.normalizeJstInput('２０２６ー１１ー０１　０９：３０'), '2026-11-01 09:30');
  assert.deepEqual(view.DATE_TIME_INPUT_PROPS, { keyboardType: 'numbers-and-punctuation', autoCorrect: false, autoCapitalize: 'none', spellCheck: false });
});

test('T46 reservations screen: the same keyboard props and hint on 新しい日時 / Threadsの日時; a full-width new time moves the row to the same instant', async () => {
  const store = scriptedPorts(); store.answer('x.list', { ok: true, value: [row('t46', { revision: 3 })] });
  const h = await mount({ store }); await h.render();
  let tree = await open(h, '予約 2026-11-02 09:30');
  const f = field(tree, '新しい日時');
  assert.deepEqual([f.keyboardType, f.autoCorrect, f.autoCapitalize, f.spellCheck], ['numbers-and-punctuation', false, 'none', false]);
  assert.ok(has(tree, view.DATE_TIME_HINT));
  f.onChangeText('２０２６－１１－０５　１０：００');
  store.answer('x.reschedule', { ok: true, value: row('t46', { revision: 4, scheduledAt: '2026-11-05T01:00:00.000Z' }) });
  store.answer('x.list', { ok: true, value: [row('t46', { revision: 4, scheduledAt: '2026-11-05T01:00:00.000Z' })] });
  tree = await press(h, '時刻を変更');
  const sent = store.calls.find((c) => c[0] === 'x.reschedule');
  assert.ok(JSON.stringify(sent).includes('2026-11-05T10:00:00+09:00'), JSON.stringify(sent));
  const source = await readFile(new URL('../src/app/reservations/index.tsx', import.meta.url), 'utf8');
  for (const label of ['新しい日時', 'Threadsの日時']) assert.match(source, new RegExp(`accessibilityLabel="${label}"[^\\n]*\\{\\.\\.\\.DATE_TIME_INPUT_PROPS\\}`, 'u'), label);
});

// A hand-picked time can collide with a slot that arrived after opening the editor.
const editTime = '2026-11-05 10:00';
const originalSlot = row('editing', { revision: 7 });
const lateAiSlot = row('ai-after-open', {
  scheduledAt: '2026-11-05T00:45:00Z', consentState: 'ai_owner_opt_in', body: null,
});
const aiLabel = '予約 2026-11-05 09:45';

async function conflictRead(response, hold = false) {
  const store = scriptedPorts();
  store.answer('x.list', { ok: true, value: [originalSlot] });
  const h = await mount({ store, accounts: [xAccount('acc-1'), xAccount('acc-2')] });
  await h.render();
  const tree = await open(h, '予約 2026-11-02 09:30');
  assert.equal(rowPress(tree, aiLabel), undefined);
  field(tree, '新しい日時').onChangeText(editTime);
  store.answer('x.reschedule', { ok: false, code: 'POSTONA_RESV_SLOT_CONFLICT' });
  store.answer('x.list', response, hold);
  const after = await press(h, '時刻を変更');
  assert.equal(store.count('x.reschedule'), 1);
  assert.equal(store.count('x.list'), 2, 'one initial list and exactly one conflict read');
  return { h, store, after };
}

test('H2-28 X conflict: show the AI slot added since entry and keep the open edit, no repeat write', async () => {
  const { h, store, after } = await conflictRead({ ok: true, value: [lateAiSlot, { ...originalSlot }] });
  assert.ok(rowPress(after, aiLabel));
  assert.ok(has(after, 'AI自動予約'));
  assert.ok(has(after, '近い時刻にAIの予定があるかもしれません。別の時刻を選んでください。'));
  assert.equal(field(after, '新しい日時').value, editTime);
  assert.deepEqual(store.calls.map(([action]) => action), ['x.list', 'x.reschedule', 'x.list']);
  await h.render();
  assert.equal(store.calls.length, 3);
});

test('H2-28 X conflict: changed revision, changed time, a claim or a missing target interrupts the edit', async () => {
  for (const change of [{ revision: 8 }, { scheduledAt: '2026-11-04T00:00:00Z' }, { status: 'claimed' }, null]) {
    const rows = change ? [{ ...originalSlot, ...change }, lateAiSlot] : [lateAiSlot];
    const { after, store } = await conflictRead({ ok: true, value: rows });
    assert.ok(has(after, '編集を中断'));
    assert.ok(has(after, editTime));
    assert.equal(field(after, '新しい日時'), undefined);
    assert.equal(store.count('x.reschedule'), 1);
  }
});

test('H2-28 X conflict: failed list is unknown; only an explicit read restores the unchanged edit', async () => {
  const { h, store, after } = await conflictRead({ ok: false, code: 'NETWORK_ERROR' });
  assert.ok(has(after, '予約があるかどうかを確認できていません'));
  assert.ok(!has(after, 'AIの予定'));
  assert.ok(!has(after, 'このアカウントの予約はありません'));
  assert.equal(rowPress(after, '予約 2026-11-02 09:30'), undefined);
  assert.equal(field(after, '新しい日時'), undefined);
  store.answer('x.list', { ok: true, value: [originalSlot, lateAiSlot] });
  const next = await press(h, '最新の状態を読み込む');
  assert.ok(!has(next, '予約があるかどうかを確認できていません'));
  assert.equal(field(next, '新しい日時').value, editTime);
  assert.equal(store.count('x.list'), 3);
  assert.equal(store.count('x.reschedule'), 1);
});

test('H2-28 X conflict: a late list cannot cross accounts or another login of the same user', async () => {
  for (const change of ['account', 'session', 'person']) {
    const { h, store, after } = await conflictRead({ ok: true, value: [originalSlot, lateAiSlot] }, true);
    assert.ok(!has(after, '下の一覧を確認してください'));
    assert.ok(!has(after, '編集を中断'));
    assert.ok(!has(after, '最新の状態を読み込みます'));
    assert.equal(rowPress(after, '予約 2026-11-02 09:30'), undefined, 'no stale list during the pending read');
    assert.ok(!has(after, 'このアカウントの予約はありません'));
    store.answer('x.list', { ok: true, value: [] });
    if (change === 'account') chip(h.renderOnce(), '@acc-2').onPress();
    else {
      if (change === 'person') h.world.userId = 'user-B';
      h.world.token = jwt(h.world.userId, S2);
    }
    await h.render();
    await store.release();
    const tree = await h.render();
    assert.ok(has(tree, 'このアカウントの予約はありません'));
    assert.equal(rowPress(tree, aiLabel), undefined);
    assert.ok(!has(tree, 'AIの予定') && !has(tree, editTime));
    assert.equal(store.count('x.list'), 3);
    assert.equal(store.count('x.reschedule'), 1);
  }
});
