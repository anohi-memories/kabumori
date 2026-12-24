import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';

const target = resolve(process.argv[2] ?? '.');
const config = JSON.parse(await readFile(join(target, 'app.json'), 'utf8')).expo;
assert.equal(config.ios.bundleIdentifier, 'com.anohi.postona.offlinepreview.h5');
assert.equal(config.updates.enabled, false);
const file = join(target, 'ios/Podfile.properties.json');
const properties = JSON.parse(await readFile(file, 'utf8'));
properties.EX_DEV_CLIENT_NETWORK_INSPECTOR = 'false';
await writeFile(file, JSON.stringify(properties, null, 2) + '\n');

// iOS 27 requires the scene lifecycle. Expo SDK57 ships the scene delegate,
// but the local bare template still starts React in UIApplicationDelegate.
// Adopt the SDK's own delegate only in the independent preview project.
const ios = join(target, 'ios');
const projects = (await readdir(ios)).filter((name) => name.endsWith('.xcodeproj') && name !== 'Pods.xcodeproj');
assert.equal(projects.length, 1);
const native = join(ios, projects[0].replace('.xcodeproj', ''));
const delegateFile = join(native, 'AppDelegate.swift');
let delegate = await readFile(delegateFile, 'utf8');
const sceneProvider = 'class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {';
if (!delegate.includes(sceneProvider)) {
  const oldProvider = 'class AppDelegate: ExpoAppDelegate {';
  const oldWindowStart = /#if os\(iOS\) \|\| os\(tvOS\)\n    window = UIWindow\(frame: UIScreen.main.bounds\)\n    factory.startReactNative\([\s\S]*?launchOptions: launchOptions\)\n#endif\n/u;
  assert.ok(delegate.includes(oldProvider) && oldWindowStart.test(delegate), 'Unexpected Expo template; inspect native scene lifecycle before editing');
  delegate = delegate.replace(oldProvider, sceneProvider).replace(oldWindowStart, '');
  await writeFile(delegateFile, delegate);
}
const plistFile = join(native, 'Info.plist');
const plist = await readFile(plistFile, 'utf8');
const manifest = {
  UIApplicationSupportsMultipleScenes: false,
  UISceneConfigurations: {
    UIWindowSceneSessionRoleApplication: [{ UISceneConfigurationName: 'Default Configuration', UISceneDelegateClassName: 'EXExpoAppSceneDelegate' }],
  },
};
if (!plist.includes('<key>UIApplicationSceneManifest</key>')) {
  execFileSync('/usr/bin/plutil', ['-insert', 'UIApplicationSceneManifest', '-json', JSON.stringify(manifest), plistFile]);
} else {
  assert.ok(plist.includes('EXExpoAppSceneDelegate'), 'Unexpected existing scene configuration; inspect before replacing');
}
