import test from 'node:test';
import assert from 'node:assert/strict';
import { mountApp } from '../qa/journey/native-host.mjs';
import { journeyServer } from '../qa/journey/fixture-server.mjs';

const open = '自動運用を開く';
const start = '同意して自動運用をオン';
const agree = /この設定と自動投稿の内容に同意/u;
const connect = 'Threadsアカウントを接続';
const history = '今日の予定と履歴を見る';
const enroll = 'start_x_autopost_service';
const save = 'save_with_consent';
const withdraw = 'withdraw_postona';
const finish = 'POSTONAの利用を終了';
const retry = '再読み込み';

// Fail exactly one request, either before execution or after the server
// has committed. The latter must never replay a write in the transport.
async function fixture(t) {
  const service = journeyServer();
  const calls = [];
  const faults = new Map();
  const count = (key) => calls.filter((name) => name === key).length;
  async function request(key, signal, execute, fail) {
    calls.push(key);
    const fault = faults.get(key);
    faults.delete(key);
    if (!fault) return execute();
    if (key === 'email' && fault === 'offline') return { error: { status: 0 } };
    if (fault === 'offline') throw new TypeError('Network request failed');
    if (fault === '500') return fail();
    if (fault === 'timeout') return new Promise((_, reject) => {
      if (signal?.aborted) { reject(new Error('aborted')); return; }
      signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
    const response = await execute();
    if (fault === 'lost') throw new TypeError('Network request failed');
    if (fault === 'expire') service.expireSession();
    if (fault === 'switch') service.switchPerson();
    return response;
  }
  const sdk = service.sdk;
  const restore = sdk.auth.getSession;
  sdk.auth.getSession = () => request('session', null, restore, () => ({ error: { status: 500 }, data: { session: null } }));
  const login = sdk.auth.signInWithPassword;
  sdk.auth.signInWithPassword = (form) => request('email', null, () => login(form), () => ({ error: { status: 500 } }));
  const identities = sdk.auth.getUserIdentities;
  sdk.auth.getUserIdentities = () => request('identities', null, identities, () => ({ error: { status: 500 } }));
  const invoke = sdk.functions.invoke;
  sdk.functions.invoke = (name, options) => request('sns:' + options.body.action, options.signal,
    () => invoke(name, options), () => ({ error: { context: new Response(null, { status: 500 }) } }));
  const app = mountApp({ ...service, send(url, init) {
    const key = JSON.parse(init.body ?? '{}').action ?? new URL(url).pathname.split('/').at(-1);
    return request(key, init.signal, () => service.send(url, init), () => Response.json({}, { status: 500 }));
  } });
  t.after(async () => {
    await app.close();
    assert.deepEqual(service.errors, []);
  });
  await app.start();
  const { tap, fill, text, go, button, settle } = app;
  async function credentials() {
    await tap('メールアドレスで続ける');
    await fill(0, 'a@example.invalid');
    await fill(1, 'fixture-password');
  }
  async function home() {
    if (text().includes('利用登録が完了しました')) await tap('はじめる');
    if (text().includes('このまま新しく始める')) await tap('このまま新しく始める');
    assert.ok(!button(open).disabled);
  }
  async function signIn() {
    await credentials();
    await tap('ログイン');
    await home();
  }
  async function settings() {
    await signIn();
    await tap(open);
    await tap('接続を確認');
    await tap(connect);
    await go('/');
    await tap(open);
    await tap('Threadsの設定');
    await fill('テーマ', '旧利用者の設定');
    await fill('口調', 'ていねい');
    await tap(agree);
  }
  async function deletion() {
    await go('/(tabs)/settings');
    await tap('アカウントを管理する');
    await tap('アカウントの削除について');
    await tap('利用終了の手続きへ');
    await fill('パスワード', 'fixture-password');
    await tap(/メールアドレスで本人確認/u);
    await fill(0, '削除する');
  }
  return {
    ...app, service, count, credentials, home, signIn, settings, deletion,
    fail: (key, mode) => faults.set(key, mode),
    show: (pattern) => assert.match(text().slice(-1300), pattern),
    enabled: (key) => assert.ok(!button(key).disabled, String(key)),
    expire: () => settle(() => service.expireSession()),
  };
}

for (const mode of ['offline', '500', 'timeout']) {
  test(mode + ': login, registration and workspace recover with a single retry', async (t) => {
    const a = await fixture(t);
    await a.credentials();
    a.fail('email', mode);
    await a.twice('ログイン');
    await a.expireTimers();
    assert.equal(a.count('email'), 1);
    a.show(/接続を確認|通信状態を確認/u);
    a.enabled('ログイン');
    a.fail(enroll, mode);
    await a.twice('ログイン');
    await a.expireTimers();
    assert.equal(a.count(enroll), 1);
    a.show(/確認できませんでした/u);
    a.enabled(retry);
    await a.tap(retry);
    await a.home();
  });

  test(mode + ': connection, consent, stop and both lists stay recoverable', async (t) => {
    const a = await fixture(t);
    await a.signIn();
    await a.tap(open);
    await a.tap('接続を確認');
    a.fail('sns:start', mode);
    await a.twice(connect);
    await a.expireTimers();
    assert.equal(a.count('sns:start'), 1);
    a.show(/できません|お試し|始められません/u);
    a.enabled(connect);
    await a.tap(connect);
    await a.go('/');
    a.fail('overview', mode);
    await a.tap(open);
    await a.expireTimers();
    a.enabled('状態を読み直す');
    await a.tap('状態を読み直す');
    await a.tap('Threadsの設定');
    await a.fill('テーマ', '合成のテーマ');
    await a.fill('口調', 'ていねい');
    await a.tap(agree);
    a.fail(save, mode);
    await a.twice(start);
    await a.expireTimers();
    assert.equal(a.count(save), 1);
    assert.equal(a.count('enable'), 0);
    assert.equal(a.service.sns.threads.version, 0);
    a.show(/操作の返事を確認できませんでした/u);
    assert.ok(a.button(start).disabled);
    await a.tap(agree);
    await a.tap(start);
    await a.tap('停止・再開');
    a.fail('pause', mode);
    await a.twice('すべて一時停止する');
    await a.expireTimers();
    assert.equal(a.count('pause'), 1);
    assert.equal(a.service.stopped, false);
    a.show(/返事|確認できません/u);
    a.enabled('すべて一時停止する');
    await a.tap('ホーム');
    a.fail('posts', mode);
    await a.twice(history);
    await a.expireTimers();
    a.show(/予定と履歴を読み込めませんでした/u);
    assert.doesNotMatch(a.text(), /予定はありません|履歴はありません/u);
    await a.twice('予定と履歴を読み直す');
    assert.equal(a.count('posts'), 2);
    a.show(/予定はありません.*履歴はありません/su);
  });

  test(mode + ': withdrawal does not promise success when no write arrived', async (t) => {
    const a = await fixture(t);
    await a.signIn();
    await a.deletion();
    a.fail(withdraw, mode);
    await a.twice(finish);
    await a.expireTimers();
    assert.equal(a.count(withdraw), 1);
    assert.equal(a.service.ended, false);
    assert.doesNotMatch(a.text(), /利用を終了しました/u);
    a.show(/確認できません|やり直|試し|再度|継続中/u);
    a.enabled('利用状況をもう一度確認する');
    await a.tap('利用状況をもう一度確認する');
    assert.equal(a.count(withdraw), 1);
    assert.ok(a.button(finish).disabled);
    await a.fill('パスワード', 'fixture-password');
    a.enabled(/メールアドレスで本人確認/u);
  });
}

test('withdrawal closes the active tree and permits explicit enrollment without restarting', async (t) => {
  const a = await fixture(t);
  await a.signIn();
  const user = a.service.login;
  await a.deletion();
  await a.twice(finish);
  assert.ok(a.service.ended);
  assert.equal(a.count(withdraw), 1);
  a.show(/利用を終了しました/u);
  await a.twice('利用登録する');
  assert.equal(a.count('reactivate_x_autopost_service'), 1);
  assert.equal(a.service.login, user);
  assert.equal(a.service.ended, false);
  if (a.text().includes('Xで認証する')) await a.tap('Xで認証する');
  if (a.text().includes('ホームへ進む（投稿の好みはあとで設定）')) await a.tap('ホームへ進む（投稿の好みはあとで設定）');
  await a.home();
  await a.tap(open);
  a.show(/要再接続/u);
  assert.equal(a.service.sns.threads.settings, null);
  assert.equal(a.service.sns.threads.consent, false);
  assert.equal(a.count(restartService), 1);
});

test('withdrawal reply lost after commit: status read replaces the destructive action', async (t) => {
  const a = await fixture(t);
  await a.signIn();
  await a.deletion();
  a.fail(withdraw, 'lost');
  await a.twice(finish);
  assert.ok(a.service.ended);
  a.show(/終了しています|終了しました/u);
  a.enabled('利用登録する');
  await a.restart();
  a.enabled('利用登録する');
  assert.equal(a.count(withdraw), 1);
});

test('committed writes with lost acknowledgements read back once and never replay on restart', async (t) => {
  const a = await fixture(t);
  await a.credentials();
  a.fail(enroll, 'lost');
  await a.twice('ログイン');
  a.enabled(retry);
  await a.restart();
  await a.home();
  await a.tap(open);
  await a.tap('接続を確認');
  a.fail('sns:callback', 'lost');
  await a.twice(connect);
  assert.equal(a.service.connections, 1);
  assert.equal(a.count('sns:callback'), 1);
  a.show(/接続が完了したかどうか確認できませんでした|接続済み/u);
  await a.go('/');
  await a.tap(open);
  await a.tap('Threadsの設定');
  await a.fill('テーマ', '一度だけ');
  await a.fill('口調', 'やさしい');
  await a.tap(agree);
  a.fail(save, 'lost');
  await a.twice(start);
  assert.equal(a.count(save), 1);
  assert.equal(a.count('enable'), 0);
  assert.equal(a.service.sns.threads.version, 1);
  a.show(/読み直した/u);
  assert.ok(a.button(start).disabled);
  await a.restart();
  await a.home();
  await a.tap(open);
  await a.tap('Threadsの設定');
  assert.equal(a.values()[0], '一度だけ');
  assert.ok(a.button(start).disabled);
  assert.equal(a.count(save), 1);
  assert.equal(a.count('enable'), 0);
  await a.tap(agree);
  a.fail('enable', 'lost');
  await a.twice(start);
  assert.equal(a.count('enable'), 1);
  assert.equal(a.service.sns.threads.enabled, true);
  a.show(/読み直した/u);
  await a.tap('停止・再開');
  a.fail('pause', 'lost');
  await a.twice('すべて一時停止する');
  a.show(/読み直した/u);
  a.enabled('すべて再開する');
  assert.equal(a.count('pause'), 1);
  await a.restart();
  await a.home();
  await a.tap(open);
  a.show(/全体停止|すべて停止|一時停止中|停止中/u);
  assert.equal(a.count('pause'), 1);
});

test('a late history cannot cross sign-out, a new account, or a remount', async (t) => {
  const a = await fixture(t);
  await a.settings();
  await a.tap(start);
  a.service.posts.push({ provider: 'threads', ref: 'b'.repeat(32), at: new Date().toISOString(), state: 'posted', reason: null, body: '以前の本人の履歴' });
  const held = a.service.holdPosts();
  await a.tap('ホーム');
  await a.tap(history);
  await held;
  await a.expire();
  a.enabled('メールアドレスで続ける');
  assert.doesNotMatch(a.text(), /旧利用者|以前の本人|person-a/u);
  await a.settle(() => a.service.switchPerson());
  await a.settle(() => a.service.releasePosts());
  assert.doesNotMatch(a.text(), /旧利用者|以前の本人|person-a/u);
  await a.go('/');
  await a.restart();
  await a.home();
  await a.tap(open);
  a.show(/person-b/u);
  assert.doesNotMatch(a.text(), /旧利用者|以前の本人|person-a/u);
});

test('expiry after saving consent cannot enable or show previous settings', async (t) => {
  const a = await fixture(t);
  await a.settings();
  a.fail(save, 'expire');
  await a.twice(start);
  a.enabled('メールアドレスで続ける');
  assert.equal(a.count('enable'), 0);
  assert.doesNotMatch(a.text(), /旧利用者|person-a/u);
  await a.restart();
  a.enabled('メールアドレスで続ける');
  assert.equal(a.count(save), 1);
});

test('connection callback response lost during restart is reconciled from account records', async (t) => {
  const a = await fixture(t);
  await a.signIn();
  await a.tap(open);
  await a.tap('接続を確認');
  a.fail('sns:callback', 'lost');
  await a.twice(connect);
  await a.restart();
  await a.home();
  await a.tap(open);
  a.enabled('Threadsの設定');
  assert.equal(a.count('sns:callback'), 1);
  assert.equal(a.service.connections, 1);
});

test('restart after entering withdrawal text does not retain proof or dispatch', async (t) => {
  const a = await fixture(t);
  await a.signIn();
  await a.deletion();
  await a.restart();
  await a.home();
  await a.go('/account-deletion');
  assert.doesNotMatch(a.text(), /本人確認が済みました/u);
  a.enabled('利用終了の手続きへ');
  assert.equal(a.count(withdraw), 0);
  await a.expire();
  a.enabled('メールアドレスで続ける');
  assert.equal(a.count(withdraw), 0);
});

const setup = 'postona_ensure_my_personal_workspace';
const restartService = 'reactivate_x_autopost_service';
for (const mode of ['offline', '500', 'timeout']) {
  test(mode + ': an unavailable workspace offers a real retry', async (t) => {
    const a = await fixture(t);
    a.fail(setup, mode);
    await a.credentials();
    await a.tap('ログイン');
    if (a.text().includes('利用登録が完了しました')) await a.tap('はじめる');
    assert.equal(a.count(setup), 1);
    await a.expireTimers();
    a.show(/作業場所を確認できませんでした/u);
    await a.twice('作業場所を再確認する');
    await a.home();
    await a.tap(open);
    assert.equal(a.count(setup), 2);
    a.show(/SNSごとの運用状況/u);
  });

  test(mode + ': failed explicit reenrollment never enables by itself', async (t) => {
    const a = await fixture(t);
    await a.signIn();
    await a.deletion();
    await a.tap(finish);
    a.fail(restartService, mode);
    await a.twice('利用登録する');
    await a.expireTimers();
    assert.equal(a.count(restartService), 1);
    assert.ok(a.service.ended);
    a.enabled(retry);
    await a.tap(retry);
    a.enabled('利用登録する');
    assert.equal(a.count(restartService), 1);
    await a.twice('利用登録する');
    assert.equal(a.count(restartService), 2);
    assert.ok(!a.service.ended);
  });
}

test('after restarting with lost reactivation response the server decides and the write is not replayed', async (t) => {
  const a = await fixture(t);
  await a.signIn();
  await a.deletion();
  await a.tap(finish);
  a.fail(restartService, 'lost');
  await a.twice('利用登録する');
  a.enabled(retry);
  assert.equal(a.service.ended, false);
  await a.restart();
  assert.equal(a.count(restartService), 1);
  assert.doesNotMatch(a.text(), /POSTONAの利用を終了しました|利用登録する/u);
});

test('expiry before dispatch of withdrawal discards proof; no retry after remount', async (t) => {
  const a = await fixture(t);
  await a.signIn();
  await a.deletion();
  await a.expire();
  a.enabled('メールアドレスで続ける');
  await a.restart();
  assert.equal(a.count(withdraw), 0);
  assert.ok(!a.service.ended);
});

test('restart while enrollment is pending reads the service without consuming old replies', async (t) => {
  const a = await fixture(t);
  await a.credentials();
  a.fail(enroll, 'timeout');
  await a.twice('ログイン');
  assert.equal(a.count(enroll), 1);
  await a.restart();
  await a.home();
  assert.equal(a.count(enroll), 2);
  assert.equal(a.count(setup), 1);
});

test('a slow history is hidden on restart and the recovered list reads fresh data once', async (t) => {
  const a = await fixture(t);
  await a.signIn();
  await a.tap(open);
  a.fail('posts', 'timeout');
  await a.tap(history);
  await a.restart();
  await a.expireTimers();
  await a.home();
  await a.tap(open);
  await a.tap(history);
  assert.equal(a.count('posts'), 2);
  a.show(/予定はありません.*履歴はありません/su);
});

test('history and application settings never cross a session expiry on an outstanding pause', async (t) => {
  const a = await fixture(t);
  await a.settings();
  await a.tap(start);
  await a.tap('停止・再開');
  a.fail('pause', 'expire');
  await a.twice('すべて一時停止する');
  a.enabled('メールアドレスで続ける');
  await a.settle(() => a.service.switchPerson());
  assert.doesNotMatch(a.text(), /person-a|旧利用者|停止中/u);
  assert.equal(a.count('pause'), 1);
});

test('expiry after start cannot forward the browser callback', async (t) => {
  const a = await fixture(t);
  await a.signIn();
  await a.tap(open);
  await a.tap('接続を確認');
  a.fail('sns:start', 'expire');
  await a.twice(connect);
  a.enabled('メールアドレスで続ける');
  assert.equal(a.count('sns:callback'), 0);
  assert.equal(a.service.connections, 0);
});

for (const mode of ['offline', '500', 'timeout']) {
  test(mode + ': provider discovery and reauthentication both offer a new attempt', async (t) => {
    const a = await fixture(t);
    await a.signIn();
    a.fail('identities', mode);
    await a.go('/account-deletion');
    await a.tap('利用終了の手続きへ');
    await a.expireTimers();
    a.show(/本人確認の方法を読み込めませんでした/u);
    await a.twice('本人確認の方法を読み直す');
    await a.fill('パスワード', 'fixture-password');
    a.fail('email', mode);
    await a.twice(/メールアドレスで本人確認/u);
    await a.expireTimers();
    assert.equal(a.count('email'), 2);
    assert.equal(a.count(withdraw), 0);
    assert.doesNotMatch(a.text(), /本人確認が済みました/u);
    a.show(/本人確認の返事|通信できません|もう一度|再度/u);
    await a.fill('パスワード', 'fixture-password');
    a.enabled(/メールアドレスで本人確認/u);
  });
}

test('lost setting response plus lost overview needs a new read and new agreement', async (t) => {
  const a = await fixture(t);
  await a.settings();
  a.fail(save, 'lost');
  a.fail('overview', '500');
  await a.twice(start);
  assert.equal(a.count(save), 1);
  assert.equal(a.count('enable'), 0);
  a.show(/状態を確認できませんでした/u);
  a.enabled('状態を読み直す');
  await a.tap('状態を読み直す');
  assert.ok(a.button(start).disabled);
  assert.equal(a.count(save), 1);
  assert.equal(a.count('enable'), 0);
});

test('late start cannot reuse a captured token from before a person switch', async (t) => {
  const a = await fixture(t);
  await a.settings();
  a.fail(save, 'switch');
  await a.twice(start);
  assert.equal(a.count(save), 1);
  assert.equal(a.count('enable'), 0);
  assert.doesNotMatch(a.text(), /person-a|旧利用者/u);
});

test('real stop status wins after restarting without a pause response', async (t) => {
  const a = await fixture(t);
  await a.settings();
  await a.tap(start);
  await a.tap('停止・再開');
  a.fail('pause', 'timeout');
  await a.twice('すべて一時停止する');
  await a.restart();
  await a.expireTimers();
  await a.home();
  await a.tap(open);
  assert.equal(a.count('pause'), 1);
  assert.equal(a.service.stopped, false);
  assert.doesNotMatch(a.text(), /全体停止中/u);
});

test('session loss gives the next login action', async (t) => {
  const a = await fixture(t);
  await a.signIn();
  await a.expire();
  a.show(/ログインが終了しました。続けるにはもう一度ログインしてください/u);
  a.enabled('メールアドレスで続ける');
});

test('an expired token while withdrawing cannot replay a mutation for the next user', async (t) => {
  const a = await fixture(t);
  await a.signIn();
  await a.deletion();
  a.fail(withdraw, 'expire');
  await a.twice(finish);
  await a.settle(() => a.service.switchPerson());
  assert.equal(a.count(withdraw), 1);
  assert.doesNotMatch(a.text(), /終了しました|本人確認が済みました|旧利用者/u);
});

for (const mode of ['offline', '500', 'timeout']) {
  test(mode + ': acknowledgement denied at the enable step or resume is read back, not reported as running', async (t) => {
    const a = await fixture(t);
    await a.settings();
    a.fail('enable', mode);
    await a.twice(start);
    await a.expireTimers();
    assert.equal(a.count(save), 1);
    assert.equal(a.count('enable'), 1);
    assert.equal(a.service.sns.threads.enabled, false);
    assert.ok(a.button(start).disabled);
    a.show(/読み直した/u);
    await a.tap(agree);
    await a.tap(start);
    await a.tap('停止・再開');
    await a.twice('すべて一時停止する');
    assert.equal(a.service.stopped, true);
    a.fail('resume', mode);
    await a.twice('すべて再開する');
    await a.expireTimers();
    assert.equal(a.count('resume'), 1);
    a.enabled('すべて再開する');
    assert.equal(a.service.stopped, true);
    await a.twice('すべて再開する');
    assert.equal(a.count('resume'), 2);
    assert.equal(a.service.stopped, false);
  });
}

test('a committed withdrawal with two missing replies offers read-only recovery without replay', async (t) => {
  const a = await fixture(t);
  await a.signIn();
  await a.deletion();
  a.fail(withdraw, 'lost');
  a.fail('preview', '500');
  await a.twice(finish);
  assert.equal(a.service.ended, true);
  assert.equal(a.count(withdraw), 1);
  assert.doesNotMatch(a.text(), /利用を終了しました/u);
  await a.tap('もう一度読み込む');
  a.show(/終了しています/u);
  a.enabled('利用登録する');
  assert.equal(a.count(withdraw), 1);
});

test('unanswered proof cannot dispatch, preserves no code, and a retry requires the password', async (t) => {
  const a = await fixture(t);
  await a.signIn();
  await a.go('/account-deletion');
  await a.tap('利用終了の手続きへ');
  await a.fill('パスワード', 'fixture-password');
  a.fail('email', 'timeout');
  await a.twice(/メールアドレスで本人確認/u);
  await a.expireTimers();
  assert.equal(a.count(withdraw), 0);
  assert.ok(a.button(/メールアドレスで本人確認/u).disabled);
  a.show(/本人確認の返事/u);
  await a.restart();
  assert.equal(a.count(withdraw), 0);
});

test('a login that succeeded before losing the answer uses the authoritative auth event just once', async (t) => {
  const a = await fixture(t);
  await a.credentials();
  a.fail('email', 'lost');
  await a.twice('ログイン');
  await a.home();
  assert.equal(a.count('email'), 1);
  assert.equal(a.count(enroll), 1);
  await a.restart();
  await a.home();
  assert.equal(a.count('email'), 1);
});

test('history contains neither stale scheduled rows nor success on a 500; successful retry renders both', async (t) => {
  const a = await fixture(t);
  await a.settings();
  await a.tap(start);
  const seed = { provider: 'threads', at: new Date().toISOString(), reason: null };
  a.service.posts.push({ ...seed, ref: 'a'.repeat(32), state: 'scheduled', body: '未投稿の合成予定' },
    { ...seed, ref: 'b'.repeat(32), state: 'posted', body: '投稿済みの合成履歴' });
  await a.tap('ホーム');
  await a.tap(history);
  a.show(/未投稿の合成予定.*投稿済みの合成履歴/su);
  await a.tap('ホーム');
  a.fail('posts', '500');
  await a.tap(history);
  assert.doesNotMatch(a.text(), /合成予定|合成履歴|投稿済み/u);
  await a.twice('予定と履歴を読み直す');
  a.show(/未投稿の合成予定.*投稿済みの合成履歴/su);
  assert.equal(a.count('posts'), 3);
});

test('offline registration after ending: controls remain closed until an active answer', async (t) => {
  const a = await fixture(t);
  await a.signIn();
  await a.deletion();
  a.fail(enroll, 'offline');
  await a.twice(finish);
  assert.ok(a.service.ended);
  a.enabled(retry);
  assert.doesNotMatch(a.text(), /アカウントの削除について.*本人確認|自動運用を開く|運転中/u);
  await a.tap(retry);
  a.enabled('利用登録する');
  assert.equal(a.count(withdraw), 1);
  assert.equal(a.count(restartService), 0);
});

test('expiry after reading enrollment replaces both retry and home with a new login', async (t) => {
  const a = await fixture(t);
  await a.credentials();
  a.fail(enroll, 'expire');
  await a.twice('ログイン');
  a.enabled('メールアドレスで続ける');
  assert.equal(a.count(enroll), 1);
  assert.equal(a.count(setup), 0);
  assert.doesNotMatch(a.text(), /利用登録が完了|person-a|作業場所を再確認/u);
  await a.restart();
  a.enabled('メールアドレスで続ける');
});

test('stale settings, agreement and a late pause cannot leak into the new session', async (t) => {
  const a = await fixture(t);
  await a.settings();
  await a.tap(start);
  await a.tap('停止・再開');
  a.fail('pause', 'switch');
  await a.twice('すべて一時停止する');
  assert.equal(a.count('pause'), 1);
  assert.equal(a.service.stopped, false);
  a.show(/person-b/u);
  assert.doesNotMatch(a.text(), /person-a|旧利用者|停止中/u);
  await a.tap('設定・同意');
  await a.tap('Threads');
  assert.deepEqual(a.values().slice(0, 2), ['', '']);
  assert.ok(a.button(start).disabled);
});

test('expiry before the first history reply prevents the old owner from being rendered on the next login', async (t) => {
  const a = await fixture(t);
  await a.signIn();
  await a.tap(open);
  a.service.posts.push({ provider: 'threads', ref: 'c'.repeat(32), at: new Date().toISOString(), state: 'scheduled', reason: null, body: '旧利用者の予約' });
  a.fail('posts', 'expire');
  await a.twice(history);
  a.enabled('メールアドレスで続ける');
  assert.equal(a.count('posts'), 1);
  assert.doesNotMatch(a.text(), /旧利用者の予約|person-a/u);
  await a.settle(() => a.service.switchPerson());
  assert.doesNotMatch(a.text(), /旧利用者の予約|person-a/u);
});

test('login retry after a restart never restores the old password or schedules a submission', async (t) => {
  const a = await fixture(t);
  await a.credentials();
  a.fail('email', 'timeout');
  await a.twice('ログイン');
  await a.restart();
  await a.expireTimers();
  await a.tap('メールアドレスで続ける');
  assert.deepEqual(a.values().slice(0, 2), ['', '']);
  assert.equal(a.count('email'), 1);
  assert.equal(a.count(enroll), 0);
});

test('overview and pause both missing cannot show a previous running indication', async (t) => {
  const a = await fixture(t);
  await a.settings();
  await a.tap(start);
  await a.tap('停止・再開');
  a.fail('pause', 'lost');
  a.fail('overview', 'timeout');
  await a.twice('すべて一時停止する');
  await a.expireTimers();
  a.show(/状態を確認できませんでした/u);
  assert.doesNotMatch(a.text(), /運転中|全体停止なし/u);
  await a.tap('状態を読み直す');
  a.enabled('すべて再開する');
  assert.equal(a.count('pause'), 1);
});

test('outage before preview returns a read-only retry instead of asking for destructive confirmation', async (t) => {
  const a = await fixture(t);
  await a.signIn();
  a.fail('preview', 'timeout');
  await a.go('/account-deletion');
  await a.expireTimers();
  assert.equal(a.count('preview'), 1);
  assert.doesNotMatch(a.text(), /利用終了の手続きへ|本人確認が済みました/u);
  await a.twice('もう一度読み込む');
  a.enabled('利用終了の手続きへ');
  assert.equal(a.count('preview'), 2);
  assert.equal(a.count(withdraw), 0);
});

test('a hung session lookup cannot keep the overview busy or automatically post', async (t) => {
  const a = await fixture(t);
  await a.signIn();
  a.fail('session', 'timeout');
  await a.tap(open);
  await a.expireTimers();
  a.enabled('状態を読み直す');
  assert.equal(a.count('overview'), 0);
  await a.tap('状態を読み直す');
  assert.equal(a.count('overview'), 1);
  assert.equal(a.count('enable'), 0);
});
