import { connect, gates, postX, audit, deletion } from './gates.mjs';
import { hash, requireSafe, validate } from './policy.mjs';

const closed = "import { Text } from 'react-native';\nexport default function Closed() { return <Text>この試験では使えません</Text>; }\n";
const menu = (trial) => [
  "import { Link } from 'expo-router';",
  "import { Text, View } from 'react-native';",
  "import { SignOutButton } from '@/components/sign-out-button';",
  'export default function TrialHome() {',
  '  return <View style={{ padding: 28, gap: 24 }}>',
  '    <Text>試験用アプリ</Text>',
  '    <Link href="/accounts">接続を確認</Link>',
  trial === 'x' && '    <Link href="/manual-publish">Xの手動投稿（1回）</Link>',
  trial === 'threads' && '    <Text>接続したThreadsの詳細から手動投稿できます（1回）。</Text>',
  '    <SignOutButton />',
  '  </View>;',
  '}',
].filter(Boolean).join('\n') + '\n';

// Consume one local opportunity before handing a request to either transport.
// No automatic release on an uncertain reply. An actual per-person limit also
// requires a server-side authorization boundary, including after reinstallation.
const once = String.raw`import storage from '@react-native-async-storage/async-storage';
let locked = false;
export async function claimTrial() {
  if (locked) throw Error('TRIAL_CLOSED');
  locked = true;
  const key = 'staging.manual.used';
  if (await storage.getItem(key) !== null) throw Error('TRIAL_CLOSED');
  await storage.setItem(key, 'yes');
  if (await storage.getItem(key) !== 'yes') throw Error('TRIAL_CLOSED');
}
`;

function render(original, options, trial) {
  const files = new Map(original);
  const enabled = new Set(options.switches);
  function replace(path, search, value) {
    const before = files.get(path);
    requireSafe(before?.split(search).length === 2, 'REWRITE_SHAPE');
    files.set(path, before.replace(search, () => value));
  }
  function prefix(path, line) {
    files.set(path, line + '\n' + files.get(path));
  }
  for (const gate of enabled) {
    replace(gates[gate], 'export const ' + gate + ' = false', 'export const ' + gate + ' = true');
  }
  const config = JSON.parse(files.get('app.json'));
  const { expo } = config;
  const scheme = options.bundleId.replaceAll('.', '-');
  requireSafe(typeof expo.scheme === 'string' && expo.scheme !== scheme && !expo.extra && !expo.ios.associatedDomains, 'SCHEME');
  for (const path of ['src/domain/auth-flows.ts', 'src/features/x-connect/use-x-connect.ts']) {
    requireSafe(files.get(path).split(expo.scheme).length === 3, 'REDIRECT_SHAPE');
    files.set(path, files.get(path).replaceAll(expo.scheme, scheme));
  }
  expo.scheme = scheme;
  expo.ios.bundleIdentifier = options.bundleId;
  expo.name = '試験 ' + options.name;
  expo.slug = scheme;
  expo.updates = { enabled: false };
  if (options.callback) {
    expo.extra = { threadsConnectCallbackUrl: options.callback };
    expo.ios.associatedDomains = ['applinks:' + new URL(options.callback).hostname];
  }
  files.set('app.json', JSON.stringify(config, null, 2) + '\n');

  // Embed the public client settings, never a dotenv file or a runtime override.
  const settings = {
    EXPO_PUBLIC_SUPABASE_URL: options.url,
    EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: options.publicKey,
    EXPO_PUBLIC_DATA_SOURCE: 'supabase',
    EXPO_PUBLIC_AUTH_PROVIDERS: 'email',
    [deletion]: 'false',
  };
  for (const [path, source] of files) {
    if (!path.startsWith('src/')) continue;
    files.set(path, source.replace(/process\.env\.(EXPO_PUBLIC_\w+)/gu, (_, key) => JSON.stringify(settings[key] ?? '')));
  }
  requireSafe([...files.values()].every((text) => !/process\.env\.EXPO_PUBLIC_(?:SUPABASE_|ACCOUNT_DELETION|DATA_SOURCE|AUTH_PROVIDERS)/u.test(text)), 'UNBOUND');
  if (options.url.startsWith('http:')) {
    replace('src/lib/supabase.ts', 'if (!/^https:\\/\\//u.test(url))', "if (url !== " + JSON.stringify(options.url) + ")");
    replace(gates[postX], "origin.protocol !== 'https:'", "origin.origin !== " + JSON.stringify(options.url));
  }

  // A tab hidden in navigation can still be reached by deep link. Replace
  // each unavailable route, including its hooks and module imports.
  const root = 'src/app/';
  const open = new Set(['_layout', 'auth-callback', 'oauth-callback', 'accounts/index', 'accounts/[id]', '(tabs)/_layout', '(tabs)/index']);
  if (trial === 'x') open.add('manual-publish');
  const blocked = [];
  for (const path of files.keys()) {
    if (!path.startsWith(root) || !path.endsWith('.tsx')) continue;
    const route = path.slice(root.length, -4);
    if (!open.has(route)) {
      files.set(path, closed);
      blocked.push(route);
    }
  }
  files.set(root + '(tabs)/index.tsx', menu(trial));
  files.set(root + '(tabs)/_layout.tsx', "import { Stack } from 'expo-router';\nexport default function TrialStack() { return <Stack />; }\n");
  const detail = root + 'accounts/[id].tsx';
  const list = root + 'accounts/index.tsx';
  function strip(path, tag) {
    const pattern = new RegExp('<' + tag + '\\b[^\\n]*?\\/>', 'gu');
    const before = files.get(path);
    requireSafe(before.match(pattern)?.length === 1, 'CARD_SHAPE');
    files.set(path, before.replace(pattern, 'null'));
  }
  strip(detail, 'PublishSettingCard');
  strip(list, 'ThreadsDisconnectCard');
  if (!enabled.has(connect)) {
    strip(list, 'ThreadsConnectCard');
    strip(detail, 'ThreadsConnectCard');
  }
  if (trial !== 'threads') strip(detail, 'ThreadsPublishCard');
  const guard = "import { claimTrial } from '@/lib/staging-once';";
  if (trial !== 'first') files.set('src/lib/staging-once.ts', once);
  if (trial === 'x') {
    prefix(gates[postX], guard);
    replace(gates[postX], '    const response = await secureFetch(',
      "    if (body && typeof body === 'object' && 'clientRequestId' in body) {\n      await claimTrial();\n      if (signal.aborted || !(await current())) throw new Error('LOGIN');\n    }\n    const response = await secureFetch(");
  } else if (trial === 'threads') {
    const path = 'src/features/threads-publish/use-threads-manual-publish.ts';
    prefix(path, guard);
    replace(path, '      const { data, error } = await supabase.functions.invoke',
      "      if (body.action === 'publish' || body.action === 'resume') {\n        await claimTrial();\n        if (latest.current.token !== bearer) throw new Error('LOGIN');\n      }\n      const { data, error } = await supabase.functions.invoke");
  }
  return { files, open: [...open], blocked };
}

export function prepare(snapshot, options) {
  const { files: base, deny } = snapshot;
  audit(base);
  const trial = validate(options, deny, JSON.parse(base.get('app.json')).expo);
  const { files, open, blocked } = render(base, options, trial);
  const changes = [];
  for (const [path, content] of files) {
    if (content !== base.get(path)) changes.push({ path, before: base.has(path) ? hash(base.get(path)) : null, after: hash(content) });
  }
  const switches = Object.entries(gates).map(([name, path]) => ({
    name, path, from: name === deletion ? 'build' : false, to: options.switches.includes(name),
  }));
  const { name, slug, scheme, ios } = JSON.parse(files.get('app.json')).expo;
  const report = {
    head: snapshot.head, tree: snapshot.tree, trial, switches, open, blocked, changes,
    settings: {
      name: [JSON.parse(base.get('app.json')).expo.name, name],
      bundleId: [null, ios.bundleIdentifier], scheme: [JSON.parse(base.get('app.json')).expo.scheme, scheme],
      slug: [JSON.parse(base.get('app.json')).expo.slug, slug],
      api: ['build', hash(options.url)], publicKey: ['build', hash(options.publicKey)],
      callback: [null, options.callback ? hash(options.callback) : null],
      domains: [null, (ios.associatedDomains ?? []).map(hash)],
      auth: ['build', 'email'], data: ['build', 'supabase'], ota: ['default', false],
    },
  };
  const service = trial === 'x' ? 'X' : 'Threads';
  const summary = [
    name + ' / ' + ios.bundleIdentifier,
    'メールでログイン、利用登録、X接続' + (options.callback ? '、Threads接続' : '') + 'ができます。',
    trial === 'first' ? '初日。投稿はできません。' : service + 'の手動送信だけを1回試す版です。失敗しても送信枠は戻りません。',
    '予約、自動運用、AI、素材、承認、利用終了は閉じています。',
    'ログインの戻り先 ' + scheme + '://auth-callback',
    'Xの戻り先 ' + scheme + '://oauth-callback',
    '接続先・公開キーは複製内で固定。自動更新は停止。設定の照合はmanifest.jsonを参照。',
    ...switches.filter((item) => item.to).map((item) => item.name + ' OFF → ON'),
    '元HEAD ' + report.head, '元tree ' + report.tree,
    '変更ファイル ' + changes.length + '件。変更前後のSHA-256はmanifest.jsonにあります。',
  ];
  return { files, report, summary: summary.join('\n') + '\n' };
}
