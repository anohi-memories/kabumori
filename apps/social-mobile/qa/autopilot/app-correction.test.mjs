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
function load(rel, stubs) {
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
    require: (name) => {
      assert.ok(Object.hasOwn(stubs, name), `unexpected import ${name}`);
      return stubs[name];
    },
  });
  return mod.exports;
}
function mountSession(port, overview = initial) {
  const slots = [];
  let cursor = 0;
  let effects = [];
  const react = {
    useState(init) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init;
      return [slots[i], (v) => {
        slots[i] = typeof v === 'function' ? v(slots[i]) : v;
      }];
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
  });
  return {
    render() {
      cursor = 0;
      const value = mod.useAutopilotSession(port, {
        initialOverview: overview,
        initialPage: 'settings',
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
  let connected = 0;
  const jsx = (type, props) => ({ type, props });
  const stubs = {
    'react/jsx-runtime': { jsx, jsxs: jsx },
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
  assert.equal(tree.props.children.props.children, '準備中です');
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
  let selected = 'personal-brand';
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
        status: 'ready',
        snapshot: { personalWorkspaceId: 'personal-brand', workspace: { id: 'personal-brand' } },
      }),
    },
    '@/providers/active-account-provider': {
      useActiveAccount: () => ({ activeAccount: { brandId: selected } }),
    },
    '@/features/personal-workspace/personal-workspace-provider': {
      usePersonalWorkspace: () => ({ view: { kind: 'ready', workspaceId: 'personal-brand' } }),
    },
    '@/lib/supabase': {
      getSupabaseConfig: () => ({
        ok: true,
        config: { url: 'https://example.invalid', publishableKey: 'sb_publishable_fixture' },
      }),
    },
    './panel.tsx': { ConnectedAutopilotPanel: Dashboard },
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
  selected = 'another-brand';
  assert.equal(EnabledAutopilotPage().type, 'Screen');
  const panel = text('../../src/features/autopilot/panel.tsx');
  assert.match(panel, /key=\{scopeKey\}/u);
  assert.match(panel, /scopedAutopilotPort\(connected, isCurrent\)/u);
});
