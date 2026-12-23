import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const target = resolve(process.argv[2] ?? '.');
const config = JSON.parse(await readFile(join(target, 'app.json'), 'utf8')).expo;
assert.equal(config.ios.bundleIdentifier, 'com.anohi.postona.offlinepreview.h5');
assert.equal(config.updates.enabled, false);
const file = join(target, 'ios/Podfile.properties.json');
const properties = JSON.parse(await readFile(file, 'utf8'));
properties.EX_DEV_CLIENT_NETWORK_INSPECTOR = 'false';
await writeFile(file, JSON.stringify(properties, null, 2) + '\n');
