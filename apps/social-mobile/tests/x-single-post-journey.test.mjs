import test from 'node:test';
import assert from 'node:assert/strict';
import { mountApp } from '../qa/journey/native-host.mjs';
import { journeyServer } from '../qa/journey/fixture-server.mjs';

async function preview(t, { manual = true, ...setup } = {}) {
  const server = journeyServer();
  Object.assign(server.manual, setup);
  const app = mountApp(server, { manual });
  t.after(() => assert.deepEqual(server.errors, []));
  t.after(() => app.close());
  await app.start();
  await app.tap('メールアドレスで続ける');
  await app.fill(0, 'a@example.invalid');
  await app.fill(1, 'fixture-password');
  await app.tap('ログイン');
  if (app.text().includes('利用登録が完了しました')) await app.tap('はじめる');
  await app.go('/manual-publish');
  await app.fill(0, '今日の合成テスト');
  await app.tap('内容を確認する');
  if (manual) assert.match(app.text(), /公開範囲.*Xの設定/su);
  assert.ok(app.button('Xに投稿する').disabled);
  assert.equal(server.manual.ids.length, 0);
  await app.tap(/投稿することに同意します/u);
  return { app, server, manual: server.manual };
}

const refreshNotice = 'Xとの接続を更新しています。少し待ってから、もう一度お試しください。';
const refreshCode = 'POSTONA_RESV_X_REFRESH_REQUIRED';

for (const [reply, setup, showRefresh] of [
  ['requested', { refreshing: true }, true],
  ['busy', { refreshAnswer: 'busy' }, true],
  ['blocked', { refreshAnswer: 'blocked' }, false],
  ['empty', { refreshAnswer: null }, false],
  ['exception', { refreshError: true }, false],
]) {
  test('X readiness: READY then x_refresh_request_v2 ' + reply + ' blocks posting and keeps the draft', async (t) => {
    const { app, manual } = await preview(t, setup);
    assert.equal(manual.reads, 1);
    assert.equal(manual.refreshChecks, 1);
    assert.equal(app.text().includes(refreshNotice), showRefresh);
    if (!showRefresh) assert.match(app.text(), /送信できる状態を確認できませんでした/u);
    assert.ok(app.button('Xに投稿する').disabled);
    assert.equal(manual.ids.length, 0);
    assert.equal(manual.begins, 0);
    await app.tap('戻る');
    assert.equal(app.values()[0], '今日の合成テスト');
    assert.equal(manual.ids.length, 0);
  });
}

test('X: refreshing on confirmation blocks send until the person explicitly checks again', async (t) => {
  const { app, manual } = await preview(t, { refreshing: true });
  assert.ok(app.text().includes(refreshNotice));
  assert.ok(app.button('Xに投稿する').disabled);
  assert.equal(manual.reads, 1);
  assert.equal(manual.ids.length, 0);
  manual.refreshing = false;
  await app.tap('送信できる状態を再確認する');
  assert.ok(!app.text().includes(refreshNotice));
  assert.equal(manual.ids.length, 0);
  assert.equal(manual.reads, 2);
});

for (const [where, status, body] of [
  ['wrong status', 403, { ok: false, code: refreshCode }],
  ['unknown conflict', 409, { ok: false, code: 'UNEXPECTED' }],
  ['missing ok', 409, { code: refreshCode }],
  ['contradictory', 409, { ok: true, code: refreshCode }],
  ['not an object', 409, null],
]) {
  test('X readiness stays closed on ' + where, async (t) => {
    const { app, manual } = await preview(t, { checkReply: { status, body } });
    assert.ok(app.button('Xに投稿する').disabled);
    assert.match(app.text(), /送信できる状態を確認できませんでした/u);
    assert.ok(!app.text().includes(refreshNotice));
    assert.equal(manual.ids.length, 0);
  });
}

for (const stage of ['before_submit', 'submit']) {
  test('X: connection update at ' + stage + ' keeps the text; only consented manual resubmission proceeds', async (t) => {
    const { app, manual } = await preview(t);
    const sentToHandler = stage === 'submit' ? 1 : 0;
    if (sentToHandler) manual.mode = 'refresh_required';
    else manual.refreshing = true;
    await app.twice('Xに投稿する');
    assert.ok(app.text().includes(refreshNotice));
    assert.match(app.text(), /送信は受け付けられませんでした/u);
    assert.doesNotMatch(app.text(), /結果を確認できません|投稿されたか確認できません|Xが投稿を受け付けました/u);
    assert.equal(manual.begins, sentToHandler);
    assert.equal(manual.ids.length, sentToHandler);
    manual.mode = 'pending';
    manual.refreshing = false;
    await app.tap('編集に戻る');
    assert.equal(app.values()[0], '今日の合成テスト');
    await app.tap('内容を確認する');
    assert.ok(app.button('Xに投稿する').disabled);
    assert.equal(manual.ids.length, sentToHandler);
    await app.tap(/投稿することに同意します/u);
    await app.twice('Xに投稿する');
    assert.equal(manual.begins, sentToHandler + 1);
    assert.equal(manual.ids.length, sentToHandler + 1);
    assert.match(app.text(), /まだ送信されていません/u);
  });
}

test('X manual: app screen → actual Edge entry; consent, two taps, one pending attempt', async (t) => {
  const { app, manual } = await preview(t);
  assert.equal(manual.reads, 1, app.text().slice(-320));
  await app.twice('Xに投稿する');
  assert.equal(manual.reads, 2);
  assert.equal(manual.ids.length, 1);
  assert.equal(manual.begins, 1);
  assert.match(app.text(), /まだ送信されていません/u);
});

test('checked-in X switch: no account lookup, readiness or submission', async (t) => {
  const { app, manual } = await preview(t, { manual: false });
  assert.ok(app.button('Xに投稿する').disabled);
  assert.equal(manual.lookups + manual.reads + manual.ids.length, 0);
});

for (const override of [{ publish_enabled: null }, { publish_enabled: false }, { platform: 'threads' },
  { brand_id: 'other' }, { handle: 'renamed' }, { connection_status: 'disconnected' }]) {
  test('X manual: refuse changed or unreadable setting ' + JSON.stringify(override), async (t) => {
    const { app, manual } = await preview(t, { override });
    assert.ok(app.button('Xに投稿する').disabled);
    assert.equal(manual.lookups, 1);
    assert.equal(manual.reads + manual.ids.length, 0);
  });
}

test('X manual: a real readiness refusal prevents consent from enabling submit', async (t) => {
  const { app, manual } = await preview(t, { denied: true });
  assert.equal(manual.reads, 1);
  assert.ok(app.button('Xに投稿する').disabled);
  assert.equal(manual.ids.length, 0);
});

test('X manual: re-check after consent; login replacement of the same person stops old send', async (t) => {
  const { app, manual } = await preview(t);
  manual.replaceLogin = true;
  await app.tap('Xに投稿する');
  assert.equal(manual.lookups, 2);
  assert.equal(manual.reads, 1);
  assert.equal(manual.ids.length, 0);
});

test('X manual: timeout during renewed read leaves the text unsent', async (t) => {
  const { app, manual } = await preview(t);
  manual.stall = true;
  await app.tap('Xに投稿する');
  await app.expireTimers();
  assert.equal(manual.ids.length, 0);
  assert.match(app.text(), /通信できない|確認できません/u);
});

for (const [mode, expectation] of [
  ['limit', /1日5件.*上限に達したため送信していません/u],
  ['sent', /模擬（テスト）の結果/u],
  ['failed', /投稿されませんでした/u],
  ['uncertain', /投稿されたか確認できません/u],
]) {
  test('X manual: real handler result ' + mode, async (t) => {
    const { app, manual } = await preview(t, { mode });
    await app.tap('Xに投稿する');
    assert.equal(manual.begins, 1);
    assert.match(app.text(), expectation);
    assert.doesNotMatch(app.text(), /Xが投稿を受け付けました/u);
  });
}

test('X: refresh on explicit recheck keeps the earlier result unknown and its request ID', async (t) => {
  const { app, manual } = await preview(t, { drop: true });
  await app.tap('Xに投稿する');
  manual.drop = false;
  manual.mode = 'refresh_required';
  await app.tap(/同じ送信IDで確認し直す/u);
  await app.tap(/投稿することに同意します/u);
  await app.tap('Xに投稿する');
  assert.ok(app.text().includes(refreshNotice));
  assert.match(app.text(), /結果を確認できません/u);
  assert.equal(manual.ids.length, 2);
  assert.equal(new Set(manual.ids).size, 1);
});

test('X manual: lost response, reopening and explicit recheck use one ID; refusal cannot resolve a lost reply', async (t) => {
  const { app, manual } = await preview(t, { drop: true });
  await app.tap('Xに投稿する');
  assert.match(app.text(), /自動で送り直すことはありません/u);
  assert.equal(manual.begins, 1);
  await app.restart();
  await app.go('/manual-publish');
  assert.equal(manual.ids.length, 1);
  manual.drop = false;
  manual.mode = 'limit';
  await app.tap(/同じ送信IDで確認し直す/u);
  await app.tap(/投稿することに同意します/u);
  await app.tap('Xに投稿する');
  assert.equal(manual.begins, 2);
  assert.equal(new Set(manual.ids).size, 1);
  assert.match(app.text(), /結果を確認できません/u);
});

test('X manual: a token refresh in the same login is accepted; fixture readback of a stored ID', async (t) => {
  const { app, manual } = await preview(t, { mode: 'sent', simulated: false, refresh: true });
  await app.tap('Xに投稿する');
  assert.equal(manual.begins, 1);
  assert.match(app.text(), /Xが投稿を受け付けました.*12345/su);
});

test('X manual: quota exhausted at final preflight also explains the five-post limit', async (t) => {
  const { app } = await preview(t, { mode: 'failed', outcome: 'PLAN_X_DAILY_LIMIT' });
  await app.tap('Xに投稿する');
  assert.match(app.text(), /1日5件.*上限に達したため送信していません/u);
});

test('X manual: redirect cannot open confirmation for sending', async (t) => {
  const { app, manual } = await preview(t, { redirect: true });
  assert.ok(app.button('Xに投稿する').disabled);
  assert.equal(manual.reads + manual.ids.length, 0);
});

test('X manual: a stalled post is aborted and never automatically retried', async (t) => {
  const { app, manual } = await preview(t, { noReply: true });
  await app.tap('Xに投稿する');
  await app.expireTimers();
  assert.ok(manual.signal.aborted);
  assert.equal(manual.ids.length, 1);
  assert.match(app.text(), /結果を確認できません.*自動で送り直すことはありません/su);
});

test('X manual: real handler refuses readiness with no credential source', async (t) => {
  const { app, manual } = await preview(t, { disconnected: true });
  assert.ok(app.button('Xに投稿する').disabled);
  assert.equal(manual.lookups, 1);
  assert.equal(manual.reads + manual.begins, 0);
});

test('X manual: unreadable posting setting at send time stops before the request', async (t) => {
  const { app, manual } = await preview(t);
  manual.override = { publish_enabled: null };
  await app.tap('Xに投稿する');
  assert.equal(manual.lookups, 2);
  assert.equal(manual.ids.length, 0);
  assert.match(app.text(), /投稿先の状態を確認できなかった/u);
});

test('X manual: anonymous identity cannot proceed with a cached preview', async (t) => {
  const { app, manual } = await preview(t);
  manual.anonymous = true;
  await app.tap('Xに投稿する');
  assert.equal(manual.reads, 1);
  assert.equal(manual.ids.length, 0);
});

test('X manual: the account and draft are visible before the consent action', async (t) => {
  const { app, manual } = await preview(t);
  assert.match(app.text(), /@u_a+x/u);
  assert.match(app.text(), /今日の合成テスト/u);
  assert.equal(manual.begins, 0);
});
