import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { assertRevision } from '../scripts/staging/source.mjs';
import { audit, gates, postThreads, postX, connect } from '../scripts/staging/gates.mjs';
import { validate, outputPath } from '../scripts/staging/policy.mjs';

const app = fileURLToPath(new URL('../', import.meta.url));
const original = JSON.parse(readFileSync(join(app, 'app.json'))).expo;
const prod = 'p'.repeat(20);
const deny = new Set([prod]);
const base = { name: '試験用', bundleId: 'dev.riglab.postona.staging', url: 'https://fixture.invalid', publicKey: 'sb_publishable_fixture0000', switches: [] };
const callback = 'https://fixture.invalid/threads';
const accepts = (edit) => validate({ ...base, ...edit }, deny, original);

test('product gate inventory is complete, unique, and every release flag is still OFF', () => {
  const sources = new Map();
  for (const file of readdirSync(join(app, 'src'), { recursive: true })) {
    if (!file.split('/').some((part) => part.startsWith('.')) && /\.tsx?$/u.test(file)) {
      sources.set('src/' + file, readFileSync(join(app, 'src', file), 'utf8'));
    }
  }
  audit(sources);
  const gate = gates[connect];
  const variant = (path, source) => new Map([...sources, [path, source]]);
  assert.throws(() => audit(variant('src/new.ts', 'export const FUTURE_UI_ENABLED = false;')), /UNKNOWN_SWITCH/u);
  assert.throws(() => audit(variant('src/new.ts', 'export const FUTURE_RELEASE = true;')), /UNKNOWN_SWITCH/u);
  assert.throws(() => audit(variant(gate, sources.get(gate).replace(' = false;', ' = true;'))), /GATE_DRIFT/u);
  assert.throws(() => audit(variant(gate, '')), /MISSING_SWITCH/u);
});

test('two profiles; initial connection optional, only one manual sender', () => {
  assert.equal(accepts({}), 'first');
  assert.equal(accepts({ switches: [connect], callback }), 'first');
  assert.equal(accepts({ switches: [postX], url: 'http://127.0.0.1:54321' }), 'x');
  assert.equal(accepts({ switches: [postThreads, connect], callback }), 'threads');
  assert.equal(accepts({ url: 'https://' + 's'.repeat(20) + '.supabase.co' }), 'first');
});
test('tracked, staged, untracked or moved HEAD prevent creation', () => {
  assert.doesNotThrow(() => assertRevision('', 'a', 'a'));
  for (const status of [' M src/app.ts', 'M  src/app.ts', '?? local.ts']) {
    assert.throws(() => assertRevision(status, 'a', 'a'), /DIRTY/u);
  }
  assert.throws(() => assertRevision('', 'a', 'b'), /HEAD_MOVED/u);
});
test('production cannot be identified', () => {
  assert.throws(() => validate(base, new Set(), original), /NO_PRODUCTION/u);
});
const provider = 'https://' + prod + '.supabase.co';
for (const [reason, patch] of Object.entries({
  production: { url: provider },
  http: { url: 'http://fixture.invalid' },
  unknown: { url: 'https://anything.net' },
  alias: { url: provider + '.invalid' },
  login: { url: 'https://a@fixture.invalid' },
  query: { url: 'https://fixture.invalid?extra' },
  fragment: { url: 'https://fixture.invalid#ignored' },
  path: { url: 'https://fixture.invalid/staging' },
  mixed: { url: 'https://Fixture.invalid' },
  loopbackAlias: { url: 'http://localhost' },
  localNet: { url: 'http://127.0.0.2' },
  unassigned: { bundleId: '' },
  storeBuild: { bundleId: 'dev.riglab.postona' },
  realBuild: { bundleId: 'dev.riglab.production.staging' },
  unset: { bundleId: 'com.example.staging' },
  original: { name: original.name },
  blankName: { name: ' ' },
  emptyKey: { publicKey: '' },
  notPublic: { publicKey: 'sb_secret_fixture0000' },
  jwt: { publicKey: 'eyJfixture.redacted.notvalid' },
  role: { publicKey: 'sb_publishable_service_role_test' },
  extra: { feature: true },
  callbackHttp: { switches: [connect], callback: 'http://fixture.invalid/threads' },
  callbackQuery: { switches: [connect], callback: callback + '?extra' },
  callbackUser: { switches: [connect], callback: 'https://user@fixture.invalid/threads' },
  callbackProduction: { switches: [connect], callback: 'https://production.invalid/threads' },
  callbackAlias: { switches: [connect], callback: 'https://web.test/threads' },
  noReturn: { switches: [connect] },
  strayReturn: { callback },
  onlyThreads: { switches: [postThreads] },
  both: { switches: [connect, postX, postThreads], callback },
  duplicate: { switches: [postX, postX] },
  unknownSwitch: { switches: ['NEW_ENABLED'] },
  missingList: { switches: null },
  ...Object.fromEntries(Object.keys(gates).filter((k) => ![connect, postX, postThreads].includes(k)).map((k) => [k, { switches: [k] }])),
})) {
  test('trial rejects ' + reason, () => assert.throws(() => accepts(patch)));
}

test('block Git output through a canonical parent and refuse existing output', () => {
  assert.throws(() => outputPath(join(app, 'copy')), /OUTPUT_IN_GIT/u);
  assert.throws(() => outputPath(resolve(app)), /OUTPUT_EXISTS/u);
  for (const bad of ['relative', '/', '../escape', app + '/../../trial', join(app, '.git', 'copy')]) {
    assert.throws(() => outputPath(bad));
  }
  assert.equal(outputPath(resolve(tmpdir(), 'trial-new-' + process.pid)), join(realpathSync(tmpdir()), 'trial-new-' + process.pid));
});
