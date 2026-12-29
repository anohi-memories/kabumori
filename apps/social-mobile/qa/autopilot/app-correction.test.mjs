import * as boundedAuth from '../../src/domain/auth-reply.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as wire from '../../src/features/autopilot/wire.ts';
import * as contract from '../../src/features/autopilot/contract.ts';
import * as flow from '../../src/features/autopilot/start-flow.ts';
import * as entry from '../../src/features/autopilot/app-entry.ts';
import { scopedAutopilotPort } from '../../src/features/autopilot/scope-port.ts';
import { AutopilotFixture, initialSettings, QA_TERMS, samplePosts } from './fixture.ts';

const clone = (value) => JSON.parse(JSON.stringify(value));
const initial = new AutopilotFixture('enable-fails').snapshot();
const input = {
  provider: 'x',
  settings: initialSettings,
  expectedSettingsVersion: 2,
  termsVersion: QA_TERMS.version,
};
const text = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
function load(rel, stubs, globals = {}) {
  const code = ts.transpileModule(text(rel), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    URL,
    ...globals,
    require: (name) => {
      assert.ok(Object.hasOwn(stubs, name), `unexpected import ${name}`);
      return stubs[name];
    },
  });
  return mod.exports;
}
function mountSession(port, overview = initial, initialPage = 'settings') {
  const slots = [];
  let cursor = 0;
  let effects = [];
  let now = 1_000;
  const timers = new Map();
  const listeners = new Set();
  const appState = {
    currentState: 'active',
    addEventListener(_name, fn) {
      listeners.add(fn);
      return { remove: () => listeners.delete(fn) };
    },
  };
  class Clock extends Date { static now() { return now; } }
  const react = {
    useEffectEvent(fn) {
      const i = cursor++;
      if (!(i in slots)) {
        const slot = { fn, call: (...args) => slot.fn(...args) };
        slots[i] = slot;
      }
      slots[i].fn = fn;
      return slots[i].call;
    },
    useState(init) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init;
      return [slots[i], (v) => {
        slots[i] = typeof v === 'function' ? v(slots[i]) : v;
      }];
    },
    useMemo(fn, deps) {
      const i = cursor++;
      const prev = slots[i];
      if (!prev || deps.some((d, j) => !Object.is(d, prev.deps[j]))) slots[i] = { deps, value: fn() };
      return slots[i].value;
    },
    useRef(value) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = { current: value };
      return slots[i];
    },
    useEffect(fn, deps) {
      const i = cursor++;
      const prev = slots[i];
      if (!prev || deps.some((d, j) => !Object.is(d, prev.deps[j]))) {
        prev?.cleanup?.();
        slots[i] = { deps };
        effects.push([i, fn]);
      }
    },
  };
  const mod = load('../../src/features/autopilot/session.ts', {
    'react': react,
    './contract.ts': contract,
    './wire.ts': wire,
    './start-flow.ts': flow,
  }, {
    Date: Clock,
    setTimeout(fn, delay) {
      timers.set(fn, now + delay);
      return fn;
    },
    clearTimeout(handle) { timers.delete(handle); },
  });
  return {
    readSlots: mod.readSlots,
    timerCount() { return timers.size; },
    advance(ms) {
      now += ms;
      for (const [fn, at] of timers) {
        if (at <= now) {
          timers.delete(fn);
          fn();
        }
      }
    },
    foreground() {
      for (const state of ['background', 'active']) {
        appState.currentState = state;
        for (const fn of listeners) fn(state);
      }
    },
    activeEvent() { for (const fn of listeners) fn('active'); },
    render() {
      cursor = 0;
      const value = mod.useAutopilotSession(port, {
        initialOverview: overview,
        initialPage,
        foregroundSource: appState,
      });
      const pending = effects;
      effects = [];
      for (const [i, fn] of pending) slots[i].cleanup = fn();
      return value;
    },
    unmount() {
      for (const slot of slots) slot?.cleanup?.();
    },
  };
}

test('actual session hook retains input on refusal, clears consent and rereads once', async () => {
  const calls = [];
  const fresh = clone(initial);
  fresh.terms = { version: 'new-version', text: 'new terms' };
  fresh.providers[0].settingsVersion = 3;
  const port = {
    saveSettingsWithConsent: async (value) => {
      calls.push(['save', clone(value)]);
      return { kind: 'refused', code: 'TERMS_CHANGED' };
    },
    enable: async () => {
      calls.push(['enable']);
      return { kind: 'applied' };
    },
    readOverview: async () => {
      calls.push(['read']);
      return fresh;
    },
  };
  const h = mountSession(port);
  const typed = {
    ...initialSettings,
    theme: '入力したテーマ',
    tone: '入力した口調',
    perDay: 4,
    start: '07:05',
    end: '18:12',
  };
  h.render().updateDraft(typed);
  h.render().consent();
  assert.equal(h.render().agreed, true);
  await h.render().start();
  let current = h.render();
  assert.deepEqual(clone(current.draft), typed);
  assert.equal(current.agreed, false);
  current.chooseProvider('x');
  assert.deepEqual(clone(h.render().draft), typed);
  assert.equal(current.overview.terms.version, 'new-version');
  assert.equal(current.overview.providers[0].settingsVersion, 3);
  assert.deepEqual(calls.map((c) => c[0]), ['save', 'read']);
  assert.equal(calls[0][1].termsVersion, QA_TERMS.version);
  assert.match(current.feedback, /同意の内容が新しく/);
  assert.deepEqual(clone(current.slotTimes), ['07:05', '10:47', '14:29', '18:12']);
  await current.refresh();
  current = h.render();
  assert.deepEqual(clone(current.draft), typed);
  h.unmount();
});
test('refused ON reads exactly once and keeps draft even when readback fails', async () => {
  const calls = [];
  const port = {
    saveSettingsWithConsent: async () => {
      calls.push('save');
      return { kind: 'applied' };
    },
    enable: async () => {
      calls.push('enable');
      return { kind: 'refused', code: 'STOPPED' };
    },
    readOverview: async () => {
      calls.push('read');
      throw Error('fixture');
    },
  };
  const h = mountSession(port);
  const typed = { ...initialSettings, theme: '残す入力' };
  h.render().updateDraft(typed);
  h.render().consent();
  await h.render().start();
  const result = h.render();
  assert.deepEqual(clone(result.draft), typed);
  assert.equal(result.agreed, false);
  assert.equal(result.overview, null);
  assert.match(result.feedback, /確認できませんでした/);
  assert.deepEqual(calls, ['save', 'enable', 'read']);
  h.unmount();
});

test('slot_times_v2 design table, 43 independent cases', () => {
  const data = JSON.parse(text('../../../../docs/postona/m4/m4b-app/slot-times-cases.json'));
  assert.equal(data.cases.length, 43);
  for (const { case: name, frequency, posting_window, expected } of data.cases) {
    assert.deepEqual(
      wire.slotTimesPreview(frequency.perDay, posting_window.start, posting_window.end),
      expected,
      name,
    );
  }
});
test('one malformed row keeps neighboring posts and strips untrusted details', () => {
  const good = samplePosts.find((p) => p.state === 'posted');
  const invalid = {
    ref: 'internal-reservation-id',
    provider: 'unknown',
    state: 'posted',
    at: 'bad',
    reason: 'PRIVATE_ERROR',
    body: 'PRIVATE_BODY',
  };
  const decoded = wire.decodePosts({ posts: [good, invalid, samplePosts[0]], truncated: false });
  assert.equal(decoded.posts.length, 3);
  assert.deepEqual(decoded.posts[0], good);
  assert.deepEqual(decoded.posts[1], {
    ref: 'unconfirmed:1',
    provider: null,
    at: null,
    state: 'checking',
    reason: 'PROVIDER_UNKNOWN',
    body: null,
  });
  assert.deepEqual(decoded.posts[2], samplePosts[0]);
  assert.deepEqual(wire.decodePosts(decoded), decoded, 'server/client projection is idempotent');
  assert.equal(contract.postLabel(decoded.posts[1].state).label, '確認中');
  assert.equal(contract.providerName(decoded.posts[1].provider), 'SNS未確認');
  assert.equal(contract.japanTime(decoded.posts[1].at), '時刻未確認');
  assert.ok(!JSON.stringify(decoded).includes('PRIVATE_BODY'));
  assert.equal(
    wire.decodePosts({ posts: [good, good], truncated: false }).posts[1].state,
    'checking',
  );
});

test('disabled direct route renders preparation without loading any connected module', () => {
  let connected = 0, target;
  const jsx = (type, props) => ({ type, props });
  const stubs = {
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react': { lazy: (loader) => ({ loader }), Suspense: 'Suspense' },
    'expo-router': { useRouter: () => ({ dismissTo: (href) => { target = href; } }) },
    'react-native': { Text: 'Text' },
    '@/components/ui': { Screen: 'Screen', styles: { muted: {} } },
    '@/features/autopilot/app-entry': entry,
  };
  Object.defineProperty(stubs, '@/features/autopilot/enabled-page', {
    get() {
      connected++;
      throw Error('connected module must not load');
    },
  });
  const route = load('../../src/app/autopilot/index.tsx', stubs);
  const tree = route.default();
  assert.equal(entry.POSTONA_AUTOPILOT_APP_ENABLED, false);
  assert.match(tree.props.children[0].props.children, /自動投稿は準備中.*ホーム/u);
  tree.props.children[1].props.onPress();
  assert.equal(target, '/');
  assert.equal(connected, 0);
  const home = text('../../src/app/(tabs)/index.tsx');
  assert.match(
    home,
    /\{POSTONA_AUTOPILOT_APP_ENABLED \? \([\s\S]*?href="\/autopilot"[\s\S]*?\) : null\}/u,
  );
});
const login = (user, id) => ({
  user: { id: user, is_anonymous: false },
  access_token: 'e30.' + btoa(JSON.stringify({ sub: user, session_id: id })).replace(/=/g, '') +
    '.sig',
});
test('route scope uses only current verified personal brand and login', () => {
  const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
  const L1 = '33333333-3333-4333-8333-333333333333', L2 = '44444444-4444-4444-8444-444444444444';
  const a = {
    session: login(A, L1),
    status: 'ready',
    verifiedWorkspaceId: 'a',
    snapshotPersonalId: 'a',
    selectedBrandId: 'a',
  };
  assert.equal(entry.autopilotScope(a).brand, 'a');
  for (
    const over of [
      { session: null },
      { status: 'loading' },
      { verifiedWorkspaceId: null },
      { snapshotPersonalId: 'b' },
      { selectedBrandId: 'b' },
      { session: { ...login(A, L1), user: { id: B } } },
      { session: { ...login(A, L1), user: { id: A, is_anonymous: true } } },
    ]
  ) {
    assert.equal(entry.autopilotScope({ ...a, ...over }), null);
  }
  assert.notEqual(
    entry.autopilotScope(a).sessionKey,
    entry.autopilotScope({ ...a, session: login(A, L2) }).sessionKey,
  );
  assert.notEqual(
    entry.autopilotScope(a).sessionKey,
    entry.autopilotScope({ ...a, session: login(B, L1) }).sessionKey,
  );
});
test('in-flight former scope responses and unsent continuation are fenced', async () => {
  let epoch = {};
  const oldEpoch = epoch;
  let resolveRead, resolveSave;
  const calls = [];
  const old = scopedAutopilotPort({
    readOverview: () => {
      calls.push('old-read');
      return new Promise((r) => {
        resolveRead = r;
      });
    },
    saveSettingsWithConsent: () => {
      calls.push('old-save');
      return new Promise((r) => {
        resolveSave = r;
      });
    },
    enable: async () => {
      calls.push('old-enable');
      return { kind: 'applied' };
    },
  }, () => epoch === oldEpoch);
  const staleRead = old.readOverview();
  const staleStart = flow.startAutopilot(old, input);
  epoch = {};
  const nextEpoch = epoch;
  const fresh = clone(initial);
  fresh.providers[0].accountHandle = '@new-scope';
  const next = scopedAutopilotPort({ readOverview: async () => fresh }, () => epoch === nextEpoch);
  assert.equal((await next.readOverview()).providers[0].accountHandle, '@new-scope');
  resolveRead(initial);
  resolveSave({ kind: 'applied' });
  await assert.rejects(staleRead, /SCOPE_CHANGED/);
  assert.deepEqual(await staleStart, { kind: 'read_failed', overview: null });
  assert.deepEqual(calls, ['old-read', 'old-save']);
  await assert.rejects(old.readOverview(), /SCOPE_CHANGED/);
  assert.deepEqual(calls, ['old-read', 'old-save']);
});

test('future enabled app host passes own workspace/token and routes to existing connection page', async () => {
  const user = '11111111-1111-4111-8111-111111111111';
  const auth = login(user, '33333333-3333-4333-8333-333333333333');
  let selected = 'personal-brand', reloads = 0;
  const pushes = [];
  const jsx = (type, props) => ({ type, props });
  const Dashboard = 'ConnectedAutopilotPanel';
  const stubs = {
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react': { useCallback: (fn) => fn },
    'expo-router': {
      Stack: { Screen: 'Stack.Screen' },
      useRouter: () => ({ push: (path) => pushes.push(path) }),
    },
    'react-native': { View: 'View', Text: 'Text' },
    '@/components/ui': { Screen: 'Screen', styles: { muted: {} } },
    '@/providers/auth-provider': { useAuth: () => ({ session: auth }) },
    '@/providers/data-provider': {
      useDataStatus: () => ({
        status: 'ready', reload: () => { reloads++; },
        snapshot: { personalWorkspaceId: 'personal-brand', workspace: { id: 'personal-brand' } },
      }),
    },
    '@/providers/active-account-provider': {
      useActiveAccount: () => ({ activeAccount: { brandId: selected } }),
    },
    '@/features/personal-workspace/personal-workspace-provider': {
      usePersonalWorkspace: () => ({ view: { kind: 'ready', workspaceId: 'personal-brand' } }),
    },
    '@/domain/auth-reply': boundedAuth,
    '@/lib/supabase': {
      supabase: { auth: { getSession: async () => ({ data: { session: auth } }) } },
      getSupabaseConfig: () => ({
        ok: true,
        config: { url: 'https://example.invalid', publishableKey: 'sb_publishable_fixture' },
      }),
    },
    './connected-panel.tsx': { ConnectedAutopilotPanel: Dashboard },
    './app-entry.ts': { ...entry, POSTONA_AUTOPILOT_APP_ENABLED: true },
    './wire.ts': wire,
  };
  const { EnabledAutopilotPage } = load('../../src/features/autopilot/enabled-page.tsx', stubs);
  const page = EnabledAutopilotPage();
  const connected = page.props.children.find((child) => child.type === Dashboard);
  assert.equal(connected.props.brand, 'personal-brand');
  assert.equal(await connected.props.getAccessToken(), auth.access_token);
  connected.props.onConnection('x');
  connected.props.onConnection('threads');
  assert.deepEqual(pushes, ['/accounts', '/accounts']);
  assert.equal(reloads, 2, 'refresh stale shared connection state on both paths');
  selected = 'another-brand';
  assert.equal(EnabledAutopilotPage().type, 'Screen');
  const panel = text('../../src/features/autopilot/connected-panel.tsx');
  assert.match(panel, /key=\{scopeKey\}/u);
  assert.match(panel, /scopedAutopilotPort\(connected, isCurrent\)/u);
});


test('connected keyed mounts reject old user/brand replies after logout and A-B-A', async () => {
  const pending = [];
  const calls = [];
  const jsx = (type, props, key) => ({ type, props, key });
  let effects = [];
  const fixtureTransport = {
    createAutopilotFetchTransport: () => ({}),
    createAutopilotPort: ({ brand, getAccessToken }) => ({
      readOverview: async () => {
        const token = await getAccessToken();
        calls.push([brand, token]);
        return new Promise((resolve) => pending.push(resolve));
      },
    }),
  };
  const { ConnectedAutopilotPanel } = load('../../src/features/autopilot/connected-panel.tsx', {
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react': { useState: (init) => [init()], useLayoutEffect: (fn) => effects.push(fn) },
    './panel.tsx': { AutopilotPanel: 'Panel' },
    './port.ts': fixtureTransport,
    './scope-port.ts': { scopedAutopilotPort },
  });
  function mount(brand, sessionKey) {
    const wrapper = ConnectedAutopilotPanel({ brand, sessionKey, supabaseUrl: 'https://example.invalid', anonKey: 'sb_publishable_fixture', getAccessToken: async () => sessionKey, onConnection() {} });
    const panel = wrapper.type(wrapper.props);
    const cleanups = effects.splice(0).map((fn) => fn());
    return { key: wrapper.key, port: panel.props.port, close: () => cleanups.forEach((fn) => fn?.()) };
  }
  const a1 = mount('brand-a', 'login-a');
  const oldA = a1.port.readOverview();
  await new Promise(setImmediate);
  a1.close(); // logout or unmount before B
  const b = mount('brand-b', 'login-b');
  assert.notEqual(a1.key, b.key);
  const oldB = b.port.readOverview();
  await new Promise(setImmediate);
  b.close();
  const a2 = mount('brand-a', 'login-a');
  assert.equal(a1.key, a2.key);
  const newest = a2.port.readOverview();
  await new Promise(setImmediate);
  pending[0]({ owner: 'old-a' });
  pending[1]({ owner: 'old-b' });
  pending[2]({ owner: 'current-a' });
  await assert.rejects(oldA, /SCOPE_CHANGED/);
  await assert.rejects(oldB, /SCOPE_CHANGED/);
  assert.deepEqual(await newest, { owner: 'current-a' });
  await assert.rejects(a1.port.readOverview(), /SCOPE_CHANGED/);
  assert.deepEqual(calls, [['brand-a', 'login-a'], ['brand-b', 'login-b'], ['brand-a', 'login-a']]);
  a2.close();
});

test('history immediately clears on page change and rereads, ignoring late former history', async () => {
  const reads = [];
  const h = mountSession({ readPosts: () => new Promise((resolve) => reads.push(resolve)) });
  h.render().navigate('history');
  assert.equal(h.render().posts, null);
  const first = { posts: [samplePosts[0]], truncated: false };
  reads[0](first);
  await Promise.resolve();
  assert.deepEqual(h.render().posts, first);
  h.render().navigate('home');
  assert.equal(h.render().posts, null);
  h.render().navigate('history');
  assert.equal(h.render().posts, null);
  h.render().navigate('home');
  h.render();
  h.render().navigate('history');
  assert.equal(h.render().posts, null);
  reads[1](first);
  await Promise.resolve();
  assert.equal(h.render().posts, null);
  const last = { posts: [], truncated: false };
  reads[2](last);
  await Promise.resolve();
  assert.deepEqual(h.render().posts, last);
  h.unmount();
});


test('initial live panel reads once and blocks edits until the reply', async () => {
  let resolveOverview;
  let count = 0;
  const h = mountSession({ readOverview: () => {
    count++;
    return new Promise((resolve) => { resolveOverview = resolve; });
  } }, null);
  assert.equal(h.render().busy, true);
  h.render().chooseProvider('threads');
  assert.equal(h.render().provider, 'x');
  assert.equal(count, 1);
  resolveOverview(initial);
  await new Promise(setImmediate);
  assert.equal(h.render().busy, false);
  assert.deepEqual(h.render().overview, initial);
  assert.equal(count, 1);
  h.unmount();
});


function mountPanel(h, port, onConnection = () => {}, onManage) {
  const jsx = (type, props) => ({ type, props });
  const runtime = { jsx, jsxs: jsx, Fragment: 'Fragment' };
  const rn = { Text: 'Text', View: 'View', Pressable: 'Pressable', ScrollView: 'ScrollView', TextInput: 'TextInput', StyleSheet: { create: (value) => value }, Alert: { alert() { throw Error('unexpected alert'); } } };
  const theme = load('../../src/constants/theme.ts', {});
  const ui = load('../../src/components/ui.tsx', { 'react/jsx-runtime': runtime, 'react-native': rn, '@/constants/theme': theme });
  const screens = load('../../src/features/autopilot/screens.tsx', { 'react/jsx-runtime': runtime, 'react-native': rn, 'react': { useRef: (value) => ({ current: value }) }, '@/constants/theme': theme, '@/components/ui': ui, './contract.ts': contract, './wire.ts': wire });
  const { AutopilotPanel } = load('../../src/features/autopilot/panel.tsx', { 'react/jsx-runtime': runtime, 'react-native': rn, '@/constants/theme': theme, './screens.tsx': screens, './session.ts': { pages: ['home', 'settings', 'history', 'stop'], useAutopilotSession: () => h.render() } });
  function expand(node) {
    if (Array.isArray(node)) return node.map(expand);
    if (!node || typeof node !== 'object') return node;
    if (typeof node.type === 'function') return expand(node.type(node.props));
    return { ...node, props: { ...node.props, children: expand(node.props.children) } };
  }
  function content(node) {
    if (Array.isArray(node)) return node.map(content).join('');
    if (node && typeof node === 'object') return content(node.props.children);
    return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
  }
  function find(node, predicate) {
    if (Array.isArray(node)) return node.map((child) => find(child, predicate)).find(Boolean);
    if (!node || typeof node !== 'object') return undefined;
    return predicate(node) ? node : find(node.props.children, predicate);
  }
  function render() { return expand(AutopilotPanel({ port, onConnection, onManage })); }
  function press(label, role) {
    const button = find(render(), (node) => node.type === 'Pressable' && (!role || node.props.accessibilityRole === role) && content(node) === label);
    assert.ok(button, `Missing ${label}`);
    assert.notEqual(button.props.disabled, true);
    button.props.onPress();
  }
  return { render, content, press };
}

test('offline preview panel navigates and operates all four real screen components', async () => {
  const fixture = new AutopilotFixture('normal');
  const h = mountSession(fixture, fixture.snapshot(), 'home');
  const { render, content, press } = mountPanel(h, fixture);
  assert.match(content(render()), /AI自動運用/);
  await new Promise(setImmediate);
  press('設定・同意', 'tab');
  assert.match(content(render()), /自動運用の設定/);
  press('4回');
  assert.equal(h.render().draft.perDay, 4);
  press('予定・履歴', 'tab');
  render();
  await new Promise(setImmediate);
  assert.match(content(render()), /今日の予定と履歴/);
  assert.match(content(render()), /午後のお茶の時間/);
  press('停止・再開', 'tab');
  assert.match(content(render()), /一時停止・再開/);
  press('すべて一時停止する');
  await new Promise(setImmediate);
  assert.equal(fixture.snapshot().stopAll, true);
  press('すべて再開する');
  await new Promise(setImmediate);
  assert.equal(fixture.snapshot().stopAll, true);
  assert.match(content(render()), /予定の時刻から6時間以内/u);
  press('このまま再開する');
  await new Promise(setImmediate);
  assert.equal(fixture.snapshot().stopAll, false);
  press('ホーム', 'tab');
  assert.match(content(render()), /AI自動運用/);
  h.unmount();
});


test('page entries and genuine foreground transitions reread once with a 30-second guard', async () => {
  const fixture = new AutopilotFixture('normal');
  let count = 0;
  const port = { readOverview: async () => { count++; return fixture.snapshot(); } };
  const h = mountSession(port, fixture.snapshot(), 'home');
  h.render();
  await new Promise(setImmediate);
  assert.equal(count, 1);
  h.render().navigate('stop'); h.render();
  h.foreground(); h.activeEvent();
  assert.equal(count, 1);
  h.advance(30_000);
  h.render().navigate('home'); h.render();
  assert.equal(count, 1);
  h.advance(1);
  h.foreground(); h.foreground(); h.activeEvent();
  await new Promise(setImmediate);
  assert.equal(count, 2);
  h.advance(30_001);
  h.render().navigate('stop'); h.render();
  await new Promise(setImmediate);
  assert.equal(count, 3);
  h.advance(60_000);
  h.render();
  assert.equal(count, 3, 'no periodic polling');
  h.unmount(); h.foreground();
  assert.equal(count, 3, 'logout/unmount leaves no foreground read');
});

test('foreground read preserves draft and consent, then clears consent only for changed revision', async () => {
  const original = new AutopilotFixture('normal').snapshot();
  let next = original;
  let fail = false;
  let count = 0;
  const h = mountSession({ readOverview: async () => { count++; if (fail) throw Error('fixture'); return clone(next); } }, original);
  const typed = { ...initialSettings, theme: '入力中のテーマ', perDay: 5 };
  h.render().updateDraft(typed); h.render().consent(); h.render();
  h.foreground(); await new Promise(setImmediate);
  assert.equal(h.render().agreed, true);
  assert.deepEqual(clone(h.render().draft), typed);
  h.advance(30_001); fail = true;
  h.foreground(); await new Promise(setImmediate);
  assert.equal(h.render().overview, null);
  assert.equal(h.render().agreed, true);
  assert.deepEqual(clone(h.render().draft), typed);
  assert.match(h.render().feedback, /確認できませんでした/);
  h.advance(30_001); fail = false;
  h.foreground(); await new Promise(setImmediate);
  assert.equal(h.render().agreed, true);
  h.advance(30_001); next = clone(original); next.providers[0].settingsVersion++;
  h.foreground(); await new Promise(setImmediate);
  assert.equal(h.render().agreed, false);
  assert.equal(h.render().overview.providers[0].settingsVersion, next.providers[0].settingsVersion);
  assert.deepEqual(clone(h.render().draft), typed);
  assert.equal(count, 4);
  h.render().consent(); h.render();
  h.advance(30_001); next = clone(next); next.terms.version = 'NEW_TERMS';
  h.foreground(); await new Promise(setImmediate);
  assert.equal(h.render().agreed, false);
  assert.deepEqual(clone(h.render().draft), typed);
  h.unmount();
});

test('foreground during pending write or history read adds zero overview reads', async () => {
  const fixture = new AutopilotFixture('normal');
  let count = 0, resolveWrite, resolvePosts;
  const port = {
    setStopped: () => new Promise((resolve) => { resolveWrite = resolve; }),
    readOverview: async () => { count++; return fixture.snapshot(); },
    readPosts: () => new Promise((resolve) => { resolvePosts = resolve; }),
  };
  const h = mountSession(port, fixture.snapshot(), 'settings');
  const pending = h.render().setStopped('all', true);
  h.render(); h.advance(60_000); h.foreground();
  assert.equal(count, 0);
  resolveWrite({ kind: 'applied' }); await pending;
  h.render(); h.foreground();
  assert.equal(count, 1, 'only write readback');
  h.advance(30_001); h.render().navigate('history'); h.render();
  h.foreground(); assert.equal(count, 1);
  resolvePosts({ posts: [], truncated: false }); await new Promise(setImmediate);
  h.foreground(); await new Promise(setImmediate);
  assert.equal(count, 2);
  h.unmount();
});


test('overview accepts absent and malformed reconnectSoon without disturbing other fields', () => {
  const snapshot = new AutopilotFixture('reconnect-soon').snapshot();
  for (const value of [undefined, null, 'true', 1, {}, [], false, true]) {
    const raw = clone(snapshot);
    raw.providers[0].reconnectSoon = true;
    if (value === undefined) delete raw.providers[1].reconnectSoon;
    else raw.providers[1].reconnectSoon = value;
    const decoded = wire.decodeOverview(raw);
    const expected = clone(snapshot);
    expected.providers[1].reconnectSoon = value === true;
    assert.deepEqual(decoded, expected);
    assert.equal(decoded.providers[0].reconnectSoon, false);
    assert.deepEqual(wire.decodeOverview(decoded), decoded);
  }
});

test('Threads notice on home and selected settings follows confirmed reads and existing connection callback', async () => {
  const fixture = new AutopilotFixture('reconnect-soon');
  const baseline = fixture.snapshot();
  let next = clone(baseline), fail = false, count = 0;
  const connection = [];
  const port = { readOverview: async () => {
    count++;
    if (fail) throw Error('fixture read unavailable');
    return wire.decodeOverview(clone(next));
  } };
  const h = mountSession(port, baseline, 'home');
  const { content, render, press } = mountPanel(h, port, (provider) => connection.push(provider));
  const message = /もうすぐ接続が切れます。再接続してください/;
  assert.match(content(render()), message);
  await new Promise(setImmediate);
  press('接続を確認');
  assert.deepEqual(connection, ['threads']);
  press('設定・同意', 'tab');
  assert.doesNotMatch(content(render()), message, 'X settings never shows Threads notice');
  press('Threads');
  assert.match(content(render()), message);
  press('接続を確認');
  assert.deepEqual(connection, ['threads', 'threads']);
  const draft = { ...initialSettings, theme: '入力中のテーマ', perDay: 4 };
  h.render().updateDraft(draft); h.render().consent();
  assert.equal(h.render().agreed, true);
  h.advance(90_000);
  assert.match(content(render()), message, 'elapsed time alone never hides notice');
  assert.equal(count, 1, 'no new polling');
  next.providers[0].reconnectSoon = true; // X must be ignored even if supplied by the server.
  next.providers[1].reconnectSoon = false;
  h.foreground(); await new Promise(setImmediate);
  assert.doesNotMatch(content(render()), message);
  assert.deepEqual(clone(h.render().draft), draft);
  assert.equal(h.render().agreed, true);
  h.render().chooseProvider('x');
  assert.doesNotMatch(content(render()), message);
  h.render().chooseProvider('threads');
  h.render().updateDraft(draft); h.render().consent(); h.render();
  next.providers[1].reconnectSoon = true;
  h.advance(30_001); h.foreground(); await new Promise(setImmediate);
  assert.match(content(render()), message);
  assert.equal(h.render().agreed, true);
  fail = true;
  h.advance(30_001); h.foreground(); await new Promise(setImmediate);
  assert.equal(h.render().overview, null);
  assert.doesNotMatch(content(render()), message, 'cannot assert connection warning with unavailable overview');
  assert.match(content(render()), /確認できませんでした/);
  assert.deepEqual(clone(h.render().draft), draft);
  assert.equal(h.render().agreed, true);
  fail = false; next.providers[1].reconnectSoon = false;
  h.advance(30_001); h.foreground(); await new Promise(setImmediate);
  assert.doesNotMatch(content(render()), message);
  assert.equal(h.render().agreed, true);
  assert.deepEqual(clone(h.render().draft), draft);
  press('ホーム', 'tab');
  assert.doesNotMatch(content(render()), message);
  assert.deepEqual(connection, ['threads', 'threads']);
  assert.equal(count, 5);
  h.unmount();
});

test('H2 paused: previous JST day, exact expiry, separate providers and unknown results', async () => {
  const h = mountSession({});
  const now = '2026-12-27T15:05:00.000Z'; // JST 12/28 00:05
  const row = { ...samplePosts[0], state: 'scheduled', provider: 'x', at: '2026-12-27T14:55:00.000Z' };
  const port = { readPosts: async (from, to) => {
    assert.equal(from, '2026-12-27T09:05:00.000Z');
    assert.ok(to > now);
    return { posts: [row, { ...row, provider: 'threads' }, { ...row, at: from },
      { ...row, state: 'cancelled' }, { ...row, state: 'sending' }], truncated: false };
  } };
  const x = await h.readSlots(port, 'x', now);
  assert.equal(x.incomplete, false);
  assert.deepEqual(x.rows.map((p) => p.at).join(','), row.at);
  assert.equal((await h.readSlots(port, 'all', now)).rows.length, 2);
  for (const response of [{ posts: [], truncated: true }, { posts: [{ ...row, state: 'checking' }], truncated: false },
    { posts: [{ ...row, at: null }], truncated: false }]) {
    assert.equal((await h.readSlots({ readPosts: async () => response }, 'all', now)).incomplete, true);
  }
  h.unmount();
});

test('H2 paused: stop leaves the slot, see it first without a write, double resume writes once', async () => {
  const fixture = new AutopilotFixture('normal');
  const h = mountSession(fixture, fixture.snapshot(), 'stop');
  let opened = 0;
  const ui = mountPanel(h, fixture, undefined, () => { opened++; });
  ui.render();
  await new Promise(setImmediate);
  ui.press('すべて一時停止する');
  await new Promise(setImmediate);
  assert.match(ui.content(ui.render()), /AIの予定は残ります/u);
  assert.equal(h.render().review.rows.length, 1);
  ui.press('Xの予約一覧を開く');
  assert.equal(opened, 1);
  ui.press('すべて再開する');
  await new Promise(setImmediate);
  ui.press('先に予定を見る');
  await new Promise(setImmediate);
  assert.equal(fixture.snapshot().stopAll, true);
  assert.equal(h.render().review.rows.length, 1);
  let writes = 0;
  const update = fixture.setStopped.bind(fixture);
  fixture.setStopped = (...args) => { writes++; return update(...args); };
  const session = h.render();
  await Promise.all([session.setStopped('all', false), session.setStopped('all', false)]);
  const request = h.render().resume;
  assert.ok(request);
  assert.equal(writes, 0);
  const confirm = h.render().confirmResume;
  await Promise.all([confirm(request), confirm(request)]);
  await confirm(request);
  assert.equal(writes, 1);
  assert.equal(fixture.snapshot().stopAll, false);
  h.unmount();
});

test('H2 paused: zero resumes directly, failed or partial reads require a choice; foreground invalidates it', async () => {
  for (const result of ['empty', 'failed', 'partial']) {
    const fixture = new AutopilotFixture('normal');
    await fixture.setStopped('x', true);
    fixture.readPosts = async () => {
      if (result === 'failed') throw new Error('offline');
      return { posts: [], truncated: result === 'partial' };
    };
    const h = mountSession(fixture, fixture.snapshot());
    await h.render().setStopped('x', false);
    const state = h.render();
    assert.equal(fixture.snapshot().providers.find((p) => p.provider === 'x').stopped, result !== 'empty');
    if (result === 'empty') assert.equal(state.resume, null);
    else {
      assert.equal(state.resume.incomplete, true);
      h.foreground();
      await state.confirmResume(state.resume);
      assert.equal(fixture.snapshot().providers.find((p) => p.provider === 'x').stopped, true);
    }
    h.unmount();
  }
});

test('H2 paused: a late read cannot resume after leaving the session', async () => {
  const fixture = new AutopilotFixture('normal');
  await fixture.setStopped('all', true);
  let release;
  fixture.readPosts = () => new Promise((resolve) => { release = resolve; });
  const h = mountSession(fixture, fixture.snapshot());
  const pending = h.render().setStopped('all', false);
  await new Promise(setImmediate);
  h.unmount();
  release({ posts: [], truncated: false });
  await pending;
  assert.equal(fixture.snapshot().stopAll, true);
});

test('H2 paused: a failed overview cannot masquerade as an empty list', async () => {
  const fixture = new AutopilotFixture('normal');
  await fixture.setStopped('all', true);
  const h = mountSession(fixture, fixture.snapshot());
  fixture.readOverview = async () => { throw new Error('offline'); };
  await h.render().setStopped('all', false);
  assert.equal(h.render().overview, null);
  assert.equal(h.render().resume, null);
  assert.equal(fixture.snapshot().stopAll, true);
  h.unmount();
});

test('H2 paused: a slot appearing after pause is checked anew before resuming', async () => {
  const fixture = new AutopilotFixture('normal');
  const read = fixture.readPosts.bind(fixture);
  fixture.readPosts = async () => ({ posts: [], truncated: false });
  const h = mountSession(fixture, fixture.snapshot());
  await h.render().setStopped('all', true);
  assert.equal(h.render().review.rows.length, 0);
  fixture.readPosts = read;
  await h.render().setStopped('all', false);
  assert.ok(h.render().resume.rows.length > 0);
  assert.equal(fixture.snapshot().stopAll, true);
  h.unmount();
});

test('H2 paused: a failed slot read says unknown on both screens and Back keeps it stopped', async () => {
  const fixture = new AutopilotFixture('normal');
  fixture.readPosts = async () => { throw new AutopilotFixture('normal'); };
  const h = mountSession(fixture, fixture.snapshot(), 'stop');
  const ui = mountPanel(h, fixture);
  ui.render();
  await new Promise(setImmediate);
  ui.press('すべて一時停止する');
  await new Promise(setImmediate);
  const copy = () => ui.content(ui.render());
  assert.match(copy(), /予定の件数を確認できませんでした/u);
  assert.doesNotMatch(copy(), /予定はありません|0件/u);
  ui.press('すべて再開する');
  await new Promise(setImmediate);
  assert.match(copy(), /予定の件数を確認できませんでした/u);
  assert.match(copy(), /6時間以内/u);
  ui.press('戻る');
  assert.equal(h.render().resume, null);
  assert.equal(fixture.snapshot().stopAll, true);
  h.unmount();
});

test('scheduled rows reflect per-provider and global stops, then follow the confirmed resume', async () => {
  const fixture = new AutopilotFixture('normal');
  const h = mountSession(fixture, fixture.snapshot(), 'history');
  const panel = mountPanel(h, fixture);
  const history = async () => {
    h.render().navigate('history');
    panel.render();
    await new Promise(setImmediate);
    return panel.content(panel.render());
  };
  const hint = '再開すると、予定の時刻から6時間以内なら送られることがあります';
  const x = samplePosts[0];
  fixture.readPosts = async () => ({
    posts: [x, { ...x, ref: 'threads-future', provider: 'threads', body: '別のSNSの予定' }, ...samplePosts.slice(1)],
    truncated: false,
  });
  try {
    await fixture.setStopped('x', true);
    await h.render().refresh();
    const partial = await history();
    assert.match(partial, /停止中.*午後のお茶の時間/u);
    assert.equal(partial.split(hint).length - 1, 1);
    assert.match(partial, /予定別のSNSの予定/u);
    for (const state of ['投稿済み', '確認中', '失敗', '送信中']) assert.ok(partial.includes(state));
    h.render().navigate('stop'); h.render();
    await new Promise(setImmediate);
    await h.render().setStopped('all', true);
    const all = await history();
    assert.equal(all.split(hint).length - 1, 2);
    await fixture.setStopped('all', false);
    await fixture.setStopped('x', false);
    await h.render().refresh();
    assert.doesNotMatch(await history(), /停止中|送られることがあります/u);
  } finally {
    h.unmount();
  }
});

test('unreadable stop state keeps the schedule and never borrows the previous login', async () => {
  const owner = new AutopilotFixture('paused');
  const first = mountSession(owner, owner.snapshot(), 'history');
  const old = mountPanel(first, owner);
  old.render();
  await new Promise(setImmediate);
  assert.match(old.content(old.render()), /停止中/u);
  first.unmount();
  assert.equal(first.timerCount(), 0);

  const other = new AutopilotFixture('normal');
  other.readOverview = async () => { throw Error('offline'); };
  other.readPosts = async () => ({ posts: [samplePosts[0]], truncated: false });
  const second = mountSession(other, null, 'history');
  const page = mountPanel(second, other);
  page.render();
  await new Promise(setImmediate);
  page.render();
  await new Promise(setImmediate);
  const shown = page.content(page.render());
  assert.match(shown, /予定午後のお茶の時間/u);
  assert.ok(shown.includes('停止中かどうかを確認できませんでした。'));
  assert.doesNotMatch(shown, /停止中午後|送られることがあります/u);
  second.unmount();
});

test('expiry uses server time and updates a visible row at six hours without another API call', async () => {
  const fixture = new AutopilotFixture('paused');
  const overview = fixture.snapshot();
  const row = { ...samplePosts[0], at: new Date(Date.parse(overview.checkedAt) - 21600000 + 1).toISOString() };
  let reads = 0;
  fixture.readPosts = async () => {
    reads++;
    return { posts: [row, { ...row, ref: 'older', at: new Date(Date.parse(row.at) - 2).toISOString() }], truncated: false };
  };
  const h = mountSession(fixture, overview, 'history');
  const panel = mountPanel(h, fixture);
  panel.render();
  await new Promise(setImmediate);
  const before = panel.content(panel.render());
  assert.equal(before.split('送られることがあります').length - 1, 1);
  assert.equal(before.split('停止中').length - 1, 2);
  assert.equal(h.timerCount(), 1);
  h.advance(2);
  assert.equal(h.timerCount(), 0);
  assert.doesNotMatch(panel.content(panel.render()), /送られることがあります/u);
  assert.equal(reads, 1);
  h.unmount();
});
