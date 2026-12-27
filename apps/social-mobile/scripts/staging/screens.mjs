import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mountApp } from '../../qa/journey/native-host.mjs';
import { journeyServer } from '../../qa/journey/fixture-server.mjs';
import { gates, postX, postThreads, connect, deletion } from './gates.mjs';
import { hash } from './policy.mjs';

export async function checkScreens(staged, variant) {
  const read = (name) => readFileSync(join(staged, name), 'utf8');
  const report = JSON.parse(read('manifest.json'));
  assert.equal(report.trial, variant);
  const switches = variant === 'x' ? [postX] : variant === 'threads' ? [connect, postThreads] : [connect];
  for (const [name, path] of Object.entries(gates)) {
    const on = switches.includes(name);
    if (name === deletion) assert.match(read(path), /ACCOUNT_DELETION_ENABLED = "false"/u);
    else assert.ok(read(path).includes('export const ' + name + ' = ' + on), name);
    assert.equal(report.switches.find((item) => item.name === name).to, on);
  }
  for (const file of report.changes) assert.equal(hash(read(file.path)), file.after);
  const server = journeyServer();
  server.manual.trial = true;
  // Count at the SDK and fetch boundaries before any fixture can classify a call.
  const requests = [];
  for (const [adapter, name] of [[server, 'send'], [server.sdk, 'from'], [server.sdk, 'rpc'], [server.sdk.functions, 'invoke']]) {
    const fn = adapter[name];
    adapter[name] = (...args) => {
      requests.push(name === 'send' ? new URL(args[0]).pathname : args[0]);
      return fn.apply(adapter, args);
    };
  }
  const app = mountApp(server, { release: false, staged });
  const { tap, fill, text } = app;
  try {
    await app.start();
    await tap('メールアドレスで続ける');
    await fill(0, 'a@example.invalid');
    await fill(1, 'fixture-password');
    await tap('ログイン');
    if (text().includes('利用登録が完了しました')) await tap('はじめる');
    if (text().includes('このまま新しく始める')) await tap('このまま新しく始める');
    assert.match(text(), /試験用アプリ/u);
    assert.equal(text().includes('Xの手動投稿'), variant === 'x');
    assert.equal(text().includes('Threadsの詳細'), variant === 'threads');
    assert.equal(server.events.length, 3);
    const before = requests.length;
    for (const route of report.blocked) {
      await app.go('/' + route);
      assert.match(text(), /この試験では使えません/u, route);
    }
    assert.equal(requests.length, before);
    assert.equal(server.manual.lookups, 0);
    await app.go('/accounts');
    const onList = requests.length;
    assert.match(text(), /Xアカウントを再接続/u);
    if (variant === 'x') {
      assert.equal(requests.length, onList);
      assert.doesNotMatch(text(), /Threadsアカウントを接続/u);
    }
    if (variant !== 'x') {
      await tap('Threadsアカウントを接続');
      assert.equal(server.connections, 1);
      await app.go({ pathname: '/accounts/[id]', params: { id: 'sa_' + 'a'.repeat(24) } });
      assert.equal(text().includes('Threadsに投稿'), variant === 'threads');
      assert.doesNotMatch(text(), /自動投稿をONにする|予約を保存する/u);
      if (variant === 'threads') {
        await fill(0, '試験用の本文');
        await tap('投稿内容を確認する');
        assert.ok(app.button('投稿する'));
      }
      assert.deepEqual(server.events.filter((v) => v.startsWith('manual:')), variant === 'threads' ? ['manual:account_state'] : []);
    }
    if (variant === 'x') {
      server.manual.mode = 'pending';
      await app.go('/manual-publish');
      await fill(0, '試験用の本文');
      server.manual.refreshing = true;
      await tap('内容を確認する');
      await tap(/投稿することに同意します/u);
      assert.ok(app.text().includes('Xとの接続を更新しています。少し待ってから、もう一度お試しください。'));
      assert.ok(app.button('Xに投稿する').disabled);
      assert.equal(server.manual.ids.length, 0);
      server.manual.refreshing = false;
      await tap('送信できる状態を再確認する');
      assert.equal(server.manual.reads, 2);
      assert.equal(server.manual.ids.length, 0);
      // Recheck after consent also runs before the one-use storage mark.
      server.manual.refreshing = true;
      await tap('Xに投稿する');
      assert.ok(app.text().includes('Xとの接続を更新しています。少し待ってから、もう一度お試しください。'));
      assert.equal(server.manual.ids.length, 0);
      server.manual.refreshing = false;
      assert.equal(server.manual.begins, 0);
      assert.equal(server.manual.reads, 3);
      await tap('編集に戻る');
      assert.equal(app.values()[0], '試験用の本文');
      await tap('内容を確認する');
      assert.ok(app.button('Xに投稿する').disabled);
      await tap(/投稿することに同意します/u);
      await app.twice('Xに投稿する');
      assert.equal(server.manual.ids.length, 1);
      await tap(/同じ送信IDで確認し直す/u);
      await tap(/投稿することに同意します/u);
      await tap('Xに投稿する');
      assert.equal(server.manual.ids.length, 1);
    } else {
      assert.equal(server.manual.reads + server.manual.lookups + server.manual.ids.length, 0);
    }
    assert.deepEqual(requests.filter((name) => /(?:reservations|autopilot|media-box|post-assist|account-delete|approval)/u.test(name)), []);
    assert.deepEqual(server.errors, []);
    console.log('OFFLINE_SCREENS_OK', variant, 'closedRoutes', report.blocked.length, 'closedRequests', 0);
  } finally {
    await app.close();
  }
}
