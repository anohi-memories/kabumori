const path = require('node:path');

if (process.env.POSTONA_QA_TARGET !== 'g1-consent-history-offline') {
  throw new Error('Dedicated offline POSTONA QA target required');
}

const { getDefaultConfig } = require('expo/metro-config');
const app = path.resolve(__dirname, '../..');
const config = getDefaultConfig(app);
const ports = path.join(__dirname, 'route-ports.tsx');
const bindings = new Map([
  ['@postona-qa/build-target', path.join(__dirname, 'build-target.js')],
  ...[
    'expo-router', '@/providers/auth-provider', '@/providers/active-account-provider',
    '@/providers/data-provider', '@/data/mock-repository', '@/data/content-settings-repository',
    '@/lib/supabase',
  ].map((name) => [name, ports]),
]);
const allowed = new Set([
  'src/app/(tabs)/history.tsx', 'src/app/posts/[id].tsx',
  'src/components/ui.tsx', 'src/constants/theme.ts',
  'src/domain/data-view.ts', 'src/domain/content-settings.ts', 'src/domain/post-interaction.ts',
  'src/domain/schedule-planner.ts', 'src/domain/types.ts',
  'src/features/settings/settings-layout.tsx', 'src/features/history/history-list.tsx',
  'src/features/history/post-result-card.tsx',
]);
const resolve = config.resolver.resolveRequest ?? ((context, name, platform) =>
  context.resolveRequest(context, name, platform));

config.resolver.resolveRequest = (context, name, platform) => {
  if (bindings.has(name)) return { type: 'sourceFile', filePath: bindings.get(name) };
  if (/^(@supabase\/|expo-router\/)/.test(name)) {
    throw new Error('Production client or router entry is disabled in dedicated QA');
  }
  const result = resolve(context, name, platform);
  if (result.type === 'sourceFile') {
    const relative = path.relative(app, result.filePath).split(path.sep).join('/');
    if ((relative.startsWith('src/') && !allowed.has(relative)) ||
        /(^|\/)node_modules\/(?:@supabase|expo-router)\//.test(relative)) {
      throw new Error('Unexpected app module in dedicated QA: ' + relative);
    }
  }
  return result;
};

module.exports = config;
