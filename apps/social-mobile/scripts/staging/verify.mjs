// Synthetic inputs only. The caller supplies a fresh, external trial log root.
// Existing dependencies are shared read-only with the verifier, never the CLI.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, symlinkSync, writeFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { connect, postX, postThreads } from './gates.mjs';
import { buildTrial } from './prepare.mjs';
import { app, verifyClean } from './source.mjs';
import { outputPath } from './policy.mjs';
import { checkScreens } from './screens.mjs';

const config = {name:'試験',bundleId:'dev.riglab.postona.staging',url:'https://fixture.invalid',publicKey:'sb_publishable_fixture0000'};
const callback = 'https://fixture.invalid/threads';
const choices = {
  first: { switches: [connect], callback },
  x: { switches: [postX] },
  threads: { switches: [connect, postThreads], callback },
};
const destination = outputPath(process.argv[2]);
assert.ok(statSync(resolve(app, 'node_modules/expo/bin/cli')).isFile());
const run = mkdtempSync(destination + '-');
symlinkSync(resolve(app, 'node_modules'), join(run, 'node_modules'), 'dir');
const env = {
  PATH: process.env.PATH, HOME: run, TMPDIR: run, CI: '1', EXPO_NO_DOTENV: '1', EXPO_NO_TELEMETRY: '1',
  EXPO_OFFLINE: '1', npm_config_offline: 'true',
};
const guard = join(run, 'offline.cjs');
writeFileSync(guard, [
  "const stop = () => { throw Error('OFFLINE'); };",
  "const net = require('node:net');",
  'net.Socket.prototype.connect = stop;',
  'net.Server.prototype.listen = stop;',
  "require('node:dgram').Socket.prototype.send = stop;",
  'globalThis.fetch = stop;',
].join('\n'), { flag: 'wx', mode: 0o600 });
env.NODE_OPTIONS = '--require=' + JSON.stringify(guard);

for (const [kind, choice] of Object.entries(choices)) {
  const output = join(run, kind);
  const { head, tree } = buildTrial({ ...config, ...choice, output });
  const log = (file) => join(run, kind + '-' + file);
  function local(bin, args) {
    try {
      const body = execFileSync(process.execPath, [resolve(app, 'node_modules', bin), ...args],
        { cwd: output, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 });
      writeFileSync(log(bin.split('/')[0] + '.log'), body, { flag: 'wx', mode: 0o600 });
      return body;
    } catch (error) {
      writeFileSync(log('failed.log'), String(error.stdout ?? '') + String(error.stderr ?? ''), { flag: 'wx', mode: 0o600 });
      throw Error(kind + ': ' + bin + (error.code === 'ETIMEDOUT' ? ' TIMEOUT' : ' OFFLINE_CHECK_FAILED'));
    }
  }
  const trialApp = JSON.parse(readFileSync(join(output, 'app.json'))).expo;
  const expo = JSON.parse(local('expo/bin/cli', ['config', '--type', 'public', '--json']));
  for (const key of ['name', 'slug', 'scheme', 'ios', 'updates']) assert.deepEqual(expo[key], trialApp[key]);
  assert.equal(expo.extra?.threadsConnectCallbackUrl, choice.callback);
  assert.equal(expo.ios.bundleIdentifier, config.bundleId);
  assert.equal(expo.updates.enabled, false);
  local('typescript/bin/tsc', ['--noEmit']);
  console.log('CONFIG_TYPES_OK', kind, head, tree);
  await checkScreens(output, kind);
  verifyClean(head);
}
