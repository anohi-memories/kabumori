import test from 'node:test';
import assert from 'node:assert/strict';
import { createAutopilotPort } from '../../src/features/autopilot/port.ts';
import { startAutopilot } from '../../src/features/autopilot/start-flow.ts';
import { createHttpHandler } from '../../../../supabase/functions/postona-autopilot-api/http.ts';
import { initialSettings } from './fixture.ts';

const user = '11111111-1111-4111-8111-111111111111';
const session = '22222222-2222-4222-8222-222222222222';
const now = Date.parse('2026-12-23T05:00:00Z');
const token = 'e30.' + btoa(JSON.stringify({
  sub: user,
  session_id: session,
  role: 'authenticated',
  is_anonymous: false,
  exp: now / 1000 + 900,
})).replace(/=/g, '') + '.test';

function world(lostAction = null) {
  let version = 0, enabled = false, settings = null;
  const actions = [];
  const statements = [];
  const env = {
    get: (name) =>
      ({
        SUPABASE_URL: 'https://auth.example.invalid',
        SUPABASE_ANON_KEY: 'sb_publishable_fixture',
        POSTONA_AUTOPILOT_DATABASE_URL: 'fixture',
      })[name],
  };
  const handler = createHttpHandler(env, {
    gates: { viewStop: true, start: true },
    now: () => now,
    fetch: async () =>
      new Response(
        JSON.stringify({
          id: user,
          role: 'authenticated',
          aud: 'authenticated',
          is_anonymous: false,
        }),
        { status: 200 },
      ),
    connect: async () => ({
      client: {
        queryArray: async ({ text, args }) => {
          statements.push(text);
          if (!text.startsWith('SELECT postona_ai.')) return { rows: [] };
          assert.equal(args[0], 'demo-brand');
          let result;
          if (text.includes('ai_overview_v2')) {
            result = {
              checkedAt: '2026-12-23T05:00:00Z',
              stopAll: false,
              providers: [{
                provider: 'x',
                accountHandle: '@sample',
                state: enabled ? 'running' : version ? 'off' : 'not_set_up',
                stopped: false,
                settings,
                settingsVersion: version,
                slotTimes: settings ? ['09:00', '15:00', '21:00'] : [],
              }],
              xToday: null,
            };
          } else if (text.includes('update_settings_with_consent_v2')) {
            const values = JSON.parse(args[2]);
            assert.equal(args[3], version);
            assert.match(args[4], /^[0-9a-f]{64}$/);
            settings = {
              theme: values.theme,
              tone: values.tone,
              perDay: values.frequency.perDay,
              ...values.posting_window,
            };
            version += 1;
            result = { code: 'ok', consentId: user };
          } else if (text.includes('set_enabled_v2')) {
            enabled = args[2];
            result = { code: 'ok' };
          } else throw Error('unexpected fake SQL');
          return { rows: [[JSON.stringify(result)]] };
        },
      },
      release: async () => {},
    }),
  });
  const port = createAutopilotPort({
    brand: 'demo-brand',
    getAccessToken: async () => token,
    transport: async (call) => {
      actions.push(call.body.action);
      const result = await handler(
        new Request('https://edge.example.invalid', {
          method: 'POST',
          headers: { authorization: `Bearer ${call.accessToken}` },
          body: JSON.stringify(call.body),
        }),
      );
      if (call.body.action === lostAction) throw Error('mock lost response');
      return { status: result.status, body: await result.json() };
    },
  });
  return { port, actions, statements };
}
test('fake DB end to end: the client uses server terms and reads actual saved state', async () => {
  const w = world();
  const first = await w.port.readOverview();
  assert.match(first.terms.version, /^m4b-draft/);
  const result = await startAutopilot(w.port, {
    provider: 'x',
    settings: initialSettings,
    expectedSettingsVersion: first.providers[0].settingsVersion,
    termsVersion: first.terms.version,
  });
  assert.equal(result.kind, 'read_back');
  assert.equal(result.overview.providers[0].state, 'running');
  assert.deepEqual(w.actions, ['overview', 'save_with_consent', 'enable', 'overview']);
  assert.equal(w.statements.filter((q) => q === 'SET LOCAL ROLE authenticated').length, 4);
});
test('fake DB end to end: lost save acknowledgement reads once and never enables or repeats save', async () => {
  const w = world('save_with_consent');
  const first = await w.port.readOverview();
  const result = await startAutopilot(w.port, {
    provider: 'x',
    settings: initialSettings,
    expectedSettingsVersion: 0,
    termsVersion: first.terms.version,
  });
  assert.equal(result.kind, 'uncertain_read_back');
  assert.equal(result.overview.providers[0].state, 'off');
  assert.equal(result.overview.providers[0].settingsVersion, 1);
  assert.deepEqual(w.actions, ['overview', 'save_with_consent', 'overview']);
});
