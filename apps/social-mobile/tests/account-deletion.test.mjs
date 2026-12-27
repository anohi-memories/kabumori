import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import * as deletion from '../src/domain/account-deletion.ts';
import { ERROR_NOTICES as serverNotices } from '../../../supabase/functions/account-delete/user_notices.ts';

const root = resolve(import.meta.dirname, '..');
const repo = resolve(root, '../..');
const read = (path) => readFile(join(root, path), 'utf8');
const {
  ACCOUNT_DELETION_FUNCTION, POSTONA_END_CONFIRMATION, COMMON_ACCOUNT_DELETE_CONFIRMATION,
  POSTONA_END_VS_ACCOUNT_DELETE, REMOTE_UNVERIFIED, ERROR_NOTICES, deletionAvailability, deletionErrorMessage,
  deletionBlocker, deletionPlatformSupport, deletionResultLines, parseDeletionPreview, parseDeletionResponse,
  reauthMethods, sameDeletionContext,
} = deletion;
const withdraw = 'withdraw_postona';
const common = 'delete_common_account';

const previewWire = {
  ok: true, account_status: 'active', lifecycle_version: 9,
  services: [{ service: 'x_autopost', status: 'active' }], blockers: [],
  deletion_available: true, apple: { required: false, supported: true, code_required: false },
  x_cleanup: 'supported', postona_end_available: true,
  acknowledgement_required: ['threads'],
};

test('availability requires an explicitly enabled build and a configured backend', () => {
  assert.equal(deletionAvailability({ enabledFlag: 'true', backendAvailable: true }), 'available');
  for (const [enabledFlag, backendAvailable] of [[undefined, true], ['false', true], ['', true], ['1', true], ['yes', true], ['true', false]]) {
    assert.equal(deletionAvailability({ enabledFlag, backendAvailable }), 'setup_pending');
  }
});

test('the two actions disclose their separate data, login and published posts before confirmation', () => {
  const { postona_end, account_delete } = POSTONA_END_VS_ACCOUNT_DELETE;
  assert.equal(postona_end.title, 'POSTONAの利用を終了');
  assert.equal(account_delete.title, '共通アカウントを削除');
  assert.match(postona_end.removes.join(), /自動投稿の設定、自動投稿への同意、AIが作った投稿の案/u);
  assert.match(postona_end.keeps.join(), /ログイン用のアカウント.*かぶモリ/u);
  assert.match(account_delete.removes.join(), /ログイン用のアカウント.*すべてのサービス/u);
  for (const copy of [postona_end, account_delete]) assert.match(copy.keeps.join(), /すでに公開された投稿/u);
  assert.doesNotMatch(JSON.stringify(POSTONA_END_VS_ACCOUNT_DELETE), /Meta.*アクセス許可/u);
});

test('preview and result decoding are conservative about the status, action and response shape', () => {
  const preview = parseDeletionPreview(200, previewWire);
  assert.equal(preview.ok, true);
  assert.equal(preview.lifecycleVersion, 9);
  assert.equal(Object.hasOwn(preview, 'acknowledgement_required'), false);
  for (const broken of [
    null, {}, { ...previewWire, account_status: 'invalid' }, { ...previewWire, lifecycle_version: -1 },
    { ...previewWire, postona_end_available: undefined }, { ...previewWire, deletion_available: 'true' },
    { ...previewWire, apple: { required: false, supported: true, code_required: true } },
    { ...previewWire, services: previewWire.services.concat(previewWire.services) },
  ]) assert.deepEqual(parseDeletionPreview(200, broken), { ok: false, code: 'FAILED' });
  assert.equal(deletionBlocker(parseDeletionPreview(200, { ...previewWire, deletion_available: false }), common), 'COMMON_ACCOUNT_DELETION_UNAVAILABLE');
  assert.equal(deletionBlocker(parseDeletionPreview(200, { ...previewWire, deletion_available: false }), withdraw), null);
  assert.equal(deletionBlocker(parseDeletionPreview(200, { ...previewWire, postona_end_available: false }), withdraw), 'PROVIDER_ADAPTER_MISSING');
  assert.equal(deletionBlocker(parseDeletionPreview(200, { ...previewWire, account_status: 'locked' }), withdraw), 'WITHDRAW_BLOCKED');
  assert.equal(deletionBlocker(parseDeletionPreview(200, { ...previewWire, blockers: ['ADMIN_ACCOUNT'] }), common), 'DELETION_BLOCKED');
  assert.ok(parseDeletionResponse(common, 200, { ok: true, outcome: 'deleted' }).ok);
  assert.ok(parseDeletionResponse(withdraw, 200, { ok: true, outcome: 'not_registered' }).ok);
  for (const [action, status, body] of [
    [common, 200, { ok: true, outcome: 'ended' }], [withdraw, 200, { ok: true, outcome: 'deleted' }],
    [withdraw, 200, {}], [withdraw, 200, { ok: true, outcome: 'new_outcome' }],
    [withdraw, 204, { ok: true, outcome: 'ended' }],
    [withdraw, 200, { ok: true, outcome: 'ended', threadsPostsUnconfirmed: '1' }],
    [common, 200, { ok: true, outcome: 'deleted', remote_unverified: 'threads' }],
    [withdraw, 409, { ok: false, error: 'REMOTE_UNVERIFIED_ACK_REQUIRED', providers: [{ provider: 'unknown', result: 'pending' }] }],
    [withdraw, 409, { ok: false, error: 'REMOTE_UNVERIFIED_ACK_REQUIRED', providers: [{ provider: 'threads', result: 'blocked' }] }],
    [withdraw, 422, { ok: false, error: 'REMOTE_UNVERIFIED_ACK_REQUIRED', providers: [{ provider: 'threads', result: 'pending' }] }],
  ]) assert.deepEqual(parseDeletionResponse(action, status, body), { ok: false, code: 'UNCONFIRMED' });
});

test('every server error code is refused and has a fixed Japanese notice; unknown text is never shown', () => {
  assert.deepEqual(Object.keys(ERROR_NOTICES).sort(), Object.keys(serverNotices).sort());
  for (const [code, expected] of Object.entries(serverNotices)) {
    const result = parseDeletionResponse(withdraw, 409, {
      ok: false, error: code, providers: [{ provider: 'threads', result: 'pending' }],
    });
    assert.equal(result.ok, false, code);
    assert.equal(result.code, code);
    if (code === 'REMOTE_UNVERIFIED_ACK_REQUIRED') {
      assert.equal(result.threadsAcknowledgementRequired, true);
      assert.equal([REMOTE_UNVERIFIED.threads.remote, REMOTE_UNVERIFIED.threads.consent].join('\n'), expected.ja);
    } else if (code === 'REAUTH_REQUIRED') {
      assert.match(deletionErrorMessage(code), /本人確認/u);
    } else {
      assert.equal(deletionErrorMessage(code), expected.ja);
    }
  }
  for (const code of ['SOMETHING_NEW', '__proto__', 'constructor', '<b>server</b>']) {
    assert.equal(parseDeletionResponse(withdraw, 409, { ok: false, error: code }).ok, false);
    assert.match(deletionErrorMessage(code), /利用を終了できませんでした/u);
    assert.match(deletionErrorMessage(code, common), /共通アカウントを削除できませんでした/u);
  }
});

test('six server count cases keep X and Threads separate, omit zero and preserve already-ended counts', () => {
  for (const [fields, expected] of [
    [{ x_posts_unconfirmed: 3 }, ['X:3']],
    [{ threadsPostsUnconfirmed: 5 }, ['Threads:5']],
    [{ x_posts_unconfirmed: 3, threadsPostsUnconfirmed: 5 }, ['X:3', 'Threads:5']],
    [{ x_posts_unconfirmed: 0, threadsPostsUnconfirmed: 0 }, []],
    [{ x_posts_unconfirmed: null, threadsPostsUnconfirmed: null }, ['X:unknown', 'Threads:unknown']],
    [{ outcome: 'already_ended', x_posts_unconfirmed: 1, threadsPostsUnconfirmed: 9 }, ['X:1', 'Threads:9']],
  ]) {
    const result = parseDeletionResponse(withdraw, 200, { ok: true, outcome: 'ended', ...fields });
    assert.equal(result.ok, true);
    const [heading, ...lines] = deletionResultLines(result);
    assert.match(heading, fields.outcome ? /すでに終了/u : /ログイン用のアカウントとかぶモリのデータは残っています/u);
    assert.deepEqual(lines.map((line) => {
      assert.match(line, /確認できなかった投稿/u);
      assert.doesNotMatch(line, /予約/u);
      const provider = line.startsWith('Threads') ? 'Threads' : 'X';
      return provider + ':' + (line.match(/(\d+)件/u)?.[1] ?? (line.includes('件数を確認できませんでした') ? 'unknown' : 'missing'));
    }), expected);
  }
});

test('a partial failure can show the X count the server reported without claiming success', () => {
  const result = parseDeletionResponse(withdraw, 502, { ok: false, error: 'X_CLEANUP_FAILED', x_posts_unconfirmed: 4 });
  assert.equal(result.ok, false);
  assert.match(deletion.deletionCountLines(result).join(), /Xへの投稿結果.*4件/u);
});

test('Apple platform requirements and exact user/session pinning still hold', () => {
  assert.equal(deletionPlatformSupport({ appleCodeRequired: false, appleSupported: false, nativeAppleAvailable: false }), 'supported');
  assert.equal(deletionPlatformSupport({ appleCodeRequired: true, appleSupported: true, nativeAppleAvailable: true }), 'supported');
  assert.equal(deletionPlatformSupport({ appleCodeRequired: true, appleSupported: true, nativeAppleAvailable: false }), 'apple_native_required');
  assert.equal(deletionPlatformSupport({ appleCodeRequired: true, appleSupported: false, nativeAppleAvailable: true }), 'apple_unavailable');
  const context = { userId: 'u1', sessionId: 's1' };
  assert.equal(sameDeletionContext(context, { ...context }), true);
  assert.equal(sameDeletionContext(context, { userId: 'u2', sessionId: 's1' }), false);
  assert.equal(sameDeletionContext(context, { userId: 'u1', sessionId: 's2' }), false);
  assert.equal(sameDeletionContext(null, context), false);
  assert.deepEqual(reauthMethods(['email', 'x'], () => true), ['email', 'x']);
  assert.deepEqual(reauthMethods(['x', 'apple'], (method) => method !== 'apple'), ['x']);
});

test('the client constants match the shared API and the signed-out banner still renders', async () => {
  const logic = await readFile(join(repo, 'supabase/functions/account-delete/lifecycle_logic.ts'), 'utf8');
  assert.match(logic, new RegExp(`END_POSTONA_CONFIRMATION = '${POSTONA_END_CONFIRMATION}'`, 'u'));
  assert.match(logic, new RegExp(`DELETE_CONFIRMATION = '${COMMON_ACCOUNT_DELETE_CONFIRMATION}'`, 'u'));
  assert.equal(ACCOUNT_DELETION_FUNCTION, 'account-delete');
  const authScreen = await read('src/components/auth-screen.tsx');
  assert.match(authScreen, /\{deletionNotice \? \(/u);
  assert.match(authScreen, /onPress=\{dismissDeletionNotice\}/u);
});

async function screenHarness({ enabled = true, released = true, responseMissing = false, previewError, refusal, sessionChangeNotice = false } = {}) {
  const ctx = { userId: 'test-user', sessionId: 'test-session' };
  const calls = [];
  const auth = {
    accountDeletion: enabled ? 'available' : 'setup_pending',
    deletionContext: ctx,
    deletionSessionChangeNotice: sessionChangeNotice ? ctx : null,
    claimDeletionSessionChangeNotice: (context) => {
      if (auth.deletionSessionChangeNotice !== context) return false;
      auth.deletionSessionChangeNotice = null;
      calls.push('notice-claimed');
      return true;
    },
    readiness: () => ({ usableNow: true }),
    email: { signIn: true },
    deletionProviders: async () => { calls.push('identities'); return ['email']; },
    previewDeletion: async () => {
      calls.push('preview');
      return previewError && !responseMissing
        ? parseDeletionPreview(500, { ok: false, error: previewError })
        : parseDeletionPreview(200, { ...previewWire, deletion_available: released });
    },
    reauthenticate: async () => ({ ok: true, context: ctx }),
    deleteAccount: async (input) => {
      calls.push(input.acknowledgeThreads ? 'withdraw+ack' : 'withdraw');
      if (refusal) return parseDeletionResponse(withdraw, 409, { ok: false, error: refusal });
      if (responseMissing) {
        const preview = previewError ? parseDeletionPreview(500, { ok: false, error: previewError }) : parseDeletionPreview(200, previewWire);
        return { ok: false, code: 'UNCONFIRMED', preview };
      }
      return input.acknowledgeThreads
        ? parseDeletionResponse(withdraw, 200, { ok: true, outcome: 'ended', remote_unverified: ['threads'] })
        : parseDeletionResponse(withdraw, 409, { ok: false, error: 'REMOTE_UNVERIFIED_ACK_REQUIRED', providers: [{ provider: 'threads', result: 'pending' }] });
    },
  };

  let cursor = 0;
  const hooks = [], scheduled = [];
  const vnode = (type, props) => ({ type, props });
  function memoSlot(deps) {
    const i = cursor++;
    const previous = hooks[i];
    if (previous && deps.every((dep, j) => Object.is(dep, previous.deps[j]))) return [previous, false];
    const current = { deps };
    hooks[i] = current;
    return [current, true, previous];
  }
  const modules = {
    react: {
      useState: (initial) => {
        const i = cursor++;
        if (!(i in hooks)) hooks[i] = initial;
        return [hooks[i], (value) => { hooks[i] = typeof value === 'function' ? value(hooks[i]) : value; }];
      },
      useRef: (initial) => {
        const i = cursor++;
        return hooks[i] ??= { current: initial };
      },
      useCallback: (callback, deps) => {
        const [slot, changed] = memoSlot(deps);
        if (changed) slot.callback = callback;
        return slot.callback;
      },
      useEffect: (effect, deps) => {
        const [slot, changed, previous] = memoSlot(deps);
        if (changed) scheduled.push(() => { previous?.cleanup?.(); slot.cleanup = effect(); });
      },
    },
    'react/jsx-runtime': { jsx: vnode, jsxs: vnode, Fragment: 'Fragment' },
    'react-native': {
      ActivityIndicator: 'ActivityIndicator', Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', TextInput: 'TextInput', View: 'View', Platform: { OS: 'ios' },
    },
    '@/constants/theme': { colors: {} },
    '@/components/ui': { Card: 'Card', Pill: 'Pill', Screen: 'Screen', SectionTitle: 'SectionTitle', styles: {} },
    '@/domain/auth-flows': { PROVIDER_LABELS: { email: 'メール' } },
    'expo-router': { useRouter: () => ({ dismissTo() {} }) },
    '@/features/service-enrollment/service-lifecycle': { useServiceLifecycle: () => ({}) },
    '@/domain/account-deletion': deletion,
    '@/domain/legal-links': { LEGAL_LINK_LABELS: { support: 'お問い合わせ' } },
    '@/lib/legal-config': { LEGAL_LINKS: { support: {} } },
    '@/providers/auth-provider': { useAuth: () => auth },
  };
  const source = await read('src/app/account-deletion.tsx');
  const js = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(js, { module, exports: module.exports, require: (name) => {
    assert.ok(Object.hasOwn(modules, name), `unexpected import ${name}`);
    return modules[name];
  } }, { filename: 'account-deletion.tsx' });
  const render = () => {
    cursor = 0;
    const nodes = [], text = [];
    function visit(node) {
      if (typeof node === 'string') text.push(node);
      else if (Array.isArray(node)) node.forEach(visit);
      else if (node?.type && typeof node.type === 'function') visit(node.type(node.props));
      else if (node?.type) {
        nodes.push(node);
        visit(node.props.children);
      }
    }
    visit(module.exports.default());
    scheduled.splice(0).forEach((run) => run());
    return {
      text: text.join(''),
      button(label) {
        return nodes.find((node) => node.type === 'Pressable' && node.props.children?.props?.children === label)?.props;
      },
      input(isPassword) {
        return nodes.find((node) => node.type === 'TextInput' && Boolean(node.props.secureTextEntry) === isPassword)?.props;
      },
    };
  };
  const settled = () => new Promise((resolve) => setImmediate(resolve));
  render();
  await settled();
  return { render, calls, settled, changeUser: () => { auth.deletionContext = { userId: 'different-user', sessionId: 'different-session' }; } };
}

test('screen: disabled build renders both choices as pending and mounts no network effects', async () => {
  const h = await screenHarness({ enabled: false });
  assert.match(h.render().text, /POSTONAの利用を終了準備中/u);
  assert.match(h.render().text, /共通アカウントを削除準備中/u);
  assert.deepEqual(h.calls, []);
});

test('screen: server-closed common deletion stays pending and the Threads retry requires a tap', async () => {
  const h = await screenHarness({ released: false });
  const initial = h.render();
  assert.match(initial.text, /共通アカウントを削除準備中/u);
  assert.equal(initial.button('共通アカウント削除の手続きへ'), undefined);
  assert.doesNotMatch(initial.text, /Meta.*アクセス許可/u);
  initial.button('利用終了の手続きへ').onPress();
  h.render().input(true).onChangeText('fixture-password');
  h.render().button('メールで本人確認').onPress();
  await h.settled();
  assert.equal(h.render().button('POSTONAの利用を終了').disabled, true);
  h.render().input(false).onChangeText('削除する');
  const submit = h.render().button('POSTONAの利用を終了');
  assert.equal(submit.disabled, false);
  submit.onPress();
  submit.onPress();
  await h.settled();
  assert.deepEqual(h.calls, ['preview', 'identities', 'withdraw']);
  const warning = h.render();
  assert.match(warning.text, /Threads（Meta）側の設定でPOSTONAのアクセス許可を削除/u);
  const ack = warning.button(REMOTE_UNVERIFIED.threads.consent);
  assert.equal(ack.disabled, false);
  ack.onPress();
  await h.settled();
  assert.deepEqual(h.calls, ['preview', 'identities', 'withdraw', 'withdraw+ack']);
  assert.match(h.render().text, /ログイン用のアカウントとかぶモリのデータは残っています/u);
});

async function submitWithdrawal(h) {
  h.render().button('利用終了の手続きへ').onPress();
  h.render().input(true).onChangeText('fixture-password');
  h.render().button('メールで本人確認').onPress();
  await h.settled();
  h.render().input(false).onChangeText('削除する');
  h.render().button('POSTONAの利用を終了').onPress();
  await h.settled();
}

const readFailure = '現在の利用状況を読み込めませんでした。時間をおいてもう一度読み込んでください。';

test('screen: a failed status read on open never implies a withdrawal attempt', async () => {
  for (const code of ['FAILED', 'WITHDRAW_INCOMPLETE', 'TIMEOUT', 'NETWORK_ERROR', 'UNKNOWN_REPLY', 'AUTH_REQUIRED']) {
    const h = await screenHarness({ previewError: code });
    const shown = h.render();
    assert.ok(shown.text.includes(code === 'AUTH_REQUIRED' ? deletionErrorMessage(code) : readFailure), code);
    assert.doesNotMatch(shown.text, /利用を終了できませんでした/u);
    assert.deepEqual(h.calls, ['preview', 'identities']);
  }
});

test('screen: a lost reply and a failed reread leave the outcome open without resubmitting', async () => {
  const h = await screenHarness({ responseMissing: true, previewError: 'FAILED' });
  await submitWithdrawal(h);
  const shown = h.render();
  assert.ok(shown.text.includes(readFailure));
  assert.ok(shown.text.includes(deletion.UNCONFIRMED_DELETION));
  assert.doesNotMatch(shown.text, /終了できませんでした|利用を終了しました/u);
  shown.button('もう一度読み込む').onPress();
  await h.settled();
  assert.deepEqual(h.calls, ['preview', 'identities', 'withdraw', 'preview']);
});

test('screen: a refused withdrawal retains the withdrawal error', async () => {
  const h = await screenHarness({ refusal: 'WITHDRAW_INCOMPLETE' });
  await submitWithdrawal(h);
  const shown = h.render();
  assert.match(shown.text, /利用を終了できませんでした/u);
  assert.ok(!shown.text.includes(readFailure));
});

test('screen: a failed response shows uncertainty and the preview instead of success or mutation replay', async () => {
  const h = await screenHarness({ responseMissing: true });
  await submitWithdrawal(h);
  const shown = h.render();
  assert.match(shown.text, /手続きの結果を確認できませんでした/u);
  assert.match(shown.text, /読み直した利用状況：POSTONAの利用は継続中/u);
  assert.doesNotMatch(shown.text, /POSTONAの利用を終了しました/u);
  assert.deepEqual(h.calls, ['preview', 'identities', 'withdraw']);
});

test('the new deletion screen shows the generic session notice once and scopes it to its owner', async () => {
  const h = await screenHarness({ sessionChangeNotice: true });
  const notice = /ログイン状態が変わったため中止しました/gu;
  assert.equal([...h.render().text.matchAll(notice)].length, 1);
  assert.equal([...h.render().text.matchAll(notice)].length, 1);
  assert.equal(h.calls.filter((call) => call === 'notice-claimed').length, 1);
  h.changeUser();
  assert.doesNotMatch(h.render().text, notice);
});
