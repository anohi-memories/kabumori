import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [stageArg, bundleArg, mapArg] = process.argv.slice(2);
assert.ok(stageArg && bundleArg && mapArg, 'Usage: verify-artifacts.mjs STAGE BUNDLE MAP');
const stage = resolve(stageArg);
const product = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const app = JSON.parse(await readFile(join(stage, 'app.json'), 'utf8')).expo;
const productConfig = JSON.parse(await readFile(join(product, 'app.json'), 'utf8')).expo;
const pkg = JSON.parse(await readFile(join(stage, 'package.json'), 'utf8'));
assert.equal(app.ios.bundleIdentifier, 'com.anohi.postona.offlinepreview.h5');
assert.notEqual(app.ios.bundleIdentifier, productConfig.ios?.bundleIdentifier);
assert.equal(app.updates.enabled, false);
assert.equal(app.extra, undefined);
assert.equal(app.plugins, undefined);
assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['expo', 'react', 'react-native', 'react-native-safe-area-context']);

const bundle = await readFile(bundleArg, 'utf8');
const mapText = await readFile(mapArg, 'utf8');
const { sources } = JSON.parse(mapText);
assert.ok(sources.length > 0);
for (const path of sources) {
  assert.doesNotMatch(path, /(?:@supabase|expo-router|expo-notifications|expo-updates|autopilot\/(?:connected-panel|enabled-page|port)\.tsx?|src\/(?:app|providers|lib)\/)/u);
}
for (const path of ['device-entry.js', 'qa/autopilot/entry.tsx', 'src/features/autopilot/panel.tsx', 'src/features/autopilot/screens.tsx']) {
  assert.ok(sources.some((source) => source.endsWith(`/${path}`)), `Missing fixture module ${path}`);
}
const ios = join(stage, 'ios');
const project = (await readdir(ios)).find((name) => name.endsWith('.xcodeproj'));
assert.ok(project);
const pbx = await readFile(join(ios, project, 'project.pbxproj'), 'utf8');
const appFolder = project.replace('.xcodeproj', '');
const plist = await readFile(join(ios, appFolder, 'Info.plist'), 'utf8');
const entitlements = await readFile(join(ios, appFolder, `${appFolder}.entitlements`), 'utf8');
const delegate = await readFile(join(ios, appFolder, 'AppDelegate.swift'), 'utf8');
const props = JSON.parse(await readFile(join(ios, 'Podfile.properties.json'), 'utf8'));
assert.equal(props.EX_DEV_CLIENT_NETWORK_INSPECTOR, 'false');
assert.match(pbx, /PRODUCT_BUNDLE_IDENTIFIER = "?com\.anohi\.postona\.offlinepreview\.h5"?;/u);
assert.match(plist, /EXExpoAppSceneDelegate/u);
assert.match(delegate, /ExpoReactNativeFactoryProvider/u);
assert.match(delegate, /Bundle\.main\.url\(forResource: "main", withExtension: "jsbundle"\)/u);
assert.doesNotMatch(plist + entitlements, /aps-environment|remote-notification|com\.apple\.developer\.associated-domains/u);
const artifacts = [bundle, mapText, JSON.stringify(app), pbx, plist, entitlements];
const productionIds = [productConfig.ios?.bundleIdentifier, productConfig.android?.package, productConfig.extra?.eas?.projectId].filter(Boolean);
for (const artifact of artifacts) {
  for (const value of productionIds) assert.ok(!artifact.includes(value), 'Product identifier found in preview artifact');
  assert.ok(!/https?:\/\/[a-zA-Z0-9.-]+\.supabase\.co|sb_(?:publishable|secret)_[A-Za-z0-9_-]{12,}/u.test(artifact), 'Provider endpoint or credential literal found in preview artifact');
}
console.log(JSON.stringify({ result: 'PASS', sourceMapModules: sources.length, productServiceModules: 0, productionStaticIdentifiersChecked: productionIds.length, productionCredentials: 0, pushEntitlement: false, nativeReleaseBundlePath: true, sceneLifecycle: true }));
