// Static containment contract (no network, no database): the old self-service hard delete is gone, the
// only managed Auth delete in the Edge Functions sits behind the lifecycle orchestrator, the Kabumori
// client never holds an admin path, and the one remaining SQL login delete (the X saga's legacy
// social_and_login finalize) is pinned so that a new one cannot appear unnoticed. Runtime behavior is in
// lifecycle_logic_test.ts and http_test.ts.
import assert from 'node:assert/strict';
import test from 'node:test';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => Deno.readTextFile(new URL(path, root));
const code = (source: string) => source.split('\n').filter((line) => !/^\s*\/\//u.test(line)).join('\n');

async function filesUnder(path: string, keep: (name: string) => boolean): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: URL, prefix: string) => {
    for await (const entry of Deno.readDir(dir)) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      const relative = `${prefix}${entry.name}`;
      if (entry.isDirectory) await walk(new URL(`${entry.name}/`, dir), `${relative}/`);
      else if (entry.isFile && keep(entry.name)) out.push(relative);
    }
  };
  await walk(new URL(path, root), path);
  return out.sort();
}
const isSource = (name: string) => /\.(ts|tsx|js|mjs|html)$/u.test(name) && !/_test\.ts$|\.test\.(ts|mjs)$/u.test(name);

test('the only Auth Admin user endpoint in the Edge Functions is the lifecycle adapter of account-delete', async () => {
  const hits: string[] = [];
  for (const file of await filesUnder('supabase/functions/', isSource)) {
    const source = code(await read(file));
    if (/\/auth\/v1\/admin\/users|admin\.deleteUser|auth\.admin\./u.test(source)) hits.push(file);
  }
  assert.deepEqual(hits, ['supabase/functions/account-delete/http.ts']);
  const http = code(await read('supabase/functions/account-delete/http.ts'));
  // Built in one helper, used by exactly the two managed adapters (delete, read back).
  assert.equal(http.match(/\/auth\/v1\/admin\/users\//gu)?.length, 1);
  assert.equal(http.match(/adminUser\(userId\)/gu)?.length, 2);
  assert.match(http, /deleteLogin: async \(userId\) => \{\n\s+const response = await fetchImpl\(adminUser\(userId\), \{ method: 'DELETE', headers: service \}\);/u);
  assert.match(http, /loginState: async \(userId\) => \{\n\s+const response = await fetchImpl\(adminUser\(userId\), \{ headers: service \}\);/u);
});

test('the legacy direct delete is gone: no module deletes a login outside the lifecycle orchestrator', async () => {
  for (const file of await filesUnder('supabase/functions/', (name) => /\.ts$/u.test(name) && name !== 'wiring_test.ts')) {
    assert.ok(!/deleteOwnAccount|resolveCallerUserId/u.test(await read(file)), `${file} still has the legacy delete`);
  }
  const index = code(await read('supabase/functions/account-delete/index.ts'));
  assert.equal(index.trim(), "import { createHandler } from './http.ts';\n\nDeno.serve(createHandler(Deno.env));");
  const logic = code(await read('supabase/functions/account-delete/lifecycle_logic.ts'));
  assert.equal(logic.match(/deps\.deleteLogin\(/gu)?.length, 1, 'one call site');
  const deleteAt = logic.indexOf('deps.deleteLogin(');
  for (const precondition of [
    "managedDeleteReleased(deps)",
    "call(deps, 'begin_account_deletion'",
    "call(deps, 'claim'",
    "call(deps, 'begin_service_deletion'",
    "call(deps, 'withdraw_owned_kabumori'",
    'deps.revokeSessions(token)',
    "ownedCheckpoint('session_revocation', true)",
    "call(deps, 'begin_external_step', { ...owner, p_step: 'apple_revocation' })",
    'cleanStorage(deps, userId)',
    'recordStorage(true)',
    'const notReady = await prepare();',
    'const recheck = await storageInventory(deps, userId);',
    'const stale = await prepare();',
    "call(deps, 'begin_external_step', { ...owner, p_step: 'managed_auth_delete' })",
  ]) {
    const at = logic.indexOf(precondition);
    assert.ok(at > 0 && at < deleteAt, `${precondition} precedes the managed delete`);
  }
  assert.ok(logic.indexOf("call(deps, 'complete'") > deleteAt, 'the read-back follows it');
  // Success is only ever the verified read-back.
  assert.equal(logic.match(/outcome: 'deleted'/gu)?.length, 1);
  assert.match(logic, /if \(done\?\.status === 'completed' && done\.login_deleted === true\) \{\s*return \{\s*status: 200,\s*body: \{\s*ok: true,\s*outcome: 'deleted'/u);
  // Phase 6: POSTONA is ended only through the owned path -- the legacy finish is never called, the service lease is
  // claimed before X is touched, every provider answer is recorded, and the owner's end precedes Kabumori.
  assert.ok(!/call\(deps, 'finish_service_deletion'/u.test(logic), 'the legacy finish (refused by the database for POSTONA) is not used');
  const end = logic.slice(logic.indexOf('async function endPostona'), logic.indexOf('// Preview (read-only)'));
  const at = (needle: string) => end.indexOf(needle);
  assert.ok(at("call(deps, 'claim_service'") > 0 && at("call(deps, 'claim_service'") < at('runProviderCleanups('), 'the service lease before anything is touched');
  assert.ok(at("call(deps, 'acknowledge_unverified'") > 0 && at("call(deps, 'acknowledge_unverified'") < at('runProviderCleanups('),
    'the acknowledgement is recorded before any removal');
  assert.ok(at('runProviderCleanups(') < at('deps.x.run(token)') && at('deps.x.run(token)') < at("call(deps, 'finish_owned_service'"),
    'the providers, then X (the saga would send a non-X account to an operator), then the owner ends it');
  const xRecorded = at('const xRecorded = await record');
  const erase = at("call(deps, 'erase_postona'");
  assert.ok(xRecorded > 0 && xRecorded < erase && erase < at("call(deps, 'finish_owned_service'"),
    'erase after recording X, before finishing');
  assert.match(end.slice(xRecorded, erase), /await owned\(\)/u, 'rechecks ownership before erasing');
  assert.ok(at("call(deps, 'record_provider_result'") > 0, 'every answer is recorded');
  const flow = logic.slice(logic.indexOf('async function ownedDeletion'));
  assert.ok(flow.indexOf('await endPostona(') > 0 && flow.indexOf('await endPostona(') < flow.indexOf("call(deps, 'withdraw_owned_kabumori'"), 'POSTONA ends before Kabumori');
});

test('the function uses only owned lifecycle calls and never the operator reconciliation', async () => {
  const http = code(await read('supabase/functions/account-delete/http.ts'));
  for (const name of ['record_common_account_deletion_checkpoint', 'clear_common_account_deletion_checkpoint',
    "'prepare_common_account_auth_delete'", 'resolve_common_account_deletion_external_step', 'abort_common_account_deletion']) {
    assert.ok(!http.includes(name), `${name} is not reachable from the Edge Function`);
  }
  for (const name of ['claim_common_account_deletion', 'renew_common_account_deletion_claim', 'release_common_account_deletion_claim',
    'set_owned_common_account_deletion_checkpoint', 'prepare_owned_common_account_auth_delete', 'begin_common_account_deletion_external_step',
    'settle_common_account_deletion_external_step', 'common_account_deletion_release_gate']) {
    assert.ok(http.includes(`'${name}'`), name);
  }
  const logic = code(await read('supabase/functions/account-delete/lifecycle_logic.ts'));
  // Ownership is released on every path out of the owned part.
  assert.match(logic, /try \{\n\s+return await ownedDeletion\(\{[^\n]*\}\);\n\s+\} finally \{\n\s+await call\(deps, 'release', owner\);\n\s+\}/u);
  // The recent sign-in is never in the future (H2 C1).
  assert.match(logic, /return at !== null && at <= nowSeconds && nowSeconds - at <= RECENT_AUTH_SECONDS;/u);
});

test('the Apple step uses the typed account-delete adapter, never the boolean X helper (H2 rereview R2)', async () => {
  const http = code(await read('supabase/functions/account-delete/http.ts'));
  assert.ok(!/\brevokeAppleGrant\b/u.test(http), 'the boolean helper cannot tell "refused" from "unknown"');
  assert.match(http, /revokeApple: apple \? \(code, subjects\) => revokeAppleGrantOutcome\(apple, code, subjects,/u);
  const logic = code(await read('supabase/functions/account-delete/lifecycle_logic.ts'));
  assert.match(logic, /outcome = answer === 'succeeded' \|\| answer === 'definitively_failed' \? answer : 'unknown';/u);
  assert.match(logic, /if \(outcome === 'unknown'\) return stop\(fail\(500, 'RECONCILIATION_REQUIRED'/u);
  // Runtime modules never import the test fakes.
  for (const file of ['index.ts', 'http.ts', 'lifecycle_logic.ts', 'apple_outcome.ts']) {
    assert.ok(!/from '\.\/fake_/u.test(await read(`supabase/functions/account-delete/${file}`)), file);
  }
});

test('routing refuses everything but the four lifecycle actions before any request', async () => {
  const http = code(await read('supabase/functions/account-delete/http.ts'));
  const guard = http.indexOf("return json({ ok: false, error: 'ACTION_REQUIRED' }, 400);");
  const firstFetch = http.indexOf('fetchImpl(');
  const envRead = http.indexOf("env.get('SUPABASE_URL')");
  assert.ok(guard > 0 && guard < envRead && guard < firstFetch);
  assert.match(http, /if \(action !== 'preview' && action !== 'withdraw_kabumori' && action !== 'withdraw_postona' && action !== 'delete_common_account'\) \{/u);
  assert.ok(!/console\./u.test(http) && !/console\./u.test(code(await read('supabase/functions/account-delete/lifecycle_logic.ts'))));
});

test('the person\'s token is sent only to Auth (user, logout) and to the X saga; the service key never to them', async () => {
  const http = code(await read('supabase/functions/account-delete/http.ts'));
  assert.equal(http.match(/Bearer \$\{token\}/gu)?.length, 1, 'one place builds the person\'s credential');
  assert.equal(http.match(/asPerson\(token\)/gu)?.length, 3);
  for (const target of [
    '`${supabaseUrl}/auth/v1/user`, { headers: asPerson(token) }',
    "`${supabaseUrl}/auth/v1/logout?scope=global`, { method: 'POST', headers: asPerson(token) }",
    "headers: { ...asPerson(token), 'Content-Type': 'application/json' }",
  ]) {
    assert.ok(http.includes(target), target);
  }
  assert.equal(http.match(/Bearer \$\{serviceKey\}/gu)?.length, 1);
});

test('the Kabumori client holds no admin path and sends an explicit action', async () => {
  for (const file of [...await filesUnder('src/', isSource), ...await filesUnder('apps/kabumori-web/', isSource)]) {
    const source = code(await read(file));
    assert.ok(!/service_role|SERVICE_ROLE|\/auth\/v1\/admin|auth\.admin\.|admin\.deleteUser/u.test(source), file);
  }
  const client = code(await read('src/lib/account-deletion-client.ts'));
  assert.match(client, /functions\/v1\/\$\{ACCOUNT_LIFECYCLE_FUNCTION\}/u);
  assert.match(client, /body: JSON\.stringify\(\{ \.\.\.payload, action \}\)/u);
});

test('the one SQL login delete left in the repository is the X saga\'s legacy finalize (inventoried, not used by this flow)', async () => {
  const hits: string[] = [];
  for (const file of await filesUnder('supabase/migrations/', (name) => name.endsWith('.sql'))) {
    const sql = (await read(file)).split('\n').filter((line) => !/^\s*--/u.test(line)).join('\n');
    if (/delete\s+from\s+auth\.users/iu.test(sql)) hits.push(file);
  }
  assert.deepEqual(hits, ['supabase/migrations/20260928160000_social_mobile_account_deletion_candidate.sql']);
  const adapter = code(await read('supabase/functions/account-delete/http.ts'));
  assert.match(adapter, /expected_scope: 'social_only'/u, 'the orchestrator only ever runs the saga in the scope that keeps the login');
});

test('the profile RPC takes no id argument and derives the user from auth.uid()', async () => {
  const migrationSource = await read('supabase/migrations/20260924100000_ensure_my_profile.sql');
  assert.match(migrationSource, /create or replace function public\.ensure_my_profile\(\)/);
  assert.match(migrationSource, /v_user_id uuid := \(select auth\.uid\(\)\)/);
  assert.ok(!/ensure_my_profile\(\s*p_/.test(migrationSource));
  assert.match(migrationSource, /grant execute on function public\.ensure_my_profile\(\) to authenticated;/);
});

test('Phase 10: the X unconfirmed set is recorded under its own name before it is acknowledged, and a bare count is never sent', async () => {
  const logic = code(await read('supabase/functions/account-delete/lifecycle_logic.ts'));
  const http = code(await read('supabase/functions/account-delete/http.ts'));
  const unconfirmed = code(await read('supabase/functions/account-delete/x_unconfirmed.ts'));
  // The only acknowledgement argument builder is the snapshot-bound one; the count-only argument is gone.
  assert.ok(!/\bp_expected\b/u.test(logic) && !/\bp_expected\b/u.test(http) && !/\bp_expected\b/u.test(unconfirmed), 'no count-only acknowledgement argument');
  assert.equal(logic.match(/call\(deps, 'ack_x_unconfirmed'/gu)?.length, 1, 'one acknowledgement call site');
  assert.match(logic, /call\(deps, 'ack_x_unconfirmed', xUnconfirmedAckArgs\(userId, pair\.snapshot\)\)/u);
  assert.match(http, /ack_x_unconfirmed: 'social_mobile_account_deletion_x_unconfirmed_ack'/u);
  assert.match(http, /record_x_unconfirmed: 'record_owned_service_deletion_x_unconfirmed'/u);
  // Inside the one settle function the pair is recorded (and its lease checked) before every acknowledgement, and the
  // acknowledgement result is read only through the mapper that mirrors F3's.
  const settle = logic.slice(logic.indexOf('const settleUnconfirmed'), logic.indexOf('try {', logic.indexOf('const settleUnconfirmed')));
  assert.ok(settle.indexOf("call(deps, 'record_x_unconfirmed'") > 0, 'the pair is recorded');
  assert.ok(settle.indexOf("call(deps, 'record_x_unconfirmed'") < settle.indexOf("call(deps, 'ack_x_unconfirmed'"), 'recorded before acknowledged');
  assert.ok(settle.indexOf("kept === 'lease_lost'") > 0 && settle.indexOf("kept === 'lease_lost'") < settle.indexOf("call(deps, 'ack_x_unconfirmed'"), 'a lost lease stops before the acknowledgement');
  assert.ok(settle.includes('xUnconfirmedAckOutcomeOf('), 'the answer is read through the typed mapper');
  // Everything that records or acknowledges happens before X is recorded as done, and so before the end can finish.
  const end = logic.slice(logic.indexOf('async function endPostona'), logic.indexOf('// Preview (read-only)'));
  assert.ok(end.indexOf('settleUnconfirmed(unconfirmedPosts, unconfirmedSnapshot)') > 0
    && end.indexOf('settleUnconfirmed(unconfirmedPosts, unconfirmedSnapshot)') < end.indexOf("record('x', outcome === 'done'")
    && end.indexOf("record('x', outcome === 'done'") < end.indexOf("call(deps, 'finish_owned_service'"));
  // The saga's snapshot pattern is the one place that decides what a snapshot looks like.
  assert.equal(unconfirmed.match(/\[0-9a-f\]\{64\}/gu)?.length, 1);
});
