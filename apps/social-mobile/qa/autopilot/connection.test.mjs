import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createAutopilotFetchTransport,
  createAutopilotPort,
} from '../../src/features/autopilot/port.ts';
import { startAutopilot, writeAndRead } from '../../src/features/autopilot/start-flow.ts';
import { decodeOverview, decodePosts } from '../../src/features/autopilot/wire.ts';
import {
  individualStopLabel,
  partitionPosts,
  postBodyText,
  providerActionLabel,
  quotaText,
  reasonLabel,
  startButtonLabel,
  UNKNOWN,
} from '../../src/features/autopilot/contract.ts';
import { resultFeedback, todayRange } from '../../src/features/autopilot/session.ts';
import { AutopilotFixture, initialSettings, QA_TERMS, samplePosts } from './fixture.ts';

const snapshot = new AutopilotFixture().snapshot();
const input = {
  provider: 'x',
  settings: initialSettings,
  expectedSettingsVersion: 2,
  termsVersion: QA_TERMS.version,
};
const ok = { status: 200, body: { ok: true } };
const view = { status: 200, body: { ok: true, overview: snapshot } };
const unavailable = { status: 503, body: { ok: false, code: 'STORE_UNAVAILABLE' } };
const refused = { status: 409, body: { ok: false, code: 'STOPPED' } };
function scripted(responses, token = 'testing-token') {
  const calls = [];
  const port = createAutopilotPort({
    brand: 'sample-brand',
    getAccessToken: async () => token,
    transport: async (request) => {
      calls.push(request);
      const response = responses.shift();
      if (response instanceof Error) throw response;
      if (!response) throw Error('unplanned transport call');
      return response;
    },
  });
  return { port, calls, actions: () => calls.map((c) => c.body.action) };
}
test('server and client share the exact wire boundary', () => {
  const mobile = readFileSync(
    new URL('../../src/features/autopilot/wire.ts', import.meta.url),
    'utf8',
  );
  const edge = readFileSync(
    new URL(
      '../../../../supabase/functions/_shared/postona_autopilot_api/wire.ts',
      import.meta.url,
    ),
    'utf8',
  );
  assert.equal(mobile, edge);
});
test('API client uses precisely seven operations and forwards version, no terms SHA', async () => {
  const h = scripted([
    view,
    { status: 200, body: { ok: true, posts: samplePosts, truncated: false } },
    ok,
    ok,
    ok,
    ok,
    ok,
  ]);
  assert.deepEqual(await h.port.readOverview(), snapshot);
  assert.equal(
    (await h.port.readPosts('2026-12-22T15:00:00Z', '2026-12-23T15:00:00Z')).posts.length,
    7,
  );
  assert.deepEqual(await h.port.saveSettingsWithConsent({ ...input, termsSha256: 'untrusted' }), {
    kind: 'applied',
  });
  await h.port.enable('x');
  await h.port.disable('threads');
  await h.port.setStopped('all', true);
  await h.port.setStopped('x', false);
  assert.deepEqual(h.actions(), [
    'overview',
    'posts',
    'save_with_consent',
    'enable',
    'disable',
    'pause',
    'resume',
  ]);
  assert.deepEqual(h.calls[2].body, {
    action: 'save_with_consent',
    brand: 'sample-brand',
    ...input,
  });
  assert.ok(
    h.calls.every((c) =>
      c.functionName === 'postona-autopilot-api' && c.accessToken === 'testing-token'
    ),
  );
});
test('missing token sends zero requests; malformed/unknown/null replies are unavailable', async () => {
  const h = scripted([], null);
  assert.equal((await h.port.enable('x')).kind, 'refused');
  assert.equal(h.calls.length, 0);
  await assert.rejects(h.port.readOverview());
  const malformed = [
    null,
    { ...snapshot, xToday: { used: null, limit: 5 } },
    { ...snapshot, providers: [{ ...snapshot.providers[0], state: 'new' }] },
    { ...snapshot, providers: [{ ...snapshot.providers[0], stopped: null }] },
    { ...snapshot, stopAll: true },
    { ...snapshot, providers: [{ ...snapshot.providers[0], settings: null }] },
    { ...snapshot, terms: null },
  ];
  for (const overview of malformed) {
    assert.equal(decodeOverview(overview), null);
    await assert.rejects(
      scripted([{ status: 200, body: { ok: true, overview } }]).port.readOverview(),
    );
  }
  assert.equal(
    decodePosts({ posts: [{ ...samplePosts[0], state: 'new' }], truncated: false }).posts[0].state,
    'checking',
  );
  assert.equal(decodePosts({ posts: null, truncated: false }), null);
  for (const state of ['posted', 'failed']) {
    assert.equal(
      decodePosts({
        posts: [{ ...samplePosts[0], state, reason: 'SEND_RESULT_UNKNOWN' }],
        truncated: false,
      }).posts[0].state,
      'checking',
    );
  }
  assert.equal(decodePosts({ posts: [], truncated: null }), null);
  assert.equal(
    quotaText(decodeOverview({ ...snapshot, xToday: null }).xToday),
    '確認できていません',
  );
  assert.deepEqual(
    await scripted([{ status: 200, body: { ok: true, untrusted: true } }]).port.disable('x'),
    { kind: 'unknown' },
  );
});
test('lost save never sends enable or retries; one overview read only, read failure unknown', async () => {
  for (const failed of [new Error('synthetic timeout'), unavailable, { status: 200, body: null }]) {
    const h = scripted([failed, view]);
    const result = await startAutopilot(h.port, input);
    assert.equal(result.kind, 'uncertain_read_back');
    assert.deepEqual(h.actions(), ['save_with_consent', 'overview']);
  }
  const h = scripted([new Error('lost'), new Error('read lost')]);
  const result = await startAutopilot(h.port, input);
  assert.deepEqual(h.actions(), ['save_with_consent', 'overview']);
  assert.deepEqual(result, { kind: 'read_failed', overview: null });
  assert.match(resultFeedback(result), /確認できませんでした/);
});
test('lost enable and every other write recover by a single read without retry', async () => {
  const h = scripted([ok, new Error('enable response lost'), view]);
  assert.equal((await startAutopilot(h.port, input)).kind, 'uncertain_read_back');
  assert.deepEqual(h.actions(), ['save_with_consent', 'enable', 'overview']);
  for (
    const [name, run] of [['disable', (p) => p.disable('x')], [
      'pause',
      (p) => p.setStopped('all', true),
    ], ['resume', (p) => p.setStopped('x', false)]]
  ) {
    const h = scripted([unavailable, view]);
    assert.equal((await writeAndRead(h.port, () => run(h.port))).kind, 'uncertain_read_back');
    assert.deepEqual(h.actions(), [name, 'overview']);
  }
});
test('consent saved but ON refused invalidates old running state; no extra writes', async () => {
  const h = scripted([ok, refused]);
  const r = await startAutopilot(h.port, input);
  assert.deepEqual(r, { kind: 'enable_failed', overview: null, code: 'STOPPED' });
  assert.deepEqual(h.actions(), ['save_with_consent', 'enable', 'overview']);
  assert.ok(!resultFeedback(r).includes('運転中'));
  const stale = scripted([{ status: 409, body: { ok: false, code: 'TERMS_CHANGED' } }]);
  const r2 = await startAutopilot(stale.port, input);
  assert.equal(r2.kind, 'save_failed');
  assert.match(resultFeedback(r2), /同意の内容が新しく/);
  assert.deepEqual(stale.actions(), ['save_with_consent','overview']);
  const edit = scripted([ok, view]);
  assert.equal((await startAutopilot(edit.port, input, true)).kind, 'read_back');
  assert.deepEqual(edit.actions(), ['save_with_consent', 'overview']);
});
test('screen rules: reconnection, independent stop, save label, missing post body and chronological order', () => {
  assert.equal(
    providerActionLabel({ ...snapshot.providers[0], state: 'needs_connection' }),
    '接続を確認',
  );
  assert.equal(individualStopLabel(false), '一時停止');
  assert.equal(individualStopLabel(true), '再開');
  assert.equal(startButtonLabel('running'), '同意して変更を保存');
  assert.equal(startButtonLabel('off'), '同意して自動運用をオン');
  assert.equal(
    postBodyText(samplePosts.find((p) => p.state === 'skipped')),
    '投稿は作られませんでした',
  );
  assert.equal(postBodyText(samplePosts.find((p) => p.state === 'cancelled')), null);
  const { scheduled, history } = partitionPosts(samplePosts);
  assert.deepEqual(scheduled.map((p) => p.state), ['sending', 'scheduled']);
  assert.deepEqual(history.map((p) => p.state), [
    'skipped',
    'checking',
    'failed',
    'posted',
    'cancelled',
  ]);
  assert.equal(
    reasonLabel(
      decodePosts({ posts: [{ ...samplePosts[0], reason: 'RAW_SECRET' }], truncated: false })
        .posts[0].reason,
    ),
    UNKNOWN,
  );
  assert.deepEqual(todayRange('2026-12-23T15:02:00Z'), {
    from: '2026-12-23T15:00:00.000Z',
    to: '2026-12-24T15:00:00.000Z',
  });
});
test('fetch transport fixed route, own bearer, redirect error and only one call', async () => {
  let calls = 0;
  const transport = createAutopilotFetchTransport({
    supabaseUrl: 'https://example.invalid',
    anonKey: 'sb_publishable_dummy',
    fetch: async (url, init) => {
      calls++;
      assert.equal(String(url), 'https://example.invalid/functions/v1/postona-autopilot-api');
      assert.equal(init.redirect, 'error');
      assert.equal(init.headers.authorization, 'Bearer synthetic-token');
      assert.equal(init.headers.apikey, 'sb_publishable_dummy');
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
  });
  assert.equal(
    (await transport({
      functionName: 'postona-autopilot-api',
      accessToken: 'synthetic-token',
      body: { action: 'enable' },
    })).status,
    200,
  );
  assert.equal(calls, 1);
  assert.throws(() =>
    createAutopilotFetchTransport({ supabaseUrl: 'http://example.invalid', anonKey: 'dummy' })
  );
});

test('public key classification refuses secret keys and legacy service role', () => {
  for (
    const anonKey of [
      'sb_secret_synthetic',
      'e30.' + btoa(JSON.stringify({ role: 'service_role' })).replace(/=/g, '') + '.test',
    ]
  ) {
    assert.throws(() =>
      createAutopilotFetchTransport({ supabaseUrl: 'https://example.invalid', anonKey })
    );
  }
  assert.doesNotThrow(() =>
    createAutopilotFetchTransport({
      supabaseUrl: 'https://example.invalid',
      anonKey: 'e30.' + btoa(JSON.stringify({ role: 'anon' })).replace(/=/g, '') + '.test',
    })
  );
});

test('only an exact pre-write 503 refusal can settle the start result', async () => {
  const gate = { status: 503, body: { ok: false, code: 'NOT_AVAILABLE' } };
  const first = scripted([gate, view]);
  const result = await startAutopilot(first.port, input);
  assert.equal(result.kind, 'save_failed');
  assert.match(resultFeedback(result), /今は始められませんでした/);
  assert.deepEqual(first.actions(), ['save_with_consent', 'overview']);
  const second = scripted([ok, gate, view]);
  const enabled = await startAutopilot(second.port, input);
  assert.equal(enabled.kind, 'enable_failed');
  assert.match(resultFeedback(enabled), /保存されました。今は始められませんでした/);
  for (const response of [unavailable, { ...gate, body: { ...gate.body, extra: true } },
    { ...gate, body: { code: 'NOT_AVAILABLE' } }, { ...gate, status: 502 }]) {
    assert.equal((await scripted([response]).port.enable('x')).kind, 'unknown');
  }
});
