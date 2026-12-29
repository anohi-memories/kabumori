import assert from 'node:assert/strict';
import test from 'node:test';
import { bearer, deleteBody, signIn, USER, world, type World } from './fake_lifecycle.ts';
import {
  END_POSTONA_CONFIRMATION, handleDeleteCommonAccount, handleWithdrawKabumori,
  handleWithdrawPostona, LEASE_SECONDS, WITHDRAW_CONFIRMATION,
} from './lifecycle_logic.ts';
import { providerRegistration } from './provider_registry.ts';
import { ERROR_NOTICES, resultLines } from './user_notices.ts';

const endPostona = (w: World) => handleWithdrawPostona(
  { authorization: bearer(signIn()), body: { confirmation: END_POSTONA_CONFIRMATION } }, w.deps,
);

const populations = [
  ['POSTONA only', null],
  ['both services', 'active'],
  ['left Kabumori', 'ended'],
] as const;
for (const [name, kabumori] of populations) {
  for (const action of ['postona', 'kabumori', 'account'] as const) {
    test(`M7 scope: ${name} / ${action}`, async () => {
      const w = world({ kabumori, x: 'active' });
      // The scope RPC in migration 17 preserves the account for each of these populations.
      w.deps.x.preview = async () => ({ scope: 'social_only', state: 'none' });
      const other = world({ kabumori: 'active', x: 'active' });
      const authorization = bearer(signIn());
      const response = action === 'postona' ? await endPostona(w)
        : action === 'kabumori' ? await handleWithdrawKabumori({ authorization, body: { confirmation: WITHDRAW_CONFIRMATION } }, w.deps)
        : await handleDeleteCommonAccount({ authorization, body: deleteBody(w.state.version) }, w.deps);
      assert.equal(response.status, 200, JSON.stringify(response.body));
      assert.equal(w.state.login, action !== 'account');
      assert.equal(w.state.postonaErased, action !== 'kabumori');
      if (action === 'postona') {
        assert.equal(w.state.services.kabumori, kabumori);
        assert.equal(w.state.profile, kabumori === 'active');
      }
      if (action === 'kabumori') {
        assert.equal(w.state.services.x_autopost, 'active');
        assert.equal(w.state.xWorkspace, true);
        assert.equal(w.effects.includes('rpc:erase_postona'), false);
        assert.equal(w.effects.includes('rpc:threads_unconfirmed'), false);
      }
      assert.equal(other.state.services.x_autopost, 'active');
      assert.equal(other.state.login, true);
      assert.deepEqual(other.effects, []);
    });
  }
}

for (const [code, status, error] of [
  ['BUSY', 409, 'POSTONA_CLEANUP_BUSY'],
  ['POSTONA_POST_IN_FLIGHT', 409, 'POSTONA_POST_IN_FLIGHT'],
  ['CREDENTIAL_REFRESH_IN_PROGRESS', 409, 'CREDENTIAL_REFRESH_IN_PROGRESS'],
  ['DELETION_NOT_IN_PROGRESS', 409, 'DELETION_IN_PROGRESS'],
  ['POSTONA_RESERVATIONS_REMAIN', 500, 'SERVICE_CLEANUP_INCOMPLETE'],
  ['POSTONA_AI_DATA_REMAINS', 500, 'SERVICE_CLEANUP_INCOMPLETE'],
  ['UNRECOGNIZED', 500, 'SERVICE_CLEANUP_INCOMPLETE'],
] as const) {
  test(`M7 erase ${code} leaves deleting and a retry can finish`, async () => {
    const w = world({ x: 'active' });
    const erase = w.answers.erase_postona;
    w.answers.erase_postona = () => ({ code, detail: 'private database data' });
    assert.deepEqual(await endPostona(w), { status, body: { ok: false, error } });
    assert.equal(w.state.services.x_autopost, 'deleting');
    assert.equal(w.state.postonaErased, false);
    assert.equal(w.effects.includes('rpc:finish_owned_service'), false);
    assert.equal(w.effects.includes('rpc:threads_unconfirmed'), false);
    w.answers.erase_postona = erase;
    assert.equal((await endPostona(w)).status, 200);
    assert.equal(w.state.services.x_autopost, 'ended');
  });
}

test('M7 transport refusal and an unreadable erase answer are recoverable and disclose no database detail', async () => {
  for (const reply of [null, 'ok', { code: {} }, { code: 'INVALID_ARGUMENT' }]) {
    const w = world({ x: 'active' });
    w.answers.erase_postona = () => reply;
    assert.deepEqual(await endPostona(w), { status: 500, body: { ok: false, error: 'SERVICE_CLEANUP_INCOMPLETE' } });
    assert.equal(w.effects.includes('rpc:finish_owned_service'), false);
  }
  const w = world({ x: 'active', rpcFailOnce: { erase_postona: 1 } });
  assert.equal((await endPostona(w)).status, 500);
  assert.equal(w.state.postonaErased, false);
  assert.equal((await endPostona(w)).status, 200);
});

test('M7 erase committed with a lost answer: retry finishes the same deleting service', async () => {
  const w = world({ x: 'active' });
  const rpc = w.deps.rpc;
  let drop = true;
  w.deps.rpc = async (name, args) => {
    const reply = await rpc(name, args);
    if (name === 'erase_postona' && drop) { drop = false; throw new Error('synthetic lost reply'); }
    return reply;
  };
  assert.equal((await endPostona(w)).status, 500);
  const operation = w.state.xServiceOp;
  assert.equal(w.state.postonaErased, true);
  assert.equal(w.state.services.x_autopost, 'deleting');
  assert.equal(w.effects.includes('rpc:finish_owned_service'), false);
  assert.equal((await endPostona(w)).status, 200);
  assert.equal(w.state.xServiceOp, operation);
  assert.equal(w.effects.filter(e => e === 'rpc:finish_owned_service').length, 1);
});

test('M7 lease lost after the X result: erase and finish never run', async () => {
  const w = world({ x: 'active' });
  const record = w.answers.record_provider_result;
  w.answers.record_provider_result = (args) => {
    const reply = record(args);
    if (args.p_provider === 'x') w.state.clock += LEASE_SECONDS + 1;
    return reply;
  };
  assert.deepEqual(await endPostona(w), { status: 409, body: { ok: false, error: 'DELETION_IN_PROGRESS' } });
  assert.equal(w.effects.includes('rpc:erase_postona'), false);
  assert.equal(w.effects.includes('rpc:finish_owned_service'), false);
  assert.equal(w.state.services.x_autopost, 'deleting');
});

for (const [x, threads] of [[3, 0], [0, 2], [3, 2]]) {
  test(`M7 result keeps X=${x} and Threads=${threads} separate on end and retry`, async () => {
    const w = world({ x: 'active', xRun: x ? [{ outcome: 'done', unconfirmedPosts: x, unconfirmedSnapshot: 'a'.repeat(64) }] : ['done'] });
    w.answers.threads_unconfirmed = () => threads;
    const first = await endPostona(w);
    const again = await endPostona(w);
    for (const result of [first, again]) {
      assert.equal(result.status, 200);
      assert.ok(result.body.ok);
      assert.equal(result.body.x_posts_unconfirmed, x || undefined);
      assert.equal(result.body.threadsPostsUnconfirmed, threads);
      const lines = resultLines({
        outcome: result.body.outcome,
        x_posts_unconfirmed: result.body.x_posts_unconfirmed,
        threadsPostsUnconfirmed: result.body.threadsPostsUnconfirmed,
      }, 'postona_end');
      if (x) assert.ok(lines.some(line => line.includes(`Xへの投稿結果を確認できなかった投稿が${x}件`)));
      if (threads) assert.ok(lines.some(line => line.includes(`Threadsへの投稿結果を確認できなかった投稿が${threads}件`)));
    }
    assert.equal(w.effects.filter(e => e === 'rpc:erase_postona').length, 1);
    assert.equal(w.effects.filter(e => e === 'rpc:threads_unconfirmed').length, 2);
  });
}

test('M7 unreadable Threads count reports unknown without undoing the end', async () => {
  const w = world({ x: 'active', rpcFailOnce: { threads_unconfirmed: 1 } });
  const first = await endPostona(w);
  assert.equal(first.status, 200);
  assert.ok(first.body.ok);
  assert.equal(first.body.threadsPostsUnconfirmed, null);
  assert.match(resultLines({ outcome: first.body.outcome, threadsPostsUnconfirmed: first.body.threadsPostsUnconfirmed }, 'postona_end').at(-1) ?? '', /Threadsで投稿結果を確認できなかった投稿の件数を取得できませんでした/u);
  assert.equal(w.state.services.x_autopost, 'ended');
  w.answers.threads_unconfirmed = () => '-1';
  const repeat = await endPostona(w);
  assert.ok(repeat.body.ok);
  assert.equal(repeat.body.threadsPostsUnconfirmed, null);
});

test('M7 Threads registration calls only the local RPC port and keeps Meta authorization unverified', async () => {
  const cleanupOwner = {
    p_operation_id: USER, p_lease: USER, p_account_operation_id: null, p_account_lease: null,
  };
  const requests: string[] = [];
  const registration = providerRegistration({
    supabaseUrl: 'https://fixture.invalid',
    serviceKey: 'synthetic-service',
    fetchImpl: async (url, init) => {
      const name = new URL(url).pathname.split('/').at(-1);
      assert.equal(new URL(url).hostname, 'fixture.invalid');
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer synthetic-service');
      assert.deepEqual(JSON.parse(String(init?.body)), name === 'threads_provider_connection_state'
        ? { p_user_id: USER } : { p_user_id: USER, ...cleanupOwner });
      requests.push(name ?? '');
      return name === 'threads_provider_connection_state' ? Response.json('connected')
        : Response.json({ outcome: 'local_removed_remote_unverified' });
    },
  });
  assert.deepEqual(registration.remoteRevoke, { threads: 'unsupported' });
  const [threads] = registration.adapters;
  assert.equal(threads.provider, 'threads');
  const context = { cleanupOwner, signal: new AbortController().signal, stillOwned: async () => true };
  assert.equal(await threads.hasConnection(USER, context), true);
  assert.equal(await threads.cleanup(USER, context), 'local_removed_remote_unverified');
  assert.deepEqual(requests, ['threads_provider_connection_state', 'cleanup_threads_provider_footprint']);
  assert.ok(ERROR_NOTICES.POSTONA_CLEANUP_BUSY.retryable);
});
