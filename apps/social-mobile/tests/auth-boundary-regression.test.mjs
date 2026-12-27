// H1 focused acceptance regressions. Exact app source, synthetic sessions only.
// No live Auth/OAuth requests, provider credentials, or database calls.
import * as boundedAuth from '../src/domain/auth-reply.ts';
import test from 'node:test';
import { Buffer } from 'node:buffer';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
import * as flows from '../src/domain/auth-flows.ts';
import * as recovery from '../src/domain/recovery-binding.ts';
import * as release from '../src/domain/auth-release-readiness.ts';
import * as deletion from '../src/domain/account-deletion.ts';
import * as onboarding from '../src/domain/onboarding.ts';
import * as storage from '../src/lib/session-storage.ts';

const flowA = 'a'.repeat(32), flowB = 'b'.repeat(32);
const callbackClient = (complete) => ({ auth: { exchangeCodeForSession: complete, verifyOtp: complete } });
const success = (userId = 'fixture-a') => ({ data: { session: { user: { id: userId } } }, error: null });

test('remembered code outcome cannot authenticate the same code under a different flow ID', async () => {
  flows.forgetAuthCallbackOutcomes();
  let calls = 0;
  const client = callbackClient(async () => { calls++; return success(); });
  assert.equal((await flows.completeAuthCallback(client, { kind: 'code', code: 'fixture-code', flowId: flowA }, { flowId: flowA })).ok, true);
  const result = await flows.completeAuthCallback(client, { kind: 'code', code: 'fixture-code', flowId: flowB }, { flowId: flowB });
  assert.equal(result.ok, false, 'a mismatched flow must not borrow the cached successful outcome');
  assert.equal(calls, 1, 'a conflicting replay must not consume another flow verifier');
});

test('remembered token-hash outcome is bound to its OTP type and flow', async () => {
  flows.forgetAuthCallbackOutcomes();
  let calls = 0;
  const client = callbackClient(async () => { calls++; return success(); });
  const original = { kind: 'token_hash', tokenHash: 'fixture-hash', type: 'signup', flowId: flowA };
  assert.equal((await flows.completeAuthCallback(client, original)).ok, true);
  for (const callback of [{ ...original, type: 'recovery' }, { ...original, flowId: flowB }]) {
    assert.equal((await flows.completeAuthCallback(client, callback)).ok, false);
  }
  assert.equal(calls, 1);
});

test('callback cache pressure never evicts an in-flight credential and exchanges it twice', async () => {
  flows.forgetAuthCallbackOutcomes();
  let finish;
  const pending = new Promise((resolve) => { finish = resolve; });
  const calls = new Map();
  const client = callbackClient(async (code) => { calls.set(code, (calls.get(code) ?? 0) + 1); return pending; });
  const callbacks = Array.from({ length: 33 }, (_, index) => ({ kind: 'code', code: `pressure-${index}`, flowId: flowA }));
  const results = callbacks.map((callback) => flows.completeAuthCallback(client, callback));
  const duplicate = flows.completeAuthCallback(client, callbacks[0]);
  assert.equal(calls.get('pressure-0'), 1);
  finish(success());
  const firstResult = await results[0];
  assert.deepEqual(await duplicate, firstResult);
  await Promise.all(results);
});

test('authenticated linking refuses non-authorize paths even on expected provider hosts', () => {
  const redirect = encodeURIComponent('https://fixture.supabase.co/auth/v1/callback');
  for (const [provider, host] of [['x', 'x.com'], ['google', 'accounts.google.com'], ['apple', 'appleid.apple.com']]) {
    assert.equal(flows.isAllowedLinkUrl(`https://${host}/home?redirect_uri=${redirect}`, provider, 'fixture.supabase.co'), false);
  }
});

function session(userId, sessionId) {
  const payload = Buffer.from(JSON.stringify({ sub: userId, session_id: sessionId })).toString('base64url');
  return { access_token: `synthetic.${payload}.signature`, user: { id: userId } };
}

async function providerHarness({ fetchImpl = null, deletionEnabled = false, expireMutation = false } = {}) {
  const slots = []; let cursor = 0, first = true, subscriber;
  const effects = [];
  const sessionA = session('fixture-a', 'session-a'), sessionB = session('fixture-b', 'session-b');
  let currentSession = null, getSessionImpl = async () => ({ data: { session: currentSession }, error: null });
  const updates = [], signOuts = [], removed = [], identities = [];
  const react = {
    createContext: () => ({ Provider: {} }),
    useState: (initial) => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], (value) => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
    },
    useRef: (initial) => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: initial };
      return slots[index];
    },
    useEffect: (effect) => { if (first) effects.push(effect); },
    useCallback: (callback) => callback,
    useMemo: (factory) => factory(),
  };
  let signedIn = 0;
  const client = { auth: {
    getSession: () => getSessionImpl(),
    onAuthStateChange: (callback) => { subscriber = callback; return { data: { subscription: { unsubscribe() {} } } }; },
    getUserIdentities: async () => {
      identities.push(currentSession?.user.id);
      return { data: { identities: [{ provider: 'email' }] }, error: null };
    },
    signInWithPassword: async () => {
      const fresh = session(currentSession.user.id, 'fresh-session-' + ++signedIn);
      fresh.user.email = currentSession.user.email;
      emit('SIGNED_IN', fresh);
      return { data: { user: fresh.user, session: fresh }, error: null };
    },
    updateUser: async () => { updates.push(currentSession?.user.id); return { error: null }; },
    signOut: async (options) => { signOuts.push(options ?? null); currentSession = null; subscriber('SIGNED_OUT', null); return { error: null }; },
  } };
  const modules = {
    react, 'react/jsx-runtime': { jsx: (type, props) => ({ type, props }) },
    'expo-constants': { default: { expoConfig: {} } },
    'react-native': { Platform: { OS: 'ios' } },
    'expo-linking': { getInitialURL: async () => null, addEventListener: () => ({ remove() {} }) },
    '@/domain/auth-reply': boundedAuth,
    '@/lib/supabase': { supabase: client,
      getSupabaseConfig: () => ({ ok: true, config: { url: 'https://fixture.supabase.co', publishableKey: 'sb_publishable_fixture' } }),
      getSupabaseHost: () => 'fixture.supabase.co' },
    '@/lib/auth-errors': { signInErrorMessage: () => 'fixed error' },
    '@/lib/session-storage': storage,
    '@/lib/auth-client-flows': { completeAuthCallbackUrl: async () => null, isNativeAppleAvailable: async () => false },
    '@/domain/auth-flows': flows, '@/domain/recovery-binding': recovery, '@/domain/auth-release-readiness': release, '@/domain/account-deletion': deletion, '@/domain/onboarding': onboarding,
    '@react-native-async-storage/async-storage': { __esModule: true, default: { removeItem: async (key) => { removed.push(key); } } },
  };
  const source = await readFile(new URL('../src/providers/auth-provider.tsx', import.meta.url), 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(js, {
    module, exports: module.exports, AbortController, clearTimeout,
    setTimeout: expireMutation ? (callback) => setTimeout(callback, 0) : setTimeout,
    process: { env: deletionEnabled ? { EXPO_PUBLIC_ACCOUNT_DELETION_ENABLED: 'true' } : {} },
    require: (name) => { assert.ok(Object.hasOwn(modules, name), `unexpected import ${name}`); return modules[name]; },
    fetch: async (url, init) => (String(url).endsWith('/auth/v1/settings') || !fetchImpl
      ? { ok: true, json: async () => ({ external: { email: true }, disable_signup: false }) }
      : fetchImpl(String(url), init)),
  }, { filename: 'auth-provider.tsx' });
  const render = () => { cursor = 0; return module.exports.AuthProvider({ children: null }).props.value; };
  render(); first = false; effects.forEach((effect) => effect());
  await new Promise((resolve) => setImmediate(resolve));
  const emit = (event, nextSession) => { currentSession = nextSession; subscriber(event, nextSession); };
  return { render, emit, updates, signOuts, removed, identities, sessionA, sessionB, deferSession: () => {
    let resolve;
    getSessionImpl = () => new Promise((done) => { resolve = done; });
    return (nextSession) => resolve({ data: { session: nextSession }, error: null });
  } };
}

test('password action for recovery A cannot retarget to a newer recovery B while getSession awaits', async () => {
  const harness = await providerHarness();
  harness.emit('PASSWORD_RECOVERY', harness.sessionA);
  const finish = harness.deferSession();
  const savingA = harness.render().completePasswordRecovery('synthetic-password', 'synthetic-password');
  harness.emit('PASSWORD_RECOVERY', harness.sessionB);
  finish(harness.sessionB);
  const result = await savingA;
  assert.equal(result.ok, false, 'the action must retain its starting recovery context');
  assert.deepEqual(harness.updates, []);
  assert.equal(harness.render().recoveryMode, true, 'rejecting A must not discard the newer valid B context');
});

test('exact recovery user/session completes; sign-in switch and restart cannot recover without a link', async () => {
  const harness = await providerHarness();
  assert.equal((await harness.render().completePasswordRecovery('synthetic-password', 'synthetic-password')).ok, false);
  harness.emit('PASSWORD_RECOVERY', { ...harness.sessionA, provider_token: 'synthetic-provider-access', provider_refresh_token: 'synthetic-provider-refresh' });
  assert.equal(harness.render().session.provider_token, undefined, 'provider credential must not reach React context');
  assert.equal(harness.render().session.provider_refresh_token, undefined);
  assert.equal((await harness.render().completePasswordRecovery('synthetic-password', 'synthetic-password')).ok, true);
  assert.deepEqual(harness.updates, ['fixture-a']);
  harness.emit('PASSWORD_RECOVERY', harness.sessionA);
  harness.emit('SIGNED_IN', harness.sessionB);
  assert.equal(harness.render().recoveryMode, false);
  assert.equal((await harness.render().completePasswordRecovery('synthetic-password', 'synthetic-password')).ok, false);
  assert.deepEqual(harness.updates, ['fixture-a']);
});

// Objects created inside the vm sandbox belong to another realm.
const plain = (value) => JSON.parse(JSON.stringify(value));

const previewBody = (overrides = {}) => ({
  ok: true, account_status: 'active', lifecycle_version: 7,
  services: [{ service: 'x_autopost', status: 'active' }, { service: 'kabumori', status: 'active' }],
  blockers: [], deletion_in_progress: false, deletion_available: true,
  apple: { required: false, supported: true, code_required: false },
  x_cleanup: 'supported', providers: [], acknowledgement_required: ['threads'], postona_end_available: true,
  ...overrides,
});
const reply = (body, status = 200) => ({ status, json: async () => body });

async function deletionHarness({ onMutation, onPreview = () => reply(previewBody()), enabled = true, expireMutation = false } = {}) {
  const requests = [];
  const harness = await providerHarness({ deletionEnabled: enabled, expireMutation, fetchImpl: async (url, init) => {
    assert.equal(url, 'https://fixture.supabase.co/functions/v1/account-delete');
    const body = JSON.parse(init.body);
    requests.push({ body, authorization: init.headers.Authorization });
    return body.action === 'preview' ? onPreview() : onMutation(body, init.signal);
  } });
  const userId = '11111111-1111-4111-8111-111111111111';
  const mine = session(userId, 'session-a');
  mine.user.email = 'test@example.invalid';
  harness.emit('SIGNED_IN', mine);
  const prepare = async (action = 'withdraw_postona') => {
    const auth = harness.render();
    const proof = await auth.reauthenticate(auth.deletionContext, 'email', 'fixture-password');
    assert.equal(proof.ok, true);
    const { context } = proof;
    const preview = await harness.render().previewDeletion(context);
    assert.equal(preview.ok, true);
    return { context, action, preview };
  };
  return { ...harness, requests, prepare, userId };
}

test('a fresh verification can be resumed once and cannot survive an account round trip', async () => {
  const h = await deletionHarness();
  for (const switchOwner of [false, true]) {
    const auth = h.render();
    const result = await auth.reauthenticate(auth.deletionContext, 'email', 'fixture-password', undefined, 'withdraw_postona');
    assert.equal(result.ok, true);
    const fresh = h.render();
    assert.equal(fresh.pendingDeletionContext, result.context);
    assert.equal(fresh.takeDeletionContinuation(auth.deletionContext), null);
    if (switchOwner) {
      h.emit('SIGNED_IN', h.sessionB);
      assert.equal(h.render().pendingDeletionContext, null);
      h.emit('SIGNED_IN', fresh.session);
      assert.equal(h.render().takeDeletionContinuation(result.context), null);
    } else {
      const resumed = fresh.takeDeletionContinuation(result.context);
      assert.equal(resumed.action, 'withdraw_postona');
      assert.equal(resumed.challenge, false);
      assert.equal(fresh.takeDeletionContinuation(result.context), null);
    }
    assert.equal(h.render().pendingDeletionContext, null);
    assert.deepEqual(h.requests, []);
  }
});

test('POSTONA withdrawal retains the login and only the confirmed common delete clears the device login', async () => {
  const h = await deletionHarness({ onMutation: ({ action }) => reply(action === 'withdraw_postona'
    ? { ok: true, outcome: 'ended', x_posts_unconfirmed: 2 }
    : { ok: true, outcome: 'deleted', x_posts_unconfirmed: 3, threadsPostsUnconfirmed: null }) });
  const withdrawal = await h.prepare();
  const freshAuthorization = 'Bearer ' + h.render().session.access_token;
  const ended = await h.render().deleteAccount(withdrawal);
  assert.equal(ended.outcome, 'ended');
  assert.equal(h.render().session.user.id, h.userId);
  assert.deepEqual(h.signOuts, []);
  assert.deepEqual(h.removed, []);
  assert.equal(h.render().deletionNotice, null);
  assert.deepEqual(h.requests[1], {
    body: { action: 'withdraw_postona', confirmation: 'END_POSTONA_SERVICE' },
    authorization: freshAuthorization,
  });

  const common = await h.prepare('delete_common_account');
  const deleted = await h.render().deleteAccount({ ...common, appleAuthorizationCode: 'unexpected-code' });
  assert.equal(deleted.outcome, 'deleted');
  assert.deepEqual(h.requests.at(-1).body, {
    action: 'delete_common_account', confirmation: 'DELETE_COMMON_ACCOUNT', expected_lifecycle_version: 7,
  });
  assert.deepEqual(plain(h.signOuts), [{ scope: 'local' }]);
  assert.deepEqual(h.removed, ['social-mobile:onboarding:v1:' + h.userId]);
  assert.equal(h.render().session, null);
  const notice = h.render().deletionNotice;
  assert.match(notice, /共通アカウントを削除しました/u);
  assert.match(notice, /Xへの投稿結果[^\n]*3件/u);
  assert.match(notice, /Threads[^\n]*件数を確認できませんでした/u);
  h.render().dismissDeletionNotice();
  assert.equal(h.render().deletionNotice, null);
});

test('build gate OFF blocks identities, preview, and both mutations at the provider', async () => {
  const h = await deletionHarness({ enabled: false });
  const auth = h.render();
  assert.equal(auth.accountDeletion, 'setup_pending');
  assert.equal(auth.deletionContext, null);
  const context = { userId: 'fixture-a', sessionId: 'session-a' };
  assert.equal(await auth.deletionProviders(context), null);
  assert.equal((await auth.reauthenticate(context, 'email', 'fixture-password')).ok, false);
  assert.equal((await auth.previewDeletion(context)).ok, false);
  for (const action of ['withdraw_postona', 'delete_common_account']) {
    assert.equal((await auth.deleteAccount({ context, action, preview: { ok: true } })).ok, false);
  }
  assert.deepEqual(h.identities, []);
  assert.deepEqual(h.requests, []);
});

test('a server-closed common deletion cannot call the mutation, while service withdrawal can', async () => {
  const h = await deletionHarness({
    onPreview: () => reply(previewBody({ deletion_available: false })),
    onMutation: () => reply({ ok: true, outcome: 'already_ended' }),
  });
  const common = await h.prepare('delete_common_account');
  assert.equal((await h.render().deleteAccount(common)).code, 'COMMON_ACCOUNT_DELETION_UNAVAILABLE');
  assert.deepEqual(h.requests.map(({ body }) => body.action), ['preview']);
  assert.equal((await h.render().deleteAccount({ ...common, action: 'withdraw_postona' })).outcome, 'already_ended');
});

test('Threads acknowledgement is bound to a server challenge, an explicit request, and the selected operation', async () => {
  const h = await deletionHarness({ onMutation: (body) => body.acknowledged_remote_unverified
    ? reply({ ok: true, outcome: 'ended', remote_unverified: ['threads'] })
    : reply({ ok: false, error: 'REMOTE_UNVERIFIED_ACK_REQUIRED', providers: [{ provider: 'threads', result: 'pending' }] }, 409) });
  const input = await h.prepare();
  assert.equal((await h.render().deleteAccount({ ...input, acknowledgeThreads: true })).code, 'ACKNOWLEDGEMENT_INVALID');
  assert.equal(h.requests.length, 1, 'preview acknowledgement hints do not grant consent');
  assert.equal((await h.render().deleteAccount(input)).threadsAcknowledgementRequired, true);
  assert.equal('acknowledged_remote_unverified' in h.requests[1].body, false);
  assert.equal((await h.render().deleteAccount({ ...input, action: 'delete_common_account', acknowledgeThreads: true })).code, 'ACKNOWLEDGEMENT_INVALID');
  assert.equal(h.requests.length, 2);
  assert.equal((await h.render().deleteAccount({ ...input, acknowledgeThreads: true })).outcome, 'ended');
  assert.deepEqual(h.requests[2].body.acknowledged_remote_unverified, ['threads']);
});

test('an Apple common deletion sends a fresh code for the acknowledged retry and keeps the original action', async () => {
  const h = await deletionHarness({
    onPreview: () => reply(previewBody({ apple: { required: true, supported: true, code_required: true } })),
    onMutation: (body) => body.acknowledged_remote_unverified
      ? reply({ ok: true, outcome: 'deleted' })
      : reply({ ok: false, error: 'REMOTE_UNVERIFIED_ACK_REQUIRED', providers: [{ provider: 'threads', result: 'pending' }] }, 409),
  });
  const input = await h.prepare('delete_common_account');
  assert.equal((await h.render().deleteAccount({ ...input, appleAuthorizationCode: 'first-synthetic-code' })).threadsAcknowledgementRequired, true);
  assert.equal((await h.render().deleteAccount({ ...input, acknowledgeThreads: true })).code, 'APPLE_REAUTH_REQUIRED');
  const auth = h.render();
  const proof = await auth.reauthenticate(auth.deletionContext, 'email', 'fixture-password', input.action);
  const preview = await h.render().previewDeletion(proof.context);
  assert.equal((await h.render().deleteAccount({ ...input, context: proof.context, preview, acknowledgeThreads: true, appleAuthorizationCode: 'second-synthetic-code' })).outcome, 'deleted');
  const mutations = h.requests.filter(({ body }) => body.action === 'delete_common_account').map(({ body }) => body);
  assert.deepEqual(mutations.map((body) => body.apple_authorization_code), ['first-synthetic-code', 'second-synthetic-code']);
  assert.deepEqual(mutations[1].acknowledged_remote_unverified, ['threads']);
});

test('no usable response or fetch timeout triggers exactly one read-only preview, zero mutation replay', async () => {
  for (const onMutation of [
    async () => { throw new Error('network rejected'); },
    () => ({ status: 200, json: async () => { throw new Error('missing JSON'); } }),
    (_body, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('fixture timeout')))),
  ]) {
    let previews = 0;
    const h = await deletionHarness({ expireMutation: true, onMutation, onPreview: () => reply(previewBody({
      services: [{ service: 'x_autopost', status: ++previews === 1 ? 'active' : 'ended' }],
    })) });
    const input = await h.prepare();
    const result = await h.render().deleteAccount(input);
    assert.equal(result.code, 'UNCONFIRMED');
    assert.equal(result.preview.postonaStatus, 'ended');
    assert.deepEqual(h.requests.map(({ body }) => body.action), ['preview', 'withdraw_postona', 'preview']);
    assert.deepEqual(h.signOuts, []);
  }
});

test('a second immediate submit is refused even before another render', async () => {
  let finish;
  const pending = new Promise((resolve) => { finish = resolve; });
  const h = await deletionHarness({ onMutation: () => pending });
  const input = await h.prepare();
  const { deleteAccount } = h.render();
  const first = deleteAccount(input);
  assert.equal((await deleteAccount(input)).code, 'DELETION_IN_PROGRESS');
  finish(reply({ ok: true, outcome: 'ended' }));
  assert.equal((await first).outcome, 'ended');
  assert.deepEqual(h.requests.map(({ body }) => body.action), ['preview', 'withdraw_postona']);
});

test('an identity change before dispatch refuses an old proof and a switch midflight discards success or recovery', async () => {
  for (const answer of [reply({ ok: true, outcome: 'deleted' }), null]) {
    let finish;
    const pending = new Promise((resolve, reject) => { finish = () => answer ? resolve(answer) : reject(new Error('network rejected')); });
    const h = await deletionHarness({ onMutation: () => pending });
    const input = await h.prepare('delete_common_account');
    const original = h.render().session;
    const result = h.render().deleteAccount(input);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(h.requests.length, 2);
    h.emit('SIGNED_IN', h.sessionB);
    h.emit('SIGNED_IN', original);
    finish();
    assert.equal((await result).code, 'SESSION_CHANGED', 'switching away and back does not revive the pending result');
    assert.equal((await h.render().deleteAccount(input)).code, 'SESSION_CHANGED');
    assert.equal(h.requests.length, 2, 'no retry/read-back or further dispatch for a switched context');
    assert.deepEqual(h.signOuts, []);
    assert.deepEqual(h.removed, []);
    assert.equal(h.render().deletionNotice, null);
    assert.equal(h.render().deletionSessionChangeNotice, null, 'A → B → A cannot carry the older notice');
  }
  const h = await deletionHarness();
  const input = await h.prepare();
  const response = h.deferSession();
  const pending = h.render().deleteAccount(input);
  h.emit('SIGNED_IN', h.sessionB);
  response(h.sessionB);
  assert.equal((await pending).code, 'SESSION_CHANGED');
  assert.deepEqual(h.requests.map(({ body }) => body.action), ['preview']);
});

test('only a same-account session change gets one generic notice when a mutation reply is discarded', async () => {
  for (const action of ['withdraw_postona', 'delete_common_account']) {
    let finish;
    const pending = new Promise((resolve) => { finish = resolve; });
    const h = await deletionHarness({ onMutation: () => pending });
    const input = await h.prepare(action);
    const result = h.render().deleteAccount(input);
    await new Promise((resolve) => setImmediate(resolve));
    h.emit('SIGNED_IN', session(h.userId, 'renewed-session'));
    const next = h.render().deletionContext;
    finish(reply({ ok: true, outcome: action === 'withdraw_postona' ? 'ended' : 'deleted', x_posts_unconfirmed: 9 }));
    assert.deepEqual(plain(await result), { ok: false, code: 'SESSION_CHANGED' });
    const auth = h.render();
    assert.equal(auth.deletionSessionChangeNotice, next);
    assert.equal(auth.claimDeletionSessionChangeNotice(input.context), false);
    assert.equal(auth.claimDeletionSessionChangeNotice(next), true);
    assert.equal(auth.claimDeletionSessionChangeNotice(next), false);
    assert.equal(h.render().deletionSessionChangeNotice, null);
    assert.equal(h.render().deletionNotice, null);
    assert.deepEqual(h.signOuts, []);
    assert.deepEqual(h.requests.map(({ body }) => body.action), ['preview', action]);
  }
});

test('a queued session notice is discarded when a different account signs in before display', async () => {
  let finish;
  const pending = new Promise((resolve) => { finish = resolve; });
  const h = await deletionHarness({ onMutation: () => pending });
  const input = await h.prepare();
  const result = h.render().deleteAccount(input);
  await new Promise((resolve) => setImmediate(resolve));
  h.emit('SIGNED_IN', session(h.userId, 'renewed-session'));
  finish(reply({ ok: false, error: 'AUTH_REQUIRED' }, 401));
  assert.equal((await result).code, 'SESSION_CHANGED');
  const next = h.render().deletionContext;
  assert.equal(h.render().deletionSessionChangeNotice, next);
  h.emit('SIGNED_IN', h.sessionB);
  const auth = h.render();
  assert.equal(auth.deletionSessionChangeNotice, null);
  assert.equal(auth.claimDeletionSessionChangeNotice(next), false);
  assert.equal(auth.claimDeletionSessionChangeNotice(auth.deletionContext), false);
});
