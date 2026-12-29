// All calls terminate here. Run the checked-in server parsers and lifecycle
// orchestrator, replacing only Auth, SQL, SDK, storage and provider boundaries.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { createSinglePostHttpHandler } from '../../../../supabase/functions/postona-x-single-post/http.ts';
import { createHttpHandler } from '../../../../supabase/functions/postona-autopilot-api/http.ts';
import { world, USER, OTHER, NOW } from '../../../../supabase/functions/account-delete/fake_lifecycle.ts';
import { handlePreview, handleWithdrawPostona } from '../../../../supabase/functions/account-delete/lifecycle_logic.ts';
import { registerHooks, stripTypeScriptTypes } from 'node:module';

import { THREADS_AUTHORIZE_ENDPOINT, THREADS_REQUIRED_SCOPE } from '../../src/domain/threads-connect.ts';
import { parseServiceAnswer } from '../../src/domain/service-enrollment.ts';
import { parsePersonalWorkspaceAnswer } from '../../src/domain/personal-workspace.ts';

// The Edge JSON parser depends on server modules with TS parameter properties.
// Transform these modules locally for Node, only during this import.
const hook = registerHooks({
  load(url, context, next) {
    if (!/\/(?:social-mobile-threads-publish\/logic|_shared\/social\/threads_(?:manual_publish|publish_contract))\.ts$/u.test(url)) return next(url, context);
    return { format: 'module', source: stripTypeScriptTypes(readFileSync(new URL(url), 'utf8'), { mode: 'transform' }), shortCircuit: true };
  },
});
const { createThreadsConnectHandler } = await import('../../../../supabase/functions/_shared/social/threads_connect_edge.ts').finally(() => hook.deregister());
const service = 'x_autopost';
const accountId = 'sa_' + 'a'.repeat(24);
const callback = 'https://fixture.invalid/threads';
const state = 's'.repeat(48);
const sql = (path) => readFileSync(new URL('../../../../supabase/' + path, import.meta.url), 'utf8');

export function journeyServer() {
  const enrollment = sql('migrations/20261006230000_common_account_service_start_intent.sql');
  const workspace = sql('candidates/postona_personal_mvp_auth/MVP_W0_INSTALL.sql');
  assert.match(enrollment, /'status', 'active',\s*'service', p_service_key,\s*'started', p_started,\s*'shared_account'/u);
  assert.match(enrollment, /'status', 'reenroll_required', 'service', p_service_key,\s*'lifecycle_version'/u);
  assert.match(workspace, /'status', 'ready', 'workspace_id', v_workspace, 'created'/u);
  const reservations = sql('functions/_shared/postona_reservations/api.ts');
  assert.match(reservations, /body: \{ ok: true, reservations: result.rows.map\(toDto\) \}/u);
  const reader = sql('candidates/postona_ai_v2/12_m4b_readers.sql');
  assert.match(reader, /'checkedAt',statement_timestamp\(\),'stopAll',v_stop_all,'providers',v_providers,'xToday',v_today/u);
  assert.match(reader, /'ref',r.ref,'provider',r.provider,\s*'at',r.at,'state',r.state,'reason',CASE/u);
  const refresh = sql('candidates/postona_ai_v2/15_m6_threads_refresh.sql');
  assert.match(refresh, /'accountHandle',v_connection.account_handle,'reconnectSoon',v_connection.reconnect_soon,'state',v_state,'stopped',v_stopped/u);
  assert.match(refresh, /'settings',v_settings->'settings','settingsVersion',v_settings->'settingsVersion','slotTimes',v_settings->'slotTimes'/u);
  assert.match(refresh, /'checkedAt',statement_timestamp\(\),'stopAll',v_stop_all,'providers',v_providers,'xToday',v_today/u);
  const oauth = sql('functions/x-oauth-connect-user/index.ts');
  assert.match(oauth, /authorization_url: result.authorizationUrl,\s*brand_id: result.brandId,\s*social_account_id: result.socialAccountId/u);
  assert.match(oauth, /success: true,\s*brand_id: result.brandId,\s*social_account_id: result.socialAccountId,\s*handle: result.handle,\s*connection_status: result.connectionStatus/u);
  const events = [], storage = new Map(), listeners = new Set();
  let session = null, sequence = 0, changeCount = 0;
  let owner = USER, ended = false, workspaceReady = false;
  const brand = () => owner === USER ? 'u_' + 'a'.repeat(24) : 'u_' + 'b'.repeat(24);
  let changesAtRestart = 0;
  const posts = [];
  function blank() {
    return { connected: false, stopped: false, reconnectSoon: false, settings: null, version: 0, enabled: false, consent: false };
  }
  const sns = { x: { ...blank(), connected: true }, threads: blank() };
  let stopped = false;
  const lifecycle = world({ x: 'active' });
  const threads = createThreadsConnectHandler({
    async start() {
      const params = new URLSearchParams({
        client_id: '1', redirect_uri: callback, scope: THREADS_REQUIRED_SCOPE, response_type: 'code', state,
      });
      return { ok: true, provider: 'threads', authorizationUrl: THREADS_AUTHORIZE_ENDPOINT + '?' + params,
        expiresAt: new Date(Date.now() + 120000).toISOString() };
    },
    async callback(_authorization, url) {
      assert.equal(new URL(url).searchParams.get('state'), state);
      changeCount++;
      Object.assign(sns.threads, { connected: true, reconnectSoon: false, enabled: false, consent: false });
      lifecycle.state.threads = true;
      lifecycle.deps.providers = [{
        provider: 'threads', hasConnection: async () => lifecycle.state.threads,
        cleanup: async () => {
          lifecycle.state.threads = false;
          return 'local_removed_remote_unverified';
        },
      }];
      return { ok: true, status: 'connected', provider: 'threads', publishEnabled: false,
        socialAccountId: accountId, tokenExpiresAt: new Date(Date.now() + 86400000).toISOString() };
    },
  }, { registeredCallback: callback });
  function login(id) {
    owner = id;
    const claims = {
      sub: id, role: 'authenticated', is_anonymous: false, amr: [{ method: 'password', timestamp: NOW }],
      exp: NOW + 3600, session_id: '33333333-3333-4333-8333-' + String(++sequence).padStart(12, '0'),
    };
    session = {
      access_token: 'e30.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.fixture',
      user: { id, email: id === USER ? 'a@example.invalid' : 'b@example.invalid', identities: [{ provider: 'email' }] },
    };
    for (const notify of listeners) notify('SIGNED_IN', session);
    return { data: { session, user: session.user }, error: null };
  }

  // Only the database is simulated below the real HTTP, JWT, API and RPC adapters.
  const api = createHttpHandler({ get: (key) => ({
    SUPABASE_URL: 'https://auth.invalid', SUPABASE_ANON_KEY: 'sb_publishable_fixture',
  })[key] }, {
    gates: { viewStop: true, start: true }, now: () => NOW * 1000,
    fetch: async () => Response.json({ id: owner, role: 'authenticated', aud: 'authenticated', is_anonymous: false }),
    connect: async () => ({
      client: { async queryArray({ text, args }) {
        if (!text.startsWith('SELECT postona_ai.')) return { rows: [] };
        assert.equal(args[0], brand());
        let answer;
        if (text.includes('ai_overview_v2')) {
          answer = {
            checkedAt: new Date().toISOString(), stopAll: stopped, xToday: { used: 0, limit: 5 },
            providers: Object.entries(sns).map(([provider, row]) => ({
              provider, accountHandle: row.connected ? (owner === USER ? 'person-a' : 'person-b') + provider : null,
              state: !row.connected ? 'needs_connection' : !row.settings ? 'not_set_up'
                : !row.enabled ? 'off' : !row.consent ? 'needs_consent' : stopped || row.stopped ? 'paused' : 'running',
              stopped: row.stopped, reconnectSoon: row.reconnectSoon, settings: row.settings,
              settingsVersion: row.version, slotTimes: row.settings ? ['09:00'] : [],
            })),
          };
        } else if (text.includes('ai_posts_v2')) {
          answer = { posts: posts.filter((row) => row.at >= args[1] && row.at < args[2]), truncated: false };
        } else {
          const row = sns[args[1]];
          if (text.includes('update_settings_with_consent_v2')) {
            const input = JSON.parse(args[2]);
            assert.equal(row.connected, true);
            assert.equal(args[3], row.version);
            assert.match(args[4], /^[a-f0-9]{64}$/u);
            row.settings = { theme: input.theme, tone: input.tone, perDay: input.frequency.perDay, ...input.posting_window };
            row.version++;
            row.consent = true;
          } else if (text.includes('set_enabled_v2')) {
            if (args[2]) assert.ok(row.consent);
            else row.consent = false;
            row.enabled = args[2];
          } else if (text.includes('stop_v2')) {
            if (args[1] === 'all') stopped = args[2];
            else row.stopped = args[2];
          } else throw Error('unhandled RPC');
          answer = text.includes('update_settings_with_consent_v2') ? { code: 'ok', consentId: USER } : { code: 'ok' };
        }
        return { rows: [[JSON.stringify(answer)]] };
      } },
      release: async () => {},
    }),
  });
  const manual = { mode: 'pending', ids: [], reads: 0, refreshChecks: 0, refreshAnswer: 'ready', begins: 0, lookups: 0 };
  const reservation = '44444444-4444-4444-8444-444444444444';
  // Emulate reading an already recorded post. No fixture can issue a lease or a credential.
  const single = () => createSinglePostHttpHandler({ get: () => 'fixture' }, {
    enabled: true, auth: { verify: async () => ({ userId: owner }) },
    credentials: { get available() { return !manual.disconnected; }, credentialFor: async () => null },
    xFetch: manual.simulated === false ? undefined : async () => { throw Error('No publisher expected'); },
    connect: async () => ({
      client: { async queryArray({ text }) {
        let answer = [];
        if (text.includes('post_now_readiness')) {
          manual.reads++;
          if (manual.denied) throw { fields: { code: 'P0001', message: 'POSTONA_RESV_PUBLISH_DISABLED' } };
          answer = [{ answer: 'READY' }];
        } else if (text.includes('x_refresh_request_v2')) {
          manual.refreshChecks++;
          if (manual.refreshError) throw new Error('Synthetic refresh lookup failed');
          // Send-time refusals belong to begin. This check must stay independent of manual.mode.
          answer = [{ answer: manual.refreshing ? 'requested' : manual.refreshAnswer }];
        } else if (text.includes('post_now_begin')) {
          manual.begins++;
          if (manual.mode === 'limit') throw { fields: { code: 'P0001', message: 'POSTONA_RESV_X_DAILY_LIMIT' } };
          if (manual.mode === 'refresh_required') throw { fields: { code: 'P0001', message: 'POSTONA_RESV_X_REFRESH_REQUIRED' } };
          answer = [{ reservation_id: reservation, state: manual.mode === 'pending' ? 'in_progress' : 'existing' }];
        } else if (text.includes('post_now_readback')) {
          answer = [{ state: manual.mode, provider_post_id: '12345', simulated: manual.simulated ?? true, after_freeze: false, outcome_code: manual.outcome }];
        }
        return { rows: [[JSON.stringify(answer)]] };
      } },
      release: async () => {},
    }),
  });
  const send = async (url, init) => {
    const { pathname, hostname } = new URL(url);
    assert.equal(hostname, 'fixture.invalid');
    if (pathname === '/auth/v1/settings') return Response.json({ external: { email: true }, disable_signup: false });
    assert.ok(session);
    assert.equal(new Headers(init.headers).get('authorization') === 'Bearer ' + session.access_token, true);
    if (pathname === '/rest/v1/social_accounts' || pathname === '/functions/v1/postona-x-single-post') {
      assert.equal(init.redirect, 'error');
      assert.equal(init.credentials, 'omit');
      if (init.method === 'GET') {
        manual.lookups++;
        if (manual.replaceLogin) login(owner);
        if (manual.anonymous) session = { ...session, user: { ...session.user, is_anonymous: true } };
        if (manual.refresh) {
          session = { ...session, access_token: session.access_token.replace(/fixture$/u, 'renewed') };
        }
        if (manual.redirect) return Response.redirect('https://blocked.invalid/', 307);
        if (manual.stall) return new Promise(() => {});
        const id = 'sa_' + 'b'.repeat(24);
        assert.equal(new URL(url).searchParams.get('id'), 'eq.' + id);
        return Response.json([{ id, platform: 'x', brand_id: brand(), handle: brand() + 'x',
          connection_status: 'identity_verified', publish_enabled: true, ...manual.override }]);
      }
      const payload = JSON.parse(init.body);
      if (payload.readiness) assert.deepEqual(Object.keys(payload), ['readiness']);
      else manual.ids.push(payload.clientRequestId);
      if (!payload.readiness && manual.noReply) {
        manual.signal = init.signal;
        return new Promise(() => {});
      }
      if (payload.readiness && manual.checkReply) {
        const { status, body } = manual.checkReply;
        return Response.json(body, { status });
      }
      const reply = await single()(new Request(url, init));
      if (!payload.readiness && manual.drop) return Response.error();
      return reply;
    }
    const body = JSON.parse(init.body);
    const name = pathname.split('/').at(-1);
    events.push(body.action ?? name);
    if (name === 'postona-x-reservations') {
      assert.equal(body.action, 'list');
      return Response.json({ ok: true, reservations: [] });
    }
    if (name === 'postona-autopilot-api') {
      const response = await api(new Request(url, init));
      assert.equal(response.status, 200, 'real Edge rejected ' + body.action + ' (' + response.status + ')');
      return response;
    }
    if (name === 'account-delete') {
      const input = { authorization: init.headers.Authorization, body };
      const result = body.action === 'preview'
        ? await handlePreview(input, lifecycle.deps)
        : await handleWithdrawPostona(input, lifecycle.deps);
      if (body.action === 'withdraw_postona' && result.body.ok) {
        assert.equal(lifecycle.state.services.x_autopost, 'ended');
        ended = true;
        posts.length = 0;
        Object.assign(sns, { x: blank(), threads: blank() });
        stopped = false;
      }
      return Response.json(result.body, { status: result.status });
    }
    if (name === 'postona_ensure_my_personal_workspace') {
      const result = { status: 'ready', workspace_id: brand(), created: !workspaceReady };
      assert.equal(parsePersonalWorkspaceAnswer({ httpStatus: 200, body: result }).kind, 'ready');
      workspaceReady = true;
      return Response.json(result);
    }
    assert.ok(['start_x_autopost_service', 'reactivate_x_autopost_service'].includes(name), name);
    const restart = name === 'reactivate_x_autopost_service';
    if (restart) {
      changesAtRestart = changeCount;
      assert.ok(ended);
      assert.equal(body.p_expected_lifecycle_version, lifecycle.state.version);
      ended = false;
      lifecycle.state.services.x_autopost = 'active';
    }
    const result = ended ? { status: 'reenroll_required', service, lifecycle_version: lifecycle.state.version }
      : { status: 'active', service, started: !workspaceReady || restart, shared_account: !workspaceReady };
    assert.equal(parseServiceAnswer(service, result).kind, ended ? 'reenroll_required' : 'ready');
    return Response.json(result);
  };
  const xIdentity = () => ({ brand_id: brand(), social_account_id: 'sa_' + 'b'.repeat(24) });
  const sdk = {
    auth: {
      signOut: async () => {
        session = null;
        for (const notify of listeners) notify('SIGNED_OUT', null);
        return { error: null };
      },
      getSession: async () => ({ data: { session }, error: null }),
      getUser: async () => ({ data: { user: session?.user }, error: null }),
      getUserIdentities: async () => ({ data: { identities: session.user.identities }, error: null }),
      onAuthStateChange(fn) {
        listeners.add(fn);
        return { data: { subscription: { unsubscribe: () => listeners.delete(fn) } } };
      },
      signInWithPassword({ email, password }) {
        assert.ok(password && email === 'a@example.invalid');
        events.push('email');
        return login(USER);
      },
    },
    from(table) {
      const data = {
        brand_memberships: workspaceReady ? [{ brand_id: brand(), role: 'owner' }] : [],
        brands: [{ id: brand(), display_name: brand(), code_profile_key: 'social_mobile_user_v1' }],
        social_accounts: ['x', 'threads'].filter((platform) => sns[platform].connected || (platform === 'threads' && changeCount > changesAtRestart && !ended)).map((platform) => ({
          id: platform === 'x' ? 'sa_' + 'b'.repeat(24) : accountId,
          brand_id: brand(), platform, handle: brand() + platform, connection_status: platform === 'x' ? 'identity_verified' : sns.threads.connected ? 'connected' : 'disconnected', publish_enabled: platform === 'x',
        })),
        scheduled_posts: [], social_mobile_content_settings: [{ brand_id: brand() }],
      }[table];
      assert.ok(data, table);
      const query = new Proxy({ data, error: null }, { get(target, key) {
        if (key === 'then' || key in target) return target[key];
        if (key === 'eq') return (field, value) => {
          target.data = target.data.filter((row) => !(field in row) || row[field] === value);
          return query;
        };
        if (key === 'maybeSingle') return async () => ({ data: null, error: null });
        return () => query;
      } });
      return query;
    },
    functions: { async invoke(name, { body }) {
      if (name === 'x-oauth-connect-user') {
        assert.ok(body.code_challenge && body.state);
        return { data: { ...xIdentity(), authorization_url: 'https://x.com/fixture?state=' + body.state }, error: null };
      }
      if (name === 'x-oauth-connect-user/callback') {
        assert.equal(body.code, 'synthetic');
        sns.x.connected = true;
        events.push('x:connected');
        return { data: { ...xIdentity(), success: true, handle: 'synth', connection_status: 'identity_verified' }, error: null };
      }
      if (name === 'social-mobile-threads-publish' && manual.trial) {
        events.push('manual:' + body.action);
        assert.equal(body.action, 'account_state');
        return { error: null, data: { success: true, account: {
          id: accountId, manual_publish_permitted: true, open_attempt: null, last_attempt: null,
        } } };
      }
      assert.equal(name, 'threads-oauth-connect-user');
      events.push('threads:' + body.action);
      const response = await threads(new Request('https://fixture.invalid/functions/v1/' + name, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }));
      assert.equal(response.status, 200);
      return { data: await response.json(), error: null };
    } },
  };
  let releaseRead, captured;
  // Retain a real serialized response across a user change.
  async function transport(url, init) {
    let answer;
    try {
      answer = await send(url, init);
    } catch (error) {
      errors.push(error);
      throw error;
    }
    if (captured && JSON.parse(init.body ?? '{}').action === 'posts') {
      const accept = captured;
      captured = null;
      await new Promise((resolve) => { releaseRead = resolve; accept(); });
    }
    return answer;
  }
  const errors = [];
  return {
    errors,
    holdPosts: () => new Promise((resolve) => { captured = resolve; }),
    releasePosts: () => releaseRead(),
    manual, send: transport, sdk, callback, events, sns, posts,
    browser: async (_url, redirect) => {
      if (redirect !== callback) {
        assert.equal(new URL(_url).host, 'x.com');
        return { type: 'success', url: redirect + '?code=synthetic&state=' + new URL(_url).searchParams.get('state') };
      }
      return { type: 'success', url: callback + '?code=synthetic&state=' + state };
    },
    storage: {
      getItem: async (key) => storage.get(key) ?? null,
      setItem: async (key, value) => storage.set(key, value),
      removeItem: async (key) => storage.delete(key),
    },
    get stopped() { return stopped; },
    get login() { return session?.user.id; },
    get connections() { return changeCount; },
    get ended() { return ended; },
    expireSession() {
      session = null;
      for (const notify of listeners) notify('SIGNED_OUT', null);
    },
    switchPerson() {
      changeCount = 0; changesAtRestart = 0; stopped = false;
      posts.length = 0;
      Object.assign(sns, { x: { ...blank(), connected: true }, threads: blank() });
      login(OTHER);
    },
  };
}
